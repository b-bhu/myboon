import { createHash } from 'node:crypto';
import type pg from 'pg';
import type { Llm } from './clients.js';
import { STORY_REVIEW } from './prompt.js';

const BATCH_SIZE = 100;

type Identity = { id: string; story_revision: string; main_entity_id: string };
type Checkpoint = Identity & { due: boolean };
export type Candidate = Identity & {
  title: string; summary: string | null; story_override: boolean | null; story_legacy: boolean;
};
type Counts = {
  id: string; pending: number; legacy: number; internal: number; public: number; due: number; discoverable: boolean;
};
type Snapshot = { digest: string; pending: number; entities: Counts[]; checkpoints: Checkpoint[] };
export type Repository = {
  pending(ids: string[]): Promise<Candidate[]>;
  set(row: Candidate, value: boolean, reason: string): Promise<void>;
  report(includeCheckpoints?: boolean): Promise<Snapshot>;
};

export function reviewRepository(pool: pg.Pool): Repository {
  return {
    async pending(ids) {
      return (await pool.query(`select id,story_revision,title,summary,main_entity_id,story_override,story_legacy
        from atlas.story_candidates
        where story_automated is null and id=any($1::uuid[]) order by id`, [ids])).rows;
    },
    async set(row, value, reason) {
      await pool.query("select atlas.review_story($1,$2,'automated',$3,$4)", [row.id, row.story_revision, value, reason]);
    },
    async report(includeCheckpoints = false) {
      // Freeze the IDs and revisions covered by the digest, never the entire text corpus.
      // Do not hold a transaction open across model calls. Keep bigint revisions as strings.
      return (await pool.query(`with candidates as materialized (
        select id,main_entity_id,story_automated,story_override,story_legacy,story_revision,
          occurred_at<=now() as due
        from atlas.story_candidates
      ), counts as (
        select c.main_entity_id as id,
          count(*) filter(where story_automated is null)::int as pending,
          count(*) filter(where story_automated is null and story_legacy)::int as legacy,
          count(*) filter(where story_automated is not null and not coalesce(story_override,story_automated))::int as internal,
          count(*) filter(where story_automated is not null and coalesce(story_override,story_automated))::int as public,
          count(*) filter(where due and coalesce(story_override,story_automated,false))::int as due,
          e.slug ~ '^[a-z0-9]([a-z0-9-]{0,126}[a-z0-9])?$' and trim(e.name)<>'' as discoverable
        from candidates c join atlas.entities e on e.id=c.main_entity_id group by c.main_entity_id,e.slug,e.name
      ) select digest,pending::int,coalesce((select jsonb_agg(counts order by id) from counts),'[]') as entities,
        case when $1::boolean then coalesce((select jsonb_agg(jsonb_build_object('id',id,
          'story_revision',story_revision::text,'main_entity_id',main_entity_id,
          'due',due) order by id)
          from (select * from candidates where story_automated is null order by id limit $2) batch),
          '[]') else '[]'::jsonb end as checkpoints
      from atlas.story_reconciliation`, [includeCheckpoints, BATCH_SIZE])).rows[0];
    },
  };
}

// Apply reruns the model on this pending batch. Live automated arrivals can change
// the reconciliation digest without changing any of these authorized revisions.
function previewDigest(batch: Checkpoint[]) {
  const revisions = batch.map(row => [row.id, row.story_revision]);
  return createHash('sha256').update('stories-preview-v2:' + JSON.stringify(revisions)).digest('hex');
}

function checkSnapshot(snapshot: Snapshot, withBatch: boolean) {
  if (!snapshot?.digest || snapshot.pending !== snapshot.entities.reduce((sum, row) => sum + row.pending, 0) ||
      (withBatch && snapshot.checkpoints.length !== Math.min(snapshot.pending, BATCH_SIZE)))
    throw new Error('Review conflict');
  return snapshot;
}

export async function reviewStories(repo: Repository, mode: 'preview' | 'apply' | 'report', llm: Llm,
  log: (entry: unknown) => void = () => {}, expected?: string) {
  const initial = checkSnapshot(await repo.report(mode !== 'report'), mode !== 'report');
  const batch = mode === 'report' ? [] : initial.checkpoints;
  const approval = previewDigest(batch);
  if (mode === 'apply' && expected !== approval) throw new Error('Review conflict');

  const projected = new Map(initial.entities.map(e => [e.id, { ...e }]));
  const failures = new Map<string, number>();
  const fail = (row: Identity) => {
    failures.set(row.main_entity_id, (failures.get(row.main_entity_id) ?? 0) + 1);
    log({ id: row.id, revision: row.story_revision, failed: true });
  };
  if (batch.length) {
    const rows = new Map((await repo.pending(batch.map(r => r.id))).map(r => [r.id, r]));
    for (const checkpoint of batch) {
      const row = rows.get(checkpoint.id);
      const counts = projected.get(checkpoint.main_entity_id);
      if (!counts || !row || row.story_revision !== checkpoint.story_revision || row.main_entity_id !== checkpoint.main_entity_id) {
        fail(checkpoint);
        continue;
      }
      let value: boolean, reason: string;
      try {
        const reply = JSON.parse(await llm([
          { role: 'system', content: STORY_REVIEW + ' Return JSON only.' },
          { role: 'user', content: JSON.stringify({ title: row.title, summary: row.summary }) },
        ]));
        if (!reply || Array.isArray(reply) || typeof reply.readerValue !== 'boolean' || typeof reply.readerReason !== 'string' ||
            !reply.readerReason.trim() || reply.readerReason.includes('\0')) throw new Error('Invalid review');
        value = reply.readerValue;
        reason = reply.readerReason.trim().slice(0, 500);
        if (mode === 'apply') await repo.set(row, value, reason);
      } catch {
        fail(row);
        continue;
      }
      const effective = row.story_override ?? value;
      counts.pending--;
      if (row.story_legacy) counts.legacy--;
      if (effective) counts.public++;
      else counts.internal++;
      // Existing manual visibility already contributes to the SQL count, even while pending.
      if (checkpoint.due && row.story_override === null && value) counts.due++;
      log({ id: row.id, revision: row.story_revision, automated: value, public: effective, reason });
    }
  }

  const current = mode === 'report' ? initial : checkSnapshot(await repo.report(mode === 'preview'), mode === 'preview');
  const failed = [...failures.values()].reduce((a, b) => a + b, 0);
  const batchChanged = mode === 'preview' && approval !== previewDigest(current.checkpoints);
  const stale = mode === 'preview' && (batchChanged || initial.digest !== current.digest ||
    JSON.stringify(initial.entities) !== JSON.stringify(current.entities) ||
    batch.some((row, i) => row.due !== current.checkpoints[i]?.due));
  const projection = mode === 'preview' && !stale;
  // Project the post-cutover discovery predicate, not the legacy seven-day window.
  const entities = (projection ? [...projected.values()] : current.entities).map(({ id, pending, legacy, internal, public: visible, due, discoverable }) => ({
    id, pending, pendingLegacy: legacy, pendingNew: pending - legacy, internal, public: visible,
    failed: failures.get(id) ?? 0, mosaic: discoverable && due >= 3,
  }));
  const sum = (key: 'pending' | 'pendingLegacy' | 'pendingNew' | 'internal' | 'public') =>
    entities.reduce((total, entity) => total + entity[key], 0);
  return {
    mode, projection, stale, batchChanged, batchSize: batch.length, failed,
    pending: sum('pending'), pendingLegacy: sum('pendingLegacy'),
    pendingNew: sum('pendingNew'), internal: sum('internal'), public: sum('public'), entities,
    // The activation function independently checks pending=0 and the full SQL digest.
    digest: failed || batchChanged ? null : mode === 'preview' ? approval : current.digest,
  };
}

export async function overrideStory(pool: pg.Pool, id: string, action: string, reason: string, expected?: string) {
  if (!['public', 'internal', 'clear'].includes(action) || !reason.trim()) throw new Error('Ineligible item');
  const revision = expected ?? (await pool.query('select story_revision from atlas.story_candidates where id=$1', [id])).rows[0]?.story_revision;
  if (!revision) throw new Error('Ineligible item');
  await pool.query("select atlas.review_story($1,$2,'override',$3,$4)",
    [id, revision, action === 'clear' ? null : action === 'public', reason.trim()]);
}
