/**
 * #690 the entity markets pass on a throwaway LOCAL Postgres (EM_TEST_ADMIN_URL; skipped when
 * unset). Same harness as claim-scoped.db.test.ts: createThrowawayDatabase applies every atlas
 * migration (including #683's atlas.entity_markets + entities.markets_checked_at) and the pass
 * runs on a pool connecting as entity_worker, so the #683 grants are proven on every statement.
 */
import { join } from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import pg from 'pg';

import { applySqlFile, createThrowawayDatabase, MIGRATIONS_DIR, type ThrowawayDatabase } from '../../atlas-schema/src/index.js';
import type { Jev, Llm } from './clients.js';
import { instrumentRegistry } from './config.js';
import { runEntityManager } from './entry.js';
import { captureItemMarketEvidence } from './market-evidence/capture.js';
import { spot } from './market-evidence/fixtures.js';
import { itemReactions, saveEvidence } from './market-evidence/store.js';
import {
  loadMarketCandidates, runMarketsPass, writeMarkets, type MarketsPassSummary,
  readItemMarketHistory, readItemMarkets, runItemMarketsPass, type ItemMarketsDeps,
} from './markets-worker.js';
import { resolveItemCandidateIds } from './verified-candidates.js';
import { runOnce } from './worker.js';

const ADMIN_URL = process.env.EM_TEST_ADMIN_URL?.trim() ?? '';
const LIVE = async () => new Set(['BTC', 'ETH', 'SOL', 'XRP', 'xyz:CL', 'xyz:GOLD', 'xyz:BRENTOIL']);

describe.skipIf(ADMIN_URL === '')('#690 entity markets (local Postgres)', () => {
  let db: ThrowawayDatabase;
  let admin: pg.Pool;
  let worker: pg.Pool;

  async function seedEntity(slug: string, o: { summary?: string } = {}): Promise<string> {
    const r = await admin.query<{ id: string }>(
      "insert into atlas.entities (slug, name, type, summary, status) values ($1, $1, 'organization', $2, 'active') returning id",
      [slug, o.summary ?? `A ${slug} test entity`],
    );
    return r.rows[0]!.id;
  }

  /** One active item minutesAgo old, with its own signal (entity_items.signal_id references it).
   * Signal/item ids use a file-wide counter: uuidv7 ids created in the same millisecond share
   * their first 8 characters, so a prefix-based id would collide between seeds. */
  let seq = 0;
  async function seedItem(entityId: string, minutesAgo: number, n = ++seq): Promise<void> {
    const sid = `sig-${n}`;
    await admin.query(
      `insert into atlas.signals (signal_id, schema_version, source, source_id, type, text, link)
       values ($1, 1, 'tokens_xyz', $1, 'news', 'text', 'https://ex.com/' || $1)`,
      [sid],
    );
    await admin.query(
      `insert into atlas.entity_items (item_key, title, summary, main_entity_id, occurred_at, signal_id)
       values ($1, $2, 'summary', $3, now() - make_interval(mins => $4), $5)`,
      [`it-${n}`, `Item ${n}`, entityId, minutesAgo, sid],
    );
  }

  async function setChecked(entityId: string): Promise<void> {
    await admin.query('update atlas.entities set markets_checked_at = now() where id = $1', [entityId]);
  }

  const replyFor = (bySlug: Record<string, string | Error>): Llm => async (messages) => {
    const name = (/^name: (.*)$/m.exec(messages[1]!.content)?.[1] ?? '').trim();
    const r = bySlug[name];
    if (r instanceof Error) throw r;
    return r ?? '{"markets":[]}';
  };

  async function pass(llm: Llm, o: { limit?: number; list?: () => Promise<Set<string>> } = {}): Promise<{ sum: MarketsPassSummary; log: Record<string, unknown>[] }> {
    const log: Record<string, unknown>[] = [];
    const sum = await runMarketsPass({ pool: worker, llm, limit: o.limit ?? 10, list: o.list ?? LIVE, log: (e) => log.push(e) });
    return { sum, log: log.filter((e) => e.event !== 'em_markets_pick') };
  }

  beforeAll(async () => {
    db = await createThrowawayDatabase(ADMIN_URL);
    admin = new pg.Pool({ connectionString: db.url, max: 2 });
    worker = new pg.Pool({ connectionString: db.url, max: 2, options: '-c role=entity_worker' });
  });
  afterAll(async () => {
    await worker?.end();
    await admin?.end();
    await db?.drop();
  });
  beforeEach(async () => {
    await admin.query('truncate atlas.entity_markets, atlas.entity_items, atlas.entities, atlas.signals cascade');
  });

  it('the pass runs as entity_worker, so every statement proves the #683 grants', async () => {
    expect((await worker.query<{ u: string }>('select current_user as u')).rows[0]!.u).toBe('entity_worker');
  });

  it('picks are written with ranks 1..n, set_by model, and markets_checked_at is set', async () => {
    const id = await seedEntity('oil');
    await seedItem(id, 60);
    const { sum, log } = await pass(replyFor({ oil: '{"markets":[{"symbol":"xyz:CL","reason":"US–Iran conflict moves crude"},{"symbol":"BTC","reason":"risk off"}]}' }));
    expect(sum).toMatchObject({ checked: 1, linked: 1, none: 0, retry: 0 });
    expect(log).toContainEqual({ event: 'em_markets', checked: 1, linked: 1, none: 0, retry: 0, skipped: null });
    const rows = (await worker.query<{ rank: number; symbol: string; set_by: string; pinned: boolean }>('select rank, symbol, set_by, pinned from atlas.entity_markets where entity_id = $1 order by rank', [id])).rows;
    expect(rows).toEqual([
      { rank: 1, symbol: 'xyz:CL', set_by: 'model', pinned: false },
      { rank: 2, symbol: 'BTC', set_by: 'model', pinned: false },
    ]);
    const checked = (await admin.query<{ c: string | null }>('select markets_checked_at is not null as c from atlas.entities where id = $1', [id])).rows[0];
    expect(checked.c).toBe(true);
  });

  it('zero picks is a valid none: no rows, timestamp set', async () => {
    const id = await seedEntity('boring');
    await seedItem(id, 30);
    const { sum } = await pass(replyFor({}));
    expect(sum).toMatchObject({ checked: 1, linked: 0, none: 1, retry: 0 });
    expect((await admin.query<{ n: number }>('select count(*)::int n from atlas.entity_markets where entity_id = $1', [id])).rows[0].n).toBe(0);
    expect((await admin.query<{ c: boolean }>('select markets_checked_at is not null c from atlas.entities where id = $1', [id])).rows[0].c).toBe(true);
  });

  it('every pick dropped as unknown also saves none, with the dropped symbols logged', async () => {
    const id = await seedEntity('loopy');
    await seedItem(id, 45);
    const lines: Record<string, unknown>[] = [];
    const sum = await runMarketsPass({
      pool: worker,
      llm: replyFor({ loopy: '{"markets":[{"symbol":"FOO"},{"symbol":"BAR"}]}' }),
      limit: 10,
      list: LIVE,
      log: (e) => lines.push(e),
    });
    expect(sum).toMatchObject({ checked: 1, linked: 0, none: 1, retry: 0 });
    expect(lines.find((e) => e.event === 'em_markets_pick')).toMatchObject({ entity: 'loopy', symbols: [], dropped: ['FOO', 'BAR'] });
    expect((await admin.query<{ n: number }>('select count(*)::int n from atlas.entity_markets where entity_id = $1', [id])).rows[0].n).toBe(0);
    expect((await admin.query<{ c: boolean }>('select markets_checked_at is not null c from atlas.entities where id = $1', [id])).rows[0].c).toBe(true);
  });

  it('a model failure leaves markets_checked_at null (the next run retries and succeeds)', async () => {
    const id = await seedEntity('flaky');
    await seedItem(id, 120);
    const id2 = await seedEntity('garbled');
    await seedItem(id2, 125);
    // one model error, one unparseable reply: both entities stay unchecked
    const { sum, log } = await pass(replyFor({ flaky: new Error('model timed out'), garbled: '{"markets":"BTC"}' }));
    expect(sum).toMatchObject({ checked: 2, linked: 0, none: 0, retry: 2 });
    expect(log).toContainEqual({ event: 'em_markets', checked: 2, linked: 0, none: 0, retry: 2, skipped: null });
    for (const k of [id, id2]) {
      expect((await admin.query<{ c: boolean }>('select markets_checked_at is null c from atlas.entities where id = $1', [k])).rows[0].c).toBe(true);
      expect((await admin.query<{ n: number }>('select count(*)::int n from atlas.entity_markets where entity_id = $1', [k])).rows[0].n).toBe(0);
    }
    // and the next run retries both with a working model: one link, one zero
    const { sum: again } = await pass(replyFor({ flaky: '{"markets":[{"symbol":"BTC"}]}', garbled: '{"markets":[]}' }));
    expect(again).toMatchObject({ checked: 2, linked: 1, none: 1, retry: 0 });
    expect((await admin.query<{ syms: string[] }>("select coalesce(array_agg(symbol order by rank), '{}') syms from atlas.entity_markets where entity_id = $1", [id])).rows[0].syms).toEqual(['BTC']);
  });

  it('an entity already checked is not a candidate, and writeMarkets into a checked entity skips', async () => {
    const id = await seedEntity('once');
    await seedItem(id, 240);
    const w = async (rows: { symbol: string; reason: string | null }[]) =>
      writeMarkets(worker, id, rows.map((p) => ({ ...p, setBy: 'model' as const, pinned: false })));
    expect(await w([{ symbol: 'BTC', reason: 'r' }])).toEqual({ outcome: 'written', rows: 1 });
    expect(await w([{ symbol: 'ETH', reason: 'r' }])).toEqual({ outcome: 'skip' });
    expect((await admin.query<{ syms: string[] }>('select array_agg(symbol order by rank) syms from atlas.entity_markets where entity_id = $1', [id])).rows[0].syms).toEqual(['BTC']);
    // not a candidate any more: a second pass finds nothing to check
    const { sum, log } = await pass(replyFor({}));
    expect(sum).toMatchObject({ checked: 0, linked: 0, none: 0, retry: 0 });
    expect(log).toEqual([{ event: 'em_markets', checked: 0, linked: 0, none: 0, retry: 0, skipped: null }]);
  });

  it('a pinned xyz:GOLD at rank 1 survives, the stale unpinned row is replaced, new picks take ranks 2-3', async () => {
    await seedEntity('gold');
    const eid = (await worker.query<{ id: string }>("select id from atlas.entities where slug = 'gold' and type = 'organization'")).rows[0]!.id;
    await seedItem(eid, 90);
    await admin.query("insert into atlas.entity_markets (entity_id, rank, symbol, set_by, pinned, reason) values ($1, 1, 'xyz:GOLD', 'manual', true, 'pinned by Bibhu')", [eid]);
    await admin.query("insert into atlas.entity_markets (entity_id, rank, symbol, set_by, pinned) values ($1, 2, 'SOL', 'model', false)", [eid]);
    const { sum } = await pass(replyFor({ gold: '{"markets":[{"symbol":"SOL","reason":"stale"},{"symbol":"BTC","reason":"btc"},{"symbol":"ETH","reason":"eth"},{"symbol":"XRP","reason":"cut"}]}' }));
    expect(sum).toMatchObject({ checked: 1, linked: 1 });
    const rows = (await admin.query<{ rank: number; symbol: string; set_by: string; pinned: boolean }>('select rank, symbol, set_by, pinned from atlas.entity_markets where entity_id = $1 order by rank', [eid])).rows;
    expect(rows).toEqual([
      { rank: 1, symbol: 'xyz:GOLD', set_by: 'manual', pinned: true },
      { rank: 2, symbol: 'SOL', set_by: 'model', pinned: false },
      { rank: 3, symbol: 'BTC', set_by: 'model', pinned: false },
    ]);
    expect((await admin.query<{ c: boolean }>('select markets_checked_at is not null c from atlas.entities where id = $1', [eid])).rows[0].c).toBe(true);
  });

  it('an entity whose item is older than 7 days is not a candidate', async () => {
    const id = await seedEntity('staleitem');
    await seedItem(id, 8 * 24 * 60);
    const { sum } = await pass(replyFor({}));
    expect(sum).toMatchObject({ checked: 0, linked: 0, none: 0, retry: 0 });
    expect((await admin.query<{ c: boolean }>('select markets_checked_at is null c from atlas.entities where id = $1', [id])).rows[0].c).toBe(true);
  });

  it('candidates are ordered by the newest item first and honour the limit', async () => {
    const old = await seedEntity('old-entity');
    const newer = await seedEntity('newer-entity');
    const newerStill = await seedEntity('newest-entity');
    await seedItem(old, 20 * 60);
    await seedItem(newer, 300);
    await seedItem(newerStill, 10);
    expect((await loadMarketCandidates(worker, 10)).map((c) => c.slug)).toEqual(['newest-entity', 'newer-entity', 'old-entity']);
    expect((await loadMarketCandidates(worker, 1)).map((c) => c.slug)).toEqual(['newest-entity']);
  });

  it('the retired-symbol guard: only live symbols from the injected list are kept, case-sensitively', async () => {
    const id = await seedEntity('casing');
    await seedItem(id, 70);
    const { sum } = await pass(replyFor({ casing: '{"markets":[{"symbol":"xyz:cl"},{"symbol":"BTC"}]}' }));
    expect(sum).toMatchObject({ checked: 1, linked: 1 });
    expect((await admin.query<{ syms: string[] }>('select array_agg(symbol order by rank) syms from atlas.entity_markets where entity_id = $1', [id])).rows[0].syms).toEqual(['BTC']);
  });

  it('hyperliquid down skips the whole pass, writes nothing, logs it', async () => {
    const id = await seedEntity('downstream');
    await seedItem(id, 15);
    const failing = () => Promise.reject(new Error('hyperliquid down'));
    const sum: MarketsPassSummary = await runMarketsPass({ pool: worker, llm: replyFor({}), limit: 10, list: failing, log: () => {} });
    expect(sum).toEqual({ checked: 0, linked: 0, none: 0, retry: 0 });
    expect((await admin.query<{ c: boolean }>('select markets_checked_at is null c from atlas.entities where id = $1', [id])).rows[0].c).toBe(true);
  });
});

describe.skipIf(ADMIN_URL === '')('#1691 item assets (local Postgres)', () => {
  const migration = '20261230020000_atlas_item_assets.sql';
  let db: ThrowawayDatabase;
  let admin: pg.Pool;
  let worker: pg.Pool;
  let entityId: string;
  const [primary, a, b, c] = [1, 2, 3, 4].map(n => `abcdef00-0000-4000-8000-00000000000${n}`);
  const hour = 3_600_000;
  const anchor = Date.now() - 4 * hour;
  const at = (hours: number, offset = 0) => new Date(anchor + hours * hour + offset).toISOString();
  const clock = () => new Date(Date.now() + 1000);
  const read = (cutoff: string | Date = clock()) => readItemMarkets(worker, entityId, cutoff);
  const ids = async (cutoff?: string) => (await read(cutoff))?.secondary.map(row => row.assetId);
  const run = (candidates: string[], jev: Jev, deps: Partial<ItemMarketsDeps> = {}) =>
    runItemMarketsPass({ pool: worker, limit: 10, candidates: () => candidates, jev, clock, log: () => {}, ...deps });
  const choose = (choice: string): Jev => async (_, __, choices) =>
    ({ choice: choices.includes('keep') ? 'keep' : choice, probabilities: {} });

  beforeAll(async () => {
    db = await createThrowawayDatabase(ADMIN_URL, { before: migration });
    admin = new pg.Pool({ connectionString: db.url, max: 2 });
    worker = new pg.Pool({ connectionString: db.url, max: 2, options: '-c role=entity_worker' });
    // Local stand-in only, before applying the real migration and its registry FK.
    await admin.query(`
      create table atlas.assets (id uuid primary key, name text, symbol text, type text);
      alter table atlas.entities add column primary_asset_id uuid references atlas.assets(id)`);
    await applySqlFile(db.url, join(MIGRATIONS_DIR, migration));
    await applySqlFile(db.url, join(MIGRATIONS_DIR, '20261230030000_atlas_item_market_evidence.sql'));
    await admin.query(`insert into atlas.assets values ($1,'Issuer','ABC','equity'),
      ($2,'Amber Protocol','ABC','spot'),($3,'ABC wrapped','xABC','spot'),($4,'ABC perp','ABC','perpetual')`,
    [primary, a, b, c]);
  });

  afterAll(async () => {
    await worker?.end();
    await admin?.end();
    await db?.drop();
  });

  beforeEach(async () => {
    await admin.query('truncate atlas.entities,atlas.signals cascade');
    entityId = (await admin.query(`insert into atlas.entities (slug,name,type,primary_asset_id,markets_checked_at)
      values ('issuer','Issuer','organization',$1,now()) returning id`, [primary])).rows[0].id;
  });

  let seq = 0;
  const bind = () => admin.query(`insert into atlas.entities (slug,name,type,primary_asset_id)
    values ('amber-protocol','Amber Protocol','asset',$1)`, [a]);

  async function seedSignal(eventAt: string | null, text = 'A licensing agreement', rawIds: Record<string, string> = {}) {
    const sid = `story-${++seq}`;
    const handoff = {
      schema_version: 1, analyst_version: 'analyst-567-v1', signal_id: sid, decision: 'keep', reason: 'kept',
      signal: {
        signal_id: sid, schema_version: 1, source: 'tokens_xyz', source_id: sid, type: 'news', priority: 0,
        occurred_at: eventAt, fetched_at: eventAt ?? at(0), text, numbers: {},
        link: `https://example.test/${sid}`, raw_ids: rawIds, unusual_score: null, excerpt: null, raw_hash: null, created_at: eventAt ?? at(0),
      },
      entity: { slug: 'issuer', type: 'organization', angle: 'new_story', note: 'n' },
    };
    await admin.query(`insert into atlas.signals(signal_id,schema_version,source,source_id,type,text,occurred_at,raw_ids)
      values ($1,1,'tokens_xyz',$1,'news',$2,$3,$4)`, [sid, text, eventAt, rawIds]);
    await admin.query(`insert into atlas.decisions(schema_version,signal_id,analyst_version,decision,reason,targets,handoff,em_status)
      values (1,$1,'a','keep','test','[]',$2,'pending')`, [sid, handoff]);
    return sid;
  }

  /** Real claim, story insert, origin and finish. Only the model reply is synthetic. */
  async function story(eventAt: string | null, readerValue = true, text?: string, rawIds?: Record<string, string>) {
    const sid = await seedSignal(eventAt, text, rawIds);
    const result = await runOnce({
      pool: worker, worker: 'test', limit: 1, approvals: [], log: () => {},
      llm: async () => JSON.stringify({ decision: 'story', title: sid, summary: 'Issuer signed a license ' + sid,
        readerValue, readerReason: 'fixture' }),
    });
    expect(result.story).toBe(1);
    return (await admin.query('select id from atlas.entity_items where signal_id=$1', [sid])).rows[0].id as string;
  }

  it.each(['override', 'canonical name', 'Scout ID', 'Scout ID without #1692'])(
    'resolves a committed story via %s in the live entrypoint without repeat quotes', async mode => {
      const evidence = mode !== 'Scout ID without #1692';
      if (mode !== 'override') await bind();
      const signalId = await seedSignal(at(0), mode === 'canonical name' ? 'Issuer licenses Amber Protocol.' : undefined,
        mode.startsWith('Scout ID') ? { coingecko: 'other,' + spot.instrumentId } : undefined);
      const baseline = anchor - 60_000;
      const observed = Date.now() - 10_000;
      vi.stubEnv('ENTITY_MANAGER_ASSETS_ENABLED', 'false');
      vi.stubEnv('ENTITY_MANAGER_ITEM_ASSETS_ENABLED', 'true');
      vi.stubEnv('ENTITY_MANAGER_MARKET_EVIDENCE', String(evidence));
      vi.stubEnv('ENTITY_MANAGER_VERIFIED_INSTRUMENTS', JSON.stringify([{ ...spot, assetId: a }]));
      vi.stubEnv('ENTITY_MANAGER_ASSET_CANDIDATES', mode === 'override'
        ? JSON.stringify([{ entityId, signalId, assetIds: [a] }]) : undefined);
      vi.stubEnv('COINGECKO_PRO_API_KEY', undefined);
      vi.spyOn(console, 'log').mockImplementation(() => {});
      const quotes = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        Response.json({ prices: [[baseline, 100], [observed, 112.5]] }));
      try {
        await runEntityManager({ limit: 1, scope: undefined }, 'test', '', {
          pool: new pg.Pool({ connectionString: db.url, max: 2, options: '-c role=entity_worker' }),
          markets: { enabled: false, limit: 1 },
          llm: async () => JSON.stringify({ decision: 'story', title: 'License', summary: 'Issuer signed a license',
            readerValue: true, readerReason: 'Material agreement' }),
          jev: async (_, __, choices) => ({
            choice: choices.includes('story') ? 'story' : evidence ? 'reaction' : 'commercial', probabilities: {},
          }),
        });
        expect(quotes).toHaveBeenCalledTimes(evidence ? 1 : 0);
        expect((await admin.query('select em_status from atlas.decisions where signal_id=$1', [signalId])).rows)
          .toEqual([{ em_status: 'story' }]);
        expect((await read())?.secondary).toMatchObject([evidence ? {
          assetId: a, category: 'reaction', marketReference: `cg:${spot.instrumentId}:${observed}`,
          reason: expect.stringContaining(`12.5% between ${new Date(baseline).toISOString()}`),
        } : { assetId: a, category: 'commercial', marketReference: null }]);
      } finally {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
      }
    },
  );

  it('completes without Jev guesses for ticker, prefix, wrapped and similar names', async () => {
    await bind();
    await story(at(0), true, 'ABC, $ABC, xAmber Protocol, xyz:Amber Protocol, Amber Protocol Labs, Amber Protocol Labs-X.');
    await story(at(1), true, 'Issuer licenses wrapped (Amber Protocol).');
    await story(at(2), true, 'Issuer lists Amber Protocol-PERP.');
    const jev = vi.fn(choose('commercial'));
    vi.stubEnv('ENTITY_MANAGER_ASSET_CANDIDATES', undefined);
    try {
      expect(await run([], jev, { candidates: undefined })).toMatchObject({ completed: 3, retry: 0 });
      expect(jev).not.toHaveBeenCalled();
      expect(await ids()).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('rejects suffixes and fragments of longer instrument names on the same registry', async () => {
    await bind();
    await admin.query(`with extra as (
      insert into atlas.assets (id,name,symbol,type)
        select atlas.uuidv7(),label,symbol,'spot' from (values
          ('Cash','CSH'), ('Bitcoin Cash','BCH'), ('iShares Amber Protocol','IAP'),
          ('Amber Protocol, Inc','API'), ('Amber Protocol labs','APL')) t(label,symbol)
        returning id,name,symbol
    ) insert into atlas.entities(slug,name,type,primary_asset_id) select lower(symbol),name,'asset',id from extra`);
    for (const text of ['Issuer lists xBitcoin Cash.', 'Issuer licensed technology from iShares Amber Protocol.',
      'Issuer licenses Amber Protocol, Inc.', 'Issuer licenses Amber Protocol labs.', 'Issuer lists xyz:Bitcoin Cash.',
      'Issuer licenses Amber Protocol.']) {
      const itemId = await story(at(0), true, text);
      const signalId = (await admin.query('select signal_id from atlas.entity_items where id=$1', [itemId])).rows[0].signal_id;
      const result = await resolveItemCandidateIds(worker, { entityId, itemId, revision: '1', signalId },
        { candidateMappings: '[]' });
      expect(result, text).toEqual(text === 'Issuer licenses Amber Protocol.' ? [a] : []);
    }
  });

  it('requires an active unique primary binding on the exact public origin and rejects an ambiguous alias', async () => {
    const itemId = await story(at(0), true, 'Issuer licenses Amber Protocol.');
    const signalId = (await admin.query('select signal_id from atlas.entity_items where id=$1', [itemId])).rows[0].signal_id;
    const item = { entityId, itemId, revision: '1', signalId };
    const resolve = (origin = item) => resolveItemCandidateIds(worker, origin, { candidateMappings: '[]' });
    expect(await resolve()).toEqual([]);
    await bind();
    expect(await resolve()).toEqual([a]);
    expect(await resolve({ ...item, revision: '2' })).toEqual([]);
    expect(await resolve({ ...item, signalId: 'wrong' })).toEqual([]);
    await admin.query(`insert into atlas.entity_aliases(entity_id,type,alias)
      values ($1,'organization','AMBER-PROTOCOL')`, [entityId]);
    expect(await resolve()).toEqual([]);
    await admin.query('delete from atlas.entity_aliases where entity_id=$1', [entityId]);
    await admin.query("update atlas.entities set status='retired' where primary_asset_id=$1", [a]);
    expect(await resolve()).toEqual([]);
  });

  it('never substitutes a name for an unknown, unverified or ambiguous Scout ID', async () => {
    await bind();
    const itemId = await story(at(0), true, 'Issuer licenses Amber Protocol.', { coingecko: spot.instrumentId });
    const signalId = (await admin.query('select signal_id from atlas.entity_items where id=$1', [itemId])).rows[0].signal_id;
    const item = { entityId, itemId, revision: '1', signalId };
    const unique = { ...spot, assetId: a };
    for (const raw of [[], [{ ...unique, instrumentId: 'other' }], [{ ...unique, verified: false }],
      [unique, { ...unique, assetId: b }], [unique, { ...unique, instrumentId: 'other' }],
      [unique, { ...unique, assetId: a.toUpperCase(), instrumentId: 'token-two' }]]) {
      const registry = instrumentRegistry({ ENTITY_MANAGER_VERIFIED_INSTRUMENTS: JSON.stringify(raw) });
      expect(await resolveItemCandidateIds(worker, item, { registry, candidateMappings: '[]' })).toEqual([]);
    }
    expect(await resolveItemCandidateIds(worker, item, { registry: [unique], candidateMappings: '[]' })).toEqual([a]);
    expect(await resolveItemCandidateIds(worker, item, { registry: [unique], candidateMappings: JSON.stringify([
      { entityId, signalId, assetIds: [] },
    ]) })).toEqual([]);
  });

  it('keeps pins, primary and history, rotates ties and expires each category exactly without another write', async () => {
    await admin.query(`insert into atlas.entity_markets(entity_id,symbol,rank,set_by,pinned)
      values ($1,'XYZ',1,'manual',true)`, [entityId]);
    await admin.query(`insert into atlas.entity_assets(entity_id,asset_key,rank,set_by,pinned,reason)
      values ($1,'issuer',1,'manual',true,'reviewed')`, [entityId]);
    const legacy = async () => (await admin.query(`select e.primary_asset_id,e.markets_checked_at,e.assets_revision,m.*,a.*
      from atlas.entities e join atlas.entity_markets m on m.entity_id=e.id
      join atlas.entity_assets a on a.entity_id=e.id where e.id=$1`, [entityId])).rows;
    const before = await legacy();
    const direct = await story(at(0));
    expect(await run([primary, b, a], async state => {
      const { candidate } = state as { candidate: { id: string } };
      expect(candidate.id).not.toBe(primary);
      return { choice: candidate.id === a ? 'technical' : 'commercial', probabilities: {} };
    })).toMatchObject({ completed: 1, retry: 0 });
    expect(await ids()).toEqual([a, b]);
    const reaction = await story(at(-1));
    const observed = {
      itemId: reaction, revision: '1', assetId: c, reference: 'snapshot:4', baselineAt: at(-1), observedAt: at(0), changePercent: 5,
    };
    expect(await run([c], choose('reaction'), { observations: async input => {
      expect(input).toMatchObject({ itemId: reaction, revision: '1', candidateIds: [c], primaryAssetId: primary });
      return [observed];
    } })).toMatchObject({ completed: 1 });
    expect(await read()).toMatchObject({ primaryAssetId: primary, secondary: [
      { itemId: reaction, assetId: c, category: 'reaction', marketReference: 'snapshot:4' },
      { itemId: direct, assetId: a, category: 'technical', marketReference: null },
    ] });
    expect(await ids(at(48, -1))).toEqual([c, a]);
    expect(await ids(at(48))).toEqual([a, b]);
    expect(await ids(at(72, -1))).toEqual([a, b]);
    expect(await ids(at(72))).toEqual([b]);
    expect(await ids(at(168, -1))).toEqual([b]);
    expect(await ids(at(168))).toEqual([]);
    expect(await ids(at(1))).toEqual([]); // event happened, recording not available yet
    expect(await readItemMarketHistory(worker, entityId, direct, at(1))).toEqual([]);
    expect(await readItemMarketHistory(worker, entityId, direct, at(168))).toMatchObject([
      { assetId: a, category: 'technical' }, { assetId: b, category: 'commercial' },
    ]);
    expect(await ids()).toEqual([c, a]);
    expect(await legacy()).toEqual(before);
    expect((await admin.query('select * from atlas.item_asset_evidence')).rowCount).toBe(3);
  });

  it('missing primary leaves two slots, keeps displaced evidence and converges on concurrent deliveries', async () => {
    await admin.query('update atlas.entities set primary_asset_id=null where id=$1', [entityId]);
    await story(at(0));
    let release!: () => void;
    const bothWorkers = new Promise<void>(resolve => { release = resolve; });
    let count = 0;
    const jev: Jev = async () => {
      if (++count === 2) release();
      await bothWorkers;
      return { choice: 'commercial', probabilities: {} };
    };
    const result = await Promise.all([run([c, a, b], jev), run([b, c, a], jev)]);
    expect(result.map(r => r.completed).sort()).toEqual([0, 1]);
    expect(result.map(r => r.skipped).sort()).toEqual([0, 1]);
    expect(await run([c], choose('technical'))).toEqual({ completed: 0, retry: 0, skipped: 0 });
    expect((await read())?.primaryAssetId).toBeNull();
    expect(await ids()).toEqual([a, b]);
    expect((await admin.query('select * from atlas.item_asset_evidence')).rowCount).toBe(3);
    expect((await admin.query('select * from atlas.item_asset_runs')).rowCount).toBe(1);
  });

  it('keeps the newer independent evidence after a late contradiction of an older source, in either delivery order', async () => {
    const newest = await story(at(2));
    await run([a], choose('technical'));
    const older = await story(at(0));
    await run([a], choose('commercial'));
    const other = await story(at(0));
    await run([b], choose('commercial'));
    const previous = (await admin.query("select to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') as cutoff")).rows[0].cutoff;
    expect(await ids()).toEqual([a, b]);
    const correction = await story(at(1));
    const focused: string[] = [];
    const result = await run([], async state => {
      const { evidence } = state as { evidence: { itemId: string } };
      focused.push(evidence.itemId);
      return { choice: evidence.itemId === older ? 'invalidate' : 'keep', probabilities: {} };
    });
    expect(result.completed).toBe(1);
    expect(focused).toEqual([older, other]); // never offer newer support as an invalidation target
    expect((await read())?.secondary[0].itemId).toBe(newest);
    expect(await ids(at(75))).toEqual([b]); // without contradiction, older commercial support would return
    const history = await admin.query(`select x.item_id as correction,v.item_id as support,x.reason
      from atlas.item_asset_reviews x join atlas.item_asset_evidence v on v.id=x.evidence_id where x.decision='invalidate'`);
    expect(history.rows).toEqual([{ correction, support: older, reason: expect.stringContaining('Issuer signed') }]);
    expect(await readItemMarketHistory(worker, entityId, older, previous)).toMatchObject([{ invalidations: [] }]);
    expect(await readItemMarketHistory(worker, entityId, older, clock())).toMatchObject([
      { assetId: a, invalidations: [{ itemId: correction, revision: '1' }] },
    ]);
    await admin.query("select atlas.review_story($1,1,'override',false,'withdraw correction')", [correction]);
    expect(await ids(at(75))).toEqual([a, b]);
  });

  it('leaves evidence untouched on model/provider errors, bad answers, an unrelated story and a successful empty retry', async () => {
    await story(at(0));
    await run([a], choose('technical'));
    const existing = await read();
    const next = await story(at(1));
    const logs: Record<string, unknown>[] = [];
    const log = (event: Record<string, unknown>) => logs.push(event);
    const fail = async (): Promise<never> => { throw new Error('provider-secret and source text'); };
    for (const [diagnostic, attempt] of [
      ['provider', () => run([b], choose('technical'), { log, observations: fail })],
      ['model', () => run([b], fail, { log })],
      ['invalid_choice', () => run([b], choose('reaction'), { log })],
    ] as const) {
      expect(await attempt()).toMatchObject({ retry: 1 });
      expect(logs.at(-1)).toMatchObject({ itemId: next, diagnostic });
      expect(await read()).toEqual(existing);
      expect((await admin.query('select status,diagnostic from atlas.item_asset_runs where item_id=$1', [next])).rows)
        .toEqual([{ status: 'retry', diagnostic }]);
    }
    expect(JSON.stringify(logs)).not.toContain('provider-secret');
    expect(await run([b], choose('none'))).toEqual({ completed: 1, retry: 0, skipped: 0 });
    expect((await admin.query('select status,diagnostic from atlas.item_asset_runs where item_id=$1', [next])).rows)
      .toEqual([{ status: 'completed', diagnostic: null }]);
    expect(await read()).toEqual(existing);
    expect(await ids(at(72))).toEqual([]);
    await story(at(-200));
    await run([c], choose('commercial'));
    expect(await read()).toEqual(existing);
    expect((await admin.query('select * from atlas.item_asset_evidence')).rowCount).toBe(1);
  });

  it.each(['provider_failed', 'timeout', 'no_mapping'] as const)(
    'distinguishes original %s from an empty decision even if a later snapshot succeeds', async reason => {
      await story(at(0));
      await run([a], choose('technical'));
      const existing = await read();
      const itemId = await story(at(1));
      const eventAt = Date.parse(at(1));
      const registry = [{ ...spot, assetId: b }];
      const capture = async (cutoff: number, original: boolean) => {
        const adapter = async () => {
          if (original && reason === 'provider_failed') throw new Error('provider-secret');
          if (original && reason === 'timeout') return new Promise<never>(() => {});
          return [
            { at: eventAt, price: 100, retrievedAt: cutoff, reference: 'baseline' },
            { at: cutoff, price: 125, retrievedAt: cutoff, reference: 'later' },
          ];
        };
        const snapshots = await captureItemMarketEvidence({
          item: { entityId, itemId, revision: '1', eventAt, ingestedAt: eventAt, cutoff, predecessorAt: null },
          assetIds: [b], registry: original && reason === 'no_mapping' ? [] : registry,
          clock: () => cutoff, timeoutMs: 5, adapters: { coingecko: adapter, hyperliquid: adapter },
        });
        await saveEvidence(worker, snapshots);
        return snapshots[0].reaction;
      };
      expect(await capture(Date.parse(at(2)), true)).toMatchObject({ reason, value: null });
      expect(await capture(Date.parse(at(3)), false)).toMatchObject({ reason: null, value: 25 });
      const logs: Record<string, unknown>[] = [];
      const jev = vi.fn(choose('none'));
      const process = () => run([b], jev, {
        observations: input => itemReactions(worker, input), log: entry => logs.push(entry),
      });
      if (reason === 'no_mapping') {
        expect(await process()).toMatchObject({ completed: 1, retry: 0 });
        expect(jev.mock.calls[0][2]).not.toContain('reaction');
      } else {
        expect(await process()).toMatchObject({ completed: 0, retry: 1 });
        expect(await process()).toMatchObject({ completed: 0, retry: 1 });
        expect(jev).not.toHaveBeenCalled();
        expect(logs.at(-1)).toMatchObject({ itemId, diagnostic: 'provider' });
        expect(JSON.stringify(logs)).not.toContain('provider-secret');
        expect((await admin.query('select status,diagnostic from atlas.item_asset_runs where item_id=$1', [itemId])).rows)
          .toEqual([{ status: 'retry', diagnostic: 'provider' }]);
      }
      expect(await read()).toEqual(existing);
    },
  );

  it('retries malformed configuration and accepts a subsequent explicit empty decision', async () => {
    const itemId = await story(at(0));
    vi.stubEnv('ENTITY_MANAGER_ASSET_CANDIDATES', 'malformed');
    try {
      const pending = await run([], choose('none'), { candidates: undefined });
      expect(pending).toMatchObject({ retry: 1, completed: 0 });
    } finally {
      vi.unstubAllEnvs();
    }
    expect((await admin.query('select status,diagnostic from atlas.item_asset_runs where item_id=$1', [itemId])).rows)
      .toEqual([{ status: 'retry', diagnostic: 'configuration' }]);
    expect(await run(['00000000-0000-4000-8000-000000000099'], choose('commercial'))).toMatchObject({ retry: 1 });
    expect(await run([], choose('none'))).toMatchObject({ completed: 1, retry: 0 });
    expect(await run([a], choose('commercial'))).toMatchObject({ completed: 0 });
    expect(await ids()).toEqual([]);
  });

  it('freezes the observation cutoff on first claim and never renews from a later quote after a model timeout', async () => {
    const itemId = await story(at(0));
    const cutoffs: string[] = [];
    const original = {
      itemId, revision: '1', assetId: a, reference: 'original', baselineAt: at(0, -1000), observedAt: at(1), changePercent: 2,
    };
    const observations = (measurement: typeof original): ItemMarketsDeps['observations'] => async input => {
      cutoffs.push(input.cutoff);
      return [measurement];
    };
    expect(await run([a], async () => { throw new Error('timeout'); }, { observations: observations(original) }))
      .toMatchObject({ retry: 1 });
    const later = (await admin.query("select to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') as stamp")).rows[0].stamp;
    expect(later > cutoffs[0]).toBe(true);
    expect(await run([a], choose('reaction'), {
      observations: observations({ ...original, observedAt: later, reference: 'correction' }),
    })).toMatchObject({ retry: 1 });
    expect(await ids()).toEqual([]);
    expect(await run([a], choose('reaction'), { observations: observations(original) })).toMatchObject({ completed: 1 });
    expect(new Set(cutoffs).size).toBe(1);
    expect((await read())?.secondary[0]).toMatchObject({
      marketReference: 'original', reason: expect.stringContaining(original.baselineAt),
    });
    expect(await ids(at(49))).toEqual([]);
  });

  it('rechecks an already processed correction when earlier support arrives later, without re-picking or renewing', async () => {
    const correction = await story(at(1));
    expect(await run([], choose('none'))).toMatchObject({ completed: 1 });
    const support = await story(at(0));
    let picks = 0;
    const decisions: Jev = async (_, __, choices) => {
      if (choices.includes('keep')) throw new Error('review timeout');
      picks++;
      return { choice: 'commercial', probabilities: {} };
    };
    expect(await run([a], decisions)).toMatchObject({ completed: 1, retry: 1 });
    const focused: string[][] = [];
    const review = await run([], async (state, __, choices) => {
      const { item, evidence } = state as { item: { itemId: string }; evidence: { itemId: string } };
      focused.push([item.itemId, evidence.itemId, ...choices]);
      return { choice: 'invalidate', probabilities: {} };
    });
    expect(review).toEqual({ completed: 1, skipped: 0, retry: 0 });
    expect(focused).toEqual([[correction, support, 'keep', 'invalidate']]);
    expect(await ids()).toEqual([]);
    expect(await readItemMarketHistory(worker, entityId, support, clock())).toMatchObject([
      { assetId: a, invalidations: [{ itemId: correction }] },
    ]);
    expect(await run([a], decisions)).toEqual({ completed: 0, skipped: 0, retry: 0 });
    expect(picks).toBe(1);
  });

  it('rechecks visibility while Jev is running and again at display, including merged, withdrawn and moved sources', async () => {
    const original = await story(at(0));
    await run([a], choose('technical'));
    const pending = await story(at(1));
    const result = await run([b], async (_, __, choices) => {
      if (choices.includes('keep')) return { choice: 'keep', probabilities: {} };
      await admin.query("select atlas.review_story($1,1,'override',false,'hidden')", [pending]);
      return { choice: 'technical', probabilities: {} };
    });
    expect(result.skipped).toBe(1);
    expect(await ids()).toEqual([a]);
    await admin.query("update atlas.entity_items set status='merged',merged_into_id=$1 where id=$2", [pending, original]);
    expect(await ids()).toEqual([]);
    const moved = await story(at(2));
    await run([b], choose('commercial'));
    const other = (await admin.query(`insert into atlas.entities(slug,name,type)
      values ('target','Target','organization') returning id`)).rows[0].id;
    await admin.query('update atlas.entity_items set main_entity_id=$1 where id=$2', [other, moved]);
    await admin.query("select atlas.review_story($1,2,'override',true,'moved')", [moved]);
    expect(await ids()).toEqual([]);
    expect((await readItemMarkets(worker, other, clock()))?.secondary).toEqual([]);
    expect(await readItemMarketHistory(worker, other, moved, clock())).toEqual([]);
    expect(await readItemMarketHistory(worker, entityId, moved, clock())).toMatchObject([
      { entityId, itemId: moved, assetId: b, revision: '1', signalId: expect.stringMatching(/^story-/) },
    ]);
  });

  it('excludes hidden, replayed, duplicate and parked sources and keeps evidence out of public grants', async () => {
    await story(at(0), false);
    await story(null); // V4 publishes with ingestion time. V5 cannot date the evidence.
    const historical = await story(at(0));
    await admin.query("update atlas.entity_items set created_at=now()-interval '2 days' where id=$1", [historical]);
    const parked = await story(at(0));
    await admin.query(`update atlas.decisions set em_status='parked'
      where signal_id=(select signal_id from atlas.entity_items where id=$1)`, [parked]);
    const duplicate = await story(at(0));
    await admin.query(`update atlas.decisions set em_status='duplicate',em_duplicate_of=$2
      where signal_id=(select signal_id from atlas.entity_items where id=$1)`, [duplicate, parked]);
    expect(await run([a], choose('commercial'))).toEqual({ completed: 0, retry: 0, skipped: 0 });
    expect(await ids()).toEqual([]);
    const grants = await admin.query(`select role,has_table_privilege(role,'atlas.item_asset_evidence','select') as raw,
      has_function_privilege(role,'atlas.item_asset_context(uuid,timestamptz,uuid[])','execute') as reader,
      has_function_privilege(role,'atlas.item_asset_candidates(uuid,uuid,bigint,text,jsonb)','execute') as resolver
      from unnest(array['anon','authenticated','service_role','atlas_analyst','entity_worker']) as role`);
    for (const row of grants.rows) {
      expect(row.raw).toBe(false);
      expect(row.reader).toBe(row.role === 'entity_worker');
      expect(row.resolver).toBe(row.role === 'entity_worker');
    }
  });
});
