import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { afterAll,beforeAll,beforeEach,describe,expect,it,vi } from 'vitest';
import type { Instrument } from '../../../entity-manager/src/market-evidence/anchors.js';
import { processMarketHandoff, runOnce } from '../../../entity-manager/src/worker.js';
import type { Receipt } from '../watchlist/index.js';
import { HOUR, instrumentKey } from '../windows.js';
import { queueMarketHandoff } from './index.js';

type Context={admin:pg.Client;pool:pg.Pool;connectionString:string;entityId:string;instrument:Instrument;hour:number};
type Qualified={original:Receipt;eligible:Receipt;append:()=>Promise<Receipt>};

// Reuse the watch suite's real capture, priority, investigation, and
// reassessment fixtures, including both immutable receipts and full grants.
export function handoffCases(context:()=>Context,qualify:(historical?:boolean)=>Promise<Qualified>) {
  describe('#1712 market and news',{timeout:60000},()=>{
    let em:pg.Pool;
    let seq=0;
    const llm=async()=>JSON.stringify({decision:'story',title:'A reported move',summary:'Reported by the issuer',
      readerValue:true,readerReason:'Material verified development'});
    const deliver=(key:string)=>processMarketHandoff({pool:em,llm,mode:'live'},key);
    const stories=async()=>(await context().admin.query(`select i.id,i.item_key,i.signal_id,i.occurred_at,i.title,
      i.story_revision from atlas.entity_items i join atlas.public_story_items p on p.id=i.id order by i.id`)).rows;
    async function submit(receipt:Receipt) {
      const q=await queueMarketHandoff(context().pool,receipt.id,'live');
      if (q.status!=='queued') throw Error('Unexpected handoff '+q.status);
      return q.key;
    }
    async function article(text:string,raw:Record<string,string>={},at=context().hour,change?:number,link?:string) {
      const {admin}=context();
      const signal_id='news-'+(++seq);
      const timestamp=new Date(at).toISOString();
      const signal={signal_id,schema_version:1,source:'tokens_xyz',source_id:signal_id,type:change?'price_move':'news',
        priority:0,occurred_at:timestamp,fetched_at:timestamp,created_at:timestamp,text,
        numbers:change?{change_pct:change}:{},link:link ?? 'https://example.test/'+signal_id,raw_ids:raw,
        unusual_score:null,excerpt:null,raw_hash:null};
      const handoff={schema_version:1,analyst_version:'v1',signal_id,decision:'keep',reason:'kept',signal,
        entity:{slug:'example',type:'asset',angle:'new_story',note:'n'}};
      await admin.query(`insert into atlas.signals(signal_id,schema_version,source,source_id,type,text,occurred_at,raw_ids,link,numbers)
        values ($1,1,'tokens_xyz',$1,$2,$3,$4,$5,$6,$7)`,
        [signal_id,signal.type,text,timestamp,raw,signal.link,signal.numbers]);
      await admin.query(`insert into atlas.decisions(schema_version,signal_id,analyst_version,decision,reason,targets,handoff,em_status)
        values (1,$1,'v1','keep','test','[]',$2,'pending')`,[signal_id,handoff]);
      return signal_id;
    }
    const processNews=()=>runOnce({pool:em,worker:'test',limit:1,approvals:[],llm,log:()=>{}});
    const interval=(hours=1)=>({market_instrument:instrumentKey(context().instrument),
      market_start:new Date(context().hour-hours*HOUR).toISOString(),market_close:new Date(context().hour).toISOString()});
    beforeAll(()=>{
      em=new pg.Pool({connectionString:context().connectionString,options:'-c role=entity_worker'});
    });
    afterAll(async()=>{await em?.end();});
    beforeEach(async()=>{
      await context().admin.query('truncate atlas.entity_items,atlas.signals cascade');
    });

    it.each(['market first','news first','race'])('keeps one update with attributable evidence: %s',async order=>{
      const {pool,admin,hour}=context();
      const {original,eligible,append}=await qualify();
      expect(await queueMarketHandoff(pool,original.id,'live')).toEqual({status:'ineligible'});
      const key=await submit(eligible);
      const signal=await article('Example rose 10% in the four-hour interval',interval(4),hour+60000);
      if (order==='market first') {
        expect(await deliver(key)).toMatchObject({status:'applied',outcome:'story'});
        expect(await processNews()).toMatchObject({duplicate:1});
      } else if (order==='news first') {
        expect(await processNews()).toMatchObject({story:1});
        expect(await deliver(key)).toMatchObject({status:'applied',outcome:'attached'});
      } else {
        const [news]=await Promise.all([processNews(),deliver(key),deliver(key)]);
        expect(news.story+news.duplicate).toBe(1);
      }
      const rows=await stories();
      expect(rows).toHaveLength(1);
      const item=rows[0];
      if (order==='market first') expect(item.signal_id).toBeNull();
      if (order==='news first') expect(item.signal_id).toBe(signal);
      expect(item.occurred_at.getTime()).toBe(item.signal_id?hour+60000:hour);
      expect(await queueMarketHandoff(pool,eligible.id,'live')).toEqual({status:'replayed',key});
      expect(await deliver(key)).toMatchObject({status:'replayed',itemId:item.id});
      expect((await admin.query('select signal_id from atlas.signals')).rows).toEqual([{signal_id:signal}]);
      expect((await admin.query('select item_id,signal_id from atlas.item_signals')).rows).toEqual([{item_id:item.id,signal_id:signal}]);
      expect((await admin.query('select item_id,is_origin,measurement from atlas.market_item_evidence')).rows)
        .toMatchObject([{item_id:item.id,is_origin:!item.signal_id,measurement:{value:10,unit:'%',period:'1h'}}]);
      const extra=await submit(await append());
      expect(await deliver(extra)).toMatchObject({status:'applied',outcome:'attached',itemId:item.id});
      expect(await stories()).toEqual(rows);
      expect((await admin.query('select * from atlas.item_event_claims')).rowCount).toBe(3);
    });

    it('adds a later cause and a verified issuer correction without moving the original event or minting a signal',async()=>{
      const {admin,hour}=context();
      const {eligible}=await qualify();
      const key=await submit(eligible);
      const {itemId}=await deliver(key) as {itemId:string};
      const initial=await stories();
      const cause=await article('The issuer explains the move',{market_observation_id:eligible.observationId},hour+3*HOUR);
      expect(await processNews()).toMatchObject({duplicate:1});
      expect(await stories()).toEqual(initial);
      const fix=await article('The issuer corrected its explanation',{corrects:cause},hour+5*HOUR);
      expect(await processNews()).toMatchObject({duplicate:1});
      expect(await stories()).toMatchObject([{id:itemId,occurred_at:new Date(hour),signal_id:null,story_revision:'2'}]);
      expect((await admin.query('select signal_id from atlas.item_event_claims where correction')).rows).toEqual([{signal_id:fix}]);
      expect(await deliver(key)).toMatchObject({status:'replayed',itemId});
      expect((await admin.query('select * from atlas.entity_items')).rowCount).toBe(1);
    });

    it('corrects only the same verified measurement, not a different interval',async()=>{
      const {hour}=context();
      const {eligible,append}=await qualify();
      const key=await submit(eligible);
      const signal=await article('Reported change 7%',interval(),hour,7);
      expect(await processNews()).toMatchObject({story:1});
      expect(await deliver(key)).toMatchObject({outcome:'corrected'});
      expect(await stories()).toMatchObject([{signal_id:signal,story_revision:'2',title:expect.stringContaining('10%')}]);
      expect(await deliver(key)).toMatchObject({status:'replayed'});
      expect(await deliver(await submit(await append()))).toMatchObject({outcome:'attached'});
      expect((await stories())[0].story_revision).toBe('2');
    });

    it('does not merge by ticker, shared theme or proximity and parks an ambiguous overlap',async()=>{
      const {admin}=context();
      const key=await submit((await qualify()).eligible);
      await deliver(key);
      await article('Example price rose 10%',{coingecko:'example'});
      expect(await processNews()).toMatchObject({parked:1});
      expect((await admin.query('select reason from atlas.entity_context')).rows[0].reason).toContain('Review');
      await article('Example announced a binding licensing agreement',{coingecko:'example'});
      expect(await processNews()).toMatchObject({story:1});
      await article('Example fell 7%',interval());
      expect(await processNews()).toMatchObject({parked:1}); // impossible same close
      const start=context().hour;
      await article('Example fell 7% in the next hour',{...interval(),market_start:new Date(start).toISOString(),
        market_close:new Date(start+HOUR).toISOString()},start+HOUR);
      expect(await processNews()).toMatchObject({story:1});
      expect(await stories()).toHaveLength(3);
    });

    it('finds a legacy news origin with the exact exchange link but no new metadata or event claim',async()=>{
      const {admin,hour}=context();
      const key=await submit((await qualify()).eligible);
      const signal=await article('Example price rose 10%',{},hour,undefined,'https://app.hyperliquid.xyz/trade/EXAMPLE');
      expect(await processNews()).toMatchObject({story:1});
      await admin.query('delete from atlas.item_event_claims where signal_id=$1',[signal]);
      expect(await deliver(key)).toMatchObject({outcome:'attached'});
      expect(await stories()).toMatchObject([{signal_id:signal,story_revision:'1'}]);
    });

    it.each(['interval','origin','window','bar'])('attaches to an older worker’s late story via its exact %s',async kind=>{
      const {admin,hour}=context();
      const {eligible}=await qualify();
      const key=await submit(eligible);
      const {rows:[{payload}]}=await admin.query('select payload from atlas.market_handoffs where handoff_key=$1',[key]);
      const raw=kind==='interval'?interval():{origin_id:kind==='origin'?eligible.observationId:
        kind==='window'?payload.windowId:payload.origin.references[0]};
      const signal=await article('Example rose 10% in the earlier hour',raw,hour+2*HOUR,kind==='interval'?10:undefined);
      expect(await processNews()).toMatchObject({story:1});
      await admin.query('delete from atlas.item_event_claims where signal_id=$1',[signal]);
      const original=await stories();
      expect(await deliver(key)).toMatchObject({outcome:'attached',itemId:original[0].id});
      expect(await stories()).toEqual(original);
    });

    it.each(['+10%','climbs 10%','advances 10%'])('matches an unmodified exchange report of price %s',async phrase=>{
      const {hour}=context();
      const key=await submit((await qualify()).eligible);
      expect(await deliver(key)).toMatchObject({outcome:'story'});
      const original=await stories();
      await article('Example price '+phrase,{},hour,undefined,'https://app.hyperliquid.xyz/trade/EXAMPLE');
      expect(await processNews()).toMatchObject({duplicate:1});
      expect(await stories()).toEqual(original);
    });

    it('holds a price report with no resolved direction for review',async()=>{
      const {hour}=context();
      await deliver(await submit((await qualify()).eligible));
      await article('Example price fluctuates 10%',{},hour,undefined,'https://app.hyperliquid.xyz/trade/EXAMPLE');
      expect(await processNews()).toMatchObject({parked:1});
      expect(await stories()).toHaveLength(1);
    });

    it('keeps two independent actions that share an issuer URL',async()=>{
      const {hour}=context();
      const url='https://example.test/company';
      await article('Example proposes a deal',{},hour,undefined,url);
      expect(await processNews()).toMatchObject({story:1});
      await article('Example sued over accounting practices',{},hour+3*HOUR,undefined,url);
      expect(await processNews()).toMatchObject({story:1});
      expect(await stories()).toHaveLength(2);
    });

    it('persists review rather than a second item when ambiguous reporting came first',async()=>{
      const key=await submit((await qualify()).eligible);
      await article('Example price rose 10%',{market_instrument:'EXAMPLE'},context().hour+60000);
      await processNews();
      expect(await deliver(key)).toMatchObject({outcome:'review',itemId:null});
      expect(await stories()).toHaveLength(1);
    });

    it('keeps offline, disabled and shadow-only results out of the live editorial path',async()=>{
      const {pool,admin}=context();
      const {eligible,append}=await qualify();
      expect(await queueMarketHandoff(pool,eligible.id)).toEqual({status:'disabled'});
      expect((await admin.query('select * from atlas.market_handoffs')).rowCount).toBe(0);
      const q=await queueMarketHandoff(pool,eligible.id,'shadow');
      if (q.status!=='queued') throw Error(q.status);
      expect(await processMarketHandoff({pool:em,llm},q.key)).toEqual({status:'disabled'});
      expect(await processMarketHandoff({pool:em,llm,mode:'shadow'},q.key)).toMatchObject({status:'shadow',outcome:'story',itemId:null});
      expect(await queueMarketHandoff(pool,eligible.id,'live')).toEqual({status:'suppressed'});
      expect(await deliver(q.key)).toEqual({status:'suppressed'});
      expect(await deliver(await submit(await append()))).toMatchObject({outcome:'park'});
      expect((await admin.query('select * from atlas.entity_items')).rowCount).toBe(0);
      expect((await admin.query('select * from atlas.item_event_claims')).rowCount).toBe(0);
    });

    it('never publishes a historical investigation',async()=>{
      const {pool}=context();
      const {eligible}=await qualify(true);
      expect(await queueMarketHandoff(pool,eligible.id,'live')).toEqual({status:'ineligible'});
      expect(await queueMarketHandoff(pool,eligible.id,'shadow')).toMatchObject({status:'queued'});
      expect(await stories()).toEqual([]);
    });

    it('leaves final reader and duplicate authority with EM',async()=>{
      const key=await submit((await qualify()).eligible);
      const reject=vi.fn(async()=>JSON.stringify({decision:'story',readerValue:false,readerReason:'No new fact'}));
      expect(await processMarketHandoff({pool:em,llm:reject,mode:'live'},key)).toMatchObject({outcome:'park'});
      expect(await deliver(key)).toMatchObject({status:'replayed',outcome:'park'});
      expect(await stories()).toEqual([]);
    });

    it('rechecks the verified asset binding inside the lock',async()=>{
      const {admin,instrument}=context();
      const key=await submit((await qualify()).eligible);
      await admin.query(`insert into atlas.entities(slug,name,type,primary_asset_id)
        values ('ambiguous','Other','asset',$1)`,[instrument.assetId]);
      try {
        expect(await deliver(key)).toMatchObject({outcome:'review'});
        expect(await stories()).toEqual([]);
      } finally { await admin.query("delete from atlas.entities where slug='ambiguous'"); }
    });

    it('rejects an injected evidence ID even if the worker bypasses the contract parser',async()=>{
      const {admin,pool}=context();
      const {eligible}=await qualify();
      const key=await submit(eligible);
      const {rows:[row]}=await admin.query('delete from atlas.market_handoffs where handoff_key=$1 returning payload',[key]);
      row.payload.evidenceIds.push('not-approved');
      await expect(pool.query(`insert into atlas.market_handoffs(handoff_key,receipt_id,original_key,mode,payload)
        values ($1,$2,$1,'live',$3)`,[key,eligible.id,row.payload])).rejects.toThrow(/row-level security/);
      expect(await deliver(key)).toEqual({status:'missing'});
      expect(await stories()).toEqual([]);
    });

    it('does not attach a late cause under a lost news lease',async()=>{
      const {admin}=context();
      const {eligible}=await qualify();
      const key=await submit(eligible);
      await deliver(key);
      const id=await article('Issuer confirmed the cause',{market_observation_id:eligible.observationId});
      const result=await runOnce({pool:em,worker:'test',limit:1,approvals:[],log:()=>{},llm:async()=>{
        await admin.query("update atlas.decisions set em_claim_expires_at=now()-interval '1 minute' where signal_id=$1",[id]);
        return llm();
      }});
      expect(result.lost).toBe(1);
      expect((await admin.query('select * from atlas.item_signals where signal_id=$1',[id])).rowCount).toBe(0);
      expect((await admin.query('select * from atlas.item_event_claims where signal_id=$1',[id])).rowCount).toBe(0);
      expect(await processNews()).toMatchObject({duplicate:1});
      expect(await stories()).toHaveLength(1);
    });

    it('rolls back a failed attribution insert without losing the key, and denies cross-role writes',async()=>{
      const {admin,pool}=context();
      const key=await submit((await qualify()).eligible);
      await expect(pool.query('select id from atlas.entity_items')).rejects.toThrow(/permission denied/);
      await expect(em.query('select report from atlas.market_investigations')).rejects.toThrow(/permission denied/);
      await expect(em.query("update atlas.market_handoffs set mode='shadow'")).rejects.toThrow(/permission denied/);
      await admin.query('revoke insert on atlas.market_item_evidence from entity_worker');
      try {
        await expect(deliver(key)).rejects.toThrow(/permission denied/);
        expect((await admin.query('select outcome from atlas.market_handoffs')).rows).toEqual([{outcome:null}]);
        expect((await admin.query('select * from atlas.item_event_claims')).rowCount).toBe(0);
        expect(await stories()).toEqual([]);
      } finally { await admin.query('grant insert on atlas.market_item_evidence to entity_worker'); }
      expect(await deliver(key)).toMatchObject({status:'applied',outcome:'story'});
      expect(await stories()).toHaveLength(1);
    });

    it('restores worker permissions after both rollbacks without losing prior evidence or replaying a story',async()=>{
      const {admin,pool}=context();
      const {eligible}=await qualify();
      const key=await submit(eligible);
      const original=await deliver(key);
      const saved=(await admin.query('select * from atlas.market_item_evidence')).rows;
      expect(saved).toHaveLength(1);
      const sql=async(name:string,down=false)=>admin.query(await readFile(new URL(
        '../../../../supabase/'+(down?'rollbacks/':'migrations/')+name+(down?'.down.sql':'.sql'),import.meta.url),'utf8'));
      const handoff='20261230130000_atlas_market_handoff';
      const editions='20261230131000_atlas_market_item_editions';
      for (let cycle=0;cycle<2;cycle++) {
        await sql(editions,true);
        await sql(handoff,true);
        await expect(pool.query('select mode from atlas.market_handoffs')).rejects.toThrow(/permission denied/);
        await expect(em.query('select * from atlas.item_event_claims')).rejects.toThrow(/permission denied/);
        await article('Example action during rollback '+cycle);
        expect(await processNews()).toMatchObject({story:1});
        await sql(handoff);
        await sql(editions);
        expect(await queueMarketHandoff(pool,eligible.id,'live')).toMatchObject({status:'replayed',key});
        expect(await deliver(key)).toEqual({...original,status:'replayed'});
        expect((await admin.query('select * from atlas.market_item_evidence')).rows).toEqual(saved);
        expect((await admin.query('select * from atlas.item_event_claims')).rowCount).toBe(1);
      }
      expect(await stories()).toHaveLength(3);
    });
  });
}
