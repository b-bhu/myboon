import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import { expect, it } from 'vitest';
import { createThrowawayDatabase, MIGRATIONS_DIR, ROLLBACKS_DIR } from '../../atlas-schema/src/index.js';
import { loadBundle } from './store.js';

const version = '20261213120000_atlas_latest_update_body';
const assetVersion = '20261213130000_atlas_editorial_assets';
const contextVersion = '20261214150000_atlas_latest_context';
const adminUrl = process.env.LU_TEST_ADMIN_URL?.trim() ?? '';

// A populated pre-migration DB catches cases missed by a clean worker setup.
it.skipIf(!adminUrl)('upgrades a legacy feed, limits timeline access and refuses lossy rollback', async () => {
  const forward = await readFile(join(MIGRATIONS_DIR, version + '.sql'), 'utf8');
  const rollback = await readFile(join(ROLLBACKS_DIR, version + '.down.sql'), 'utf8');
  const assetsUp = await readFile(join(MIGRATIONS_DIR, assetVersion + '.sql'), 'utf8');
  const assetsDown = await readFile(join(ROLLBACKS_DIR, assetVersion + '.down.sql'), 'utf8');
  const db = await createThrowawayDatabase(adminUrl, { before: version });
  const client = new pg.Client({ connectionString: db.url });
  try {
    await client.connect();
    await client.query(`
      insert into atlas.entities (slug, name, type) values ('solana', 'Solana', 'asset');
      insert into atlas.entity_items (item_key, title, main_entity_id, occurred_at)
        select 'news-' || n, 'Update', e.id, now()
        from atlas.entities e cross join generate_series(1, 3) n where e.slug = 'solana';
      insert into atlas.latest_update_runs (entity_id, newest_entity_item_id, decision, attempt)
        select main_entity_id, id, 'published', 1 from atlas.entity_items where item_key like 'news-%';
      insert into atlas.latest_updates (entity_id, headline, what_happened, how_we_got_here, what_to_watch,
        newest_entity_item_id, editor_version, model, run_id, visibility)
        select r.entity_id, 'Legacy', 'News', 'Context', 'Outlook', i.id, 'v2', 'fixture', r.id, 'live'
        from atlas.latest_update_runs r join atlas.entity_items i on i.id = r.newest_entity_item_id
        where i.item_key = 'news-1';
    `);
    await client.query(forward);
    const read = async () => (await client.query('select body from atlas.latest_update_timeline order by headline')).rows;
    expect(await read()).toEqual([{ body: 'News\n\nContext\n\nOutlook' }]);
    const { rows: [fresh] } = await client.query("select id, main_entity_id, now() as clock from atlas.entity_items where item_key = 'news-2'");
    // The current worker also reads ranked candidates. Exercise it only once
    // both migrations are installed, then unwind dependencies in reverse.
    await client.query(assetsUp);
    expect((await client.query('select approved_assets from atlas.latest_update_timeline')).rows).toEqual([{ approved_assets: null }]);
    const memory = await loadBundle(client, {
      entityId: fresh.main_entity_id, slug: 'solana', newestItemId: fresh.id, newestOccurredAt: fresh.clock.toISOString(), errorCount: 0,
    }, { now: fresh.clock, windowHours: 24 });
    expect(memory?.last_update?.text).toBe('Legacy\n\nNews\n\nContext\n\nOutlook');
    expect(memory?.candidateKeys).toEqual([]);
    const contextUp = await readFile(join(MIGRATIONS_DIR, contextVersion + '.sql'), 'utf8');
    const contextDown = await readFile(join(ROLLBACKS_DIR, contextVersion + '.down.sql'), 'utf8');
    await client.query(contextUp);
    await client.query('set role service_role');
    expect((await client.query('select approved_assets from atlas.latest_update_timeline')).rows).toEqual([{ approved_assets: null }]);
    await client.query('reset role');
    await client.query(contextDown);
    await client.query(assetsDown);
    expect(await read()).toEqual([{ body: 'News\n\nContext\n\nOutlook' }]);
    await client.query(rollback);
    expect((await client.query('select what_happened from atlas.latest_updates')).rows).toEqual([{ what_happened: 'News' }]);
    await client.query(forward);

    const insert = `insert into atlas.latest_updates (entity_id, headline, body, newest_entity_item_id,
      editor_version, model, run_id, visibility, price_window_hours, price_window_ends_at, action_kinds)
      select r.entity_id, 'New', $1, i.id, 'v3', 'fixture', r.id, $2, $3, $4, $5
      from atlas.latest_update_runs r join atlas.entity_items i on i.id = r.newest_entity_item_id where i.item_key = $6`;
    const valid = ['A new fact', 'live', 24, '2025-01-01T12:00:00Z', ['swap'], 'news-2'];
    for (const [index, value] of [[0, ' \n '], [2, 169], [3, null], [3, '2100-01-01T12:00:00Z'], [4, ['unknown']]] as const) {
      const args: unknown[] = [...valid];
      args[index] = value;
      await expect(client.query(insert, args)).rejects.toMatchObject({ code: '23514' });
    }
    await client.query(insert, valid);
    await client.query(insert, ['Dark', 'dark', null, null, [], 'news-3']);
    const grants = await client.query(`select
      has_table_privilege('anon','atlas.latest_update_timeline','select') as anon,
      has_table_privilege('authenticated','atlas.latest_update_timeline','select') as authenticated,
      has_table_privilege('latest_update_worker','atlas.latest_updates','update') as can_edit`);
    expect(grants.rows[0]).toEqual({ anon: false, authenticated: false, can_edit: false });
    await client.query('set role service_role');
    expect(await read()).toEqual([{ body: 'News\n\nContext\n\nOutlook' }, { body: valid[0] }]);
    await client.query('reset role');
    await client.query("update atlas.entities set status = 'retired' where slug = 'solana'");
    expect(await read()).toEqual([]);
    await expect(client.query(rollback)).rejects.toThrow('Cannot roll back');
    await client.query('rollback');
    expect((await client.query('select count(*)::int as count from atlas.latest_updates')).rows[0].count).toBe(3);
  } finally {
    await client.end();
    await db.drop();
  }
}, 60_000);

it.skipIf(!adminUrl)('keeps published market context through the public and held views and prevents lossy rollback', async () => {
  const db = await createThrowawayDatabase(adminUrl);
  const client = new pg.Client({ connectionString: db.url });
  try {
    await client.connect();
    await client.query(`
      insert into atlas.entities (slug, name, type) values ('bitcoin','Bitcoin','asset');
      insert into atlas.entity_items (item_key, title, main_entity_id, occurred_at)
        select 'price-item','Development',id,now() from atlas.entities where slug='bitcoin';
      insert into atlas.latest_update_runs (entity_id, newest_entity_item_id, decision, attempt)
        select main_entity_id,id,'published',1 from atlas.entity_items where item_key='price-item';
      insert into atlas.latest_updates (entity_id,headline,body,newest_entity_item_id,editor_version,model,run_id,visibility,assets_reviewed)
        select entity_id,'News','Development',newest_entity_item_id,'v3','fixture',id,'live',true from atlas.latest_update_runs;
      set role latest_update_worker;
      insert into atlas.latest_update_assets (latest_update_id, ordinal, asset_key, instrument_id, price_window_hours,
        price_window_ends_at, context_kind, display_name, display_symbol)
        select id,1,'bitcoin','coin:bitcoin',24,date_trunc('hour',published_at,'UTC'),'market','Bitcoin','BTC'
        from atlas.latest_updates;
      reset role;
      set role service_role;
    `);
    for (const view of ['latest_update_timeline', 'latest_updates_by_asset']) {
      const { rows } = await client.query(`select approved_assets from atlas.${view}`);
      expect(rows[0].approved_assets).toMatchObject([{
        asset_key: 'bitcoin', context_kind: 'market', price_window_hours: 24, display_name: 'Bitcoin', display_symbol: 'BTC',
      }]);
    }
    await client.query('reset role');
    const down = await readFile(join(ROLLBACKS_DIR, contextVersion + '.down.sql'), 'utf8');
    await expect(client.query(down)).rejects.toThrow('Cannot roll back published Latest context');
    await client.query('rollback');
    expect((await client.query('select context_kind from atlas.latest_update_assets')).rows).toEqual([{ context_kind: 'market' }]);
  } finally {
    await client.end();
    await db.drop();
  }
}, 60_000);
