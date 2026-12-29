import type pg from 'pg';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { measure } from '../investigation/identity.js';
import { POLICY as PRIORITY, type Candidate, type Watch } from '../priority/candidates.js';
import { prioritize, type Cycle } from '../priority/queue.js';
import { HOUR, MINUTE } from '../windows.js';
import { continuation } from './policy.js';
import { due, expire, expired, expireWatches, reviewAt, skip } from './state.js';
import { append, eventId, instant, leased, locked, owns, recorded, save, type Current, type Lease } from './store.js';

export { POLICY, evaluate } from './policy.js';
export { expireWatches, recordDecision, type Outcome, type EvidenceKey } from './state.js';
export type { Lease, Receipt } from './store.js';

const bucket=(now:number)=>Math.floor(now/HOUR)*HOUR;

// A trigger is an immutable, newly completed same-instrument window. The
// caller cannot supply a price, a research claim or an unverified priority.
export async function signalWindow(pool:pg.Pool,input:{observationId:string;close:number},now:number) {
  instant(now);
  const {observationId,close}=input;
  instant(close);
  if (close>now) return 'unavailable';
  return locked(pool,observationId,async(db,row)=>{
    if (!row || row.report.kind!=='entity') return 'unavailable';
    const {state:s,report:r}=row;
    if (expired(s,now)) {
      if (s.disposition==='monitor') await expire(db,row,now);
      return 'expired';
    }
    const id=eventId('signal',observationId,close);
    if (await recorded(db,id)) return 'duplicate';
    if (close<=Math.max(s.trigger_close_ms ?? 0,r.followUp?.window.close ?? r.window.close)) return 'stale';
    const verified=await measure(db,r.instrument,close,1,now);
    if (!verified || verified.window.retrievedAt<=r.cutoff) return 'unavailable';
    const change=continuation(r,verified.window,now);
    if (change==='unverified' || (s.disposition==='dismiss' && change!=='sustained')) return 'immaterial';
    // At the boundary a final review is already due. Never extend the trigger.
    const next=now===s.expires_ms?s:{...s,trigger_ms:now,trigger_close_ms:close};
    await append(db,next,r,{id,kind:'signal',reason:change,at:now,reviewHour:bucket(now),
      windowId:verified.window.id,previousId:s.decision_id});
    if (next!==s) await save(db,next,s);
    return 'queued';
  });
}

export async function dueWatches(pool:pg.Pool,now:number):Promise<Watch[]> {
  instant(now);
  const hour=bucket(now);
  const {rows}=await pool.query<Current>(`select to_jsonb(w) as state,r.report
    from atlas.market_watches w join atlas.market_investigations r
      on r.observation_id=w.observation_id and r.version=w.version
    where (w.due_ms<=$1 or w.trigger_ms<=$1) and w.expires_ms>=$1
      and w.last_hour_ms<$2 order by w.observation_id`,[now,hour]);
  // #1709 buckets by UTC close. Actual sub-hour eligibility is checked above
  // and again against the stored vote timestamp when the lease is issued.
  return rows.filter(({state})=>due(state,hour,now)).map(({state:s,report})=>({
    id:s.observation_id,dueAt:hour,observation:report.observation,
    prior:{persistence:s.version,novel:s.trigger_ms!==null,unresolved:s.disposition==='monitor'},
  }));
}

// A worker can die after priority admission and before it even claims the
// watch. Close only prior-hour slots. A same-hour retry can still reclaim.
async function closeMissed(pool:pg.Pool,hour:number,now:number) {
  const {rows}=await pool.query(`select w.observation_id,y.hour_ms
    from atlas.market_priority_cycles y join atlas.market_priority_outcomes o using(hour_ms)
    cross join lateral jsonb_array_elements(y.candidates) c
    join atlas.market_watches w on c#>>'{representative,id}'=w.observation_id
    where y.version=$1 and y.hour_ms>=$2 and y.hour_ms<$3 and o.outcome='investigate'
      and c->>'key'=o.candidate_key and c->'watchIds' ? w.observation_id
      and w.last_hour_ms<y.hour_ms and w.expires_ms>=$4
    group by w.observation_id,y.hour_ms order by y.hour_ms,w.observation_id`,
    [PRIORITY,hour-24*HOUR,hour,now]);
  for (const row of rows) {
    await locked(pool,row.observation_id,async(db,current)=>{
      if (!current || current.state.last_hour_ms>=Number(row.hour_ms) ||
          leased(current.state,now)) return;
      await skip(db,current,Number(row.hour_ms),now,'abandoned');
    });
  }
}

/**
 * #1713 must collect completed windows, submit verified signals, then run
 * priority once per UTC bucket. #1709 freezes its first candidate set. Wait
 * for any four-hour review's exact firstCutoff + 4h within that bucket,
 * without waiting past an earlier watch's expiry. A frozen batch cannot
 * accept a late trigger. Keep it pending only until the next eligible close.
 *
 * The final opportunity starts at the last completed UTC close strictly
 * before expiry. For an aligned first cutoff this is
 * hour 23, otherwise hour 24. Its assessment can finish at the exact original
 * deadline. Later measurements and late commits can never publish.
 */
export async function priorityWithWatches(pool:pg.Pool,cycle:Omit<Cycle,'due'>,
    options:Parameters<typeof prioritize>[2]) {
  const now=options.clock();
  if (bucket(now)!==cycle.hour) throw Error('Watch cycle is not current');
  await expireWatches(pool,now);
  await closeMissed(pool,cycle.hour,now);
  const watches=await dueWatches(pool,now);
  const result=await prioritize(pool,{...cycle,due:watches},options);
  if (result.status==='busy') return result;
  for (const outcome of result.outcomes) for (const id of outcome.candidate.watchIds) {
    if (outcome.slot!==null && outcome.candidate.representative.id===id) continue;
    const at=options.clock();
    await locked(pool,id,async(db,row)=>{
      if (!row || !due(row.state,cycle.hour,at)) return;
      const reason=outcome.slot!==null ? 'coalesced' : outcome.reason==='model'?outcome.choice:outcome.reason;
      await skip(db,row,cycle.hour,at,reason);
    });
  }
  return result;
}

// The provider call occurs after this short transaction. Reclaiming an
// expired token never authorizes a second vote or an extra investigation.
export async function claimWatch(pool:pg.Pool,input:{observationId:string;hour:number},now:number):Promise<Lease|null> {
  instant(now);
  const {observationId,hour}=input;
  if (bucket(now)!==hour) return null;
  return locked(pool,observationId,async(db,row)=>{
    if (!row) return null;
    if (row.state.disposition==='monitor' && expired(row.state,now)) await expire(db,row,now);
    if (!due(row.state,hour,now)) return null;
    const {state:s,report:r}=row;
    const {rows}=await db.query<{candidate:Candidate;cutoff:string}>(`
      select c as candidate,(select min(v.started_at) from atlas.market_priority_votes v
        where v.hour_ms=o.hour_ms and v.candidate_key=o.candidate_key) as cutoff
      from atlas.market_priority_cycles y join atlas.market_priority_outcomes o using(hour_ms)
      cross join lateral jsonb_array_elements(y.candidates) c
      where y.version=$1 and o.hour_ms=$2 and o.outcome='investigate' and o.slot is not null
        and o.candidate_key=c->>'key' and c#>>'{representative,id}'=$3 and c->'watchIds' ? $3`,
      [PRIORITY,hour,observationId]);
    if (rows.length!==1 || Number(rows[0].cutoff)<reviewAt(s) || Number(rows[0].cutoff)>now ||
        !isDeepStrictEqual(rows[0].candidate.representative,r.observation)) return null;
    const token=randomUUID();
    const until=Math.min(now+2*MINUTE,s.expires_ms,hour+HOUR);
    const next={...s,lease:token,lease_until_ms:until,lease_hour_ms:hour};
    await append(db,next,r,{id:eventId('lease',token),kind:'lease',reason:s.lease?'reclaimed':
      s.trigger_ms!==null?'material':'scheduled',previousId:s.decision_id,at:now,reviewHour:hour});
    await save(db,next,s);
    return {observationId,hour,token,version:s.version,until};
  });
}

export async function deferWatch(pool:pg.Pool,lease:Lease,now:number,reason:'timeout'|'unavailable') {
  instant(now);
  return locked(pool,lease.observationId,async(db,row)=>{
    if (!row) return null;
    if (row.state.disposition==='monitor' && expired(row.state,now)) return expire(db,row,now);
    if (!owns(row.state,lease,now)) return null;
    return skip(db,row,lease.hour,now,reason);
  });
}
