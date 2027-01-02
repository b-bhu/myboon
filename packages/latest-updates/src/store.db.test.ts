/**
 * The store and the runner on a throwaway LOCAL Postgres (LU_TEST_ADMIN_URL; skipped when unset), with every atlas
 * migration applied, #639 included. The job's pool connects as latest_update_worker, so the grants are proven too:
 * what it reads, what it inserts, and that UPDATE, DELETE and any other table are refused.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { editorialIdentities } from '@myboon/shared/latest-updates';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createThrowawayDatabase, MIGRATIONS_DIR, ROLLBACKS_DIR, type ThrowawayDatabase } from '../../atlas-schema/src/index.js';
import { marketHandoffKey, marketHandoffSchema } from '../../contracts/src/signal-metadata.js';
import { loadRunConfig } from './config.js';
import { freezeSql } from './freeze.js';
import { editAcceptedItem } from './editor.js';
import type { ItemBrief } from './types.js';
import type { Llm } from './clients.js';
import { buildReportBrief, runItemReports } from './item-reports.js';
import { runOnce } from './runner.js';
import { createPgStore, record } from './store.js';

const ADMIN_URL = process.env.LU_TEST_ADMIN_URL?.trim() ?? '';
const NOW = new Date('2026-11-14T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

describe.skipIf(ADMIN_URL === '')('latest-updates store and runner (local Postgres, role latest_update_worker)', () => {
  let db: ThrowawayDatabase;
  let admin: pg.Pool;
  let worker: pg.Pool;
  let n = 0;
  const cfg = (over: Record<string, string> = {}) => loadRunConfig(over);

  const q = async <T extends pg.QueryResultRow = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await admin.query<T>(sql, params)).rows;
  const count = async (table: string) => Number((await q<{ n: string }>(`select count(*) as n from atlas.${table}`))[0]!.n);

  async function entity(slug: string, status = 'active'): Promise<string> {
    return (await q<{ id: string }>('insert into atlas.entities (slug, name, type, status) values ($1, $2, $3, $4) returning id', [slug, slug, 'asset', status]))[0]!.id;
  }
  async function signal(text: string, link: string | null = 'https://example.com/a'): Promise<string> {
    n += 1;
    const id = n.toString(16).padStart(64, '0');
    await q("insert into atlas.signals (signal_id, schema_version, source, source_id, type, text, link, occurred_at) values ($1, 1, 'rss', $1, 'news', $2, $3, now())", [id, text, link]);
    return id;
  }
  async function entityItem(entityId: string, title: string, occurredAt: string | null, over: { status?: string; summary?: string; signalId?: string | null; createdAt?: string } = {}): Promise<string> {
    n += 1;
    const id = (await q<{ id: string }>(
      `insert into atlas.entity_items (item_key, title, summary, main_entity_id, occurred_at, signal_id, status, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, coalesce($8::timestamptz, now())) returning id`,
      [`k${n}`, title, over.summary ?? null, entityId, occurredAt, over.signalId ?? null, over.status ?? 'active', over.createdAt ?? null]))[0]!.id;
    if (over.signalId) await q("insert into atlas.item_signals (item_id, signal_id, role) values ($1, $2, 'origin')", [id, over.signalId]);
    return id;
  }

  beforeAll(async () => {
    db = await createThrowawayDatabase(ADMIN_URL);
    admin = new pg.Pool({ connectionString: db.url, max: 2 });
    worker = new pg.Pool({ connectionString: db.url, max: 3, options: '-c role=latest_update_worker' });
  });
  afterAll(async () => {
    await worker?.end();
    await admin?.end();
    await db?.drop();
  });
  beforeEach(async () => {
    await q('truncate atlas.latest_update_items, atlas.latest_updates, atlas.latest_update_runs, atlas.item_signals, atlas.entity_items, atlas.signals, atlas.entities cascade');
  });

  describe('item editions',()=>{
    const opts=()=>{
      const config=loadRunConfig({});
      const llm:Llm=async ([,data])=>{
        const {itemId,revision,options}=JSON.parse(data.content);
        const choices=options.filter((c:{section:string})=>['headline','summary','context'].includes(c.section))
          .map((c:{index:number})=>c.index);
        return JSON.stringify({itemId,revision,choices});
      };
      return {llm,config,research:async()=>[]};
    };
    async function setup() {
      const subject=await entity('alpha');
      const sig=await signal('The exchange confirmed a move.');
      const id=await entityItem(subject,'A market moved',new Date(Date.now()-60000).toISOString(),
        {signalId:sig,summary:'The exchange confirmed a move.'});
      await q('update atlas.entity_items set story_override=true where id=$1',[id]);
      return {subject,id,sig};
    }
    async function read(sql:string,params:unknown[]=[]) {
      const service=new pg.Client({connectionString:db.url,options:'-c role=service_role'});
      await service.connect();
      try {return (await service.query(sql,params)).rows;} finally {await service.end();}
    }
    async function publishStory(id:string, prior:string|null=null, title:string|null=null, revision=1) {
      const em=new pg.Client({connectionString:db.url,options:'-c role=entity_worker'});
      await em.connect();
      try {
        return (await em.query('select atlas.publish_entity_story($1,$2,$3,$4) as status',
          [id,revision,prior,title])).rows[0].status;
      } finally {await em.end();}
    }
    it('projects the accepted story once with an earlier public source and no legacy publication',async()=>{
      const {subject,id,sig}=await setup();
      const title='Applications opened';
      const previous=await signal(title);
      const prior=await entityItem(subject,title,new Date(Date.now()-120000).toISOString(),{signalId:previous});
      await q('update atlas.entity_items set story_override=true where id=$1',[prior]);
      const detail=async()=>(await read('select * from atlas.story_item_reports where item_id=$1',[id]))[0];
      await expect(worker.query('select atlas.publish_entity_story($1,1,null,null)',[id]))
        .rejects.toMatchObject({code:'42501'});
      await expect(read('select atlas.publish_entity_story($1,1,null,null)',[id]))
        .rejects.toMatchObject({code:'42501'});
      expect(await publishStory(id,prior,title,2)).toBe('stale');
      expect(await publishStory(id,prior,title)).toBe('published');
      expect(await publishStory(id)).toBe('already_published');
      const row=await detail();
      expect(row.report).toMatchObject({headline:row.original_title,summary:row.original_text,sourceIds:[sig],context:title,
        cited:[{kind:'history',itemId:prior,revision:'1',sourceId:previous,text:title}],
        claims:[{section:'headline',evidenceIds:['item:'+id+':1']},{section:'summary',evidenceIds:['item:'+id+':1']},
          {section:'context',text:title,evidenceIds:['history:'+prior]}]});
      expect(row.history_origins).toMatchObject([{itemId:prior,sourceId:previous}]);
      expect(await count('item_edition_receipts')).toBe(1);
      expect(await count('latest_updates')).toBe(0);
      expect(await count('notification_events')).toBe(0);
      await q('update atlas.entity_items set story_override=false where id=$1',[prior]);
      expect((await detail()).report).toBeNull();
      expect(await publishStory(prior)).toBe('stale');
      await q("update atlas.entity_items set title='Correction' where id=$1",[id]);
      expect(await publishStory(id)).toBe('stale');
      expect(await publishStory(id,null,null,2)).toBe('stale');
    });
    it('omits unrelated, changed or later context and skips replay and unavailable origins',async()=>{
      const {subject,id}=await setup();
      const other=await entity('other');
      const add=async (entityId:string,ago:number)=>{
        const item=await entityItem(entityId,'Original',new Date(Date.now()-ago).toISOString(),
          {signalId:await signal('Original'),summary:'Source copy.'});
        await q('update atlas.entity_items set story_override=true where id=$1',[item]);
        return item;
      };
      const unrelated=await add(other,120000);
      const earlier=await add(subject,120000);
      const later=await add(subject,1000);
      for(const [prior,title] of [[unrelated,'Original'],[earlier,'Invented'],[later,'Original']]) {
        const target=await add(subject,60000);
        expect(await publishStory(target,prior,title)).toBe('published');
        const [row]=await read('select report from atlas.story_item_reports where item_id=$1',[target]);
        expect(row.report.context).toBeUndefined();
        expect(row.report.cited).toEqual([]);
      }
      const [{replay}]=await q<{replay:string}>(`insert into atlas.entity_items
        (item_key,title,summary,main_entity_id,occurred_at,signal_id,story_override,replay_batch_id)
        values ('replay','Replayed','Old copy',$1,now(),$2,true,atlas.uuidv7()) returning id as replay`,
        [subject,await signal('Replayed')]);
      await q("insert into atlas.item_signals(item_id,signal_id,role) select id,signal_id,'origin' from atlas.entity_items where id=$1",[replay]);
      expect(await publishStory(replay)).toBe('stale');
      await q('delete from atlas.item_signals where item_id=$1',[id]);
      expect(await publishStory(id)).toBe('stale');
    });
    async function attachMeasurement(subject:string,id:string,origin:boolean,revision=1) {
      const observationId=(++n).toString(16).padStart(64,'0');
      const investigationId='a'+observationId.slice(1);
      const receiptId='b'+observationId.slice(1);
      const handoff=marketHandoffKey(investigationId,1);
      const source='market:'+receiptId;
      const at=Date.now()-30000;
      const measurement={instrument:'EXAMPLE perp',metric:'change',value:revision===1 ? 10 : 12,
        period:'1h',unit:'%',from:at-3600000,through:at};
      // Seed the frozen investigation and watch decision. Queue under the
      // real producer policy, then apply the correction under the EM role.
      const windowId='window:'+observationId;
      const payload=marketHandoffSchema.parse({
        kind:'market',schema_version:1,key:handoff,policy:'market-watch-v1',evidenceVersion:1,
        investigationId,observationId,receiptId,entityId:subject,windowId,evidenceIds:[windowId],
        instrument:{verified:true,assetId:'01900000-0000-4000-8000-000000000009',instrumentId:'EXAMPLE',
          provider:'hyperliquid',venue:'hyperliquid',market:'perp',currency:'USD',baseUnit:'EXAMPLE'},
        start:measurement.from,close:at,availableAt:at+1,cutoff:at+2,direction:'up',changePct:measurement.value,
        origin:{provider:'hyperliquid',references:['hl:EXAMPLE:1']},
      });
      const report={kind:'entity',entityId:subject,investigationId,instrument:{target:{instrument:payload.instrument}},
        window:{id:windowId,start:payload.start,close:at,retrievedAt:payload.availableAt,references:payload.origin.references},
        observation:{changePct:measurement.value,direction:payload.direction},
        facts:[{status:'supported',observedAt:at,publishedAt:at,availableAt:payload.availableAt,
          evidenceIds:payload.evidenceIds,references:payload.origin.references}]};
      const receipt={id:receiptId,observationId,evidenceVersion:1,eligible:true,kind:'decision',
        decision:'publish',policy:payload.policy};
      const client=await admin.connect();
      try {
        await client.query('begin');
        await client.query(`insert into atlas.market_investigations
          (hour_ms,candidate_key,observation_id,version,cutoff_ms,historical,report)
          values ($1,$2,$2,1,$3,false,$4)`,[Math.floor(payload.cutoff/3600000)*3600000,observationId,payload.cutoff,report]);
        await client.query('set local role market_analyst_worker');
        await client.query(`insert into atlas.market_watch_events(id,observation_id,version,eligible,receipt)
          values ($1,$2,1,true,$3)`,[receiptId,observationId,receipt]);
        await client.query(`insert into atlas.market_handoffs(handoff_key,receipt_id,original_key,mode,payload)
          values ($1,$2,$1,'live',$3)`,[handoff,receiptId,payload]);
        await client.query('set local role entity_worker');
        await client.query(`insert into atlas.item_event_claims
          (item_id,entity_id,handoff_key,story_revision,is_origin,correction,event)
          values ($1,$2,$3,$4,$5,$6,'{}')`,[id,subject,handoff,revision,origin,revision>1]);
        await client.query(`insert into atlas.market_item_evidence
          (item_id,entity_id,handoff_key,story_revision,is_origin,correction,source_id,provider,
           reference,observed_ms,published_ms,available_ms,measurement)
          values ($1,$2,$3,$4,$5,$6,$7,'hyperliquid','hl:EXAMPLE:1',$8,$8,$8::bigint+1,$9)`,
          [id,subject,handoff,revision,origin,revision>1,source,at,measurement]);
        if(revision>1) await client.query(
          "select atlas.correct_market_story($1,$2,'Corrected move','The exchange corrected the figure.','verified')",
          [id,handoff]);
        await client.query('update atlas.market_handoffs set item_id=$1,outcome=$2 where handoff_key=$3',
          [id,revision>1?'corrected':origin?'story':'attached',handoff]);
        await client.query('commit');
      } catch(error) {
        await client.query('rollback');
        throw error;
      } finally {client.release();}
      return {source,handoff};
    }
    async function marketFirst() {
      const subject=await entity('example');
      const at=Date.now()-60000;
      const id=await entityItem(subject,'A market moved',new Date(at).toISOString(),
        {summary:'The instrument rose during the hour.'});
      const {source,handoff}=await attachMeasurement(subject,id,true);
      await q('update atlas.entity_items set item_key=$2,story_automated=true where id=$1',[id,handoff]);
      return {id,subject,at,source};
    }
    it('publishes a market origin once across editors and attributes late news without another alert',async()=>{
      const {id,subject,at,source}=await marketFirst();
      const [{input}]=(await worker.query<{input:ItemBrief}>('select input from atlas.pending_item_reports(1,24)')).rows;
      expect(input.item).toMatchObject({itemId:id,entityId:subject,sourceIds:[source],eventAt:at});
      const edit=await editAcceptedItem(buildReportBrief(input,[],[]),opts().llm);
      if(edit.kind!=='draft') throw Error('missing market draft');
      expect(edit.draft.summary).toContain('EXAMPLE perp change (1h) was 10%');
      for(const change of [{sourceIds:['made-up']},{cited:[{...edit.draft.cited[0],value:1000}]}]) {
        const {rows}=await worker.query('select atlas.publish_item_report($1) as result',[{...edit.draft,...change}]);
        expect(rows).toEqual([{result:'stale'}]);
      }
      const jobs=await Promise.all([runItemReports(worker,opts()),runItemReports(worker,opts())]);
      expect(jobs.reduce((n,v)=>n+v.published,0)).toBe(1);
      expect(await count('signals')).toBe(0);
      const sig=await signal('Private article text.','https://news.example/report');
      await q("insert into atlas.item_signals(item_id,signal_id,role) values ($1,$2,'origin')",[id,sig]);
      await q(`insert into atlas.item_event_claims(item_id,entity_id,signal_id,story_revision,is_origin,event)
        values ($1,$2,$3,1,false,'{}')`,[id,subject,sig]);
      expect((await runItemReports(worker,opts())).published).toBe(0);
      const [item]=await read('select * from atlas.story_item_reports');
      expect(item.origin).toMatchObject({sourceId:source,reference:null,provider:'hyperliquid'});
      expect(item.origin.support).toMatchObject([{kind:'measurement',value:10},
        {kind:'news',sourceId:sig,reference:'https://news.example/report'}]);
      expect(JSON.stringify(item)).not.toContain('Private article');
      expect(item.report).toEqual({...edit.draft,cutoff:item.report.cutoff});
      expect(item.occurred_at.getTime()).toBe(at);
      expect(await count('item_editions')).toBe(1);
      expect(await q('select development_id from atlas.item_edition_receipts')).toEqual([{development_id:id}]);
      const legacy=await runOnce({store:createPgStore(worker),...opts()});
      expect(legacy.candidates).toBe(0);
      expect(await count('notification_events')).toBe(0);
      await expect(worker.query('select * from atlas.market_item_evidence')).rejects.toMatchObject({code:'42501'});
      await expect(read('select * from atlas.item_edition_support')).rejects.toMatchObject({code:'42501'});
    });
    it('attaches late measurements to news and publishes a verified correction against its original receipt',async()=>{
      const {subject,id,sig}=await setup();
      expect((await runItemReports(worker,opts())).published).toBe(1);
      const item=async()=>(await read('select * from atlas.story_item_reports where item_id=$1',[id]))[0];
      const original=await item();
      await attachMeasurement(subject,id,false);
      expect((await item()).origin.support).toMatchObject([{kind:'measurement',value:10}]);
      expect((await item()).report).toEqual(original.report);
      expect((await runItemReports(worker,opts())).published).toBe(0);
      const {source}=await attachMeasurement(subject,id,false,2);
      expect((await item()).report).toBeNull();
      expect((await runItemReports(worker,opts())).published).toBe(1);
      const corrected=await item();
      expect(corrected.revision).toBe('2');
      expect(corrected.occurred_at).toEqual(original.occurred_at);
      expect(corrected.origin.sourceId).toBe(sig);
      expect(corrected.origin.support).toMatchObject([{sourceId:source,value:12}]);
      expect(corrected.report.cited).toMatchObject([{sourceId:source,value:12}]);
      expect(await q('select report from atlas.item_editions where revision=1')).toEqual([{report:original.report}]);
      expect(await q('select development_id from atlas.item_edition_receipts')).toEqual([{development_id:sig}]);
      expect(await count('notification_events')).toBe(0);
    });
    it('keeps legacy news readable during rollback and recovers market attribution without replay',async()=>{
      const {id}=await marketFirst();
      const news=await setup();
      expect((await runItemReports(worker,opts())).published).toBe(2);
      const version='20261230131000_atlas_market_item_editions';
      const up=await readFile(join(MIGRATIONS_DIR,version+'.sql'),'utf8');
      const down=await readFile(join(ROLLBACKS_DIR,version+'.down.sql'),'utf8');
      await admin.query(down);
      try {
        const [row]=await read('select origin,report from atlas.story_item_reports where item_id=$1',[news.id]);
        expect(row.origin.sourceId).toBe(news.sig);
        expect(row.report.headline).toBe('A market moved');
        expect((await worker.query('select id from atlas.entity_items')).rows).toEqual([{id:news.id}]);
      } finally {await admin.query(up);}
      const [restored]=await read('select origin,report from atlas.story_item_reports where item_id=$1',[id]);
      expect(restored.origin.provider).toBe('hyperliquid');
      expect(restored.report.summary).toContain('10%');
      expect((await runItemReports(worker,opts())).published).toBe(0);
      expect(await count('item_edition_receipts')).toBe(2);
    });
    it('keeps partial legacy records readable and rotates failed briefs behind untried revisions',async()=>{
      const {id,subject}=await setup();
      const text='An exchange published a note.';
      const bad=await entityItem(subject,'  ',new Date(Date.now()-1000).toISOString(),
        {signalId:await signal(text),summary:text});
      await q('update atlas.entity_items set story_override=true where id=$1',[bad]);
      const options=opts();
      options.config={...options.config,maxPerRun:1};
      const rows=await read('select original_title,original_text from atlas.story_item_reports where item_id=$1',[bad]);
      expect(rows).toEqual([{original_title:text,original_text:text}]);
      expect(await runItemReports(worker,options)).toMatchObject({published:0,fallback:1});
      expect(await runItemReports(worker,options)).toMatchObject({published:1,fallback:0});
      expect(await q('select item_id from atlas.item_edition_heads')).toEqual([{item_id:id}]);
      await expect(worker.query('delete from atlas.item_edition_attempts')).rejects.toMatchObject({code:'42501'});
    });
    it('commits once across concurrent workers, preserves evidence and rejects stale versions',async()=>{
      const {id,subject}=await setup();
      const [row]=await q<{input:ItemBrief}>('select input from atlas.pending_item_reports(2,24)');
      expect(row.input.item.itemId).toBe(id);
      const first=await editAcceptedItem(row.input,opts().llm);
      if(first.kind!=='draft') throw Error('missing fixture draft');
      const jobs=await Promise.all([runItemReports(worker,opts()),runItemReports(worker,opts())]);
      expect(jobs.reduce((n,v)=>n+v.published,0)).toBe(1);
      expect(await count('item_editions')).toBe(1);
      expect((await runItemReports(worker,opts())).published).toBe(0);
      const [detail]=await read('select * from atlas.story_item_reports where entity_id=$1 and item_id=$2',[subject,id]);
      expect(detail.report.headline).toBe('A market moved');
      expect(detail.origin.reference).toBe('https://example.com/a');
      expect(detail.current_assets).toEqual([]);
      expect(await count('notification_events')).toBe(0);
      await q('update atlas.entity_items set story_revision=story_revision+1 where id=$1',[id]);
      expect((await runItemReports(worker,{...opts(),llm:async()=>'{'})).fallback).toBe(1);
      expect((await read('select report from atlas.story_item_reports'))[0].report).toBeNull();
      expect((await runItemReports(worker,opts())).published).toBe(1);
      expect(await count('item_editions')).toBe(2);
      expect(await count('item_edition_receipts')).toBe(1);
      const late=await worker.query('select atlas.publish_item_report($1) as result',[first.draft]);
      expect(late.rows[0].result).toBe('stale');
      await expect(worker.query('delete from atlas.item_editions')).rejects.toMatchObject({code:'42501'});
      await q('update atlas.entity_items set story_override=false where id=$1',[id]);
      expect(await read('select item_id from atlas.story_item_reports')).toEqual([]);
    });
    it('stores only selected evidence and hides reports when a historical citation is revoked',async()=>{
      const {id,subject}=await setup();
      const prior=await entityItem(subject,'A proposal was submitted',new Date(Date.now()-120000).toISOString(),
        {signalId:await signal('The proposal reached a vote.'),summary:'The original proposal.'});
      await q('update atlas.entity_items set story_override=true where id=$1',[prior]);
      const options=opts();
      const cutoff=Date.now();
      const evidence={entityId:subject,id:'test-evidence',provider:'llama',selector:'testnet',definition:'llama.protocol.tvl',
        period:'instant',unit:'USD',value:900,availableAt:cutoff,observedAt:cutoff,reference:'https://example.org/record',
        version:'research-v1' as const,capability:'tvl',binding:'test-pin'};
      const jobs=await runItemReports(worker,{...options,jev:async()=>({choice:'none',probabilities:{}}),
        research:async()=>[{capability:'tvl',status:'available',evidence}]});
      expect(jobs.published).toBe(2);
      const rows=()=>read('select report, history_origins from atlas.story_item_reports where item_id=$1',[id]);
      const [result]=await rows();
      expect(result.report.cited.map((c:{id:string})=>c.id)).toEqual(['history:'+prior,'test-evidence']);
      expect(result.history_origins[0].itemId).toBe(prior);
      expect(result.report.summary).toContain('900 USD');
      await q('update atlas.entity_items set story_override=false where id=$1',[prior]);
      expect(await rows()).toEqual([{report:null,history_origins:[]}]);
    });
    it('distinguishes item-time associations from the current verified registry',async()=>{
      const {id,subject,sig}=await setup();
      const db=await admin.connect();
      try {
        await db.query('begin');
        await db.query(`create table atlas.assets(id uuid primary key,name text,symbol text,type text)`);
        expect((await db.query('select current_assets from atlas.story_item_reports')).rows).toEqual([{current_assets:[]}]);
        await db.query(`alter table atlas.entities add column primary_asset_id uuid;
          insert into atlas.assets values ('01900000-0000-4000-8000-000000000001','Primary','A','equity'),
            ('01900000-0000-4000-8000-000000000002','Related','B','spot');
          update atlas.entities set primary_asset_id='01900000-0000-4000-8000-000000000001';`);
        await db.query(`update atlas.entity_items set item_key=signal_id||':alpha',
          occurred_at=(select occurred_at from atlas.signals where signal_id=$1),story_legacy=false where id=$2`,[sig,id]);
        await db.query(`insert into atlas.decisions(schema_version,signal_id,analyst_version,decision,reason,targets,handoff,em_status,em_done_at)
          select 1,signal_id,'a','keep','test','[]','{"entity":{"slug":"alpha"}}','pending',null from atlas.entity_items where id=$1`,[id]);
        await db.query(`update atlas.decisions d set em_status='story',em_done_at=i.created_at
          from atlas.entity_items i where i.id=$1 and i.signal_id=d.signal_id`,[id]);
        await db.query(`insert into atlas.item_asset_runs(entity_id,item_id,revision,signal_id,event_at,first_cutoff,recorded_at,status)
          select main_entity_id,id,story_revision,signal_id,occurred_at,now(),now(),'completed' from atlas.entity_items where id=$1`,[id]);
        await db.query(`insert into atlas.item_asset_evidence(entity_id,item_id,revision,asset_id,category,reason,observed_at,expires_at,recorded_at)
          select main_entity_id,id,story_revision,'01900000-0000-4000-8000-000000000002','technical','Published research',
          now()-interval '1 minute',now()+interval '1 hour',now() from atlas.entity_items where id=$1`,[id]);
        const {rows:[detail]}=await db.query('select * from atlas.story_item_reports where item_id=$1',[id]);
        expect(detail.current_assets.map((a:{symbol:string})=>a.symbol)).toEqual(['A','B']);
        expect(detail.item_assets[1]).toMatchObject({sourceItemId:id,reason:'Published research',role:'secondary'});
        const {rows:[future]}=await db.query("select atlas.story_report_assets($1,now()+interval '2 hour') as assets",[subject]);
        expect(future.assets).toHaveLength(1);
        expect(future.assets[0].role).toBe('primary');
      } finally {await db.query('rollback');db.release();}
    });
    it('keeps a cited market observation after a cache eviction and retries a rolled-back commit',async()=>{
      const {id,subject}=await setup();
      const [row]=await q<{input:ItemBrief}>('select input from atlas.pending_item_reports(1,24)');
      const end=row.input.item.eventAt;
      const snapshot={
        itemId:id,entityId:subject,assetId:'01900000-0000-4000-8000-000000000009',revision:'1',eventAt:end,cutoff:end,
        instrument:{assetId:'01900000-0000-4000-8000-000000000009',instrumentId:'sample',market:'spot',
          currency:'USD',provider:'coingecko'},
        end:{price:120,reference:'cg:sample:end',status:'available',observedAt:end,retrievedAt:end},
        windows:{'1h':{start:{price:100,reference:'cg:sample:start',status:'available',
          observedAt:end-3600000,retrievedAt:end},changePct:{value:100*(120/100-1)}}},
      };
      await q(`insert into atlas.item_market_evidence(item_id,revision,asset_id,instrument,cutoff,policy,snapshot)
        values($1,1,$2,'sample',now(),'item-market-v1',$3)`,[id,snapshot.assetId,snapshot]);
      await q(`create function public.fail_edition_fixture() returns trigger language plpgsql as $$
        begin raise exception 'before commit'; end $$;
        create trigger fail_edition_fixture before insert on atlas.item_edition_receipts
        for each row execute function public.fail_edition_fixture()`);
      try {
        expect((await runItemReports(worker,opts())).failed).toBe(1);
        expect(await count('item_editions')).toBe(0);
        expect(await count('item_edition_heads')).toBe(0);
      } finally {
        await q('drop trigger fail_edition_fixture on atlas.item_edition_receipts');
      }
      expect((await runItemReports(worker,opts())).published).toBe(1);
      await q('delete from atlas.item_market_evidence');
      const [visible]=await read('select report from atlas.story_item_reports');
      expect(visible.report.summary).toContain('20%');
      expect(visible.report.cited).toHaveLength(2);
      expect(visible.report.cited[1].reference).toContain('cg:sample:start');
    });
    it('resolves only live, proven and visible legacy associations',async()=>{
      const {id,subject}=await setup();
      const [update]=await q<{id:string}>(`with r as (
        insert into atlas.latest_update_runs(entity_id,newest_entity_item_id,decision,reason,check_failures,attempt)
        values($1,$2,'published','test','[]',1) returning id)
        insert into atlas.latest_updates(entity_id,headline,body,newest_entity_item_id,editor_version,model,run_id,visibility)
        select $1,'headline','body',$2,'legacy','offline',id,'live' from r returning id`,[subject,id]);
      const links=()=>read('select * from atlas.story_latest_destinations');
      expect(await links()).toEqual([{latest_id:update.id,item_id:null,story_slug:null}]);
      await q('insert into atlas.latest_update_items values($1,$2)',[update.id,id]);
      expect(await links()).toEqual([{latest_id:update.id,item_id:id,story_slug:'alpha'}]);
      await q("update atlas.latest_updates set visibility='dark'");
      expect(await links()).toEqual([]);
      await q("update atlas.latest_updates set visibility='live'");
      await q('update atlas.entity_items set story_override=false where id=$1',[id]);
      expect(await links()).toEqual([]);
    });
  });

  // The model: writes a good draft citing the entity's newest item, or whatever `reply` says.
  const goodWrite = (itemId: string) => JSON.stringify({
    decision: 'write', reason: 'new number', title: 'Bitcoin slips on ETF outflows',
    body: 'Bitcoin fell below $75,000 as ETF outflows reached $2.1 billion, with IBIT driving 78% of the exit.\n\nSpot funds have seen steady selling through the week.',
    claims: [{ text: 'ETF outflow of $2.1 billion', source_item_id: itemId, source_signal_id: null }],
  });
  const BTC_SUMMARY = 'BTC lost $75,000 as ETF outflows swelled to $2.1 billion, with IBIT alone 78% of the withdrawals, ahead of the Dec 10 Fed decision.';

  it('recovers a committed live post after interruption exactly once and rechecks visibility', async () => {
    const e = await entity('bitcoin');
    const sig = await signal('Bitcoin slips below $75,000 as ETF outflows hit $2.1 billion; IBIT 78%');
    const id = await entityItem(e, 'Bitcoin slips below $75,000', new Date(Date.now() - 60000).toISOString(),
      { summary: BTC_SUMMARY, signalId: sig });
    const draft = JSON.parse(goodWrite(id));
    const llm = async () => JSON.stringify({
      ...draft, notification: { importance: 82, audience: 'general', headline: draft.title, body: draft.body.split('\n')[0] },
    });
    const config = cfg({ LATEST_UPDATES_VISIBILITY: 'live', LATEST_UPDATES_NOTIFICATIONS_ENABLED: 'true' });
    const store = createPgStore(worker);
    const interrupted = { ...store, completeBatch: async () => { throw Error('interrupted'); } };
    expect((await runOnce({ store: interrupted, config, llm })).published).toBe(1);
    expect(await count('notification_events')).toBe(1);
    expect(await count('notification_candidates')).toBe(0);
    await q("update atlas.notification_batches set recover_after = now() - interval '1 second'");
    await runOnce({ store, config, llm });
    await runOnce({ store, config, llm });
    expect(await q('select development_id, slug, importance from atlas.notification_candidates'))
      .toEqual([{ development_id: sig, slug: 'bitcoin', importance: 82 }]);
    await q("update atlas.latest_updates set visibility = 'dark'");
    expect(await count('notification_candidates')).toBe(0);
  });

  it('persists approved presentation intent and binds the chart to the cited event hour', async () => {
    const e = await entity('solana');
    const body = 'SOL fell to $59.93 over the past 24 hours.';
    const id = await entityItem(e, body, hoursAgo(1.5));
    const llm = async () => JSON.stringify({
      decision: 'write', reason: 'new move', title: 'SOL fell to $59.93', body, priceWindowHours: 24,
      priceWindowEndsAt: '2099-01-01T00:00:00Z', actionKinds: ['swap', 'invalid', 'swap', 'spot'],
      claims: [{ text: body, source_item_id: id, source_signal_id: null }],
    });
    const result = await runOnce({ store: createPgStore(worker), llm, config: cfg(), now: () => NOW });
    expect(result).toMatchObject({ published: 1, failed: 0 });
    expect(await q('select body, price_window_hours, price_window_ends_at, action_kinds from atlas.latest_updates')).toEqual([{
      body, price_window_hours: 24, price_window_ends_at: new Date(hoursAgo(2)), action_kinds: ['swap', 'spot'],
    }]);
  });

  describe('eligibility (window on occurred_at only)', () => {
    it('picks entities whose newest item occurred inside the window; null, future, old and inactive are not eligible even when created a minute ago', async () => {
      const ok = await entity('ok');
      const old = await entity('old');
      const nul = await entity('nul');
      const fut = await entity('fut');
      const inactive = await entity('inactive', 'retired');
      const mergedItem = await entity('merged-item');
      const justCreated = hoursAgo(0.01);
      const okItem = await entityItem(ok, 'ok item', hoursAgo(3), { createdAt: justCreated });
      await entityItem(old, 'old item', hoursAgo(30), { createdAt: justCreated });
      await entityItem(nul, 'null item', null, { createdAt: justCreated });
      await entityItem(fut, 'future item', new Date(NOW.getTime() + 3_600_000).toISOString(), { createdAt: justCreated });
      await entityItem(inactive, 'inactive entity item', hoursAgo(2), { createdAt: justCreated });
      const survivor = await entityItem(mergedItem, 'survivor, outside the window', hoursAgo(30));
      const merged = await entityItem(mergedItem, 'merged item', hoursAgo(2), { createdAt: justCreated });
      await q("update atlas.entity_items set status = 'merged', merged_into_id = $1 where id = $2", [survivor, merged]);

      const c = await createPgStore(worker).listCandidates({ now: NOW, windowHours: 24, limit: 25 });
      expect(c.map((x) => [x.slug, x.newestItemId])).toEqual([['ok', okItem]]);
    });

    it('LATEST_UPDATES_WINDOW_HOURS changes only the length', async () => {
      const e = await entity('e');
      await entityItem(e, 'thirty hours old', hoursAgo(30));
      const store = createPgStore(worker);
      expect(await store.listCandidates({ now: NOW, windowHours: 24, limit: 25 })).toHaveLength(0);
      expect(await store.listCandidates({ now: NOW, windowHours: 48, limit: 25 })).toHaveLength(1);
    });

    it('the newest item is the candidate key; oldest candidate first; the cap applies', async () => {
      const a = await entity('a');
      const b = await entity('b');
      const c = await entity('c');
      await entityItem(a, 'a old', hoursAgo(20));
      const aNew = await entityItem(a, 'a new', hoursAgo(10));
      const bNew = await entityItem(b, 'b', hoursAgo(15));
      const cNew = await entityItem(c, 'c', hoursAgo(5));
      const store = createPgStore(worker);
      const all = await store.listCandidates({ now: NOW, windowHours: 24, limit: 25 });
      expect(all.map((x) => x.newestItemId)).toEqual([bNew, aNew, cNew]);
      const capped = await store.listCandidates({ now: NOW, windowHours: 24, limit: 2 });
      expect(capped.map((x) => x.newestItemId)).toEqual([bNew, aNew]);
    });
  });

  describe('decisions are final per (entity, newest item)', () => {
    it('published: a dark row with its items linked and a published run row; the second tick asks the model nothing and writes nothing', async () => {
      const e = await entity('bitcoin');
      const sig = await signal('Bitcoin slips below $75,000 as ETF outflows hit $2.1 billion; IBIT 78%');
      const newest = await entityItem(e, 'Bitcoin slips below $75,000 as IBIT drives 78% of a $2.1 billion ETF outflow wave', hoursAgo(2), { summary: BTC_SUMMARY, signalId: sig });
      const prior = await entityItem(e, 'Bitcoin ranges quietly', hoursAgo(40), { summary: 'A range of $78,000 to $87,000.' });
      let calls = 0;
      const llm = async () => { calls += 1; return goodWrite(newest); };

      const first = await runOnce({ store: createPgStore(worker), llm, config: cfg(), now: () => NOW });
      expect(first).toMatchObject({ candidates: 1, published: 1, failed: 0 });
      const updates = await q<{ visibility: string; newest_entity_item_id: string; model: string; editor_version: string; run_id: string; claims: unknown[] }>('select * from atlas.latest_updates');
      expect(updates).toHaveLength(1);
      expect(updates[0]).toMatchObject({ visibility: 'dark', newest_entity_item_id: newest, model: 'glm-5.3-flash', editor_version: 'latest-updates-v4',
        body: expect.stringContaining('Spot funds'), what_happened: null, how_we_got_here: null, what_to_watch: null });
      expect(updates[0]!.claims).toHaveLength(1);
      expect((await q('select entity_item_id from atlas.latest_update_items')).map((r) => r.entity_item_id)).toEqual([newest]);
      const runs = await q<{ decision: string; attempt: number; id: string }>('select * from atlas.latest_update_runs');
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ decision: 'published', attempt: 1, id: updates[0]!.run_id });
      void prior;

      const second = await runOnce({ store: createPgStore(worker), llm, config: cfg(), now: () => NOW });
      expect(second.candidates).toBe(0);
      expect(calls).toBe(1);
      expect(await count('latest_updates')).toBe(1);
      expect(await count('latest_update_runs')).toBe(1);
    });

    it.each([['hold'], ['skip']] as const)('%s is terminal: no second model call and no new run row until a newer item arrives', async (decision) => {
      const e = await entity('bitcoin');
      await entityItem(e, 'item one', hoursAgo(5));
      let calls = 0;
      const llm = async () => { calls += 1; return JSON.stringify({ decision, reason: 'r' }); };
      const store = createPgStore(worker);

      await runOnce({ store, llm, config: cfg(), now: () => NOW });
      await runOnce({ store, llm, config: cfg(), now: () => NOW });
      await runOnce({ store, llm, config: cfg(), now: () => NOW });
      expect(calls).toBe(1);
      expect(await count('latest_update_runs')).toBe(1);
      expect(await count('latest_updates')).toBe(0);

      await entityItem(e, 'item two, newer', hoursAgo(1));
      await runOnce({ store, llm, config: cfg(), now: () => NOW });
      expect(calls).toBe(2);
      expect(await count('latest_update_runs')).toBe(2);
    });

    it('a write that fails the bar is a hold row listing the failed checks, and writes no update', async () => {
      const e = await entity('bitcoin');
      const newest = await entityItem(e, 'Bitcoin news', hoursAgo(2), { summary: BTC_SUMMARY });
      const llm = async () => JSON.stringify({
        decision: 'write', reason: 'r', title: 'T', body: 'Bitcoin fell below $75,000 with a $99 billion ETF outflow.',
        claims: [{ text: 'c', source_item_id: newest, source_signal_id: null }],
      });
      await runOnce({ store: createPgStore(worker), llm, config: cfg(), now: () => NOW });
      const runs = await q<{ decision: string; reason: string; check_failures: Array<{ check: string }> }>('select * from atlas.latest_update_runs');
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ decision: 'hold', reason: 'write bar failed: numbers' });
      expect(runs[0]!.check_failures.map((f) => f.check)).toEqual(['numbers']);
      expect(await count('latest_updates')).toBe(0);
    });

    it('a repeat of the same pair is refused by the database and reported as already_decided with nothing written', async () => {
      const e = await entity('bitcoin');
      const newest = await entityItem(e, 'item', hoursAgo(2));
      const w = { entityId: e, newestItemId: newest, decision: 'hold' as const, reason: 'thin', checkFailures: [] };
      expect(await record(worker, w)).toEqual({ outcome: 'written', decision: 'hold', attempt: 1 });
      expect(await record(worker, w)).toEqual({ outcome: 'already_decided' });
      expect(await record(worker, { ...w, decision: 'skip' })).toEqual({ outcome: 'already_decided' });
      expect(await count('latest_update_runs')).toBe(1);
    });

    it('two runs racing on the same entity publish one update', async () => {
      const e = await entity('bitcoin');
      const newest = await entityItem(e, 'item', hoursAgo(2));
      const publish = { draft: { title: 't', body: 'w', claims: [], priceWindowHours: null, priceWindowEndsAt: null, actionKinds: [] }, itemIds: [newest], model: 'm', visibility: 'dark' as const };
      const w = { entityId: e, newestItemId: newest, decision: 'published' as const, reason: 'r', checkFailures: [], publish };
      const results = await Promise.all([record(worker, w), record(worker, w), record(worker, w)]);
      expect(results.filter((r) => r.outcome === 'written')).toHaveLength(1);
      expect(await count('latest_updates')).toBe(1);
      expect(await count('latest_update_runs')).toBe(1);
      expect(await count('latest_update_items')).toBe(1);
    });
  });

  describe('errors retry, then hold', () => {
    it('two error rows, then a hold with reason retries_exhausted; the attempt is the count of error rows; a newer item starts at 1', async () => {
      const e = await entity('bitcoin');
      await entityItem(e, 'item one', hoursAgo(5));
      let calls = 0;
      const llm = async () => { calls += 1; throw Object.assign(new Error('slow'), { name: 'TimeoutError' }); };
      const store = createPgStore(worker);
      const tick = () => runOnce({ store, llm, config: cfg(), now: () => NOW });

      expect(await tick()).toMatchObject({ error: 1, hold: 0 });
      expect((await store.listCandidates({ now: NOW, windowHours: 24, limit: 25 }))[0]!.errorCount).toBe(1);
      expect(await tick()).toMatchObject({ error: 1, hold: 0 });
      expect(await tick()).toMatchObject({ error: 0, hold: 1, retries_exhausted: 1 });
      expect(await tick()).toMatchObject({ candidates: 0 });
      expect(calls).toBe(3);

      const runs = await q<{ decision: string; attempt: number; reason: string }>('select decision, attempt, reason from atlas.latest_update_runs order by created_at, id');
      expect(runs.map((r) => [r.decision, r.attempt])).toEqual([['error', 1], ['error', 2], ['hold', 3]]);
      expect(runs[2]!.reason).toBe('retries_exhausted');
      expect(runs[0]!.reason).toBe('timeout: model timed out');
      expect(await count('latest_updates')).toBe(0);

      await entityItem(e, 'item two, newer', hoursAgo(1));
      expect(await tick()).toMatchObject({ error: 1 });
      const last = await q<{ decision: string; attempt: number }>('select decision, attempt from atlas.latest_update_runs order by created_at desc, id desc limit 1');
      expect(last[0]).toEqual({ decision: 'error', attempt: 1 });
    });

    it('bad JSON writes an error row and nothing else', async () => {
      const e = await entity('bitcoin');
      await entityItem(e, 'item', hoursAgo(5));
      await runOnce({ store: createPgStore(worker), llm: async () => 'not json', config: cfg(), now: () => NOW });
      const runs = await q<{ decision: string; reason: string }>('select decision, reason from atlas.latest_update_runs');
      expect(runs).toHaveLength(1);
      expect(runs[0]!.decision).toBe('error');
      expect(runs[0]!.reason).toMatch(/^bad_json:/);
      expect(await count('latest_updates')).toBe(0);
      expect(await count('latest_update_items')).toBe(0);
    });
  });

  describe('visibility comes from env at insert', () => {
    it.each([[{}, 'dark'], [{ LATEST_UPDATES_VISIBILITY: 'dark' }, 'dark'], [{ LATEST_UPDATES_VISIBILITY: 'live' }, 'live']] as const)('%j writes %s', async (env, expected) => {
      const e = await entity('bitcoin');
      const newest = await entityItem(e, 'Bitcoin news', hoursAgo(2), { summary: BTC_SUMMARY });
      await runOnce({ store: createPgStore(worker), llm: async () => goodWrite(newest), config: cfg(env), now: () => NOW });
      expect((await q<{ visibility: string }>('select visibility from atlas.latest_updates'))[0]!.visibility).toBe(expected);
    });
  });

  describe('cap and order across a run', () => {
    it('handles MAX_PER_RUN entities, oldest first, and the rest wait for the next tick', async () => {
      const ids: string[] = [];
      for (let i = 0; i < 5; i += 1) {
        const e = await entity(`e${i}`);
        ids.push(await entityItem(e, `item ${i}`, hoursAgo(20 - i * 2)));
      }
      const handled: string[] = [];
      const llm = async (m: Array<{ content: string }>) => { handled.push(/slug: (\S+)/.exec(m[1]!.content)![1]!); return '{"decision":"skip","reason":"r"}'; };
      const store = createPgStore(worker);
      const one = await runOnce({ store, llm, config: cfg({ LATEST_UPDATES_MAX_PER_RUN: '2', LATEST_UPDATES_CONCURRENCY: '1' }), now: () => NOW });
      expect(one.candidates).toBe(2);
      expect(handled).toEqual(['e0', 'e1']);
      await runOnce({ store, llm, config: cfg({ LATEST_UPDATES_MAX_PER_RUN: '2', LATEST_UPDATES_CONCURRENCY: '1' }), now: () => NOW });
      expect(handled).toEqual(['e0', 'e1', 'e2', 'e3']);
      expect(await count('latest_update_runs')).toBe(4);
    });
  });

  describe('what we last published feeds the next run', () => {
    it('the newest latest_updates row becomes the last update, and its items are not new again', async () => {
      const e = await entity('bitcoin');
      const sig = await signal('Bitcoin slips below $75,000 as ETF outflows hit $2.1 billion; IBIT 78%');
      const first = await entityItem(e, 'Bitcoin slips below $75,000 as IBIT drives 78% of a $2.1 billion ETF outflow wave', hoursAgo(6), { summary: BTC_SUMMARY, signalId: sig });
      await runOnce({ store: createPgStore(worker), llm: async () => goodWrite(first), config: cfg(), now: () => NOW });

      const second = await entityItem(e, 'Strategy buys 5,000 BTC', hoursAgo(1), { summary: 'Strategy bought 5,000 BTC.' });
      const store = createPgStore(worker);
      const [cand] = await store.listCandidates({ now: NOW, windowHours: 24, limit: 25 });
      expect(cand!.newestItemId).toBe(second);
      const bundle = await store.loadBundle(cand!, { now: NOW, windowHours: 24 });
      expect(bundle!.last_update).toMatchObject({ kind: 'published', title: 'Bitcoin slips on ETF outflows' });
      expect(bundle!.last_update!.text).toContain('78% of the exit.\n\nSpot funds have seen steady selling');
      expect(bundle!.now).toBe(NOW.toISOString());
      expect(bundle!.new_items.map((i) => i.id)).toEqual([second]);
      expect(bundle!.prior_items.map((i) => i.id)).toContain(first);
    });

    it('with no update yet, the newest earlier item is the last update; signals come from item_signals origin and the item itself', async () => {
      const e = await entity('bitcoin');
      const sigA = await signal('origin text A', 'https://example.com/a');
      const sigB = await signal('own signal B', 'https://example.com/b');
      const earlier = await entityItem(e, 'earlier', hoursAgo(40), { signalId: sigA });
      const fresh = await entityItem(e, 'fresh', hoursAgo(2), { signalId: null });
      await q('update atlas.entity_items set signal_id = $1 where id = $2', [sigB, fresh]);
      const store = createPgStore(worker);
      const [cand] = await store.listCandidates({ now: NOW, windowHours: 24, limit: 25 });
      const bundle = await store.loadBundle(cand!, { now: NOW, windowHours: 24 });
      expect(bundle!.last_update).toMatchObject({ kind: 'earlier_item', id: earlier });
      expect(bundle!.new_items.map((i) => i.id)).toEqual([fresh]);
      expect(bundle!.origin_signals.map((s) => s.signal_id).sort()).toEqual([sigA, sigB].sort());
      expect(bundle!.origin_signals[0]).toHaveProperty('numbers');
    });
  });

  describe('a kill mid-entity leaves no half-written rows', () => {
    const publish = (newest: string, extraItem?: string) => ({
      draft: { title: 't', body: 'w', claims: [], priceWindowHours: null, priceWindowEndsAt: null, actionKinds: [] }, itemIds: extraItem ? [newest, extraItem] : [newest], model: 'm', visibility: 'dark' as const,
    });

    it('loads ranked eligible links into the editor and fixes neutral UTC context at publication', async () => {
      const e = await entity('bitcoin');
      const newest = await entityItem(e, 'Spot funds see withdrawals', hoursAgo(2), {summary:BTC_SUMMARY});
      await q(`insert into atlas.entity_assets(entity_id,asset_key,rank,reason,set_by) values
        ($1,'unavailable',1,'excluded','model'),($1,'bitcoin',2,'verified','identity')`,[e]);
      const store = createPgStore(worker,async () => [...editorialIdentities]);
      let prompt = '';
      const llm = async (messages:{content:string}[]) => {
        prompt = messages[1]!.content;
        return goodWrite(newest);
      };
      expect(await runOnce({store,llm,config:cfg(),now:()=>NOW})).toMatchObject({published:1,failed:0});
      expect(prompt).toContain('RANKED ASSET KEYS: ["bitcoin"]');
      await q('delete from atlas.entity_assets');
      expect(await q(`select a.asset_key,a.context_kind,a.price_window_hours,a.action_kinds,a.display_name,a.display_symbol,
        a.price_window_ends_at=date_trunc('hour',u.published_at,'UTC') as closed
        from atlas.latest_update_assets a join atlas.latest_updates u on u.id=a.latest_update_id`)).toEqual([{
          asset_key:'bitcoin',context_kind:'market',price_window_hours:24,closed:true,
          action_kinds:['perps'],display_name:'Bitcoin',display_symbol:'BTC',
        }]);
    });

    it('saves attachments atomically and retains them after a link changes', async () => {
      const e = await entity('bitcoin');
      const newest = await entityItem(e, 'item', hoursAgo(2));
      await q("insert into atlas.entity_assets(entity_id,asset_key,rank,reason,set_by) values ($1,'bitcoin',1,'verified','identity')",[e]);
      const attachment = { assetKey:'bitcoin', sourceItemId:newest, priceWindowHours:2,priceWindowEndsAt:hoursAgo(2),actionKinds:[] };
      const base = publish(newest);
      const w = { entityId:e,newestItemId:newest,decision:'published' as const,reason:'r',checkFailures:[],
        publish:{ ...base,draft:{...base.draft,approvedAssets:[attachment]} } };
      const eligible = async () => [{assetKey:'bitcoin',symbol:'BTC',coinId:'bitcoin',name:'Bitcoin',mint:null,instrumentId:'coin:bitcoin'}];
      await expect(record(worker,{...w,publish:{...w.publish,itemIds:['01a1d000-0000-7000-8000-00000000dead']}},eligible)).rejects.toThrow();
      expect(await q('select * from atlas.latest_update_assets')).toHaveLength(0);
      await record(worker,w,eligible);
      await q('delete from atlas.entity_assets');
      expect((await q('select asset_key,ordinal,instrument_id,context_kind,price_window_hours from atlas.latest_update_assets'))[0]).toMatchObject({
        asset_key:'bitcoin',ordinal:1,instrument_id:'coin:bitcoin',context_kind:'evidence',price_window_hours:2});
    });

    it('a failure after the run and update rows are inserted rolls everything back', async () => {
      const e = await entity('bitcoin');
      const newest = await entityItem(e, 'item', hoursAgo(2));
      const bogus = '01a1d000-0000-7000-8000-00000000dead';
      await expect(record(worker, { entityId: e, newestItemId: newest, decision: 'published', reason: 'r', checkFailures: [], publish: publish(newest, bogus) })).rejects.toThrow(/foreign key/);
      expect(await count('latest_update_runs')).toBe(0);
      expect(await count('latest_updates')).toBe(0);
      expect(await count('latest_update_items')).toBe(0);
    });

    it('a connection killed before commit (as cron_restart would) leaves nothing, and the next tick starts clean', async () => {
      const e = await entity('bitcoin');
      const newest = await entityItem(e, 'item', hoursAgo(2));
      const victim = new pg.Client({ connectionString: db.url, options: '-c role=latest_update_worker' });
      await victim.connect();
      victim.on('error', () => {});
      const pid = (await victim.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]!.pid;
      await victim.query('begin');
      const run = await victim.query<{ id: string }>("insert into atlas.latest_update_runs (entity_id, newest_entity_item_id, decision, attempt) values ($1, $2, 'published', 1) returning id", [e, newest]);
      await victim.query(
        "insert into atlas.latest_updates (entity_id, headline, what_happened, how_we_got_here, what_to_watch, newest_entity_item_id, editor_version, model, run_id) values ($1, 'h', 'w', 'h', 'x', $2, 'v', 'm', $3)",
        [e, newest, run.rows[0]!.id]);
      await q('select pg_terminate_backend($1)', [pid]);
      await victim.end().catch(() => {});

      expect(await count('latest_update_runs')).toBe(0);
      expect(await count('latest_updates')).toBe(0);
      const c = await createPgStore(worker).listCandidates({ now: NOW, windowHours: 24, limit: 25 });
      expect(c).toHaveLength(1);
    });
  });

  describe('grants: the worker is insert-only', () => {
    it('permits service reads of the candidate view only', async () => {
      expect(await q(`select
        has_schema_privilege('service_role', 'atlas', 'usage') as schema_usage,
        has_table_privilege('service_role', 'atlas.notification_candidates', 'select') as candidates,
        has_table_privilege('service_role', 'atlas.notification_events', 'select') as events,
        has_table_privilege('authenticated', 'atlas.notification_candidates', 'select') as reader,
        has_table_privilege('anon', 'atlas.notification_candidates', 'select') as guest`))
        .toEqual([{ schema_usage: true, candidates: true, events: false, reader: false, guest: false }]);
    });

    const asWorker = async (sql: string, params: unknown[] = []) => worker.query(sql, params);

    it('can insert and select on the three new tables', async () => {
      const e = await entity('bitcoin');
      const i = await entityItem(e, 'item', hoursAgo(2));
      const run = (await asWorker("insert into atlas.latest_update_runs (entity_id, newest_entity_item_id, decision, attempt) values ($1, $2, 'skip', 1) returning id", [e, i])).rows[0]!.id as string;
      expect((await asWorker('select count(*)::int as n from atlas.latest_update_runs')).rows[0]!.n).toBe(1);
      expect(run).toBeTruthy();
    });

    it.each([
      ['UPDATE notification_batches', 'update atlas.notification_batches set recover_after = now()'],
      ['DELETE notification_events', 'delete from atlas.notification_events'],
      ['DELETE notification_completions', 'delete from atlas.notification_completions'],
      ['UPDATE latest_update_runs', "update atlas.latest_update_runs set reason = 'x'"],
      ['UPDATE latest_updates', "update atlas.latest_updates set visibility = 'live'"],
      ['UPDATE latest_update_items', 'update atlas.latest_update_items set entity_item_id = entity_item_id'],
      ['DELETE latest_update_runs', 'delete from atlas.latest_update_runs'],
      ['DELETE latest_updates', 'delete from atlas.latest_updates'],
      ['DELETE latest_update_items', 'delete from atlas.latest_update_items'],
      ['INSERT stories', 'insert into atlas.stories default values'],
      ['SELECT story_items', 'select * from atlas.story_items limit 1'],
      ['SELECT decisions', 'select * from atlas.decisions limit 1'],
      ['INSERT entities', "insert into atlas.entities (slug, name, type) values ('x', 'x', 'asset')"],
      ['INSERT entity_items', "insert into atlas.entity_items (item_key, title, main_entity_id) values ('x', 'x', gen_random_uuid())"],
      ['UPDATE entity_items', "update atlas.entity_items set title = 'x'"],
      ['DELETE signals', 'delete from atlas.signals'],
      ['INSERT item_signals', "insert into atlas.item_signals (item_id, signal_id, role) values (gen_random_uuid(), 'x', 'origin')"],
    ])('%s is refused by Postgres', async (_name, sql) => {
      await expect(asWorker(sql)).rejects.toMatchObject({ code: '42501' });
    });

    it('the runner never needs more than that: a whole publish run succeeds as the worker', async () => {
      const e = await entity('bitcoin');
      const newest = await entityItem(e, 'Bitcoin news', hoursAgo(2), { summary: BTC_SUMMARY });
      const s = await runOnce({ store: createPgStore(worker), llm: async () => goodWrite(newest), config: cfg(), now: () => NOW });
      expect(s.failed).toBe(0);
      expect(s.published).toBe(1);
    });
  });

  describe('the eval-only freeze query', () => {
    it('is a valid read-only SELECT on the real schema (empty result on an empty set)', async () => {
      const res = await admin.query<{ ents: unknown }>(freezeSql({ basis: 'created_at', hours: 72, until: '2026-11-14T01:00:00Z' }));
      expect(res.rows).toEqual([{ ents: null }]);
    });

    it('returns entities in the eval shape when there is data', async () => {
      const e = await entity('bitcoin');
      const sig = await signal('text', 'https://example.com/a');
      await entityItem(e, 'old', '2026-11-01T00:00:00Z', { createdAt: '2026-11-01T00:00:00Z' });
      await entityItem(e, 'new', '2026-11-09T00:00:00Z', { createdAt: '2026-11-13T00:00:00Z', signalId: sig });
      const res = await admin.query<{ ents: Array<{ slug: string; new_items: unknown[]; prior_items: unknown[]; last_update: { title: string }; origin_signals: unknown[] }> }>(
        freezeSql({ basis: 'created_at', hours: 72, until: '2026-11-14T01:00:00Z' }));
      const ent = res.rows[0]!.ents[0]!;
      expect(ent.slug).toBe('bitcoin');
      expect(ent.new_items).toHaveLength(1);
      expect(ent.last_update.title).toBe('old');
      expect(ent.origin_signals).toHaveLength(1);
    });
  });
});
