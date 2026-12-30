import type pg from 'pg';
import { isDeepStrictEqual } from 'node:util';
import type { Report } from '../investigation/index.js';
import { DAY, HOUR } from '../windows.js';
import { evaluate, finalClose, nextDue } from './policy.js';
import { append, clearLease, eventId, instant, leased, locked, owns, participation, recorded, save,
  type Current, type DB, type Lease, type Receipt, type State } from './store.js';

export type EvidenceKey={observationId:string;version:number;reopens?:string};
export type Outcome={status:'applied'|'replayed'|'suppressed';receipt:Receipt}|
  {status:'stale'|'missing'|'not_due'};

// The scheduler runs expiry before admission. A pending final assessment
// may use the boundary instant, but no earlier slot may publish late.
export function expired(s:State,now:number) {
  return now>s.expires_ms || (now===s.expires_ms &&
    (s.disposition!=='monitor' || s.last_hour_ms>=finalClose(s.expires_ms)));
}

export async function expire(db:DB,{state:s,report}:Current,now:number) {
  const id=eventId('expired',s.observation_id);
  const next:State={...clearLease(s),disposition:'dismiss',decision_id:id,due_ms:null,
    trigger_ms:null,trigger_close_ms:null};
  const receipt=await append(db,next,report,{kind:'expired',id,reason:'deadline',previousId:s.decision_id,at:now,
    reviewHour:Math.floor(s.expires_ms/HOUR)*HOUR});
  await save(db,next,s);
  return receipt;
}

export async function expireWatches(pool:pg.Pool,now:number) {
  instant(now);
  const {rows}=await pool.query(`select observation_id from atlas.market_watches
    where disposition='monitor' and expires_ms<=$1 order by expires_ms,observation_id`,[now]);
  const receipts:Receipt[]=[];
  for (const {observation_id:id} of rows) {
    const receipt=await locked(pool,id,async(db,row)=>{
      if (row?.state.disposition==='monitor' && expired(row.state,now)) return expire(db,row,now);
    });
    if (receipt) receipts.push(receipt);
  }
  return receipts;
}

function advance(s:State,hour:number,now:number,cutoff:number) {
  const next={...clearLease(s),last_hour_ms:hour,due_ms:s.disposition==='monitor'?nextDue(s.first_cutoff_ms,now):null};
  if (s.trigger_ms!==null && s.trigger_ms<=cutoff) {
    next.trigger_ms=null;
    next.trigger_close_ms=null;
  }
  return next;
}

export async function skip(db:DB,current:Current,hour:number,now:number,reason:string,
    report?:Report) {
  const {state:s}=current;
  const id=report ? eventId('report',report.observationId,report.version) : eventId('skip',s.observation_id,hour);
  // Preserve a trigger that arrived after this slot's vote, even on timeout.
  const {rows:[vote]}=await db.query(`select min(v.started_at) as cutoff from atlas.market_priority_cycles y
    join atlas.market_priority_votes v using(hour_ms) cross join lateral jsonb_array_elements(y.candidates) c
    where y.hour_ms=$1 and v.candidate_key=c->>'key' and c->'watchIds' ? $2`,[hour,s.observation_id]);
  const next=advance(s,hour,Math.min(now,hour+HOUR-1),report?.cutoff ?? Number(vote.cutoff ?? hour));
  const receipt=await append(db,next,report ?? current.report,
    {id,kind:report?'suppressed':'deferred',reason,previousId:s.decision_id,at:now,reviewHour:hour});
  await save(db,next,s);
  if (next.disposition==='monitor' && expired(next,now)) return expire(db,{state:next,report:current.report},now);
  return receipt;
}

// Reopening on a different qualifying move requires an explicit, still-current
// dismissed predecessor. Time proximity alone never creates a link.
async function predecessor(db:DB,id:string,r:Report) {
  const {rows:[prev]}=await db.query<{report:Report}>(`select r.report from atlas.market_watches w
    join atlas.market_investigations r on r.observation_id=w.observation_id and r.version=w.version
    where w.decision_id=$1 and w.disposition='dismiss' for share of w`,[id]);
  const prior=prev?.report;
  return prior?.kind==='entity' && r.kind==='entity' && prior.entityId===r.entityId &&
    prior.observationId!==r.observationId && prior.instrument.target.key===r.instrument.target.key &&
    prior.observation.direction===r.observation.direction && r.window.close>prior.window.close && r.cutoff>prior.cutoff;
}

// Only immutable #1710 reports tied to a real #1709 slot can enter the policy.
// Repeating a successful write returns the receipt, never another handoff.
export async function recordDecision(pool:pg.Pool,key:EvidenceKey,now:number,lease?:Lease):Promise<Outcome> {
  instant(now);
  const {observationId,version,reopens}=key;
  if (!Number.isSafeInteger(version) || version<1) throw Error('Invalid evidence version');
  return locked(pool,observationId,async(db,current)=>{
    const id=eventId('report',observationId,version);
    const saved=await recorded(db,id);
    if (saved) return saved.at<=now ? {status:'replayed',receipt:saved} : {status:'stale'};
    const s=current?.state;
    if (current && expired(current.state,now)) {
      if (current.state.disposition==='monitor') return {status:'applied',receipt:await expire(db,current,now)};
      return {status:'stale'};
    }
    if (s && (!lease || !owns(s,lease,now) || version<=s.version)) return {status:'stale'};
    if (!s && (lease || version!==1)) return {status:'stale'};
    const {rows:[found]}=await db.query<{report:Report}>(`select r.report from atlas.market_investigations r
      join atlas.market_priority_outcomes o using(hour_ms,candidate_key)
      where r.observation_id=$1 and r.version=$2 and r.report is not null and r.cutoff_ms<=$3
        and o.outcome='investigate' and o.slot is not null
        and r.report->>'observationId'=r.observation_id and r.report->>'candidateKey'=r.candidate_key
        and (r.report->>'cutoff')::bigint=r.cutoff_ms and (r.report->>'hour')::bigint=r.hour_ms
        and (r.report->>'version')::bigint=r.version`,[observationId,version,now]);
    const r=found?.report;
    if (!r) return {status:'missing'};
    if (!s && r.firstCutoff!==r.cutoff) return {status:'stale'};
    if (current && s && (r.investigationId!==s.investigation_id || r.firstCutoff!==s.first_cutoff_ms ||
        r.hour!==s.lease_hour_ms || r.hour<=s.last_hour_ms || r.cutoff<=current.report.cutoff ||
        r.cutoff<reviewAt(s) || !isDeepStrictEqual(current.report.observation,r.observation) ||
        (r.entityId!==null && r.entityId!==s.entity_id))) return {status:'stale'};
    const deadline=r.firstCutoff+DAY;
    const inTime=now<deadline || (now===deadline && !!current && r.hour>=finalClose(deadline));
    const proof=inTime ? await participation(db,r) : undefined;
    let finding=inTime ? evaluate(r,proof) : {decision:'dismiss' as const,reason:'deadline'};
    if (now===deadline && finding.decision==='monitor') finding={decision:'dismiss',reason:'deadline'};
    if (current && s) {
      if (finding.reason==='timeout' || (s.disposition==='dismiss' && finding.decision!=='publish') ||
          (s.disposition==='publish' && (r.kind==='internal' || finding.reason==='contradiction')))
        return {status:'suppressed',receipt:await skip(db,current,r.hour,now,finding.reason,r)};
      if (s.disposition==='publish') finding={decision:'publish',reason:'evidence_appended'};
    }
    if (reopens && (current || finding.decision==='dismiss' || !await predecessor(db,reopens,r)))
      return {status:'stale'};
    const previousId=s?.decision_id ?? reopens ?? null;
    const next:State={
      ...(s?advance(s,r.hour,now,r.cutoff):{
        observation_id:observationId,entity_id:r.entityId,investigation_id:r.investigationId,
        first_cutoff_ms:r.firstCutoff,expires_ms:deadline,last_hour_ms:r.hour,
        trigger_ms:null,trigger_close_ms:null,lease:null,lease_hour_ms:null,lease_until_ms:null,
      }),
      disposition:finding.decision,decision_id:id,version,
      due_ms:finding.decision==='monitor'?nextDue(r.firstCutoff,now):null,
    };
    const eligible=finding.decision==='publish' && s?.disposition!=='publish';
    const receipt=await append(db,next,r,{id,kind:'decision',reason:finding.reason,at:now,reviewHour:r.hour,
      eligible,previousId,...(proof?{participation:proof}:{})});
    await save(db,next,s);
    return {status:'applied',receipt};
  });
}

export function reviewAt(s:State) {
  return Math.min(s.trigger_ms ?? Infinity,s.due_ms ?? Infinity);
}
export function due(s:State,hour:number,now:number) {
  return s.last_hour_ms<hour && reviewAt(s)<=now && !expired(s,now) &&
    !leased(s,now) && hour<=now && now<hour+HOUR;
}
