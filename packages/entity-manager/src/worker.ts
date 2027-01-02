/** #571 entity-manager worker: claim -> decide -> apply, one decision row at a time. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { parseEntityHandoff, type AnalystHandoff } from '@myboon/contracts';
import pg from 'pg';

import type { Jev, Llm } from './clients.js';
import { claimEvent, compare, correct, guard } from './event-claims.js';
import { processMarketHandoff as reviewMarket } from './market-handoff.js';
import { captureCommitted, type Options as EvidenceOptions } from './market-evidence/store.js';
import { durableProfiles, evidenceOptions, profileApprovals, type ClaimScope } from './config.js';
import { decide, emOutcome, MAX_RECENT_ITEMS, signalImage, type DecideResult, type EntityRow, type RecentItem } from './decide.js';
import { isEntityId, loadEntityProfile, utcCutoff, type ProfileApproval } from './profile.js';

export type Claim = { decision_id: string; signal_id: string; claim_token: string; attempts: number };
export type RunSummary = { claimed: number; story: number; parked: number; duplicate: number; deferred_no_entity: number; parked_stale_no_entity: number; failed: number; retry: number; lost: number };

const CA_PATH = fileURLToPath(new URL('../certs/supabase-prod-ca-2021.crt', import.meta.url));
const LOCAL = new Set(['', 'localhost', '127.0.0.1', '::1', '[::1]']);

export function createPool(databaseUrl: string): pg.Pool {
  const url = new URL(databaseUrl);
  for (const k of [...url.searchParams.keys()].filter((k) => /^ssl/i.test(k))) url.searchParams.delete(k);
  const ssl = LOCAL.has(url.hostname) ? false : { rejectUnauthorized: true as const, ca: readFileSync(process.env.ENTITY_MANAGER_DATABASE_CA_FILE?.trim() || CA_PATH, 'utf8') };
  return new pg.Pool({ connectionString: url.toString(), ssl, max: 2 });
}

type Q = Pick<pg.PoolClient, 'query'>;

export async function loadEntity(db: Q, slug: string): Promise<EntityRow | null> {
  const r = await db.query<EntityRow>('select id, slug, name, type, summary from atlas.entities where slug = $1 and status = $2', [slug, 'active']);
  return r.rows[0] ?? null;
}

export async function loadRecentItems(db: Q, entityId: string, cutoff?: string): Promise<RecentItem[]> {
  // Only replay needs version timestamps. Keep the live role's existing column grants sufficient.
  const visible = cutoff === undefined ? '' :
    'and created_at <= $3::timestamptz and updated_at <= $3 and coalesce(occurred_at, created_at) <= $3';
  const r = await db.query<{ id: string; title: string; summary: string | null; date: Date | null }>(
    `select id, title, summary, coalesce(occurred_at, created_at) as date from atlas.entity_items
      where main_entity_id = $1 and status = 'active' ${visible}
      order by coalesce(occurred_at, created_at) desc, id desc limit $2`,
    cutoff === undefined ? [entityId, MAX_RECENT_ITEMS] : [entityId, MAX_RECENT_ITEMS, cutoff],
  );
  return r.rows.map((x) => ({ id: x.id, title: x.title, summary: x.summary, date: x.date ? x.date.toISOString() : null }));
}

/** Explicit delivery only. The existing news daemon cannot activate this path. */
export function processMarketHandoff(deps: Parameters<typeof reviewMarket>[0], key: string) {
  return reviewMarket(deps, key, loadRecentItems);
}

/** Evaluation and shadow runs. Live delivery is not reachable from this helper. */
export function processShadowMarketHandoff(
  deps: Omit<Parameters<typeof reviewMarket>[0], 'mode'>,
  key: string,
) {
  return reviewMarket({ ...deps, mode: 'shadow' }, key, loadRecentItems);
}

/** Read-only inputs for #1690's operator replay, separate from live claims.
 * Atlas timestamps edits but has no historical copy of every summary or item.
 * Withhold anything we can't establish was already available at the cutoff. */
export async function loadReplayInputs(
  db: Q, entityId: string, asOf: string | Date, approvals: readonly ProfileApproval[] = profileApprovals(),
  durable = durableProfiles(),
) {
  const cutoff = utcCutoff(asOf);
  if (!isEntityId(entityId) || !cutoff) throw new Error('Invalid replay entity ID or cutoff');
  const result = await db.query<EntityRow>(
    `select id, slug, name, type,
            case when created_at <= $2::timestamptz and updated_at <= $2 then summary end as summary
       from atlas.entities where id = $1::uuid and status = 'active'`,
    [entityId, cutoff],
  );
  const entity = result.rows[0];
  if (!entity) return null;
  const items = await loadRecentItems(db, entity.id, cutoff);
  const knowledge = await loadEntityProfile(db, entity.id, cutoff, approvals, durable);
  return { entity, items, knowledge };
}

export async function loadHandoff(db: Q, decisionId: string): Promise<AnalystHandoff> {
  const r = await db.query<{ handoff: unknown }>('select handoff from atlas.decisions where id = $1', [decisionId]);
  const parsed = parseEntityHandoff(r.rows[0]?.handoff);
  if (parsed.kind !== 'news') throw Error('A market handoff cannot be a Scout decision');
  return parsed.handoff;
}

/** Growth rows (keep, no entity) are out of scope for now: put them back untouched, retry in a day. */
async function defer(db: Q, c: Claim): Promise<void> {
  await db.query(
    `update atlas.decisions set em_status = 'pending', em_claim_token = null, em_claim_expires_at = null, em_claimed_by = null,
            em_attempts = greatest(em_attempts - 1, 0), em_next_attempt_at = now() + interval '1 day'
      where id = $1 and em_status = 'claimed' and em_claim_token = $2`,
    [c.decision_id, c.claim_token],
  );
}

/** #621: a no-entity handoff older than this is parked for good instead of being put back for another day. */
export const NO_ENTITY_MAX_AGE_DAYS = 7;
export const NO_ENTITY_PARK_REASON = `no entity after ${NO_ENTITY_MAX_AGE_DAYS} days: parked, not retried (#621)`;

/**
 * Terminal park for a stale no-entity handoff (same end state as atlas.em_finish(..., 'parked'), plus the reason in
 * em_last_error). Only a live claim of ours, only a decision older than NO_ENTITY_MAX_AGE_DAYS. Returns true if parked.
 */
export async function parkStaleNoEntity(db: Q, c: Claim): Promise<boolean> {
  const r = await db.query(
    `update atlas.decisions set em_status = 'parked', em_last_error = $3, em_done_at = now(),
            em_claim_token = null, em_claim_expires_at = null, em_claimed_by = null
      where id = $1 and em_status = 'claimed' and em_claim_token = $2 and em_claim_expires_at >= now()
        and created_at < now() - make_interval(days => $4)`,
    [c.decision_id, c.claim_token, NO_ENTITY_PARK_REASON, NO_ENTITY_MAX_AGE_DAYS],
  );
  return r.rowCount === 1;
}

/** Apply one decision in one transaction, under the per-entity advisory lock. Returns false if the claim was lost. */
export async function apply(pool: pg.Pool, c: Claim, h: AnalystHandoff, entity: EntityRow, d: DecideResult, inserted?: { itemId?: string; final?: DecideResult }): Promise<boolean> {
  const db = await pool.connect();
  try {
    await db.query('begin');
    const checked = await guard(db, entity) ? await compare(db, entity.id, h) : null;
    const match = checked?.match;
    if (match?.kind === 'review' || (match?.kind === 'linked' &&
        ((match.correction && (d.decision !== 'story' || !d.readerValue || !d.readerReason)) ||
         (d.decision === 'duplicate' && d.duplicate_of !== match.row.item_id)))) {
      d = { ...d, decision: 'park', reason: 'Review required for uncertain event overlap or correction' };
    } else if (checked && match?.kind === 'linked') {
      const id = match.row.item_id;
      await claimEvent(db, entity.id, id, h, checked.event, false, match.correction);
      if (match.correction && d.decision === 'story') await correct(db, id, h.signal_id, d);
      d = { ...d, decision: 'duplicate', duplicate_of: id, reason: 'Attached to the canonical event' };
    }
    if (d.decision === 'story') {
      const ins = await db.query<{ id: string }>(
        `insert into atlas.entity_items (item_key, title, summary, main_entity_id, occurred_at, signal_id, angle, note, image_url, story_automated, story_reason, story_reviewed_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, case when $10::boolean is not null then now() end)
         on conflict (item_key) do nothing returning id`,
        [`${h.signal_id}:${entity.slug}`, d.title, d.summary, entity.id, h.signal.occurred_at ?? h.signal.created_at, h.signal_id,
          h.entity!.angle, h.entity!.note, signalImage(h), d.readerValue ?? null, d.readerReason ?? null],
      );
      const itemId = ins.rows[0]?.id;
      if (itemId) {
        if (inserted) inserted.itemId = itemId;
        if (checked) await claimEvent(db, entity.id, itemId, h, checked.event, true);
        else await db.query(`insert into atlas.item_signals (item_id, signal_id, role) values ($1, $2, 'origin') on conflict do nothing`, [itemId, h.signal_id]);
      }
    } else if (d.decision === 'park') {
      await db.query(
        `insert into atlas.entity_context (entity_id, signal_id, decision_id, reason, sentiment)
         values ($1, $2, $3, $4, null) on conflict (entity_id, signal_id) do nothing`,
        [entity.id, h.signal_id, c.decision_id, d.reason.slice(0, 2000)],
      );
    }
    const fin = await db.query<{ ok: boolean }>('select atlas.em_finish($1, $2, $3, $4) as ok', [
      c.decision_id, c.claim_token, emOutcome(d.decision), d.decision === 'duplicate' ? d.duplicate_of : null,
    ]);
    if (!fin.rows[0]?.ok) {
      await db.query('rollback');
      return false;
    }
    await db.query('commit');
    if (inserted) inserted.final = d;
    return true;
  } catch (e) {
    await db.query('rollback').catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

export const MISSING_SCOPED_CLAIM_MSG =
  'atlas.em_claim_scoped does not exist: apply supabase/migrations/20261113190000_atlas_em_claim_scoped.sql (DB Guy) before turning ENTITY_MANAGER_CLAIM_ENTITY_ONLY or ENTITY_MANAGER_RETRY_ENABLED on; nothing was claimed';

/** #621 lag signal: age in minutes of the oldest ready pending handoff that has an entity, or null when there is none. */
export async function oldestReadyEntityAgeMinutes(db: Q): Promise<number | null> {
  const r = await db.query<{ age: string | null }>(
    `select extract(epoch from now() - min(created_at)) / 60 as age from atlas.decisions
      where em_status = 'pending' and em_next_attempt_at <= now() and jsonb_typeof(handoff -> 'entity') = 'object'`,
  );
  const age = r.rows[0]?.age;
  return age == null ? null : Math.round(Number(age));
}

/** The WARN line when the oldest ready entity row is older than `thresholdMinutes`; null otherwise. */
export function lagWarning(ageMinutes: number | null, thresholdMinutes: number): Record<string, unknown> | null {
  if (ageMinutes === null || ageMinutes <= thresholdMinutes) return null;
  return { level: 'warn', event: 'em_lag_warn', oldest_ready_entity_age_min: ageMinutes, threshold_min: thresholdMinutes, msg: `entity manager is ${ageMinutes} min behind (oldest ready row with an entity), over the ${thresholdMinutes} min threshold` };
}

/** Claim SQL: no scope is the #593 atlas.em_claim (unchanged); a scope uses atlas.em_claim_scoped (#621). */
export function claimQuery(scope: ClaimScope | undefined): string {
  return scope === undefined
    ? 'select * from atlas.em_claim($1, make_interval(secs => $2), 3)'
    : 'select * from atlas.em_claim_scoped($1, $3, make_interval(secs => $2), 3)';
}

export type WorkerDeps = {
  pool: pg.Pool; llm: Llm; jev?: Jev; worker: string; limit: number; scope?: ClaimScope;
  leaseSeconds?: number; log?: (e: Record<string, unknown>) => void;
  approvals?: readonly ProfileApproval[];
  evidence?: EvidenceOptions;
};

export async function runOnce(deps: WorkerDeps): Promise<RunSummary> {
  const sum: RunSummary = { claimed: 0, story: 0, parked: 0, duplicate: 0, deferred_no_entity: 0, parked_stale_no_entity: 0, failed: 0, retry: 0, lost: 0 };
  const log = deps.log ?? ((e) => console.log(JSON.stringify(e)));
  // The Story writer consumes the supplied signal only. Even a leftover capture
  // flag on an upgraded worker must not start historical provider requests.
  const storyEditor = process.env.ENTITY_MANAGER_STORY_EDITOR === 'true';
  const evidence = storyEditor ? undefined : deps.evidence ?? evidenceOptions();
  const approvals = deps.approvals ?? profileApprovals();
  for (let i = 0; i < deps.limit; i++) {
    const params: unknown[] = [deps.worker, deps.leaseSeconds ?? 300];
    if (deps.scope !== undefined) params.push(deps.scope);
    let r: pg.QueryResult<Claim>;
    try {
      r = await deps.pool.query<Claim>(claimQuery(deps.scope), params);
    } catch (e) {
      // 42883 undefined_function: the flag is on but the migration is not applied. Stop the run once, loudly (never reached with the flag off).
      if (deps.scope !== undefined && (e as { code?: string }).code === '42883') throw new Error(MISSING_SCOPED_CLAIM_MSG);
      throw e;
    }
    const c = r.rows[0];
    if (!c) break;
    sum.claimed++;
    let enriched = false;
    try {
      const h = await loadHandoff(deps.pool, c.decision_id);
      if (!h.entity) {
        // #621 retry run only (scope 'no_entity'): a row that has had no entity for 7 days is parked for good. With the flag off
        // (no scope) nothing changes: every no-entity row is put back for a day as before.
        if (deps.scope === 'no_entity' && (await parkStaleNoEntity(deps.pool, c))) {
          sum.parked_stale_no_entity++;
          log({ event: 'em_park_stale_no_entity', decision_id: c.decision_id, signal_id: c.signal_id });
          continue;
        }
        await defer(deps.pool, c);
        sum.deferred_no_entity++;
        continue;
      }
      const entity = await loadEntity(deps.pool, h.entity.slug);
      if (!entity) throw new Error(`entity ${h.entity.slug} not found or not active`);
      const cutoff = new Date();
      const items = await loadRecentItems(deps.pool, entity.id);
      const { profile } = await loadEntityProfile(deps.pool, entity.id, cutoff, approvals, durableProfiles());
      enriched = profile !== null;
      let d = await decide(entity, items, h, { llm: deps.llm, jev: deps.jev, storyEditor }, profile);
      const inserted: { itemId?: string; final?: DecideResult } = {};
      const ok = await apply(deps.pool, c, h, entity, d, inserted);
      if (!ok) { sum.lost++; continue; }
      d = inserted.final ?? d;
      sum[d.decision === 'park' ? 'parked' : d.decision]++;
      // The accepted copy is already readable. Bind it to public sources after
      // commit, without another model call or a retry of the completed claim.
      if (storyEditor && inserted.itemId && d.decision === 'story') {
        const contextId = d.contextItemId;
        const prior = items.find(item => item.id === contextId);
        let status = 'unavailable';
        try {
          const result = await deps.pool.query<{ status: string }>(
            'select atlas.publish_entity_story($1, 1, $2, $3) as status',
            [inserted.itemId, prior?.id ?? null, prior?.title ?? null],
          );
          status = result.rows[0]?.status ?? status;
        } catch {
          // A missing migration or temporary failure leaves the original visible.
        }
        log({ event: 'em_story_report', itemId: inserted.itemId, status });
      }
      // Initial revision is 1. A changed or withdrawn item fails the context check.
      if (inserted.itemId && evidence && h.signal.occurred_at) {
        const job = { itemId: inserted.itemId, revision: '1', signalId: h.signal_id,
          ingestedAt: Date.parse(h.signal.created_at), cutoff: Date.now() };
        try {
          await captureCommitted(deps.pool, job, evidence);
        } catch {
          log({ event: 'em_market_evidence_retry', ...job });
        }
      }
      // Neither model replies nor HTTP error text are guaranteed free of quoted profile data.
      log({ event: 'em_decision', decision_id: c.decision_id, signal_id: c.signal_id, entity: entity.slug, decision: d.decision, jev: d.jev?.choice, ...(enriched ? {} : { reason: d.reason }) });
    } catch (e) {
      const msg = enriched ? 'Entity Manager decision or apply failed' : (e instanceof Error ? e.message : String(e)).slice(0, 1000);
      const f = await deps.pool.query<{ r: string }>('select atlas.em_fail($1, $2, $3) as r', [c.decision_id, c.claim_token, msg]);
      const outcome = f.rows[0]?.r;
      if (outcome === 'failed') sum.failed++; else if (outcome === 'retry') sum.retry++; else sum.lost++;
      log({ event: 'em_fail', decision_id: c.decision_id, signal_id: c.signal_id, outcome, error: msg });
    }
  }
  return sum;
}
