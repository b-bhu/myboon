import { editorialCandidates, eligibleActionKinds, solUpdateInstrument } from '@myboon/shared/latest-updates';
/**
 * Reads and writes against Atlas, as the insert-only latest_update_worker role (LATEST_UPDATES_DATABASE_URL).
 *
 * Reads (SELECT only), with the exact columns used:
 *   atlas.entities       id, slug, name, type, summary, status
 *   atlas.entity_items   id, title, summary, note, angle, occurred_at, created_at, signal_id, status, main_entity_id
 *   atlas.item_signals   item_id, signal_id, role
 *   atlas.signals        signal_id, type, source, text, excerpt, numbers, link, occurred_at, created_at
 *   atlas.latest_updates / latest_update_items / latest_update_runs   (our own rows, to know what we last published)
 * Writes: INSERT into atlas.latest_update_runs, atlas.latest_updates, atlas.latest_update_assets, atlas.latest_update_items
 * and optionally notification batches, events and completion markers. Never UPDATE or DELETE.
 *
 * The window is ALWAYS entity_items.occurred_at: there is no parameter for the basis.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

import { MAX_ATTEMPTS, type Visibility } from './config.js';
import { EDITOR_VERSION } from './editor.js';
import type { Bundle, Draft, Item, LastUpdate, Signal } from './types.js';

export const MAX_PRIOR_ITEMS = 7;

export type Candidate = { entityId: string; slug: string; newestItemId: string; newestOccurredAt: string; errorCount: number };

export type Decision = 'published' | 'hold' | 'skip' | 'error';
export type DecisionWrite = {
  entityId: string;
  newestItemId: string;
  decision: Decision;
  reason: string;
  checkFailures: Array<{ check: string; detail: string }>;
  /** Only for `published`: the draft and the new item ids that become latest_update_items. */
  publish?: {
    batchId?: string;
    assetInput?: Bundle['assetInput']; candidateKeys?: string[]; secondaryKeys?: string[];
    editorShortlistObservedAt?: string | null;
    draft: Draft; itemIds: string[]; model: string; visibility: Visibility;
  };
};
export type WriteResult = { outcome: 'written'; decision: Decision; attempt: number } | { outcome: 'already_decided' };

export interface Store {
  openBatch?(id: string, budgetMs: number): Promise<void>;
  completeBatch?(id: string): Promise<void>;
  listCandidates(opts: { now: Date; windowHours: number; limit: number }): Promise<Candidate[]>;
  loadBundle(candidate: Candidate, opts: { now: Date; windowHours: number }): Promise<Bundle | null>;
  /** One transaction: the run row, and for `published` the update and its items. All or nothing. */
  record(write: DecisionWrite): Promise<WriteResult>;
}

type Q = Pick<pg.PoolClient, 'query'>;

const CA_PATH = fileURLToPath(new URL('../certs/supabase-prod-ca-2021.crt', import.meta.url));
const LOCAL = new Set(['', 'localhost', '127.0.0.1', '::1', '[::1]']);

/** Same TLS rule as @myboon/entity-manager: verify against the Supabase CA unless the host is local. */
export function createPool(databaseUrl: string, max = 3): pg.Pool {
  const url = new URL(databaseUrl);
  for (const k of [...url.searchParams.keys()].filter((key) => /^ssl/i.test(key))) url.searchParams.delete(k);
  const ssl = LOCAL.has(url.hostname)
    ? false
    : { rejectUnauthorized: true as const, ca: readFileSync(process.env.LATEST_UPDATES_DATABASE_CA_FILE?.trim() || CA_PATH, 'utf8') };
  return new pg.Pool({ connectionString: url.toString(), ssl, max });
}

export const CANDIDATES_SQL = `
with w as (
  select i.id, i.main_entity_id as entity_id, i.occurred_at
    from atlas.entity_items i
    join atlas.entities e on e.id = i.main_entity_id and e.status = 'active'
   where i.status = 'active'
     and i.occurred_at is not null
     and i.occurred_at <= $1::timestamptz
     and i.occurred_at >= $1::timestamptz - make_interval(hours => $2::int)
), newest as (
  select distinct on (entity_id) entity_id, id as newest_item_id, occurred_at
    from w
   order by entity_id, occurred_at desc, id desc
)
select n.entity_id, e.slug, n.newest_item_id, n.occurred_at,
       (select count(*)::int from atlas.latest_update_runs r
         where r.entity_id = n.entity_id and r.newest_entity_item_id = n.newest_item_id and r.decision = 'error') as errors
  from newest n
  join atlas.entities e on e.id = n.entity_id
 where not exists (select 1 from atlas.latest_update_runs r
                    where r.entity_id = n.entity_id and r.newest_entity_item_id = n.newest_item_id and r.decision <> 'error')
   and not exists (select 1 from atlas.latest_updates u
                    where u.entity_id = n.entity_id and u.newest_entity_item_id = n.newest_item_id)
 order by n.occurred_at asc, n.newest_item_id asc
 limit $3`;

const ITEM_COLUMNS = 'id, title, summary, note, angle, occurred_at, created_at, signal_id';

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null);

type ItemRow = { id: string; title: string; summary: string | null; note: string | null; angle: string | null; occurred_at: Date | null; created_at: Date; signal_id: string | null };
const toItem = (r: ItemRow): Item => ({
  id: r.id, title: r.title, summary: r.summary, note: r.note, angle: r.angle,
  occurred_at: iso(r.occurred_at), created_at: iso(r.created_at) ?? '', signal_id: r.signal_id,
});

const itemAsText = (i: Item) => [i.title, i.summary ?? '', i.note ?? ''].filter(Boolean).join('\n');

const readShortlist = () => editorialCandidates(
  process.env.EDITORIAL_ASSETS_URL ?? '', process.env.EDITORIAL_ASSETS_TOKEN ?? '');

export async function loadBundle(db: Q, c: Candidate, opts: { now: Date; windowHours: number }, shortlist = readShortlist): Promise<Bundle | null> {
  const ent = await db.query<{ id: string; slug: string; name: string; type: string; summary: string | null }>(
    "select id, slug, name, type, summary from atlas.entities where id = $1 and status = 'active'", [c.entityId]);
  const entity = ent.rows[0];
  if (!entity) return null;

  const win = await db.query<ItemRow>(
    `select ${ITEM_COLUMNS} from atlas.entity_items
      where main_entity_id = $1 and status = 'active' and occurred_at is not null
        and occurred_at <= $2::timestamptz and occurred_at >= $2::timestamptz - make_interval(hours => $3::int)
      order by occurred_at desc, id desc`,
    [c.entityId, opts.now, opts.windowHours]);

  // What we last published: our own newest latest_updates row, dark or live (it is our memory, not the reader's view).
  const pub = await db.query<{ id: string; headline: string; body: string | null; what_happened: string | null; how_we_got_here: string | null; what_to_watch: string | null; published_at: Date }>(
    `select id, headline, body, what_happened, how_we_got_here, what_to_watch, published_at from atlas.latest_updates
      where entity_id = $1 order by published_at desc, id desc limit 1`, [c.entityId]);
  const published = pub.rows[0];
  const covered = new Set<string>();
  if (published) {
    const r = await db.query<{ entity_item_id: string }>('select entity_item_id from atlas.latest_update_items where latest_update_id = $1', [published.id]);
    for (const row of r.rows) covered.add(row.entity_item_id);
  }
  const newItems = win.rows.filter((r) => !covered.has(r.id)).map(toItem);
  if (!newItems.some((i) => i.id === c.newestItemId)) return null;

  const prior = await db.query<ItemRow>(
    `select ${ITEM_COLUMNS} from atlas.entity_items
      where main_entity_id = $1 and status = 'active' and id <> all($2::uuid[])
        and coalesce(occurred_at, created_at) <= $3::timestamptz
      order by coalesce(occurred_at, created_at) desc, id desc limit ${MAX_PRIOR_ITEMS}`,
    [c.entityId, newItems.map((i) => i.id), opts.now]);
  const priorItems = prior.rows.map(toItem);

  let lastUpdate: LastUpdate | null = null;
  if (published) {
    const text = published.body?.trim() || [published.what_happened, published.how_we_got_here, published.what_to_watch].filter((part): part is string => Boolean(part?.trim())).join('\n\n');
    lastUpdate = {
      kind: 'published', id: published.id, title: published.headline, date: iso(published.published_at),
      text: [published.headline, text].filter(Boolean).join('\n\n'),
    };
  } else if (priorItems[0]) {
    const p = priorItems[0];
    lastUpdate = { kind: 'earlier_item', id: p.id, title: p.title, date: p.occurred_at ?? p.created_at, text: itemAsText(p) };
  }

  const itemIds = [...newItems, ...priorItems].map((i) => i.id);
  const ownSignalIds = [...newItems, ...priorItems].map((i) => i.signal_id).filter((s): s is string => s !== null);
  const sig = await db.query<{ signal_id: string; type: string | null; source: string | null; text: string | null; excerpt: string | null; numbers: unknown; link: string | null; occurred_at: Date | null; created_at: Date | null }>(
    `select s.signal_id, s.type, s.source, s.text, s.excerpt, s.numbers, s.link, s.occurred_at, s.created_at
       from atlas.signals s
      where s.signal_id in (select signal_id from atlas.item_signals where item_id = any($1::uuid[]) and role = 'origin'
                            union select unnest($2::text[]))
      order by s.signal_id`,
    [itemIds, ownSignalIds]);
  const signals: Signal[] = sig.rows.map((s) => ({
    signal_id: s.signal_id, type: s.type, source: s.source, text: s.text,
    excerpt: s.excerpt && s.excerpt !== s.text ? s.excerpt : null,
    numbers: s.numbers, link: s.link, occurred_at: iso(s.occurred_at), created_at: iso(s.created_at),
  }));

  const {rows: links} = await db.query<{asset_key:string;set_by:string;pinned:boolean}>(
    'select asset_key,set_by,pinned from atlas.entity_assets where entity_id=$1 order by rank',[entity.id]);
  // A second active entity independently linked to the same source can supply a
  // secondary subject. Never infer these links by scanning prose for tickers.
  const secondary = await db.query<{sourceItemId:string;assetKey:string}>(`
    select distinct i.id as "sourceItemId",a.asset_key as "assetKey"
    from atlas.entity_items i join atlas.entity_items sibling on sibling.signal_id=i.signal_id
    join atlas.entities e on e.id=sibling.main_entity_id and e.status='active'
    join atlas.entity_assets a on a.entity_id=e.id
    where i.id=any($1::uuid[]) and sibling.main_entity_id<>i.main_entity_id
      and sibling.status='active' and sibling.merged_into_id is null order by 1,2`,[newItems.map(i=>i.id)]);
  const linked = links.length > 0 || secondary.rows.length > 0;
  const identities = linked ? await shortlist().catch(() => {
    console.warn(JSON.stringify({event:'latest_assets_shortlist_failed', stage:'editor', entityId:entity.id}));
    return null;
  }) : [];
  const editorShortlistObservedAt = linked && identities ? new Date().toISOString() : null;
  const byKey = new Map((identities ?? []).map(identity => [identity.assetKey, identity]));
  const candidates = links.filter(link => byKey.has(link.asset_key));
  const candidateKeys = candidates.map(link => link.asset_key);
  const secondarySubjects = secondary.rows.filter(subject => byKey.has(subject.assetKey));
  const verified = candidates.find(link => link.asset_key === entity.slug &&
    (link.set_by === 'identity' || link.set_by === 'manual' || link.pinned));
  const labels = new Set<string>();
  const ambiguous = new Set<string>();
  for (const identity of byKey.values()) {
    for (const label of new Set([identity.name.toLowerCase(), identity.symbol.toLowerCase()])) {
      if (labels.has(label)) ambiguous.add(label);
      labels.add(label);
    }
  }
  const keys = new Set([...candidateKeys, ...secondarySubjects.map(subject => subject.assetKey)]);
  const assetInput = !linked ? 'unlinked' : !identities ? 'shortlist_failed' : keys.size ? 'eligible' : 'no_eligible_match';
  return { entity, secondarySubjects, candidateKeys, assetInput, editorShortlistObservedAt, ambiguousLabels:[...ambiguous], verifiedAssetKey: verified?.asset_key ?? null,
    eligibleIdentities: [...keys].map(key => byKey.get(key)!), newest_item_id: c.newestItemId, new_items: newItems, prior_items: priorItems, origin_signals: signals, last_update: lastUpdate, now: opts.now.toISOString() };
}

// Keep diagnostics within the ranked-link and global shortlist limits. Never log
// arbitrary model strings, source IDs, provider payloads or the editor's prose.
function diagnosticKeys(keys: string[] = [], limit = 3) {
  return [...new Set(keys.filter(key => /^[a-z0-9][a-z0-9-]{0,63}$/.test(key)))].slice(0, limit);
}

/**
 * Write one decision in one transaction, under a per-(entity) advisory lock. The attempt number is the number of
 * `error` rows for the pair, plus one, counted inside the transaction. A third failed attempt is written as a
 * `hold` (retries_exhausted). A second final decision for the pair is refused by the partial unique index and
 * reported as `already_decided` with nothing written.
 */
export async function record(pool: pg.Pool, w: DecisionWrite, shortlist = readShortlist): Promise<WriteResult> {
  const requested = w.publish?.draft.approvedAssets ?? [];
  // Resolve before opening a transaction. An unavailable shortlist means text only.
  const input = w.publish?.assetInput;
  let status = requested.length ? 'no_eligible_match' : input && input !== 'eligible' ? input : 'empty_selection';
  const eligible = requested.length ? await shortlist().catch(() => {
    status = 'shortlist_failed';
    return [];
  }) : [];
  const publicationShortlist = !requested.length ? 'not_checked' : status === 'shortlist_failed' ? 'failed' : 'validated';
  const publicationShortlistObservedAt = publicationShortlist === 'validated' ? new Date().toISOString() : null;
  const savedKeys: string[] = [];
  let publishedId: string | undefined;
  const db = await pool.connect();
  try {
    await db.query('begin');
    await db.query("select pg_advisory_xact_lock(hashtext('atlas.latest_update:' || $1))", [w.entityId]);
    const errors = await db.query<{ n: number }>(
      "select count(*)::int as n from atlas.latest_update_runs where entity_id = $1 and newest_entity_item_id = $2 and decision = 'error'",
      [w.entityId, w.newestItemId]);
    const attempt = (errors.rows[0]?.n ?? 0) + 1;
    let { decision, reason, checkFailures } = w;
    if (decision === 'error' && attempt >= MAX_ATTEMPTS) {
      checkFailures = [...checkFailures, { check: 'retries', detail: reason.slice(0, 300) }];
      decision = 'hold';
      reason = 'retries_exhausted';
    }
    const params = [w.entityId, w.newestItemId, decision, reason.slice(0, 500), JSON.stringify(checkFailures), attempt];
    const runSql = 'insert into atlas.latest_update_runs (entity_id, newest_entity_item_id, decision, reason, check_failures, attempt) values ($1, $2, $3, $4, $5::jsonb, $6)';
    let runId: string | undefined;
    if (decision === 'error') {
      runId = (await db.query<{ id: string }>(`${runSql} returning id`, params)).rows[0]?.id;
    } else {
      runId = (await db.query<{ id: string }>(
        `${runSql} on conflict (entity_id, newest_entity_item_id) where decision <> 'error' do nothing returning id`, params)).rows[0]?.id;
    }
    if (!runId) {
      await db.query('rollback');
      return { outcome: 'already_decided' };
    }
    if (decision === 'published' && w.publish) {
      const { draft, itemIds, model, visibility } = w.publish;
      const upd = await db.query<{ id: string }>(
        `insert into atlas.latest_updates
           (entity_id, headline, body, price_window_hours, price_window_ends_at, action_kinds, what_happened, how_we_got_here, what_to_watch, claims, newest_entity_item_id, editor_version, model, run_id, visibility, assets_reviewed)
         values ($1, $2, $3, $4, $5, $6::text[], null, null, null, $7::jsonb, $8, $9, $10, $11, $12, $13) returning id`,
        [w.entityId, draft.title, draft.body, draft.priceWindowHours, draft.priceWindowEndsAt, draft.actionKinds, JSON.stringify(draft.claims),
          w.newestItemId, EDITOR_VERSION, model, runId, visibility, draft.approvedAssets !== undefined]);
      const updateId = upd.rows[0]!.id;
      publishedId = updateId;
      if (visibility === 'live' && w.publish.batchId) {
        const n = draft.notification;
        const batch = w.publish.batchId;
        // Keep successful events atomic with publication, including when the process dies before COMMIT.
        // A missing migration or notification-only constraint failure must leave the post publishable.
        await db.query('savepoint notification_event');
        try {
          await db.query('select pg_advisory_xact_lock_shared(hashtextextended($1, 0))', [batch]);
          await db.query(`insert into atlas.notification_events
            (batch_id, update_id, development_id, importance, audience, headline, body)
            select b.id, $2, coalesce(nullif(i.signal_id, ''), i.id::text), $4, $5, $6, $7
            from atlas.notification_batches b cross join atlas.entity_items i
            where b.id = $1 and i.id = $3 and i.occurred_at between now() - interval '24 hours' and now()
              and not exists (select from atlas.notification_completions c where c.batch_id = b.id)`,
          [batch, updateId, w.newestItemId, n?.importance, n?.audience, n?.headline, n?.body]);
        } catch {
          await db.query('rollback to savepoint notification_event');
          console.warn(JSON.stringify({ event: 'notification_event_unavailable', batchId: batch }));
        }
        await db.query('release savepoint notification_event');
      }
      for (const a of requested) {
        const identity = eligible.find(i => i.assetKey === a.assetKey);
        if (!identity) continue;
        const instrument = a.assetKey === 'solana' ? solUpdateInstrument(draft.title, draft.body) : identity.instrumentId;
        const saved = await db.query(`insert into atlas.latest_update_assets
          (latest_update_id,ordinal,asset_key,instrument_id,price_window_hours,price_window_ends_at,
           action_kinds,context_kind,display_name,display_symbol)
          select $1,$2,$3,$4,
            case when supported then $5::int when $4::text is not null then 24 end,
            case when supported then $6::timestamptz
              when $4::text is not null then date_trunc('hour', u.published_at, 'UTC') end,
            $7::text[], case when supported then 'evidence' when $4::text is not null then 'market' end,$9,$10
          from atlas.latest_updates u
          cross join lateral (select $4::text is not null and $5::int between 1 and 168
            and $6::timestamptz <= u.published_at and isfinite($6::timestamptz)
            and $6::timestamptz = date_trunc('hour', $6::timestamptz, 'UTC') as supported) evidence
          where u.id=$1 and exists (
            select 1 from atlas.entity_assets e join atlas.entities subject on subject.id=e.entity_id and subject.status='active'
            where e.asset_key=$3 and (e.entity_id=u.entity_id or exists (
              select 1 from atlas.entity_items i join atlas.entity_items sibling on sibling.signal_id=i.signal_id
              where i.id=$8 and i.main_entity_id=u.entity_id and sibling.main_entity_id=e.entity_id
                and sibling.status='active' and sibling.merged_into_id is null)))`,
          [updateId,savedKeys.length+1,a.assetKey,instrument,a.priceWindowHours,a.priceWindowEndsAt,
            eligibleActionKinds(a.assetKey),a.sourceItemId,identity.name,identity.symbol]);
        if (saved.rowCount) savedKeys.push(a.assetKey);
      }
      for (const itemId of new Set(itemIds)) {
        await db.query('insert into atlas.latest_update_items (latest_update_id, entity_item_id) values ($1, $2)', [updateId, itemId]);
      }
    }
    await db.query('commit');
    if (publishedId && w.publish) {
      const candidates = diagnosticKeys(w.publish.candidateKeys);
      const secondaryKeys = diagnosticKeys(w.publish.secondaryKeys, 100);
      const inputs = new Set([...candidates, ...secondaryKeys]);
      const requestedKeys = diagnosticKeys(w.publish.draft.assets?.map(a => a.assetKey).filter(key => inputs.has(key)));
      console.info(JSON.stringify({
        event: 'latest_assets_published', updateId: publishedId, entityId: w.entityId,
        status: savedKeys.length ? 'attached' : status, input, candidates, secondaryKeys, requestedKeys,
        approved: diagnosticKeys(requested.map(a => a.assetKey)), savedKeys: diagnosticKeys(savedKeys),
        editorShortlistObservedAt: w.publish.editorShortlistObservedAt ?? null,
        publicationShortlist, publicationShortlistObservedAt,
        eligibleAtPublication: publicationShortlist === 'validated'
          ? [...inputs].filter(key => eligible.some(identity => identity.assetKey === key)) : null,
      }));
    }
    return { outcome: 'written', decision, attempt };
  } catch (e) {
    await db.query('rollback').catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

export function createPgStore(pool: pg.Pool, shortlist = readShortlist): Store {
  return {
    async openBatch(id, budgetMs) {
      // Recover even on an otherwise empty pass. Skip batches with in-flight event transactions.
      await pool.query(`with abandoned as materialized (
          select b.id from atlas.notification_batches b
          where b.recover_after <= now()
            and not exists (select from atlas.notification_completions c where c.batch_id = b.id)
        )
        insert into atlas.notification_completions(batch_id)
        select id from abandoned where pg_try_advisory_xact_lock(hashtextextended(id::text, 0))
        on conflict do nothing`);
      await pool.query(`insert into atlas.notification_batches(id, recover_after)
        values ($1, now() + $2::double precision * interval '1 millisecond')`, [id, budgetMs]);
    },
    async completeBatch(id) {
      await pool.query('insert into atlas.notification_completions(batch_id) values ($1) on conflict do nothing', [id]);
    },
    async listCandidates({ now, windowHours, limit }) {
      const r = await pool.query<{ entity_id: string; slug: string; newest_item_id: string; occurred_at: Date; errors: number }>(CANDIDATES_SQL, [now, windowHours, limit]);
      return r.rows.map((x) => ({ entityId: x.entity_id, slug: x.slug, newestItemId: x.newest_item_id, newestOccurredAt: x.occurred_at.toISOString(), errorCount: x.errors }));
    },
    loadBundle: (candidate, opts) => loadBundle(pool, candidate, opts, shortlist),
    record: (w) => record(pool, w, shortlist),
  };
}
