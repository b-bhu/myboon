/** EM_TEST_ADMIN_URL must identify disposable local PG17. Reproduce the endpoint pilot:
 * pnpm --dir packages/entity-manager test src/discovery/editions.db.test.ts --reporter verbose */
import pg from 'pg';
import { expect, it, vi } from 'vitest';
import { createStoryRoutes } from '../../../api/src/stories/routes.js';
import { createThrowawayDatabase } from '../../../atlas-schema/src/index.js';
import type { Jev } from '../clients.js';
import { pruneEditions, refreshEditions } from './editions.js';
import { rankingFixture, SYNTHETIC_MODEL } from './fixtures/ranking-v1.js';
import { answer } from './fixtures/selection-v1.js';
import { BOUNDED_MAX_CALLS, BOUNDED_POLICY, rankDiscoveryCandidates } from './ranking.js';
import { replayRanking } from './ranking-replay.js';
import { selectDiscoveryCandidates } from './selection.js';
import { readDiscoverySnapshot } from './snapshot.js';

const url = process.env.EM_TEST_ADMIN_URL;
const dbTest = it.skipIf(!url);
const uuid = (i: number) => '00000000-0000-4000-8000-' + String(i).padStart(12, '0');

// Exercise Hono and the real Postgres functions/views. Only HTTP transport to
// PostgREST is replaced. The route uses its ordinary service-role read helper.
function endpoint(db: pg.Pool, rankedDiscovery = true) {
  return createStoryRoutes({
    rankedDiscovery, legacyDiscovery: false, supabaseUrl: 'https://offline.invalid', serviceRoleKey: 'fixture',
    fetch: async (input, init) => {
      const { pathname, searchParams: q } = new URL(String(input));
      expect(new Headers(init?.headers).get('Accept-Profile')).toBe('atlas');
      if (pathname.endsWith('/story_switch')) return Response.json((await db.query('select reviewed from atlas.story_switch')).rows);
      if (pathname.endsWith('/rpc/story_ranked_page')) {
        const result = await db.query('select * from atlas.story_ranked_page($1,$2,$3)',
          [q.get('p_reviewed'), q.get('p_after'), q.get('p_edition')]);
        return Response.json(result.rows);
      }
      if (pathname.endsWith('/story_recent_discovery')) return Response.json((await db.query(
        'select * from atlas.story_recent_discovery order by latest_at desc,id limit $1', [q.get('limit')])).rows);
      if (pathname.endsWith('/entity_markets')) return Response.json([]);
      throw Error('Unexpected request ' + pathname);
    },
  });
}

type Page = {
  editionId?: string; asOf?: string; nextCursor: string | null;
  stories: { entityId: string; selectedItemId: string; rank: number; latestDevelopment: string; reason: string }[];
};

async function request(api: ReturnType<typeof endpoint>, cursor?: string | null) {
  const response = await api.request('/?discovery=ranked' + (cursor ? '&cursor=' + cursor : ''));
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  return await response.json() as Page;
}

async function isolated(run: (admin: pg.Pool, service: pg.Pool) => Promise<void>) {
  const db = await createThrowawayDatabase(url!);
  const admin = new pg.Pool({ connectionString: db.url });
  const service = new pg.Pool({ connectionString: db.url, options: '-c role=service_role' });
  try { await run(admin, service); }
  finally { await Promise.all([admin.end(), service.end()]); await db.drop(); }
}

// Only isolated tests may simulate a successful release gate. Production never bypasses #1685.
const approved: typeof rankDiscoveryCandidates = async input => {
  const result = await rankDiscoveryCandidates(input);
  expect(result.diagnostics.issues).toEqual(['unverified_policy']);
  return { ...result, publishable: true, diagnostics: { ...result.diagnostics, issues: [] } };
};
const tied: Jev = async (_state, _q, choices) =>
  answer(choices.includes('left') ? 'left' : choices.includes('same') ? 'distinct' : 'independent', choices);

dbTest('losing the locked connection during ranking leaves the previous edition intact and retries next tick', async () => {
  await isolated(async (admin, service) => {
    let checkedOut!: pg.PoolClient & Pick<pg.Client, 'connection'>;
    service.on('acquire', client => { checkedOut = client as typeof checkedOut; });
    const idleError = vi.fn();
    service.on('error', idleError);
    const options = { jev: tied, maxAgeMinutes: 120, rank: approved };
    const current = async () => (await admin.query(
      'select id, reviewed, validated_at from atlas.story_editions where replaced_at is null')).rows;
    expect(await refreshEditions(service, options)).toBe('published');
    const original = await current();
    await admin.query('update atlas.story_switch set reviewed=true');

    let disconnected = false;
    const status = await refreshEditions(service, { ...options, rank: async input => {
      const ended = new Promise<void>(resolve => checkedOut.once('end', resolve));
      checkedOut.connection.stream.destroy();
      await ended;
      disconnected = checkedOut.connection.stream.destroyed;
      return approved(input);
    } });
    expect(disconnected).toBe(true);
    expect(idleError).not.toHaveBeenCalled();
    expect(status).toBe('failed');
    expect(await current()).toEqual(original);
    expect(await refreshEditions(service, options)).toBe('published');
    const next = await current();
    expect(next).toMatchObject([{ reviewed: true }]);
    expect(next[0].id).not.toBe(original[0].id);
  });
}, 60_000);

dbTest('serializes refreshes, rejects stale writes, pages old and new editions, revokes evidence and fails closed', async () => {
  await isolated(async (admin, service) => {
    for (const role of ['anon', 'authenticated', 'entity_worker']) {
      const rights = await admin.query("select has_table_privilege($1,'atlas.story_editions','select,insert,update,delete') as access, " +
        "has_function_privilege($1,'atlas.story_ranked_page(boolean,integer,uuid)','execute') as rpc", [role]);
      expect(rights.rows[0]).toEqual({ access: false, rpc: false });
    }
    const api = endpoint(service);
    const jev = vi.fn(tied);
    const options = { jev, maxAgeMinutes: 120, rank: approved };
    const refresh = () => refreshEditions(service, options);
    expect(await refreshEditions(service, { jev, maxAgeMinutes: 120 })).toBe('disabled');
    expect(await refresh()).toBe('published');
    const empty = await request(api);
    expect(empty).toMatchObject({ editionId: expect.any(String), stories: [], nextCursor: null });
    expect(jev).not.toHaveBeenCalled();
    await admin.query(
      "insert into atlas.entities(id,slug,name,type) select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid," +
      " 'topic-'||n,'Topic '||n,'asset' from generate_series(1,40) n;" +
      "insert into atlas.entity_items(id,item_key,title,main_entity_id,occurred_at,story_automated) " +
      "select id, slug, slug, id, now()-interval '1 hour', true from atlas.entities");
    let release!: () => void, started!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const running = new Promise<void>(resolve => { started = resolve; });
    const slow = refreshEditions(service, { ...options, rank: async input => {
      started(); await pending; return approved(input);
    } });
    await running;
    expect(await refresh()).toBe('busy');
    await admin.query("update atlas.entity_items set story_override=false where item_key='topic-40'");
    release();
    expect(await slow).toBe('superseded');
    expect((await request(api)).editionId).toBe(empty.editionId);
    expect(await refresh()).toBe('published');
    const current = async () => (await service.query(
      'select id,validated_at,evidence_cutoff,result from atlas.story_editions where replaced_at is null')).rows[0];
    const before = await current();
    const first = await request(api);
    expect(first.editionId).toBe(before.id);
    expect(first.stories).toHaveLength(30);
    expect(first.nextCursor).toBeTruthy();
    expect(before.result.ordered).toHaveLength(39);
    jev.mockClear();
    expect(await refresh()).toBe('unchanged');
    const after = await current();
    expect(after).toEqual({ ...before, validated_at: expect.any(Date) });
    expect(+after.validated_at).toBeGreaterThan(+before.validated_at);
    expect(jev).not.toHaveBeenCalled();

    // A newly recorded observation is a model input, even without a text edit.
    await admin.query('alter table atlas.entities add column if not exists primary_asset_id uuid');
    await admin.query('update atlas.entities set primary_asset_id=$1 where id=$2', [uuid(101), uuid(2)]);
    const market = {
      version: 1, itemId: uuid(2), entityId: uuid(2), revision: '1', assetId: uuid(101),
      instrument: { assetId: uuid(101), market: 'spot', instrumentId: 'synthetic', currency: 'USD' },
      end: { status: 'available', price: 42, observedAt: Date.now() - 60_000, retrievedAt: Date.now() - 10_000 },
    };
    await admin.query(`insert into atlas.item_market_evidence(item_id,revision,asset_id,instrument,cutoff,policy,snapshot)
      values($1,1,$2,'synthetic',now(),'item-market-v1',$3)`, [uuid(2), uuid(101), market]);
    expect((await readDiscoverySnapshot(service)).observations).toMatchObject([
      { itemId: uuid(2), symbol: 'coin:synthetic', price: 42 },
    ]);
    expect(await refreshEditions(service, { ...options, rank: rankDiscoveryCandidates })).toBe('failed');
    expect(jev).toHaveBeenCalled();
    expect(await current()).toEqual(after);
    jev.mockClear();

    // Remove the first and a later entry, change a revision and merge one.
    await admin.query("update atlas.entity_items set story_override=false where id=any($1)", [[uuid(1), uuid(32)]]);
    await admin.query("update atlas.entity_items set title='Replacement',story_override=true where id=$1", [uuid(33)]);
    await admin.query("update atlas.entity_items set merged_into_id=$1,status='merged' where id=$2", [uuid(2), uuid(34)]);
    const repaired = await request(api);
    expect(repaired.stories.map(s => s.rank)).toEqual(Array.from({ length: 30 }, (_, i) => i + 2));
    expect(jev).not.toHaveBeenCalled();

    // A storage failure after retiring the head must roll back the entire change.
    await admin.query('revoke insert on atlas.story_editions from service_role');
    expect(await refresh()).toBe('failed');
    expect(await current()).toEqual(after);
    await admin.query('grant insert on atlas.story_editions to service_role');
    expect(await refreshEditions(service, { ...options, rank: rankDiscoveryCandidates })).toBe('failed');
    expect(await current()).toEqual(after);
    expect(await refresh()).toBe('published');
    jev.mockClear();
    const fresh = await request(api);
    expect(fresh.editionId).not.toBe(first.editionId);
    const freshNext = await request(api, fresh.nextCursor);
    expect(freshNext.stories.find(s => s.selectedItemId === uuid(33))?.latestDevelopment).toBe('Replacement');
    const next = await request(api, first.nextCursor);
    expect(next.editionId).toBe(first.editionId);
    expect(next.asOf).toBe(first.asOf);
    expect(next.stories.map(s => s.rank)).toEqual([31, 35, 36, 37, 38, 39]);
    expect(next.nextCursor).toBeNull();
    expect(jev).not.toHaveBeenCalled();
    await pruneEditions(service, 120);
    expect((await request(api, first.nextCursor)).editionId).toBe(first.editionId);
    await admin.query('update atlas.story_switch set reviewed=true');
    expect((await api.request('/?discovery=ranked&cursor=' + first.nextCursor)).status).toBe(400);
    await admin.query('delete from atlas.story_switch');
    expect(await refresh()).toBe('failed');
    expect((await current()).id).toBe(fresh.editionId);
  });
}, 60_000);

dbTest.each(['development', 'held-out'] as const)('replays the frozen %s day through both Stories paths', async day => {
  const fixture = rankingFixture(day);
  const { snapshot, observations, selectorJev, rankingJev } = fixture;
  const report = await replayRanking(day);
  const selection = await selectDiscoveryCandidates({ ...snapshot, observations, jev: selectorJev, model: SYNTHETIC_MODEL });
  const ranked = await approved({ selection, cutoff: snapshot.cutoff, jev: rankingJev, model: SYNTHETIC_MODEL,
    policy: BOUNDED_POLICY, maxCalls: BOUNDED_MAX_CALLS });
  expect(ranked.firstPage.map(w => w.itemId)).toEqual(report.bounded.itemIds);

  await isolated(async (admin, service) => {
    // Preserve the original day, item IDs and group hashes through scoring.
    // Translate synthetic IDs to UUIDs in lexical order and shift every timestamp
    // by the same offset only at the storage boundary (V4's view uses now()).
    const orderedIds = [...new Set(snapshot.rows.flatMap(r => [r.id, r.main_entity_id]))].sort();
    const id = (key: string) => uuid(orderedIds.indexOf(key) + 1);
    const byId = new Map(orderedIds.map(key => [id(key), key]));
    const shift = Date.now() - 4 * 3_600_000 - Date.parse(snapshot.cutoff);
    const at = (text: string) => new Date(Date.parse(text) + shift).toISOString();
    const rows = snapshot.rows.map(r => ({ ...r, id: id(r.id), main_entity_id: id(r.main_entity_id),
      occurred_at: at(r.occurred_at!), created_at: at(r.created_at) }));
    await admin.query("insert into atlas.entities(id, slug, name, type) " +
      "select distinct main_entity_id, entity_slug, entity_name, 'asset' " +
      'from jsonb_to_recordset($1) r(main_entity_id uuid, entity_slug text, entity_name text)', [JSON.stringify(rows)]);
    await admin.query('insert into atlas.entity_items(id, item_key, main_entity_id, occurred_at, created_at, title, summary, story_automated) ' +
      'select id, id::text, main_entity_id, occurred_at, created_at, title, summary, true from jsonb_to_recordset($1) ' +
      'r(id uuid, main_entity_id uuid, occurred_at timestamptz, created_at timestamptz, title text, summary text)', [JSON.stringify(rows)]);
    const ordered = ranked.ordered.map(w => ({ ...w, itemId: id(w.itemId), mainEntityId: id(w.mainEntityId), occurredAt: at(w.occurredAt) }));
    const cutoff = at(snapshot.cutoff);
    await service.query("insert into atlas.story_editions(reviewed, evidence_cutoff, fingerprint, validated_at, result) " +
      "values(false,$1,'offline',now(),$2)", [cutoff, { ...ranked, cutoff, ordered, firstPage: ordered.slice(0, 30) }]);
    const api = endpoint(service);
    const times = { recency: [] as number[], ranked: [] as number[] };
    const baseline = async () => await (await api.request('/')).json() as Page;
    for (let run = 0; run < 5; run++) {
      const modes = ['recency', 'ranked'] as const;
      for (const mode of run % 2 ? [...modes].reverse() : modes) {
        const started = performance.now();
        const page = mode === 'recency' ? await baseline() : await request(api);
        times[mode].push(performance.now() - started);
        if (mode === 'recency') {
          expect(page.stories.map(story => snapshot.rows.find(r => id(r.main_entity_id) === story.entityId &&
            (r.summary || r.title) === story.latestDevelopment)?.id)).toEqual(report.recency.itemIds);
          expect(page.editionId).toBeUndefined();
        } else {
          expect(page.stories.map(s => byId.get(s.selectedItemId))).toEqual(report.bounded.itemIds);
          expect(page.stories.map(s => [s.latestDevelopment, s.reason])).toEqual(ranked.firstPage.map(w => [w.headline, w.reason]));
          const rest = await request(api, page.nextCursor);
          expect([...page.stories, ...rest.stories].map(s => s.selectedItemId)).toEqual(ordered.map(w => w.itemId));
          expect(rest.nextCursor).toBeNull();
        }
      }
    }
    const first = await request(api);
    const rollback = endpoint(service, false);
    expect(await request(rollback)).toEqual(await baseline());
    expect(report.recency.itemIds).not.toEqual(report.bounded.itemIds.slice(0, report.recency.itemIds.length));
    await service.query("update atlas.story_editions set validated_at=now()-interval '121 minutes'");
    expect(await request(api)).toEqual(await baseline());
    expect((await api.request('/?discovery=ranked&cursor=' + first.nextCursor)).status).toBe(400);
    await service.query("update atlas.story_editions set replaced_at=now()-interval '121 minutes'");
    await pruneEditions(service, 120);
    expect((await service.query('select count(*)::integer n from atlas.story_editions')).rows[0].n).toBe(0);
    console.log(JSON.stringify({
      day, cutoff: snapshot.cutoff, model: report.model, selection: report.selection, rankingPrompt: report.rankingPrompt,
      policy: report.bounded.policy, coverage: report.bounded.coverage, rankingCalls: report.bounded.calls,
      recencyOrder: report.recency.itemIds, rankedOrder: report.bounded.itemIds,
      flips: report.bounded.orderDisagreements, overlap: report.bounded.overlap, omitted: report.bounded.omitted,
      staleRecency: report.recency.staleLeads, staleRanked: report.bounded.staleLeads,
      duplicates: [report.recency.duplicateEvents, report.bounded.duplicateEvents], cost: report.costUnavailable,
      failures: report.bounded.failedVotes + report.bounded.missingVotes + report.bounded.invalidVotes,
      localEndpointMs: times, transport: 'In-process Hono with local PostgreSQL replacing PostgREST transport',
      reviewRework: 'Verified intact quotes and group IDs in B11. Replaced session-local timestamps with frozen UTC in B12.',
      recommendation: 'Keep the isolated replay. Require measured Jev evidence before publication.',
    }));
  });
}, 60_000);
