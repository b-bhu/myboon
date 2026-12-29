import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createThrowawayDatabase, type ThrowawayDatabase } from '../../../atlas-schema/src/index.js';
import { readDiscoverySnapshot } from '../discovery/snapshot.js';
import { fingerprint } from '../discovery/refresh.js';
import { applyPlan, applyUnit, approve, preview, rollback, status } from './replay.js';

const url = process.env.EM_TEST_ADMIN_URL?.trim() ?? '';
const old = '2020-02-01T00:00:00.000Z', again = '2020-02-02T00:00:00.000Z';
const story = (title:string) => JSON.stringify({decision:'story',title,summary:title+' impact',
  reason:'new consequence',readerValue:true,readerReason:'matters'});
const llm = async () => story('Verified event');
const operator = 'test-operator', reviewer = 'test-reviewer';
it.skipIf(!url)('keeps discovery readable before the history migration', async () => {
  const db=await createThrowawayDatabase(url,{before:'20261230080000_atlas_history_replay.sql'});
  const service=new pg.Pool({connectionString:db.url,options:'-c role=service_role'});
  try {
    expect((await service.query('select * from atlas.story_switch')).rows[0]).not.toHaveProperty('replay_isolated');
    expect((await readDiscoverySnapshot(service)).rows).toEqual([]);
  } finally { await service.end(); await db.drop(); }
});
describe.skipIf(!url)('isolated historical replay',() => {
  let db:ThrowawayDatabase;
  let admin:pg.Pool, service:pg.Pool, worker:pg.Pool, publisher:pg.Pool;
  let seq = 0;
  beforeAll(async () => {
    db = await createThrowawayDatabase(url);
    const pool = (role?:string) => new pg.Pool({connectionString:db.url,options:role ? '-c role='+role : undefined});
    admin=pool(); service=pool('service_role'); worker=pool('entity_worker'); publisher=pool('latest_update_worker');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await Promise.all([admin?.end(),service?.end(),worker?.end(),publisher?.end()]);
    await db?.drop();
  });
  async function seed(times:(string|null)[]=[old,again]) {
    const slug='blue-orchard-'+(++seq), name='Blue Orchard '+seq;
    const signals:string[]=[];
    let proposal:string|undefined;
    // Exercise real #1688 proposals, human review and #1689 mapping. Creation
    // is an independent fixture action, never an effect of replay.
    for (const [i,t] of times.entries()) {
      const sid=slug+'-'+i, text='Report '+sid;
      signals.push(sid);
      const ingested = new Date(Date.parse(t ?? old)+60_000).toISOString();
      await admin.query("insert into atlas.signals(signal_id,schema_version,source,source_id,type,text,occurred_at,fetched_at,created_at) values($1,1,'tokens_xyz',$1,'news',$2,$3,$4,$4)",[sid,text,t,ingested]);
      const signal={signal_id:sid,schema_version:1,source:'tokens_xyz',source_id:sid,type:'news',priority:0,
        occurred_at:t,fetched_at:ingested,text,numbers:{},link:null,raw_ids:{},unusual_score:null,excerpt:null,raw_hash:null,created_at:ingested};
      const h={signal_id:sid,signal,entity:null,decision:'keep',reason:'miss',analyst_version:'fixture',schema_version:1};
      const evidence={signal_id:sid,name,types:['organization','product'],original_source:'wire'+i,document_keys:['article'+i]};
      proposal=(await service.query("select atlas.save_entity_miss($1,$2)->>'id' as id",[h,evidence])).rows[0].id;
    }
    await service.query("select atlas.review_entity_proposal($1,'fixture','approved','verified')",[proposal]);
    const entityId=(await admin.query("insert into atlas.entities(slug,name,type,summary) values($1,$2,'organization','Modern business') returning id",[slug,name])).rows[0].id as string;
    const mapping=(await service.query("select atlas.approve_profile_identity($1,'public_company','fixture',$2) as id",[entityId,proposal])).rows[0].id;
    const {rows} = await admin.query("update atlas.decisions set em_status='parked',em_done_at=now() where signal_id=any($1) returning signal_id,id",[signals]);
    const selection=signals.map(s => ({entityId,decisionId:rows.find(r=>r.signal_id===s).id as string}));
    return {entityId,signals,mapping,selection,proposal};
  }
  const clock = async () => (await admin.query('select clock_timestamp() as now')).rows[0].now as Date;
  const items=async (entity:string) => (await admin.query('select * from atlas.entity_items where main_entity_id=$1 and replay_batch_id is not null order by occurred_at',[entity])).rows;
  async function state() {
    return (await admin.query("select (select count(*) from atlas.history) as logs,(select count(*) from atlas.history_replay_batches) as batches,(select count(*) from atlas.history_replay_events) as events,(select jsonb_agg(d order by d.id) from atlas.decisions d) as decisions,(select count(*) from atlas.entity_items) as items")).rows[0];
  }
  it('previews the complete snapshot read-only, freezes cutoffs, applies once and preserves live discovery and notifications',async () => {
    const recent = new Date((await clock()).getTime()-3600_000).toISOString();
    const test=await seed([old,again,recent,'2020-02-04T00:00:00Z','2020-02-05T00:00:00Z',null,'2020-02-07T00:00:00Z']);
    const {entityId,signals,selection}=test;
    await admin.query("update atlas.decisions set em_status=null where signal_id=$1",[signals[3]]);
    await admin.query("update atlas.decisions set em_status='claimed',em_claim_token=gen_random_uuid(),em_claim_expires_at=now()+interval '1 hour' where signal_id=$1",[signals[4]]);
    await admin.query("insert into atlas.entity_items(main_entity_id,item_key,title,signal_id,occurred_at,story_automated) values($1,'attached','Existing',$2,now()-interval '3 days',true)",[entityId,signals[3]]);
    const live=(await admin.query("insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at,story_automated) values($1,'ordinary','Live',now()-interval '2 days',true) returning id",[entityId])).rows[0].id;
    await admin.query("insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at,story_automated) values($1,'third','Third live',now()-interval '4 days',true)",[entityId]);
    await admin.query("insert into atlas.entity_knowledge(entity_id,batch_id,entity_type,fields,source_batch,recorded_at) values($1,'legacy','organization',$2,'fixture','2022-01-01')",
      [entityId,{description:{value:'Later profile',sources:['issuer']}}]);
    await admin.query('grant select on atlas.entity_knowledge to service_role');
    vi.stubEnv('ENTITY_MANAGER_PROFILE_APPROVALS',JSON.stringify([{entity_id:entityId,batch_id:'legacy',approved_at:'2023-01-01T00:00:00Z'}]));
    const mock=vi.fn().mockResolvedValueOnce(story('Opening'))
      .mockResolvedValueOnce(JSON.stringify({decision:'duplicate',duplicate_of:'plan:'+selection[0].decisionId,reason:'same opening'}))
      .mockResolvedValueOnce(JSON.stringify({decision:'park',reason:'context'}))
      .mockResolvedValueOnce(story('Distinct follow-up'));
    const before=await state();
    expect((await service.query('select * from atlas.story_switch')).rows[0].replay_isolated).toBe(true);
    const now=await clock();
    const plan=await preview(service,'all',{llm:mock,now});
    expect(await state()).toEqual(before);
    expect(plan.manifest.totals).toEqual({attach:2,duplicate:1,already_linked:1,unresolved:3});
    expect(plan.manifest.units.map(x=>x.reason)).toContain('active_claim');
    expect(plan.manifest.units.map(x=>x.reason)).toContain('invalid_event_time');
    expect(JSON.stringify(mock.mock.calls[0])).not.toMatch(/Modern business|Later profile|Existing|Distinct follow-up/);
    expect(JSON.stringify(mock.mock.calls[1])).toContain('Opening impact');
    expect(JSON.stringify(mock.mock.calls[3])).toContain('Later profile');
    expect(JSON.stringify(plan)).not.toMatch(/Later profile|raw_ids|Modern business/);
    const approval=await approve(service,plan,plan.digest,reviewer);
    // A normal item is visible to the real publisher and supplies a live alert.
    expect((await publisher.query('select id from atlas.entity_items where id=$1',[live])).rowCount).toBe(1);
    await admin.query("with r as (insert into atlas.latest_update_runs(entity_id,newest_entity_item_id,decision,attempt) values($1,$2,'published',1) returning id), u as (insert into atlas.latest_updates(entity_id,headline,body,newest_entity_item_id,editor_version,model,run_id,visibility) select $1,'Live','Body',$2,'v1','fixture',id,'live' from r returning id), b as (insert into atlas.notification_batches(id,recover_after) values(gen_random_uuid(),now()) returning id) insert into atlas.notification_events(batch_id,update_id,development_id,importance,audience,headline,body) select b.id,u.id,'live',90,'general','Live','Body' from b,u",[entityId,live]);
    await admin.query('insert into atlas.notification_completions(batch_id) select id from atlas.notification_batches');
    const visible = async () => ({
      ranked:fingerprint(await readDiscoverySnapshot(service)),
      recent:(await service.query('select * from atlas.story_recent_discovery')).rows,
      discovery:(await service.query('select * from atlas.story_discovery')).rows,
      updates:(await publisher.query('select id from atlas.entity_items order by id')).rows,
      alerts:(await admin.query('select * from atlas.notification_candidates')).rows,
      assets:(await admin.query('select * from atlas.item_asset_sources')).rows,
    });
    const prior=await visible();
    expect(prior.alerts).toHaveLength(1);
    expect(prior.recent[0].development).toBe('Live');
    const results=await Promise.all([applyPlan(service,plan,approval,operator),applyPlan(service,plan,approval,'another-operator')]);
    expect(results[0]).toMatchObject({total:7,completed:7,failures:0});
    expect(await visible()).toEqual(prior);
    const imported=await items(entityId);
    expect(imported.map(i=>i.title)).toEqual(['Opening','Distinct follow-up']);
    expect(imported[0].occurred_at.toISOString()).toBe(old);
    expect(imported[0].created_at.getTime()).toBeGreaterThan(Date.parse(recent));
    expect((await service.query('select signal_id from atlas.item_signals where item_id=$1',[imported[0].id])).rowCount).toBe(2);
    expect((await service.query('select title from atlas.public_story_items where main_entity_id=$1 order by occurred_at',[entityId])).rows[0].title).toBe('Opening');
    expect((await state()).decisions).toEqual(before.decisions);
    expect((await admin.query('select * from atlas.history_replay_sources where batch_id=$1 and ingested_at>occurred_at and imported_at>ingested_at',[approval.batchId])).rowCount).toBe(3);
    expect((await service.query('select * from atlas.history_replay_audit where batch_id=$1 and mutation_id is not null',[approval.batchId])).rowCount).toBe(3);
    await applyPlan(service,plan,approval,operator);
    expect(await rollback(service,approval.batchId,approval.batchId,operator)).toMatchObject({reverted:7,failures:0});
    expect(await items(entityId)).toHaveLength(0);
    const audit=await state();
    await rollback(service,approval.batchId,approval.batchId,operator);
    expect(await state()).toEqual(audit);
    expect(await visible()).toEqual(prior);
    vi.unstubAllEnvs();
  });
  it.each([undefined,'','   '])('preserves an explicit rejection with readerReason %j',async readerReason => {
    const {entityId,selection}=await seed();
    const plan=await preview(service,selection,{llm:async()=>JSON.stringify({
      decision:'story',title:'Hidden',summary:'Explicit rejection',reason:'not worth keeping',readerValue:false,readerReason,
    })});
    expect(plan.manifest.units[0]).toMatchObject({action:'unresolved',reason:'rejected: not worth keeping'});
    const auth=await approve(service,plan,plan.digest,reviewer);
    expect((await applyPlan(service,plan,auth,operator)).failures).toBe(0);
    expect(await items(entityId)).toHaveLength(0);
  });
  it.each(['signal','decision','direct link','secondary link'])('rechecks the prior source after a %s change before applying a dependent duplicate',async change => {
    const {selection,signals,entityId}=await seed();
    const model=vi.fn().mockResolvedValueOnce(story('Opening'))
      .mockResolvedValueOnce(JSON.stringify({decision:'duplicate',duplicate_of:'plan:'+selection[0].decisionId,reason:'same'}));
    const plan=await preview(service,selection,{llm:model});
    expect(plan.manifest.units.map(u=>u.action)).toEqual(['attach','duplicate']);
    const auth=await approve(service,plan,plan.digest,reviewer);
    expect(await applyUnit(service,auth,operator,0)).toBe('applied');
    if(change==='signal') await admin.query("update atlas.signals set text='replaced the source' where signal_id=$1",[signals[0]]);
    if(change==='decision') await admin.query("update atlas.decisions set reason='revised' where id=$1",[selection[0].decisionId]);
    if(change==='direct link') await admin.query("insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at,signal_id) values($1,'prior-direct','Live',now(),$2)",[(await seed()).entityId,signals[0]]);
    if(change==='secondary link') await admin.query("with i as (insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at) values($1,'prior-secondary','Live',now()) returning id) insert into atlas.item_signals(item_id,signal_id) select id,$2 from i",[entityId,signals[0]]);
    const report=await applyPlan(service,plan,auth,operator);
    expect(report.events[1]).toMatchObject({outcome:'failed',reason:'prior_revision_changed'});
    expect((await admin.query('select signal_id from atlas.history_replay_sources where batch_id=$1',[auth.batchId])).rows).toEqual([{signal_id:signals[0]}]);
    expect((await admin.query('select signal_id from atlas.item_signals where item_id=$1',[(await items(entityId))[0].id])).rows).toEqual([{signal_id:signals[0]}]);
  });
  it.each([false,true])('ignores only replay-owned links to existing items when resuming with a live origin added = %s',async liveOrigin => {
    const {selection,signals,entityId}=await seed();
    const existing=(await admin.query("insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at,created_at,updated_at) values($1,$2,'Original','2019-01-01','2019-01-01','2019-01-01') returning id",[entityId,'live-'+signals[0]])).rows[0];
    const plan=await preview(service,selection,{llm:async()=>JSON.stringify({decision:'duplicate',duplicate_of:existing.id,reason:'same'})});
    const auth=await approve(service,plan,plan.digest,reviewer);
    expect(await applyUnit(service,auth,operator,0)).toBe('applied');
    if(liveOrigin) await admin.query('insert into atlas.item_signals(item_id,signal_id) values($1,$2)',[existing.id,signals[0]]);
    const report=await applyPlan(service,plan,auth,operator);
    expect(report.events[1]).toMatchObject(liveOrigin ? {outcome:'failed',reason:'prior_revision_changed'} : {outcome:'applied'});
  });
  it('rejects missing input, forbidden writes and altered plans or approvals',async () => {
    const {selection,entityId}=await seed();
    await expect(preview(worker,selection,{llm})).rejects.toThrow('Forbidden');
    await expect(preview(service,[{entityId,decisionId:entityId}],{llm})).rejects.toThrow();
    const plan=await preview(service,selection,{llm});
    await expect(approve(service,plan,'wrong',reviewer)).rejects.toThrow();
    const auth=await approve(service,plan,plan.digest,reviewer);
    await expect(applyUnit(worker,auth,operator,0)).rejects.toMatchObject({code:'42501'});
    await expect(worker.query('select * from atlas.history_replay_audit')).rejects.toMatchObject({code:'42501'});
    await expect(service.query('delete from atlas.history_replay_events')).rejects.toMatchObject({code:'42501'});
    await expect(admin.query('truncate atlas.history_replay_events')).rejects.toThrow('append-only');
    await expect(applyPlan(service,plan,{...auth,reviewer:'forged'},operator)).rejects.toThrow();
    await expect(applyPlan(service,plan,{...auth,approvedAt:old},operator)).rejects.toThrow();
    await expect(rollback(service,auth.batchId,'wrong',operator)).rejects.toThrow();
    plan.manifest.units[0].story!.title='tampered';
    await expect(applyPlan(service,plan,auth,operator)).rejects.toThrow('digest');
    expect(await items(entityId)).toHaveLength(0);
  });
  it('recognizes conflicting secondary links independently of manager state and never changes a live duplicate target',async () => {
    const {selection,entityId,signals}=await seed();
    const other=(await admin.query("insert into atlas.entities(slug,name,type) values('different','Different','organization') returning id")).rows[0].id;
    const existing=(await admin.query("insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at,created_at,updated_at) values($1,'prior','Original','2019-01-01','2019-01-01','2019-01-01') returning *",[entityId])).rows[0];
    await admin.query("with i as (insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at) values($1,'linked-away','Other','2019-01-01') returning id) insert into atlas.item_signals(item_id,signal_id) select id,$2 from i",[other,signals[0]]);
    await admin.query('update atlas.decisions set em_status=null where signal_id=$1',[signals[0]]);
    const plan=await preview(service,selection,{llm:async()=>JSON.stringify({decision:'duplicate',duplicate_of:existing.id,reason:'repeat'})});
    expect(plan.manifest.units[0]).toMatchObject({action:'already_linked',reason:'conflicting_target'});
    const auth=await approve(service,plan,plan.digest,reviewer);
    expect((await applyPlan(service,plan,auth,operator)).failures).toBe(0);
    expect((await admin.query('select * from atlas.entity_items where id=$1',[existing.id])).rows[0]).toEqual(existing);
    expect((await admin.query('select * from atlas.item_signals where item_id=$1',[existing.id])).rowCount).toBe(0);
    expect((await preview(service,selection,{llm})).manifest.totals.already_linked).toBe(2);
  });
  it('survives interrupted units and resumes from the same frozen plan with no duplicate provenance',async () => {
    const {selection,entityId}=await seed();
    const model=vi.fn(llm);
    const plan=await preview(service,selection,{llm:model});
    const auth=await approve(service,plan,plan.digest,reviewer);
    // Reject the ownership row after the item and origin have been written.
    await admin.query('alter table atlas.history_replay_sources add constraint interrupt check (false) not valid');
    try {
      const stopped=await applyPlan(service,plan,auth,operator);
      expect(stopped.events.map(x=>x.outcome)).toEqual(['failed','blocked']);
      expect(await items(entityId)).toHaveLength(0);
    } finally { await admin.query('alter table atlas.history_replay_sources drop constraint interrupt'); }
    expect(await applyUnit(service,auth,operator,0)).toBe('applied');
    expect(await status(service,auth.batchId)).toMatchObject({completed:1,failures:1});
    expect(await applyPlan(service,plan,auth,operator)).toMatchObject({completed:2,failures:0});
    expect(model).toHaveBeenCalledTimes(2);
    expect(await items(entityId)).toHaveLength(2);
    const log=(await service.query('select outcome,mutation_id,before_revision,after_revision from atlas.history_replay_audit where batch_id=$1 order by event_no',[auth.batchId])).rows;
    expect(log.map(r=>r.outcome)).toEqual(['failed','blocked','applied','applied']);
    expect(log.slice(2).every(r=>r.mutation_id && r.before_revision && r.after_revision)).toBe(true);
  });
  it('does not allow a superseded batch or competing plan to reimport the same signal',async () => {
    const {selection,entityId}=await seed();
    const first=await preview(service,selection,{llm});
    const a=await approve(service,first,first.digest,reviewer);
    const next=await preview(service,selection,{llm:async()=>story('Reviewed replacement')});
    const b=await approve(service,next,next.digest,reviewer);
    expect((await applyPlan(service,first,a,operator)).events[0].reason).toBe('superseded');
    expect(await items(entityId)).toHaveLength(0);
    await Promise.all([applyPlan(service,first,a,operator),applyPlan(service,next,b,operator)]);
    expect((await items(entityId)).map(i=>i.title)).toEqual(['Reviewed replacement','Reviewed replacement']);
  });
  it.each(['signal','target','grant','claim','link','context'])('rechecks %s after approval and blocks only dependent later units',async change => {
    const t=await seed(), independent=await seed();
    const plan=await preview(service,[...t.selection,independent.selection[0]],{llm});
    const auth=await approve(service,plan,plan.digest,reviewer);
    if(change==='signal') await admin.query("update atlas.signals set text='corrected' where signal_id=$1",[t.signals[0]]);
    if(change==='target') await admin.query("update atlas.entities set status='retired' where id=$1",[t.entityId]);
    if(change==='grant') await service.query("select atlas.revoke_profile_identity($1,'test')",[t.mapping]);
    if(change==='claim') await admin.query("update atlas.decisions set em_status='claimed',em_claim_token=gen_random_uuid(),em_claim_expires_at=now()+interval '5 minutes' where signal_id=$1",[t.signals[0]]);
    if(change==='link') await admin.query("insert into atlas.entity_items(main_entity_id,item_key,title,signal_id,occurred_at) values($1,'late','Linked',$2,now())",[independent.entityId,t.signals[0]]);
    if(change==='context') await admin.query("insert into atlas.entity_items(main_entity_id,item_key,title,occurred_at,created_at,updated_at) values($1,'backdated','Backdated','2019-01-01','2019-01-01','2019-01-01')",[t.entityId]);
    const result=await applyPlan(service,plan,auth,operator);
    expect(result.events.map(x=>x.outcome).sort()).toEqual(['applied','blocked','failed']);
    expect(await items(t.entityId)).toHaveLength(0);
    expect(await items(independent.entityId)).toHaveLength(1);
  });
  it('reports missing evidence alongside valid rows and rejects stale leases between unit transactions',async () => {
    const t=await seed([old,again,'2020-03-01T00:00:00.000Z']);
    const missing={decisionId:t.selection[1].decisionId,entityId:(await seed()).entityId};
    const plan=await preview(service,[t.selection[0],missing,t.selection[2]],{llm});
    expect(plan.manifest.totals).toMatchObject({unresolved:1,attach:2});
    const auth=await approve(service,plan,plan.digest,reviewer);
    expect(await applyUnit(service,auth,operator,0)).toBe('applied');
    await service.query("select atlas.revoke_profile_identity($1,'manual')",[t.mapping]);
    const report=await applyPlan(service,plan,auth,operator);
    expect(report.failures).toBe(1);
    expect(await items(t.entityId)).toHaveLength(1);
  });
  it('preserves an intervening edit and independent origins while reversing untouched rows',async () => {
    const {selection,entityId}=await seed([old,again,'2020-04-01T00:00:00.000Z']);
    const plan=await preview(service,selection,{llm});
    const auth=await approve(service,plan,plan.digest,reviewer);
    expect((await applyPlan(service,plan,auth,operator)).completed).toBe(3);
    const [edited,linked]=await items(entityId);
    await admin.query("update atlas.entity_items set title='Admin revision' where id=$1",[edited.id]);
    await admin.query("insert into atlas.signals(signal_id,schema_version,source,source_id,type,text) values('independent',1,'tokens_xyz','independent','news','independent')");
    await admin.query("insert into atlas.item_signals(item_id,signal_id) values($1,'independent')",[linked.id]);
    const reversed=await rollback(service,auth.batchId,auth.batchId,operator);
    expect(reversed).toMatchObject({reverted:1,failures:2,rollbackStarted:true});
    expect((await items(entityId)).map(i=>i.title)).toEqual(['Admin revision','Verified event']);
    expect((await admin.query("select * from atlas.item_signals where item_id=$1 and signal_id='independent'",[linked.id])).rowCount).toBe(1);
    await expect(applyPlan(service,plan,auth,operator)).rejects.toThrow('rollback');
    expect((await service.query("select outcome from atlas.history_replay_audit where batch_id=$1 and outcome='applied'",[auth.batchId])).rowCount).toBe(3);
  });
});
