import type pg from 'pg';
import { JEV_MODEL, type Jev } from '../../../entity-manager/src/clients.js';
import type { Breadth } from '../breadth/index.js';
import { HOUR } from '../windows.js';
import { candidates, compare, POLICY, type Candidate, type Prior, type Watch } from './candidates.js';
import { allocate, decide, monitor, type Outcome, type Trace } from './decisions.js';

export type Cycle = {
  hour:number; batches:readonly Breadth[]; entityFor:(asset:string)=>string|null;
  prior?:ReadonlyMap<string,Prior>; due?:readonly Watch[]; capacity?:number;
};
type Options = { jev:Jev; clock:()=>number; timeoutMs?:number };
const lockNamespace='atlas.market_priority_v1';

// Persist the attempt before crossing the network. If a process terminates,
// that slot remains spent and the raw trace is never silently overwritten.
async function rank(db:pg.PoolClient,c:Candidate,o:Options,alive:()=>boolean) {
  const {rows}=await db.query<{trace:Trace|null}>(`select trace from atlas.market_priority_votes
    where hour_ms=$1 and candidate_key=$2 order by attempt`,[c.hour,c.key]);
  let result=rows.at(-1)?.trace ?? monitor('interrupted');
  if(result.reason!=='transient' && result.reason!=='interrupted') return result;
  for(let attempt=rows.length+1;attempt<=2;attempt++) {
    if(!alive()) throw Error('Priority session lost');
    const start=o.clock();
    const remaining=c.hour+HOUR-start;
    if (remaining<=0) return monitor('expired');
    await db.query(`insert into atlas.market_priority_votes(hour_ms,candidate_key,attempt,model,started_at)
      values($1,$2,$3,$4,$5)`,[c.hour,c.key,attempt,JEV_MODEL,start]);
    // A contended write can consume the entire remaining window.
    if(!alive()) throw Error('Priority session lost');
    const timeout=Math.min(o.timeoutMs ?? 5000,c.hour+HOUR-o.clock());
    result=timeout>0 ? await decide(c,o.jev,timeout) : monitor('expired');
    if(!alive()) throw Error('Priority session lost');
    await db.query(`update atlas.market_priority_votes set trace=$4 where hour_ms=$1 and candidate_key=$2
      and attempt=$3 and trace is null`,[c.hour,c.key,attempt,result]);
    if(result.reason!=='transient') break;
  }
  return result;
}

async function save(db:pg.PoolClient,hour:number,rows:Outcome[]) {
  if (!rows.length) return;
  // One statement. A lost response can retry by reading the completed set.
  await db.query(`insert into atlas.market_priority_outcomes(hour_ms,candidate_key,outcome,reason,score,slot)
    select $1,r.candidate->>'key',r.choice,r.reason,r.score,r.slot
    from jsonb_to_recordset($2::jsonb) r(candidate jsonb, choice text, reason text, score double precision, slot bigint)`,
    [hour,JSON.stringify(rows)]);
}

// One session per frozen close. Do not hold a database transaction over a
// model request. Callers retry busy closes using the same frozen input.
export async function prioritize(pool:pg.Pool, cycle:Cycle, options:Options) {
  const {hour,capacity=5}=cycle;
  const now=options.clock();
  if(!Number.isSafeInteger(hour) || hour<=0 || hour%HOUR || !Number.isSafeInteger(now) ||
      now<hour || !Number.isInteger(capacity) || capacity<0 || capacity>5 ||
      !Number.isSafeInteger(options.timeoutMs ?? 5000) || (options.timeoutMs ?? 5000)<=0)
    throw Error('Invalid priority cycle');
  if(cycle.batches.some(b=>b.frame.asOf>now)) throw Error('Future market evidence');
  const db=await pool.connect();
  let lost=false;
  db.on('error',()=>{lost=true;});
  try {
    const {rows:[{held}]}=await db.query('select pg_try_advisory_lock(hashtextextended($1,$2)) as held',[lockNamespace,hour]);
    if (!held) return {status:'busy' as const, outcomes:[] as Outcome[]};
    const {rows:[frozen]}=await db.query<{candidates:Candidate[];capacity:string;version:string}>(
      'select * from atlas.market_priority_cycles where hour_ms=$1',[hour]);
    if(frozen && frozen.version!==POLICY) throw Error('Unsupported priority version');
    const batch=frozen?.candidates ?? candidates(hour,cycle.batches,cycle.entityFor,cycle.prior,cycle.due);
    const limit=frozen ? Number(frozen.capacity) : capacity;
    if(!frozen) await db.query(`insert into atlas.market_priority_cycles(hour_ms,capacity,version,candidates)
      values($1,$2,$3,$4)`,[hour,limit,POLICY,JSON.stringify(batch)]);
    const {rows}=await db.query(`select candidate_key,outcome as choice,reason,score,slot::integer as slot
      from atlas.market_priority_outcomes where hour_ms=$1 order by slot nulls last,candidate_key`,[hour]);
    if(rows.length) {
      const map=new Map(batch.map(c=>[c.key,c]));
      if(rows.length!==batch.length || rows.some(r=>!map.has(r.candidate_key))) throw Error('Incomplete priority decisions');
      const outcomes:Outcome[]=rows.map(({candidate_key,...v})=>({...v,candidate:map.get(candidate_key)!}));
      return {status:'complete' as const,version:POLICY,outcomes};
    }
    const votes=[];
    for(const candidate of batch) {
      const vote=await rank(db,candidate,options,()=>!lost);
      votes.push({candidate,vote});
    }
    const outcomes=allocate(votes,limit);
    if (lost) throw Error('Priority session lost');
    if (options.clock()>=hour+HOUR) for(const row of outcomes) {
      if(row.choice==='investigate') { row.choice='monitor'; row.reason='expired'; row.slot=null; }
    }
    outcomes.sort((a,b)=>(a.slot ?? Infinity)-(b.slot ?? Infinity) || compare(a.candidate.key,b.candidate.key));
    await save(db,hour,outcomes);
    return {status:'complete' as const,version:POLICY,outcomes};
  } finally { db.release(true); }
}
