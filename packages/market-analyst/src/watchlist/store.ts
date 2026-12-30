import type pg from 'pg';
import { fingerprint } from '../../../entity-manager/src/research/adapters.js';
import { time } from '../../../entity-manager/src/market-evidence/anchors.js';
import { detect } from '../detection/index.js';
import type { Report } from '../investigation/index.js';
import { DAY, type Window } from '../windows.js';
import { finalClose, POLICY, type Decision, type Participation } from './policy.js';

export type Lease={observationId:string;hour:number;version:number;token:string;until:number};
export type Receipt={
  id:string; policy:typeof POLICY; kind:'decision'|'expired'|'deferred'|'signal'|'lease'|'suppressed';
  observationId:string; investigationId:string; entityId:string|null; evidenceVersion:number;
  cutoff:number; detectedAt:number; expiresAt:number; dueAt:number|null; at:number; reviewHour:number;
  decision:Decision; reason:string; previousId:string|null; eligible:boolean;
  participation?:Participation; windowId?:string;
};
export type State={
  observation_id:string; investigation_id:string; entity_id:string|null; first_cutoff_ms:number;
  expires_ms:number; version:number; decision_id:string; disposition:Decision; due_ms:number|null;
  last_hour_ms:number; trigger_ms:number|null; trigger_close_ms:number|null;
  lease:string|null; lease_hour_ms:number|null; lease_until_ms:number|null;
};
export type Current={state:State;report:Report};
export type DB=pg.PoolClient;
export const eventId=(...parts:unknown[])=>fingerprint([POLICY,...parts]);
export function instant(at:number) {
  if (!time(at)) throw Error('Invalid watch time');
}

export async function locked<T>(pool:pg.Pool,id:string,action:(db:DB,current:Current|null)=>Promise<T>):Promise<T> {
  if (!id) throw Error('Missing observation');
  const db=await pool.connect();
  try {
    await db.query('begin');
    // Also serializes concurrent first decisions before a state row exists.
    await db.query('select pg_advisory_xact_lock(hashtextextended($1,1711))',[id]);
    const {rows}=await db.query<Current>(`select to_jsonb(w) as state,r.report
      from atlas.market_watches w join atlas.market_investigations r
        on r.observation_id=w.observation_id and r.version=w.version
      where w.observation_id=$1 for update of w`,[id]);
    const result=await action(db,rows[0] ?? null);
    await db.query('commit');
    return result;
  } catch (error) { await db.query('rollback'); throw error; }
  finally { db.release(); }
}

export function clearLease(s:State):State {
  return {...s,lease:null,lease_hour_ms:null,lease_until_ms:null};
}
// At the exact cutoff only the holder of the final slot can finish. Do
// not reclaim that same token while it can still commit.
export function leased(s:State,now:number) {
  return s.lease!==null && s.lease_until_ms!==null && (s.lease_until_ms>now ||
    (s.lease_until_ms===now && now===s.expires_ms && (s.lease_hour_ms ?? 0)>=finalClose(s.expires_ms)));
}
export function owns(s:State,l:Lease,now:number) {
  return l.observationId===s.observation_id && l.token===s.lease && l.hour===s.lease_hour_ms &&
    l.version===s.version && l.until===s.lease_until_ms && leased(s,now);
}
export async function save(db:DB,next:State,previous?:State) {
  if (!previous) {
    await db.query(`insert into atlas.market_watches select * from
      jsonb_populate_record(null::atlas.market_watches,$1)`,[next]);
    return;
  }
  const result=await db.query(`update atlas.market_watches w set
      version=n.version,decision_id=n.decision_id,disposition=n.disposition,due_ms=n.due_ms,
      last_hour_ms=n.last_hour_ms,trigger_ms=n.trigger_ms,trigger_close_ms=n.trigger_close_ms,
      lease=n.lease,lease_hour_ms=n.lease_hour_ms,lease_until_ms=n.lease_until_ms
    from jsonb_populate_record(null::atlas.market_watches,$1) n
    where w.observation_id=n.observation_id and w.version=$2 and w.lease is not distinct from $3::uuid`,
    [next,previous.version,previous.lease]);
  if (result.rowCount!==1) throw Error('Stale watch version or lease');
}

export async function recorded(db:DB,id:string):Promise<Receipt|undefined> {
  return (await db.query('select receipt from atlas.market_watch_events where id=$1',[id])).rows[0]?.receipt;
}

type Entry=Pick<Receipt,'kind'|'reason'|'id'|'at'|'previousId'|'reviewHour'>&Partial<Pick<Receipt,'eligible'|'participation'|'windowId'>>;
export async function append(db:DB,state:State,r:Report,entry:Entry) {
  const receipt:Receipt={
    policy:POLICY,decision:state.disposition,eligible:false,observationId:r.observationId,
    investigationId:r.investigationId,entityId:state.entity_id,evidenceVersion:r.version,
    detectedAt:state.first_cutoff_ms,cutoff:r.cutoff,expiresAt:state.expires_ms,dueAt:state.due_ms,...entry,
  };
  await db.query(`insert into atlas.market_watch_events(id,observation_id,version,previous_id,eligible,receipt)
    values($1,$2,$3,$4,$5,$6)`,[entry.id,r.observationId,r.version,entry.previousId,receipt.eligible,receipt]);
  return receipt;
}

// Use the original rolling policy to compare the later hour with comparable
// prior hours, never a four-hour average or a peer's turnover.
export async function participation(db:DB,r:Report):Promise<Participation|undefined> {
  if (r.kind!=='entity' || !r.followUp) return;
  const w=r.followUp.window;
  const {rows}=await db.query<{evidence:Window}>(`select evidence from atlas.market_observations
    where instrument=$1 and duration=1 and close_ms>=$2 and close_ms<$3`,
    [r.instrument.target.key,w.close-(r.instrument.target.instrument.schedule==='continuous'?14:35)*DAY,w.close]);
  const later=detect(r.instrument.target,[...rows.map(row=>row.evidence),w],r.cutoff).find(o=>o.windowId===w.id);
  if (!later?.metrics || later.quality==='insufficient') return;
  return {windowId:w.id,baselineIds:later.baseline.ids,expected:later.baseline.expected,
    turnoverMultiple:later.metrics.turnoverMultiple,meanTurnover:later.metrics.meanTurnover};
}
