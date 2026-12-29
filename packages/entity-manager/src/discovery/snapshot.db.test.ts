import pg from 'pg';
import { expect, it, vi } from 'vitest';
import { createThrowawayDatabase } from '../../../atlas-schema/src/index.js';
import { answer, cutoff, row } from './fixtures/selection-v1.js';
import { selectDiscoveryCandidates } from './selection.js';
import { readDiscoverySnapshot, type DiscoverySnapshot } from './snapshot.js';

it.each(['unavailable', 'short page', 'failed page'])('rejects %s without returning a partial snapshot', async failure => {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('story_switch')) return { rows: failure === 'unavailable' ? [] : [{ cutoff, reviewed: false }] };
    if (sql.includes('count(*)')) return { rows: [{ total: 2 }] };
    if (sql.includes('i.id,')) {
      if (failure === 'failed page') throw Error('Lost connection');
      return { rows: [row('a')] };
    }
    return { rows: [] };
  });
  const release = vi.fn();
  const pool = { connect: async () => ({ query, release }) } as unknown as pg.Pool;
  await expect(readDiscoverySnapshot(pool)).rejects.toThrow(/unavailable|Incomplete|Lost connection/);
  expect(query).toHaveBeenLastCalledWith('rollback');
  expect(release).toHaveBeenCalledOnce();
});

// EM_TEST_ADMIN_URL must point to a disposable local Postgres. Run with
// pnpm --dir packages/entity-manager test src/discovery/snapshot.db.test.ts
const url = process.env.EM_TEST_ADMIN_URL ?? '';
it.skipIf(!url)('matches public Stories with service_role across pages, concurrent edits and review cutover', async () => {
  const db = await createThrowawayDatabase(url);
  const admin = new pg.Pool({ connectionString: db.url });
  const role = (name: string) => new pg.Pool({ connectionString: db.url, options: '-c role=' + name });
  const service = role('service_role');
  const worker = role('entity_worker');
  try {
    await expect(readDiscoverySnapshot(worker)).rejects.toMatchObject({ code: '42501' });
    expect(await readDiscoverySnapshot(service)).toMatchObject({ rows: [], reviewed: false });
    await admin.query(`
      insert into atlas.entities(slug,name,type) values ('river','River','asset');
      insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at,story_automated)
        select e.id, 'older-'||n, 'Prior '||n, now()-interval '2 days', true
        from atlas.entities e cross join generate_series(1,501) n;
      insert into atlas.entities(slug,name,type,status) values
        ('Bad!','Bad slug','topic','active'),('blank',' ','topic','active'),('closed','Closed','topic','retired');
      insert into atlas.signals (signal_id, schema_version, source, source_id, type, text, link)
        select id, 1, 'tokens_xyz', id, 'news', 'Report', 'https://example.org/'||id
        from (values ('origin'), ('additional'), ('future')) v(id);
      insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at,story_automated,signal_id)
        select id, slug, 'Announcement', now()-interval '1 hour', true,
          case when slug='river' then 'origin' end from atlas.entities;
      insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at,created_at,story_automated,story_override,story_legacy)
        select e.id, label, title, now()+age, now()+ingestion, auto, manual, legacy
        from atlas.entities e cross join (values
          ('held','Not public',interval '-1 hour',interval '-1 hour',true,false,false),
          ('shown','Public',interval '-1 hour',interval '-1 hour',false,true,false),
          ('legacy','Historic',interval '-1 hour',interval '-1 hour',false,null,true),
          ('blank-item',' ',interval '-1 hour',interval '-1 hour',true,null,false),
          ('late','Arrives later',interval '-1 hour',interval '2 hours',true,null,false),
          ('future','Scheduled',interval '1 hour',interval '-1 hour',true,null,false),
          ('old','Outdated',interval '-8 days',interval '-1 hour',true,null,false)
        ) v(label,title,age,ingestion,auto,manual,legacy) where e.slug='river';
      insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at,story_automated,status,merged_into_id)
        select main_entity_id,'merged','Merged',occurred_at,true,'merged',id from atlas.entity_items where item_key='river';
      insert into atlas.item_signals (item_id, signal_id, created_at)
        select i.id, s.signal_id, now() + case when s.signal_id='future' then interval '1 day' else interval '0' end
        from atlas.entity_items i cross join atlas.signals s where i.item_key='river';
    `);

    const publicIds = async () => (await service.query(`
      select p.id from atlas.public_story_items p join atlas.entity_items i on i.id=p.id
      join atlas.entities e on p.main_entity_id=e.id where e.slug ~ '^[a-z0-9]([a-z0-9-]{0,126}[a-z0-9])?$'
        and trim(e.name)<>'' and i.created_at<now() and p.occurred_at<now()
        and p.occurred_at>=now()-interval '168 hours' order by p.id`)).rows.map(item => item.id);
    const selected = (snapshot: DiscoverySnapshot) => selectDiscoveryCandidates({
      ...snapshot, jev: async (_state, _question, choices) => answer(choices.includes('same') ? 'distinct' : 'independent', choices),
    });
    const before = await publicIds();
    expect(before).toHaveLength(504);

    // Change both the switch and an already visible item between the count and the first page.
    const concurrent = {
      async connect() {
        const client = await service.connect();
        return {
          release: (discard: boolean) => client.release(discard),
          async query(sql: string, params?: unknown[]) {
            const result = await client.query(sql, params);
            if (sql.includes('count(*)')) {
              const settings = await client.query("select current_setting('transaction_read_only') as ro, " +
                "current_setting('transaction_isolation') as isolation");
              expect(settings.rows[0]).toEqual({ ro: 'on', isolation: 'repeatable read' });
              await admin.query("update atlas.story_switch set reviewed=true; " +
                "update atlas.entity_items set title='New revision' where item_key='river'");
            }
            return result;
          },
        };
      },
    } as unknown as pg.Pool;
    const frozen = await readDiscoverySnapshot(concurrent);
    const result = await selected(frozen);
    expect(frozen.reviewed).toBe(false);
    expect(result.evidence.map(item => item.itemId)).toEqual(before);
    expect(result.evidence.find(item => item.signalId === 'origin')?.originSignalIds).toEqual(['additional', 'origin']);
    expect(result.groups).toHaveLength(3);
    expect(result.evidence.some(item => item.headline === 'New revision')).toBe(false);
    const after = await readDiscoverySnapshot(service);
    expect(after.reviewed).toBe(true);
    expect((await selected(after)).evidence.map(item => item.itemId)).toEqual(await publicIds());
    expect(await publicIds()).toHaveLength(502);
    await admin.query('delete from atlas.story_switch');
    await expect(readDiscoverySnapshot(service)).rejects.toThrow('unavailable');
  } finally {
    await Promise.all([admin.end(), service.end(), worker.end()]);
    await db.drop();
  }
}, 30_000);
