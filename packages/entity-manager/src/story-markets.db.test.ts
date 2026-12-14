import pg from 'pg';
import { expect, it } from 'vitest';
import { createThrowawayDatabase } from '../../atlas-schema/src/index.js';
import { reviewRepository, reviewStories } from './stories-review.js';

const url = process.env.EM_TEST_ADMIN_URL ?? '';

it.skipIf(!url)('keeps topic events on the lead market and requires proof for a second market', async () => {
  const db = await createThrowawayDatabase(url);
  const admin = new pg.Pool({ connectionString: db.url });
  const service = new pg.Pool({ connectionString: db.url, options: '-c role=service_role' });
  try {
    const { rows: [entity] } = await admin.query("insert into atlas.entities(slug,name,type) values('bitcoin','Bitcoin','asset') returning id");
    const id = entity.id;
    await admin.query(`
      insert into atlas.entity_markets(entity_id,rank,symbol,set_by)
      values ($1,1,'BTC','manual'),($1,2,'xyz:MSTR','manual'),($1,3,'ETH','manual')`, [id]);
    await admin.query(`
      insert into atlas.entity_assets(entity_id,rank,asset_key,reason,set_by)
      values ($1,1,'dogecoin','Lead','manual'),($1,2,'ethereum','Linked','manual'),
             ($1,3,'solana','No global spot attachment','manual')`, [id]);
    // Identical occurrence times cannot attach a different development to an update.
    await admin.query(`
      insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at,story_automated)
      select $1,'event-'||n,'Public '||n,
        case when n=1 then now()-interval '10 days' else now()-interval '1 hour' end, n<>5
        from generate_series(1,5) n`, [id]);
    const item = (await admin.query("select id from atlas.entity_items where item_key='event-2'")).rows[0].id;
    await admin.query(`
      with r as (
        insert into atlas.latest_update_runs(entity_id,newest_entity_item_id,decision,attempt)
        values($1,$2,'published',1) returning id
      ), post as (
        insert into atlas.latest_updates(entity_id,headline,body,newest_entity_item_id,editor_version,model,run_id,visibility,assets_reviewed)
        select $1,'Ether update','Body',$2,'v3','fixture',r.id,'live',true from r returning id
      )
      insert into atlas.latest_update_assets(latest_update_id,ordinal,asset_key,instrument_id)
        select id,1,'ethereum','coin:ethereum' from post
        union all select id,2,'solana','pool:solana:example' from post
        union all select id,3,'other','coin:solana' from post`, [id,item]);
    const read = async () => (await service.query(
      'select symbol,development_id,update_id,marker_text from atlas.story_markers where entity_id=$1 order by symbol,marker_id', [id])).rows;
    const markers = await read();
    expect(markers.filter(m => m.symbol === 'BTC')).toHaveLength(4);
    expect(markers.some(m => m.symbol === 'xyz:MSTR' || m.marker_text === 'Public 5')).toBe(false);
    expect(markers.filter(m => m.symbol === 'ETH')).toEqual([
      expect.objectContaining({development_id:item, update_id:expect.any(String), marker_text:'Ether update'}),
    ]);
    const readSpot = async () => (await service.query(
      'select symbol,development_id,update_id,marker_text from atlas.story_spot_markers where entity_id=$1 order by symbol,marker_text', [id])).rows;
    const spot = await readSpot();
    // The pool and mismatched key cannot supply each other's missing proof.
    expect(spot).toEqual([
      ...[1,2,3,4].map(n => ({
        symbol:'coin:dogecoin', development_id:expect.any(String), update_id:null, marker_text:'Public '+n,
      })),
      { ...markers.find(m => m.symbol === 'ETH'), symbol:'coin:ethereum' },
    ]);
    const recent = async () => (await service.query('select event_count from atlas.story_recent_discovery where id=$1',[id])).rows;
    expect(await recent()).toEqual([{event_count:'4'}]);
    await service.query("select atlas.review_story($1,1,'override',false,'internal')",[item]);
    expect(await recent()).toHaveLength(0);
    expect((await service.query('select event_count from atlas.story_discovery where id=$1',[id])).rows).toEqual([{event_count:'3'}]);
    const hidden = await read();
    expect(hidden.some(m => m.development_id === item || m.marker_text === 'Public 2')).toBe(false);
    expect(hidden.find(m => m.symbol === 'ETH')).toMatchObject({development_id:null,marker_text:'Ether update'});
    const hiddenSpot = await readSpot();
    expect(hiddenSpot.some(m => m.development_id === item || m.marker_text === 'Public 2')).toBe(false);
    expect(hiddenSpot.find(m => m.symbol === 'coin:ethereum')).toMatchObject({development_id:null,marker_text:'Ether update'});
    await admin.query("update atlas.latest_updates set visibility='dark' where entity_id=$1",[id]);
    expect((await readSpot()).some(m => m.update_id !== null)).toBe(false);
    const report = await reviewStories(reviewRepository(service),'report',async () => { throw Error('unexpected model'); });
    expect(report.entities.find(e => e.id === id)).toMatchObject({public:3,internal:2,pending:0,mosaic:true});
    const grants = await admin.query(`select has_table_privilege('anon','atlas.story_recent_discovery','select') as anon,
      has_table_privilege('authenticated','atlas.story_markers','select') as signed_in,
      has_table_privilege('anon','atlas.story_spot_markers','select') as spot_anon,
      has_table_privilege('authenticated','atlas.story_spot_markers','select') as spot_signed_in`);
    expect(grants.rows[0]).toEqual({anon:false,signed_in:false,spot_anon:false,spot_signed_in:false});
  } finally {
    await Promise.all([admin.end(),service.end()]);
    await db.drop();
  }
});
