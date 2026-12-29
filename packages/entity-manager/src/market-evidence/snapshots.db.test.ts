import { expect, it, vi } from 'vitest';
import pg from 'pg';
import { createThrowawayDatabase } from '../../../atlas-schema/src/index.js';
import { captureCommitted, replayEvidence, itemReactions } from './store.js';
import { HOUR } from './anchors.js';
import { item, assetId, perp, point, cutoff } from './fixtures.js';

const url = process.env.EM_TEST_ADMIN_URL;
it.skipIf(!url)('preserves exact item evidence, eligibility and availability across races and corrections', async () => {
  const db = await createThrowawayDatabase(url!);
  const pool = (role:string) => new pg.Pool({connectionString:db.url, options:'-c role='+role});
  const admin=pool('postgres'), worker=pool('entity_worker'), anon=pool('anon');
  try {
    await admin.query("insert into atlas.entities(id,slug,name,type) values($1,'market','Market','organization')",[item.entityId]);
    await admin.query("insert into atlas.signals(signal_id,schema_version,source,source_id,type,text,link,occurred_at) values('s',1,'tokens_xyz','s','news','news','https://example.org',now())");
    await admin.query(`insert into atlas.entity_items(id,item_key,title,main_entity_id,occurred_at,signal_id,story_automated)
      values($1,'s:market','event',$2,$3,'s',true),(gen_random_uuid(),'older','old',$2,$4,null,true),
      (gen_random_uuid(),'hidden','hidden',$2,$5,null,false),(gen_random_uuid(),'same','same',$2,$3,null,true)`,
      [item.itemId,item.entityId,new Date(item.eventAt),new Date(item.predecessorAt),new Date(cutoff-2*HOUR)]);
    const adapter = vi.fn(async()=>[point(item.predecessorAt,10),point(item.eventAt,15),point(cutoff,18)]);
    const options = {registry:[perp],candidateMappings:JSON.stringify([{entityId:item.entityId,signalId:'s',assetIds:[assetId]}]),
      adapters:{hyperliquid:adapter,coingecko:adapter},clock:()=>cutoff+1000};
    const job={...item,signalId:'s'};
    await Promise.all([captureCommitted(worker,job,options),captureCommitted(worker,job,options)]);
    const asOf = Date.now()+5;
    const read = (at:number)=>replayEvidence(worker,item.itemId,'1',at);
    expect(await read(cutoff)).toEqual([]);
    const first = await read(asOf);
    expect(first).toHaveLength(1);
    expect(first[0].windows.previous.start.price).toBe(10);
    expect(first[0].end.price).toBe(18);
    adapter.mockResolvedValue([point(cutoff,90)]);
    await captureCommitted(worker, job, options);
    expect(await read(Date.now()+5)).toEqual(first);
    await captureCommitted(worker, {...job,cutoff:cutoff+500}, options);
    adapter.mockClear();
    expect((await read(Date.now()+5)).map(s=>s.end.price)).toEqual([90,18]);
    expect(await read(asOf)).toEqual(first);
    const input={entityId:item.entityId,itemId:item.itemId,revision:'1',eventAt:new Date(item.eventAt).toISOString(),
      cutoff:new Date(asOf).toISOString(),primaryAssetId:null,candidateIds:[assetId]};
    expect((await itemReactions(worker,input))[0].changePercent).toBeCloseTo(20);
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
