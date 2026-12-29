import { expect, it, vi } from 'vitest';
import pg from 'pg';
import { createThrowawayDatabase } from '../../../atlas-schema/src/index.js';
import { captureCommitted, replayEvidence, itemReactions } from './store.js';
import { HOUR } from './anchors.js';
import { item, assetId, perp, spot, point, cutoff } from './fixtures.js';

const url = process.env.EM_TEST_ADMIN_URL;
it.skipIf(!url)('preserves exact item evidence, eligibility and availability across races and corrections', async () => {
  const db = await createThrowawayDatabase(url!);
  const pool = (role:string) => new pg.Pool({connectionString:db.url, options:'-c role='+role});
  const admin=pool('postgres'), worker=pool('entity_worker'), anon=pool('anon');
  try {
    await admin.query("insert into atlas.entities(id,slug,name,type) values($1,'market','Market','organization')",[item.entityId]);
    await admin.query("alter table atlas.entities add column if not exists primary_asset_id uuid");
    await admin.query("update atlas.entities set primary_asset_id=$1 where id=$2",[spot.assetId,item.entityId]);
    await admin.query("insert into atlas.signals(signal_id,schema_version,source,source_id,type,text,link,occurred_at,created_at) values('s',1,'tokens_xyz','s','news','news','https://example.org',$1,$1),('missing',1,'tokens_xyz','missing','news','missing',null,null,$1)",[new Date(item.eventAt)]);
    await admin.query(`insert into atlas.entity_items(id,item_key,title,main_entity_id,occurred_at,signal_id,story_automated,created_at,updated_at)
      values($1,'s:market','event',$2,$3,'s',true,$3,$3),(gen_random_uuid(),'older','old',$2,$4,null,true,$4,$4),
      (gen_random_uuid(),'hidden','hidden',$2,$5,null,false,$5,$5),(gen_random_uuid(),'same','same',$2,$3,null,true,$3,$3),
      (gen_random_uuid(),'missing','fallback',$2,$5,'missing',true,$5,$5),
      (gen_random_uuid(),'backfill','late',$2,$5,null,true,now(),now())`,
      [item.itemId,item.entityId,new Date(item.eventAt),new Date(item.predecessorAt),new Date(cutoff-2*HOUR)]);
    const adapter = vi.fn(async()=>[point(item.predecessorAt,10),point(item.eventAt,15),point(cutoff,18)]);
    const options = {registry:[perp,spot],candidateMappings:JSON.stringify([{entityId:item.entityId,signalId:'s',assetIds:[assetId]}]),
      adapters:{hyperliquid:adapter,coingecko:adapter},clock:()=>cutoff+1000};
    const job={...item,signalId:'s'};
    await Promise.all([captureCommitted(worker,job,options),captureCommitted(worker,job,options)]);
    const dbTime = async () => Number((await admin.query('select floor(extract(epoch from clock_timestamp())*1000) as ms')).rows[0].ms);
    await admin.query('select pg_sleep(0.003)');
    const asOf = await dbTime();
    const read = (at:number)=>replayEvidence(worker,item.itemId,'1',at);
    expect(await read(cutoff)).toEqual([]);
    const first = await read(asOf);
    expect(first.map(s=>s.assetId).sort()).toEqual([assetId,spot.assetId]);
    expect(first[0].predecessorAt).toBe(item.predecessorAt);
    expect(first[0].windows.previous.start.price).toBe(10);
    expect(first[0].end.price).toBe(18);
    adapter.mockResolvedValue([point(cutoff,90)]);
    await captureCommitted(worker, job, options);
    expect(await read(await dbTime()+1)).toEqual(first);
    await captureCommitted(worker, {...job,cutoff:cutoff+500}, options);
    adapter.mockClear();
    expect((await read(await dbTime()+1)).map(s=>s.end.price)).toEqual([90,90,18,18]);
    expect(await read(asOf)).toEqual(first);
    const input={entityId:item.entityId,itemId:item.itemId,revision:'1',eventAt:new Date(item.eventAt).toISOString(),
      cutoff:new Date(asOf).toISOString(),primaryAssetId:null,candidateIds:[assetId]};
    const reaction = (await itemReactions(worker,input))[0];
    expect(reaction.changePercent).toBeCloseTo(20);
    expect(reaction.baselineAt).toBe(input.eventAt);
    // The item pass freezes a Postgres timestamp, including all six fractional digits.
    const { rows: [boundary] } = await admin.query(`
      select to_char(recorded_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as exact,
             to_char((recorded_at - interval '1 microsecond') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as prior
        from atlas.item_market_evidence where item_id=$1 and asset_id=$2 and cutoff=$3`,
    [item.itemId, assetId, new Date(cutoff)]);
    expect(await itemReactions(worker, { ...input, cutoff: boundary.prior })).toEqual([]);
    expect(await itemReactions(worker, { ...input, cutoff: boundary.exact })).toEqual([reaction]);
    expect(await itemReactions(worker,{...input,cutoff:new Date(await dbTime()+1).toISOString()})).toEqual([reaction]);
    await admin.query('update atlas.entity_items set story_override=false where id=$1',[item.itemId]);
    expect(await itemReactions(worker,input)).toEqual([]);
    expect(adapter).not.toHaveBeenCalled();
    await expect(worker.query('delete from atlas.item_market_evidence')).rejects.toMatchObject({code:'42501'});
    await expect(anon.query('select * from atlas.item_market_evidence')).rejects.toMatchObject({code:'42501'});
  } finally {
    await Promise.all([admin.end(),worker.end(),anon.end()]);
    await db.drop();
  }
},30000);
