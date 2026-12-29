import type pg from 'pg';
import { isEntityId } from '../profile.js';
import { resolveItemCandidateIds } from '../verified-candidates.js';
import { captureItemMarketEvidence, type Snapshot } from './capture.js';
import type { Instrument } from './anchors.js';
import { instrumentKey, type Adapters } from './providers.js';

type Reader = Pick<pg.Pool, 'query'>;
export type Options = {
  registry: Instrument[]; adapters: Adapters; candidateMappings?: string; clock?: () => number;
};
export type Job = { itemId: string; revision: string; signalId: string; ingestedAt: number; cutoff: number };

/** Replay only what had actually been recorded at the requested time.
 * Newer corrections never rewrite the first observation at this cutoff. */
export async function replayEvidence(db: Reader, itemId: string, revision: string, asOf: number | string): Promise<Snapshot[]> {
  // The association worker freezes a PostgreSQL instant. Converting its text
  // through Date would hide records in the final fraction of that millisecond.
  const { rows } = await db.query<{ snapshot: Snapshot }>(`
    select snapshot from atlas.item_market_evidence
    where item_id=$1 and revision=$2 and cutoff <= $3 and recorded_at <= $3
    order by cutoff desc, recorded_at desc, asset_id, instrument, policy`,
    [itemId, revision, typeof asOf === 'number' ? new Date(asOf) : asOf]);
  return rows.map(r => r.snapshot);
}

export async function saveEvidence(db: Reader, snapshots: Snapshot[]) {
  if (!snapshots.length) return;
  // One statement so a failed write can retry the full batch. Never update existing evidence.
  await db.query(`
    insert into atlas.item_market_evidence(item_id, revision, asset_id, instrument, cutoff, policy, snapshot)
    select r.id, r.rev, r.asset, r.instrument, r.cutoff, r.policy, r.snapshot
    from jsonb_to_recordset($1::jsonb) as r(id uuid, rev bigint, asset uuid, instrument text,
                                           cutoff timestamptz, policy text, snapshot jsonb)
    order by r.id, r.asset, r.instrument on conflict do nothing`,
    [JSON.stringify(snapshots.map(s => ({
      id: s.itemId, rev: s.revision, asset: s.assetId, cutoff: new Date(s.cutoff), policy: s.policy, snapshot: s,
      instrument: s.instrument ? instrumentKey(s.instrument) : 'unresolved',
    })))]);
}

/** Runs after commit. Retrying this job never claims a signal or republishes an item. */
export async function captureCommitted(db: Reader, job: Job, options: Options) {
  const { rows } = await db.query(`select * from atlas.item_market_context($1,$2)`, [job.itemId, new Date(job.cutoff)]);
  const row = rows[0];
  if (!row || row.signal_id !== job.signalId || String(row.revision) !== job.revision) return;
  const assetIds = await resolveItemCandidateIds(db, { ...job, entityId: row.entity_id }, {
    registry: options.registry, candidateMappings: options.candidateMappings,
    automatic: process.env.ENTITY_MANAGER_ITEM_ASSETS_ENABLED === 'true',
  }) ?? [];
  if (isEntityId(row.primary_id)) assetIds.unshift(row.primary_id);
  if (!assetIds.length) return;
  const snapshots = await captureItemMarketEvidence({
    item: { entityId: row.entity_id, itemId: job.itemId, revision: job.revision, cutoff: job.cutoff,
      eventAt: row.event_at.getTime(), ingestedAt: job.ingestedAt, predecessorAt: row.predecessor_at?.getTime() ?? null },
    assetIds, registry: options.registry, adapters: options.adapters, clock: options.clock ?? Date.now,
  });
  await saveEvidence(db, snapshots);
}

type ReactionInput = {
  entityId: string; itemId: string; revision: string; eventAt: string; cutoff: string;
  primaryAssetId: string | null; candidateIds: string[];
};
export async function itemReactions(db: Reader, input: ReactionInput) {
  const { rows } = await db.query('select * from atlas.item_market_context($1,$2)', [input.itemId, input.cutoff]);
  const row = rows[0];
  if (!row || row.entity_id !== input.entityId || String(row.revision) !== input.revision) return [];
  const items = await replayEvidence(db, input.itemId, input.revision, input.cutoff);
  // A correction can supply a new snapshot but cannot renew an old association.
  // replayEvidence is newest first. Keep the original observation per asset.
  const original = new Map<string, Snapshot>();
  for (const s of items.reverse()) {
    if (s.entityId === input.entityId && s.eventAt === Date.parse(input.eventAt) &&
        input.candidateIds.includes(s.assetId) && !original.has(s.assetId)) original.set(s.assetId, s);
  }
  return [...original.values()].flatMap(s => {
    // A failed capture is distinct from having no mapped observation. Signal
    // the worker's retry path before Jev can commit a partial or empty decision.
    if (s.reaction.reason === 'provider_failed' || s.reaction.reason === 'timeout') {
      throw new Error('Original market observation failed');
    }
    if (!s.instrument || s.reaction.value === null || s.end.status !== 'available' ||
        s.event.status !== 'available' || !s.event.observedAt || !s.end.observedAt || s.end.observedAt <= s.eventAt || !s.end.reference) return [];
    return [{ assetId: s.assetId, itemId: s.itemId, revision: s.revision, observedAt: new Date(s.end.observedAt).toISOString(),
      baselineAt: new Date(s.event.observedAt).toISOString(), reference: s.end.reference, changePercent: s.reaction.value }];
  });
}
