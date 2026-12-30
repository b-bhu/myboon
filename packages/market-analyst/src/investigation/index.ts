import { AsyncLocalStorage } from 'node:async_hooks';
import type pg from 'pg';
import { approvedMachineProfile, isEntityId, type EntityProfile } from '../../../entity-manager/src/profile.js';
import { time } from '../../../entity-manager/src/market-evidence/anchors.js';
import { createResearch } from '../../../entity-manager/src/research/index.js';
import { fingerprint } from '../../../entity-manager/src/research/adapters.js';
import { POLICY, type Candidate } from '../priority/candidates.js';
import { HOUR } from '../windows.js';
import { resolve } from './identity.js';
import { collect, type Context, type Options } from './report.js';

export type { Options };
export type Request = {
  hour:number; observationId:string; entityId:string|null; asOf:number; historical?:boolean;
};
export const VERSION='market-investigation-v1';
type Header = {
  investigationId:string; version:number; policy:typeof VERSION; priorityPolicy:typeof POLICY;
  hour:number; candidateKey:string; observationId:string; observationIds:string[];
  benchmark:Candidate['benchmark']|null;
  cutoff:number; firstCutoff:number; historical:boolean; observation:Candidate['representative']; catalyst:'unknown';
};
type Reason=Exclude<Awaited<ReturnType<typeof resolve>>['reason'],undefined> | 'unmapped' | 'ambiguous_entity';
export type Report = Header & (Awaited<ReturnType<typeof collect>> | {
  kind:'internal'; entityId:null; reason:Reason; missing:Reason[]; nextChecks:string[];
});
type Result={status:'complete';report:Report} | {status:'busy'|'not_admitted'|'pending_prior'|'pending_live'};

async function admission(db:pg.PoolClient,input:Request) {
  const {rows}=await db.query<{candidate:Candidate;started:string}>(`
    select c as candidate,
      (select min(v.started_at) from atlas.market_priority_votes v
       where v.hour_ms=y.hour_ms and v.candidate_key=o.candidate_key) as started
    from atlas.market_priority_cycles y
    join atlas.market_priority_outcomes o using(hour_ms)
    cross join lateral jsonb_array_elements(y.candidates) c
    where y.version=$1 and y.hour_ms=$2 and o.outcome='investigate' and o.slot is not null
      and c->>'key'=o.candidate_key and c#>>'{representative,id}'=$3`,[POLICY,input.hour,input.observationId]);
  if (rows.length!==1 || !rows[0].started) return {status:'not_admitted'} as const;
  const {candidate,started}=rows[0];
  // A delayed worker cannot include evidence that arrived after the original
  // queue decision. An earlier requested cutoff must never move forward.
  const cutoff=Math.min(input.asOf,Number(started));
  // Only the first vote is a safe lower bound for pre-#1710 candidates
  // that did not store the availability of all contributing frames.
  const availableAt=candidate.availableAt ?? Number(started);
  if (!time(availableAt) || cutoff<availableAt) return {status:'not_admitted'} as const;
  const {close}=candidate.representative;
  if (close<=input.hour-HOUR) {
    // A due watch must not jump ahead of its pending first assessment.
    const pending=await db.query(`select y.hour_ms from atlas.market_priority_cycles y
      join atlas.market_priority_outcomes o using(hour_ms)
      cross join lateral jsonb_array_elements(y.candidates) c
      where y.version=$1 and y.hour_ms>=$2 and y.hour_ms<$3 and o.outcome='investigate'
        and c->>'key'=o.candidate_key and c#>>'{representative,id}'=$4 and not exists (
          select 1 from atlas.market_investigations r where r.hour_ms=y.hour_ms
            and r.candidate_key=o.candidate_key and r.report is not null)`,
      [POLICY,close,input.hour,input.observationId]);
    if (pending.rowCount) {
      // A timed-out reassessment must not block the next scheduled check.
      // Only a committed watch advancement after a completed first report
      // can retire an unfinished slot. Older deployments still fail closed.
      const installed=await db.query("select to_regclass('atlas.market_watches') is not null as installed");
      if (!installed.rows[0].installed) return {status:'pending_prior'} as const;
      const retired=await db.query(`select distinct (e.receipt->>'reviewHour')::bigint as hour_ms
        from atlas.market_watches w join atlas.market_watch_events e using(observation_id)
        join atlas.market_investigations first on first.observation_id=w.observation_id and first.version=1
        where w.observation_id=$1 and first.report is not null and e.receipt->>'kind'='deferred'
          and (e.receipt->>'reviewHour')::bigint=any($2::bigint[])
          and (e.receipt->>'reviewHour')::bigint between first.hour_ms+1 and w.last_hour_ms`,
        [input.observationId,pending.rows.map(row=>row.hour_ms)]);
      if (retired.rowCount!==pending.rowCount) return {status:'pending_prior'} as const;
    }
  }
  return {status:'ready',candidate,cutoff} as const;
}

async function reserve(db:pg.PoolClient,c:Candidate,input:Request) {
  const {rows:[prior]}=await db.query<{version:string;hour_ms:string;cutoff_ms:string;historical:boolean;report:Report|null;first:string}>(`
    select *,min(cutoff_ms) over () as first from atlas.market_investigations
    where observation_id=$1 and hour_ms<=$2 order by version desc limit 1`,[input.observationId,input.hour]);
  if (prior && Number(prior.cutoff_ms)>input.asOf) throw Error('Requested time precedes frozen investigation');
  if (prior?.report && prior.report.entityId && input.entityId && prior.report.entityId!==input.entityId)
    throw Error('Conflicting investigation entity');
  if (Number(prior?.hour_ms)===input.hour) return {
    cutoff:Number(prior.cutoff_ms),firstCutoff:Number(prior.first),version:Number(prior.version),
    historical:prior.historical,saved:prior.report,benchmark:c.benchmark ?? null,
  };
  if (input.asOf>=input.hour+HOUR) throw Error('Investigation requires its own admission cutoff');
  const version=Number(prior?.version ?? 0)+1;
  const historical=input.historical===true;
  await db.query(`insert into atlas.market_investigations(hour_ms,candidate_key,observation_id,version,cutoff_ms,historical)
    values($1,$2,$3,$4,$5,$6)`,[input.hour,c.key,input.observationId,version,input.asOf,historical]);
  return {cutoff:input.asOf,firstCutoff:Number(prior?.first ?? input.asOf),version,historical,saved:null,
    benchmark:prior?.report?.benchmark ?? c.benchmark ?? null};
}

// One research cache per worker. Keep request-scoped approved profiles separate
// even when two unrelated investigation slots use the same shared rate limits.
export function createInvestigator(pool:pg.Pool,options:Options) {
  const profiles=new AsyncLocalStorage<{entityId:string;cutoff:number;profile:EntityProfile|null}>();
  const research=createResearch({...options,profile:async (id,cutoff)=>{
    const local=profiles.getStore();
    return local?.entityId===id && local.cutoff===cutoff ? local.profile : null;
  }});
  async function prepare(db:pg.PoolClient,candidate:Candidate,input:Request) {
    const {hour,observationId,entityId}=input;
    const {key:candidateKey,representative:observation,evidence}=candidate;
    if (isEntityId(observation.subject) && observation.subject!==entityId)
      throw Error('Conflicting investigation entity');
    const {cutoff,firstCutoff,version,historical,saved,benchmark}=await reserve(db,candidate,input);
    if (saved) return {status:'complete',report:saved} as const;
    if (input.historical && !historical) return {status:'pending_live'} as const;
    const head:Header={benchmark,historical,hour,candidateKey,observationId,observationIds:evidence.map(e=>e.id),
      observation,cutoff,firstCutoff,version,policy:VERSION,priorityPolicy:POLICY,catalyst:'unknown',
      investigationId:fingerprint([VERSION,observationId])};
    const internal=(reason:Reason):{status:'internal';report:Report}=>({status:'internal',report:{
      ...head,kind:'internal',entityId:null,reason,missing:[reason],nextChecks:['verify_identity_and_window'],
    }});
    const resolved=await resolve(db,observation,cutoff,options);
    if (resolved.reason) return internal(resolved.reason);
    const {rows:[{context}]}=await db.query<{context:Context}>(
      'select atlas.market_investigation_context($1,$2) as context',[hour,candidateKey]);
    if ('reason' in context) return internal(context.reason);
    if (input.entityId && input.entityId!==context.entityId) throw Error('Conflicting investigation entity');
    const prior=head.version===1 ? null : (await db.query<{report:Extract<Report,{kind:'entity'}>}>(`
      select report from atlas.market_investigations where observation_id=$1 and version<$2
        and report->>'kind'='entity' order by version desc limit 1`,[head.observationId,head.version])).rows[0]?.report;
    if (prior && prior.entityId!==context.entityId) return internal('ambiguous_entity');
    return {status:'research' as const,head,move:resolved.move,context,prior};
  }
  type Prepared=Awaited<ReturnType<typeof prepare>>;
  async function investigate(db:pg.PoolClient,prepared:Extract<Prepared,{status:'research'}>):Promise<Report> {
    const {head,move,context,prior}=prepared;
    const {cutoff}=head;
    const profile=approvedMachineProfile(context.approved,context.entityId,new Date(cutoff));
    const result=await profiles.run({entityId:context.entityId,cutoff,profile},()=>
      collect(db,move,context,profile,cutoff,options,research,head.historical));
    // An expired quote does not resolve an earlier contradiction. Keep its
    // cited measurements even if the provider is unavailable on reassessment.
    if (prior?.contradictions.length) {
      for (const fact of prior.facts.filter(f=>f.status==='disputed')) {
        const existing=result.facts.find(f=>f.evidenceIds[0]===fact.evidenceIds[0]);
        if (existing) existing.status='disputed';
        else result.facts.push(fact);
      }
      for (const ids of prior.contradictions) {
        if (!result.contradictions.some(c=>c.join('|')===ids.join('|'))) result.contradictions.push(ids);
      }
      if (!result.nextChecks.includes('resolve_conflicts')) result.nextChecks.push('resolve_conflicts');
      result.corroborated=false;
    }
    return {...head,benchmark:prior?.benchmark ?? head.benchmark,...result};
  }
  return async (input:Request):Promise<Result>=>{
    const {hour,observationId,entityId,asOf}=input;
    if (!time(hour) || hour%HOUR || !time(asOf) || asOf<hour || asOf>options.clock() ||
        !observationId || (entityId!==null && (!isEntityId(entityId) || entityId!==entityId.toLowerCase())))
      throw Error('Invalid investigation input');
    const db=await pool.connect();
    let lost=false;
    db.on('error',()=>{lost=true;});
    try {
      // Serialize versions of this observation without a transaction over HTTP.
      const {rows:[{held}]}=await db.query('select pg_try_advisory_lock(hashtextextended($1,1710)) held',[observationId]);
      if (!held) return {status:'busy'};
      const admitted=await admission(db,input);
      if (admitted.status!=='ready') return admitted;
      // The restricted context read needs a reservation to resolve asset/
      // subjects. A conflicting UUID must not pin a cutoff or retrieval mode.
      let prepared:Prepared;
      await db.query('begin');
      try {
        prepared=await prepare(db,admitted.candidate,{...input,asOf:admitted.cutoff});
        await db.query('commit');
      } catch (error) {
        await db.query('rollback');
        throw error;
      }
      if (prepared.status==='complete' || prepared.status==='pending_live') return prepared;
      const report=prepared.status==='internal' ? prepared.report : await investigate(db,prepared);
      if (lost) throw Error('Investigation session lost');
      const result=await db.query(`update atlas.market_investigations set report=$3
        where hour_ms=$1 and candidate_key=$2 and report is null`,[hour,admitted.candidate.key,report]);
      if (result.rowCount!==1) throw Error('Investigation version already completed');
      return {status:'complete',report};
    } finally { db.release(true); }
  };
}
