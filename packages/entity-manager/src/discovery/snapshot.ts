import type pg from 'pg';
import type { DiscoveryObservation } from '@myboon/shared/stories';
import type { Snapshot } from '../market-evidence/capture.js';

export interface DiscoveryRow {
  id: string;
  main_entity_id: string;
  entity_name: string;
  entity_slug: string;
  entity_status: string;
  status: string;
  merged_into_id: string | null;
  story_legacy: boolean;
  story_automated: boolean | null;
  story_override: boolean | null;
  story_revision: string;
  signal_id: string | null;
  origin_signal_ids?: string[];
  title: string;
  summary: string | null;
  occurred_at: string | null;
  created_at: string;
}

/** Replays must supply the rows and review state frozen together at cutoff. */
export interface DiscoverySnapshot {
  cutoff: string;
  reviewed: boolean;
  rows: readonly DiscoveryRow[];
  observations?: readonly DiscoveryObservation[];
}

// Preserve PostgreSQL's microseconds at both window edges. Canonical UTC strings sort chronologically.
export function utc(value: unknown): string | null {
  const match = typeof value === 'string' && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?Z$/.exec(value);
  if (!match) return null;
  const millis = Date.parse(match[1] + 'Z');
  if (!Number.isFinite(millis) || new Date(millis).toISOString().slice(0, 19) !== match[1]) return null;
  return match[1] + '.' + (match[2] ?? '').padEnd(6, '0') + 'Z';
}

export function daysBefore(cutoff: string, days: number) {
  return new Date(Date.parse(cutoff) - days * 86_400_000).toISOString().slice(0, 23) + cutoff.slice(23);
}

const PAGE_SIZE = 500;
const windowSql = `from atlas.entity_items i join atlas.entities e on e.id = i.main_entity_id
  where (to_jsonb(i)->>'replay_batch_id') is null and i.occurred_at >= $1::timestamptz - interval '168 hours'
    and i.occurred_at < $1::timestamptz and i.created_at < $1::timestamptz`;
const timestamp = (field: string) => `to_char(${field} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * Live snapshots always use the database's own cutoff. A caller-supplied historical
 * cutoff here would silently apply today's overrides and revisions to old evidence.
 * Release the connection before making any Jev calls.
 */
export async function readDiscoverySnapshot(pool: pg.Pool): Promise<DiscoverySnapshot> {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('begin isolation level repeatable read read only');
    const snapshot = await readSnapshotRows(client);
    await client.query('commit');
    return snapshot;
  } catch (error) {
    try { await client.query('rollback'); } catch { discard = true; }
    throw error;
  } finally {
    client.release(discard);
  }
}

/** Caller owns the repeatable-read transaction. */
export async function readSnapshotRows(client: pg.PoolClient): Promise<DiscoverySnapshot> {
  const { rows: state } = await client.query(`select reviewed, ${timestamp('statement_timestamp()')} as cutoff
    from atlas.story_switch`);
  const cutoff = utc(state[0]?.cutoff);
  if (!cutoff || state.length !== 1 || typeof state[0].reviewed !== 'boolean') {
    throw new Error('Discovery snapshot unavailable');
  }

  const count = await client.query(`select count(*)::int as total ${windowSql}`, [cutoff]);
  const total = count.rows[0]?.total;
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('Invalid discovery snapshot size');
  const rows: DiscoveryRow[] = [];
  while (rows.length < total) {
    const page = await client.query<DiscoveryRow>(`
      select i.id, i.main_entity_id, e.name as entity_name, e.slug as entity_slug, e.status as entity_status,
        i.status, i.merged_into_id, i.story_legacy, i.story_automated, i.story_override, i.story_revision::text,
        i.signal_id, array(select s.signal_id from atlas.item_signals s
          where s.item_id = i.id and s.role = 'origin' and s.created_at < $1::timestamptz
          order by s.signal_id) as origin_signal_ids,
        i.title, i.summary, ${timestamp('i.occurred_at')} as occurred_at,
        ${timestamp('i.created_at')} as created_at
      ${windowSql} and ($2::uuid is null or i.id > $2) order by i.id limit $3`,
      [cutoff, rows.at(-1)?.id ?? null, PAGE_SIZE]);
    if (page.rows.length !== Math.min(PAGE_SIZE, total - rows.length)) {
      throw new Error('Incomplete discovery snapshot page');
    }
    for (const row of page.rows) {
      if (rows.length && row.id <= rows[rows.length - 1].id) throw new Error('Invalid discovery snapshot order');
      rows.push(row);
    }
  }
  // Only the verified primary is an observation about this item. Never
  // substitute a related asset, a later correction or an on-demand quote.
  const observations: DiscoveryObservation[] = [];
  const { rows: markets } = await client.query<{ item_id: string; entity_id: string; asset_id: string;
    revision: string; snapshot: Snapshot }>(`
    select distinct on (i.id) i.id as item_id, e.id as entity_id, m.asset_id, m.revision::text, m.snapshot
    from atlas.item_market_evidence m
    join atlas.entity_items i on i.id=m.item_id and i.story_revision=m.revision
    join atlas.entities e on e.id=i.main_entity_id and m.asset_id::text=to_jsonb(e)->>'primary_asset_id'
    where (to_jsonb(i)->>'replay_batch_id') is null and m.cutoff <= $1 and m.recorded_at <= $1 and m.policy='item-market-v1'
      and i.occurred_at >= $1::timestamptz - interval '168 hours'
      and i.occurred_at < $1 and i.created_at < $1
    order by i.id, m.cutoff desc, m.recorded_at desc, m.instrument`, [cutoff]);
  for (const { item_id, entity_id, asset_id, revision, snapshot: market } of markets) {
    const end = market.end;
    if (market.version !== 1 || market.itemId !== item_id || market.entityId !== entity_id ||
        market.revision !== revision || market.assetId !== asset_id || market.instrument?.assetId !== asset_id ||
        !market.instrument.instrumentId || !['spot','perp'].includes(market.instrument.market) ||
        market.instrument.currency !== 'USD' || end?.status !== 'available' || !end.observedAt ||
        !Number.isSafeInteger(end.observedAt) || end.observedAt < 1 || end.observedAt > Date.parse(cutoff) ||
        !end.price || end.price <= 0 || !end.retrievedAt || end.retrievedAt > Date.parse(cutoff)) continue;
    observations.push({ itemId: item_id, asOf: new Date(end.observedAt).toISOString(), price: end.price,
      change24hPct: market.windows?.['24h']?.changePct?.value ?? null,
      symbol: (market.instrument.market === 'spot' ? 'coin:' : '') + market.instrument.instrumentId });
  }
  return { cutoff, reviewed: state[0].reviewed, rows, observations };
}
