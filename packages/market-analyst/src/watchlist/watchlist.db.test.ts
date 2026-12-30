import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createThrowawayDatabase } from '../../../atlas-schema/src/index.js';
import type { Instrument } from '../../../entity-manager/src/market-evidence/anchors.js';
import { handoffCases } from '../handoff/test-cases.js';
import { breadth, type Reference } from '../breadth/index.js';
import { detect, detectionId, SHADOW } from '../detection/index.js';
import { createInvestigator } from '../investigation/index.js';
import { yes, hour } from '../priority/fixtures.js';
import { prioritize } from '../priority/queue.js';
import { runCycle } from '../worker.js';
import { DAY, HOUR, MINUTE, resolveTargets, type Window } from '../windows.js';
import { claimWatch, deferWatch, dueWatches, evaluate, expireWatches, priorityWithWatches, recordDecision,
  signalWindow, type Receipt } from './index.js';

const url=process.env.MARKET_ANALYST_TEST_ADMIN_URL;
const entityId='10000000-0000-4000-8000-000000000001';
const assetId='20000000-0000-4000-8000-000000000001';
const instrument:Instrument={assetId,venue:'hyperliquid',provider:'hyperliquid',market:'perp',
  currency:'USD',baseUnit:'BASE',kind:'crypto',instrumentId:'EXAMPLE',verified:true,schedule:'continuous'};
const allow=[{assetId,cohort:'perps'}];
const [target]=resolveTargets(allow,[instrument]).targets;
const ref:Reference={target,underlyingId:'asset',market:'perp',calendar:'continuous',verifiedAt:hour-DAY,
  assetClass:'token',currency:'USD',representation:'derivative'};
const first=hour+MINUTE;
const deadline=first+DAY;

describe.skipIf(!url)('market watch receipts',()=>{
  let db:Awaited<ReturnType<typeof createThrowawayDatabase>>,pool:pg.Pool,admin:pg.Client;
  let now=first,observationId:string,investigate:ReturnType<typeof createInvestigator>;
  const clock=()=>now;
  const currentHour=()=>Math.floor(now/HOUR)*HOUR;
  const opts={clock,jev:async()=>yes()};
  const cycle=()=>({hour:currentHour(),batches:[],entityFor:()=>entityId});
  const key=()=>({observationId,hour:currentHour()});
  let historical=true;
  const request=()=>({...key(),entityId,asOf:now,historical});
  const claim=()=>claimWatch(pool,key(),now);
  const prioritizeDue=(capacity=5)=>priorityWithWatches(pool,{...cycle(),capacity},opts);
  const trigger=()=>signalWindow(pool,{observationId,close:currentHour()},now);
  const events=async()=> (await pool.query<{receipt:Receipt}>(
    'select receipt from atlas.market_watch_events order by recorded_at,id')).rows.map(r=>r.receipt);

  async function capture(price:number,volume=2) {
    const result=await runCycle({registry:[instrument],allow,budget:1,provider:1,concurrency:1},{
      pool,clock,request:async(_url,init)=>{
        const {req}=JSON.parse(String(init?.body));
        const bars=[];
        for (let t=req.startTime;t<req.endTime;t+=5*MINUTE) {
          const current=t>=currentHour()-HOUR;
          bars.push({s:'EXAMPLE',i:'5m',t,T:t+5*MINUTE-1,o:100,c:current?price:100,h:150,l:50,v:current?volume:2});
        }
        return Response.json(bars);
      },
    });
    expect(result.counts?.covered).toBe(1);
  }
  beforeAll(async()=>{
    db=await createThrowawayDatabase(url!);
    pool=new pg.Pool({connectionString:db.url,options:'-c role=market_analyst_worker'});
    admin=new pg.Client({connectionString:db.url});
    await admin.connect();
    await admin.query(`create table atlas.assets(id uuid primary key);
      alter table atlas.entities add column primary_asset_id uuid references atlas.assets(id)`);
    await admin.query('insert into atlas.assets values ($1)',[assetId]);
    await admin.query(`insert into atlas.entities(id,name,slug,type,primary_asset_id,created_at,updated_at)
      values ($1,'Example','example','asset',$2,$3,$3)`,[entityId,assetId,new Date(first-DAY)]);
    now=hour; // Permit both aligned and delayed initial assessments of this close.
    await capture(110);
    investigate=createInvestigator(pool,{clock,registry:[instrument],references:[ref],
      fetchImpl:async()=>{throw Error('No provider in replay');}});
  },90000);
  afterAll(async()=>{await pool?.end();await admin?.end();await db?.drop();},90000);
  beforeEach(async()=>{
    historical=true;
    now=first;
    await admin.query(`truncate atlas.market_handoffs,atlas.market_watch_events,atlas.market_watches,atlas.market_investigations,
      atlas.market_priority_outcomes,atlas.market_priority_cycles,atlas.market_priority_votes,
      atlas.market_attempts,atlas.market_citations`);
    await admin.query('delete from atlas.market_observations where close_ms>$1',[hour]);
    await admin.query('update atlas.market_checkpoints set observed_through=$1,attempted_at=$1',[hour]);
  });

  async function assess() {
    const result=await investigate(request());
    if (result.status!=='complete') throw Error(result.status);
    return result.report;
  }
  // Capture, detect, compute a sparse or well-covered peer benchmark, admit,
  // investigate and apply. Only the provider, peers and Jev are simulated.
  async function start(coverage=10) {
    const {rows}=await pool.query<{evidence:Window}>('select evidence from atlas.market_observations where duration=1');
    const move=detect(target,rows.map(r=>r.evidence),now).find(w=>w.close===currentHour())!;
    expect(move.reason).toBe('qualified');
    const members=[ref,...Array.from({length:coverage-1},(_,i)=>{
      const id='20000000-0000-4000-8000-'+String(i+10).padStart(12,'0');
      const [t]=resolveTargets([{assetId:id,cohort:target.cohort}],
        [{...instrument,assetId:id,instrumentId:'PEER'+i}]).targets;
      return {...ref,target:t,underlyingId:'peer'+i};
    })];
    const samples=members.map(({target:t},i)=>{
      const windowId=[t.key,move.duration,move.close].join('|');
      return {knownAt:now,observation:i===0?move:{...move,id:detectionId(SHADOW,windowId),windowId,
        instrument:t.key,assetId:t.instrument.assetId,reason:'below_move' as const,signedPct:1}};
    });
    const b=breadth({...ref,id:target.cohort,members,version:'test'},
      {asOf:now,close:move.close,duration:1,session:null,policy:SHADOW},samples);
    const ranked=await priorityWithWatches(pool,{...cycle(),batches:[b]},opts);
    expect(ranked.outcomes[0].slot).toBe(1);
    observationId=move.id;
    return assess();
  }
  async function initial() {
    const report=await start();
    const result=await recordDecision(pool,report,now);
    if (result.status!=='applied') throw Error(result.status);
    expect(result.receipt).toMatchObject({decision:'monitor',reason:'awaiting_window',dueAt:hour+HOUR,
      detectedAt:first,expiresAt:deadline,eligible:false});
    return result.receipt;
  }
  async function next() {
    const result=await prioritizeDue();
    expect(result.outcomes[0].slot).toBe(1);
    const lease=await claim();
    if (!lease) throw Error('Missing lease');
    return {lease,report:await assess()};
  }

  handoffCases(()=>({admin,pool,connectionString:db.url,entityId,instrument,hour}),async(replay=false)=>{
    historical=replay;
    const original=await initial();
    async function advance(price:number) {
      now+=HOUR;
      await capture(price);
      if (price===111) expect(await trigger()).toBe('queued');
      const {lease,report}=await next();
      const result=await recordDecision(pool,report,now,lease);
      if (result.status!=='applied') throw Error(result.status);
      return result.receipt;
    }
    return {original,eligible:await advance(109),append:()=>advance(111)};
  });

  it('leases one admitted check, advances once on confirmed hourly participation and appends later evidence',async()=>{
    const original=await initial();
    expect(await dueWatches(pool,hour+HOUR-1)).toEqual([]);
    now+=HOUR;
    await capture(109);
    expect(await claim()).toBeNull();
    await prioritizeDue();
    const leases=(await Promise.all([claim(),claim(),claim()])).filter(l=>l!==null);
    expect(leases).toHaveLength(1);
    const [lease]=leases;
    const report=await assess();
    expect(await recordDecision(pool,report,now,{...lease,version:0})).toEqual({status:'stale'});
    const results=await Promise.all([recordDecision(pool,report,now,lease),recordDecision(pool,report,now,lease)]);
    expect(results.map(r=>r.status).sort()).toEqual(['applied','replayed']);
    for (const result of results) expect(result).toMatchObject({receipt:{decision:'publish',eligible:true,
      reason:'persistent',previousId:original.id,evidenceVersion:2,detectedAt:first,expiresAt:deadline,
      participation:{turnoverMultiple:1}}});
    expect(await claim()).toBeNull();
    now+=HOUR;
    await capture(111);
    expect(await trigger()).toBe('queued');
    const later=await next();
    expect(await recordDecision(pool,later.report,now,later.lease)).toMatchObject({status:'applied',
      receipt:{evidenceVersion:3,eligible:false,reason:'evidence_appended'}});
    expect((await events()).filter(e=>e.eligible)).toHaveLength(1);
    expect((await events())[0]).toEqual(original);
  });

  it('dismisses a reversed spike and links a materially different conclusion without resetting expiry',async()=>{
    const original=await initial();
    now+=HOUR;
    await capture(99);
    const reversal=await next();
    const dismissed=await recordDecision(pool,reversal.report,now,reversal.lease);
    expect(dismissed).toMatchObject({receipt:{decision:'dismiss',reason:'reversed',eligible:false,
      previousId:original.id,dueAt:null}});
    if (dismissed.status!=='applied') throw Error('Missing dismissal');
    now+=HOUR;
    await capture(101);
    expect(await trigger()).toBe('immaterial');
    expect(await dueWatches(pool,now)).toEqual([]);
    now+=HOUR;
    await capture(111);
    expect((await Promise.all([trigger(),trigger()])).sort()).toEqual(['duplicate','queued']);
    expect(await dueWatches(pool,now)).toHaveLength(1);
    const reopened=await next();
    expect(await recordDecision(pool,reopened.report,now,reopened.lease)).toMatchObject({receipt:{
      decision:'publish',previousId:dismissed.receipt.id,detectedAt:first,expiresAt:deadline,evidenceVersion:3}});
    expect((await events()).filter(e=>e.eligible)).toHaveLength(1);
  });

  it('requires an actual qualifying successor and an exact predecessor to open a different observation',async()=>{
    await initial();
    now+=HOUR;
    await capture(98);
    const reversal=await next();
    const closed=await recordDecision(pool,reversal.report,now,reversal.lease);
    if (closed.status!=='applied') throw Error('Missing decision');
    now+=HOUR;
    await capture(112);
    const fresh=await start();
    expect(await recordDecision(pool,{...fresh,reopens:'unverified'},now)).toEqual({status:'stale'});
    expect(await recordDecision(pool,{...fresh,reopens:closed.receipt.id},now)).toMatchObject({
      status:'applied',receipt:{decision:'monitor',previousId:closed.receipt.id,detectedAt:now,
        observationId:fresh.observationId,eligible:false}});
  });

  it('preserves prior state on timeout, cannot jump an unretired slot and retries at four hours',async()=>{
    const original=await initial();
    now+=HOUR;
    await prioritizeDue();
    const lost=await claim();
    if (!lost) throw Error('Missing lease');
    now=lost.until;
    const lease=await claim();
    if (!lease) throw Error('Missing replacement');
    expect(lease.token).not.toBe(lost.token);
    expect(await deferWatch(pool,lost,now,'timeout')).toBeNull();
    const nextClose=hour+4*HOUR;
    // Simulate another process with a later admitted slot. The older slot
    // remains pending until the timeout advances the watch durably.
    const due=await dueWatches(pool,first+4*HOUR);
    await prioritize(pool,{...cycle(),hour:nextClose,due},{...opts,clock:()=>first+4*HOUR});
    now=first+4*HOUR;
    expect(await investigate(request())).toEqual({status:'pending_prior'});
    const deferred=await deferWatch(pool,lease,lost.until,'timeout');
    expect(deferred).toMatchObject({decision:'monitor',kind:'deferred',reason:'timeout',
      previousId:original.id,dueAt:first+4*HOUR,expiresAt:deadline,evidenceVersion:1});
    expect(await dueWatches(pool,now-1)).toEqual([]);
    await capture(110);
    const nextLease=await claim();
    if (!nextLease) throw Error('Missing four hour lease');
    const report=await assess();
    expect(await recordDecision(pool,report,now,lost)).toEqual({status:'stale'});
    expect(await recordDecision(pool,report,now,nextLease)).toMatchObject({receipt:{
      decision:'publish',detectedAt:first,expiresAt:deadline,previousId:original.id}});
  });

  it('recovers an abandoned admission, keeps the final deadline and expires without an alert',async()=>{
    await initial();
    now+=HOUR;
    await prioritizeDue();
    await claim();
    now=first+4*HOUR;
    const current=await next();
    expect((await events()).some(e=>e.reason==='abandoned')).toBe(true);
    expect(await recordDecision(pool,current.report,now,current.lease)).toMatchObject({
      receipt:{decision:'monitor',dueAt:hour+DAY,expiresAt:deadline}});
    now=hour+DAY+1000;
    await capture(110,0.02);
    const last=await next();
    expect(await recordDecision(pool,last.report,now+1000,last.lease)).toMatchObject({
      receipt:{decision:'monitor',dueAt:deadline,expiresAt:deadline}});
    expect(await dueWatches(pool,deadline-1)).toHaveLength(0);
    now=deadline;
    const raced=await Promise.all([expireWatches(pool,now),expireWatches(pool,now)]);
    expect(raced.flat()).toMatchObject([{decision:'dismiss',reason:'deadline',eligible:false,dueAt:null}]);
    expect(await trigger()).toBe('expired');
    expect(await dueWatches(pool,now+DAY)).toHaveLength(0);
    expect((await events()).some(e=>e.eligible)).toBe(false);
  });

  it('coalesces verified evidence arriving at lease expiry and refuses stale and late decisions',async()=>{
    await initial();
    now+=HOUR;
    await prioritizeDue();
    const old=await claim();
    if (!old) throw Error('Missing lease');
    now=old.until;
    await capture(108);
    const results=await Promise.all([trigger(),claim(),trigger()]);
    expect([results[0],results[2]].sort()).toEqual(['duplicate','queued']);
    const lease=results[1];
    if (!lease) throw Error('Missing replacement');
    const r=await assess();
    // The candle was unavailable at the first vote. It may only affect
    // a later check, never the original judgment.
    expect(r).toMatchObject({followUp:null});
    expect(await recordDecision(pool,r,now,old)).toEqual({status:'stale'});
    expect(await recordDecision(pool,r,now,lease)).toMatchObject({receipt:{decision:'monitor'}});
    expect(await dueWatches(pool,now)).toHaveLength(0);
    now=first+2*HOUR;
    expect(await dueWatches(pool,now)).toHaveLength(1);
    await capture(108);
    const subsequent=await next();
    expect(await recordDecision(pool,subsequent.report,deadline,subsequent.lease)).toEqual({status:'stale'});
    expect(await recordDecision(pool,subsequent.report,deadline+1,subsequent.lease)).toMatchObject({
      receipt:{decision:'dismiss',reason:'deadline',expiresAt:deadline,eligible:false}});
    expect((await events()).filter(e=>e.eligible)).toHaveLength(0);
  });

  async function pendingFinal(detectedAt:number) {
    now=detectedAt;
    const original=await start();
    const decision=await recordDecision(pool,original,now);
    expect(decision).toMatchObject({receipt:{decision:'monitor',detectedAt}});
    for (const step of [1,4]) {
      now=detectedAt+step*HOUR;
      await capture(110,0.02);
      const {lease,report}=await next();
      const result=await recordDecision(pool,report,now,lease);
      expect(result).toMatchObject({receipt:{decision:'monitor',reason:'participation',expiresAt:detectedAt+DAY}});
    }
  }

  it('permits one scheduled final slot at the exact deadline without a material trigger',async()=>{
    await pendingFinal(first);
    now=deadline-1;
    await capture(110,2);
    now=deadline;
    expect(await dueWatches(pool,now)).toHaveLength(1);
    expect((await prioritizeDue()).outcomes[0].slot).toBe(1);
    const leases=(await Promise.all([claim(),claim()])).filter(l=>l!==null);
    expect(leases).toHaveLength(1);
    expect(await expireWatches(pool,now)).toEqual([]);
    const report=await assess();
    expect(report).toMatchObject({version:4,cutoff:deadline,followUp:{window:{close:hour+DAY,retrievedAt:deadline-1}}});
    const result=await recordDecision(pool,report,now,leases[0]);
    expect(result).toMatchObject({status:'applied',receipt:{decision:'publish',reason:'persistent',
      eligible:true,detectedAt:first,expiresAt:deadline,evidenceVersion:4}});
    expect(await claim()).toBeNull();
    expect((await events()).filter(e=>e.eligible)).toHaveLength(1);
  });

  it.each([hour,first])('allows collection and processing time in the last complete slot for %i',async detected=>{
    await pendingFinal(detected);
    const close=detected===hour?hour+23*HOUR:hour+DAY;
    expect(await dueWatches(pool,close-1)).toEqual([]);
    now=close+5000;
    await capture(109);
    expect(await dueWatches(pool,now)).toHaveLength(1);
    const {lease,report}=await next();
    now+=5000;
    expect(await recordDecision(pool,report,now,lease)).toMatchObject({status:'applied',
      receipt:{decision:'publish',eligible:true,cutoff:close+5000,at:now,expiresAt:detected+DAY}});
  });

  it('dismisses an unresolved final review once and never uses measurements first available after expiry',async()=>{
    await pendingFinal(first);
    now=deadline+1;
    await capture(111);
    now=deadline;
    const {lease,report}=await next();
    expect(report).toMatchObject({followUp:null});
    expect(await recordDecision(pool,report,now,lease)).toMatchObject({status:'applied',
      receipt:{decision:'dismiss',reason:'deadline',eligible:false,expiresAt:deadline}});
    now+=1;
    expect(await trigger()).toBe('expired');
    expect(await expireWatches(pool,now)).toEqual([]);
    expect((await events()).filter(e=>e.eligible)).toHaveLength(0);
  });

  it('does not publish a valid final result when processing finishes after the deadline',async()=>{
    await pendingFinal(first);
    now=deadline-1000;
    await capture(109);
    const {lease,report}=await next();
    expect(report).toMatchObject({followUp:{window:{price:109}}});
    now=deadline+1;
    expect(await recordDecision(pool,report,now,lease)).toMatchObject({
      receipt:{decision:'dismiss',reason:'deadline',eligible:false,expiresAt:deadline}});
    expect((await events()).some(e=>e.eligible)).toBe(false);
  });

  it('expires a final slot suppressed by capacity instead of scheduling another vote',async()=>{
    await pendingFinal(first);
    now=deadline;
    expect((await prioritizeDue(0)).outcomes[0].reason).toBe('capacity');
    expect(await dueWatches(pool,now)).toEqual([]);
    expect((await events()).filter(e=>e.kind==='expired')).toHaveLength(1);
    expect((await events()).some(e=>e.eligible)).toBe(false);
  });

  it('shares frozen priority capacity and logs a single suppressed check on a retry',async()=>{
    await initial();
    now+=HOUR;
    expect((await prioritizeDue(0)).outcomes[0].reason).toBe('capacity');
    expect((await prioritizeDue()).outcomes[0].slot).toBeNull();
    expect(await claim()).toBeNull();
    expect((await events()).filter(e=>e.kind==='deferred')).toMatchObject([
      {decision:'monitor',reason:'capacity',dueAt:first+4*HOUR,expiresAt:deadline}]);
  });

  it('requires fresh turnover and adequate coverage and cannot promote a contradiction or an ordinary move',async()=>{
    const initial=await start();
    if (initial.kind!=='entity') throw Error('Missing resolution');
    const decision=(partial:Partial<typeof initial>)=>evaluate({...initial,...partial});
    expect(decision({contradictions:[['left','right']]})).toEqual({decision:'monitor',reason:'contradiction'});
    expect(decision({benchmark:{...initial.benchmark!,thresholdPct:15}})).toEqual({decision:'dismiss',reason:'ordinary'});
    expect(decision({benchmark:{...initial.benchmark!,usable:9}})).toMatchObject({reason:'coverage'});
    expect(decision({missing:['low_liquidity']})).toMatchObject({reason:'low_liquidity'});
    expect(decision({independentOrigins:['hyperliquid','hyperliquid'],corroborated:true}).decision).toBe('monitor');
    const other={...initial.facts[0],origin:'independent',evidenceIds:['other-venue'],references:['independent-bar']};
    expect(decision({corroborated:true,independentOrigins:['hyperliquid','independent'],facts:[...initial.facts,other]}))
      .toEqual({decision:'publish',reason:'corroborated'});
    expect(evaluate({...initial,kind:'internal',entityId:null,reason:'unmapped',missing:['unmapped']})).toMatchObject({
      decision:'dismiss',reason:'unmapped'});
    await recordDecision(pool,initial,now);
    now+=HOUR;
    await capture(110,0.1);
    const later=await next();
    expect(await recordDecision(pool,later.report,now,later.lease)).toMatchObject({receipt:{
      decision:'monitor',reason:'participation',dueAt:first+4*HOUR}});
  });

  it('keeps the decision ledger private and immutable under the worker role',async()=>{
    await initial();
    for (const sql of ["update atlas.market_watch_events set eligible=true","delete from atlas.market_watch_events",
      "delete from atlas.market_watches","update atlas.market_watches set expires_ms=expires_ms+1",
      "update atlas.market_watches set entity_id=null"]) {
      await expect(pool.query(sql)).rejects.toMatchObject({code:'42501'});
    }
    const {rows}=await admin.query(`select rolname from pg_roles where rolname in
      ('anon','authenticated','service_role','entity_worker','atlas_analyst','analyst_worker')
      and (has_table_privilege(rolname,'atlas.market_watch_events','SELECT')
        or has_table_privilege(rolname,'atlas.market_watches','SELECT'))`);
    expect(rows).toEqual([]);
  });
});
