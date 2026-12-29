import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createThrowawayDatabase } from '../../../atlas-schema/src/index.js';
import { prioritize, type Cycle } from './queue.js';
import { hour,watch,yes } from './fixtures.js';
import { HOUR } from '../windows.js';

const url=process.env.MARKET_ANALYST_TEST_ADMIN_URL;
describe.skipIf(!url)('bounded hourly queue',()=>{
  let db:Awaited<ReturnType<typeof createThrowawayDatabase>>,pool:pg.Pool,admin:pg.Client;
  const cycle:Cycle={hour,batches:[],entityFor:()=>null,due:Array.from({length:7},(_,i)=>watch(i))};
  const clock=()=>hour+60_000;
  beforeAll(async()=>{
    db=await createThrowawayDatabase(url!);
    pool=new pg.Pool({connectionString:db.url,options:'-c role=market_analyst_worker'});
    admin=new pg.Client({connectionString:db.url});
    await admin.connect();
  },90000);
  afterAll(async()=>{await pool?.end();await admin?.end();await db?.drop();});
  beforeEach(async()=>{
    await admin.query('truncate atlas.market_priority_cycles,atlas.market_priority_votes,atlas.market_priority_outcomes');
  });
  it('reserves at most five under concurrent admission and replays the original votes and outcome',async()=>{
    const jev=vi.fn(async()=>yes());
    const results=await Promise.all(Array.from({length:4},()=>prioritize(pool,cycle,{clock,jev})));
    const first=results.find(r=>r.status==='complete')!;
    expect(first.outcomes.filter(o=>o.slot).map(o=>o.candidate.representative.deviationPp)).toEqual([6,5,4,3,2]);
    expect(first.outcomes.filter(o=>o.reason==='capacity')).toHaveLength(2);
    expect(await prioritize(pool,{...cycle,due:[...cycle.due!].reverse()},{clock,jev})).toEqual(first);
    expect(jev).toHaveBeenCalledTimes(7);
    const traces=await pool.query('select trace from atlas.market_priority_votes');
    expect(traces.rows).toHaveLength(7);
    expect(traces.rows.every(r=>r.trace.choice==='investigate' && r.trace.raw.investigate===0.6)).toBe(true);
    expect((await pool.query('select slot from atlas.market_priority_outcomes where slot is not null')).rowCount).toBe(5);
    await expect(pool.query('delete from atlas.market_priority_votes')).rejects.toMatchObject({code:'42501'});
  });
  it('persists raw decisions across reservation failure, with no repeat charge for model work',async()=>{
    await admin.query('revoke insert on atlas.market_priority_outcomes from market_analyst_worker');
    const jev=vi.fn(async()=>yes());
    try {
      await expect(prioritize(pool,cycle,{clock,jev})).rejects.toMatchObject({code:'42501'});
    } finally {
      await admin.query('grant insert on atlas.market_priority_outcomes to market_analyst_worker');
    }
    const next=await prioritize(pool,cycle,{clock,jev});
    expect(next.outcomes.filter(o=>o.slot)).toHaveLength(5);
    expect(jev).toHaveBeenCalledTimes(7);
  });
  it('retries a transient timeout only once and keeps missing or invalid votes out of capacity',async()=>{
    const jev=vi.fn(async()=>new Promise<never>(()=>{}));
    const batch={...cycle,due:[watch(0)]};
    const r=await prioritize(pool,batch,{clock,jev,timeoutMs:10});
    expect(r.outcomes[0]).toMatchObject({choice:'monitor',reason:'transient',score:null,slot:null});
    await prioritize(pool,batch,{clock,jev,timeoutMs:10});
    expect(jev).toHaveBeenCalledTimes(2);
  });
  it('checks the remaining budget after saving the retry attempt',async()=>{
    const expires=hour+HOUR;
    // Entry, first attempt, first dispatch, retry insert, retry dispatch.
    const ticks=[hour+100,expires-5,expires-4,expires-2,expires+1];
    const jev=vi.fn(async()=>{throw Error('transient');});
    const r=await prioritize(pool,{...cycle,due:[watch(0)]},{clock:()=>ticks.shift() ?? expires+1,jev});
    expect(jev).toHaveBeenCalledOnce();
    expect(r.outcomes[0]).toMatchObject({choice:'monitor',reason:'expired',slot:null});
    const votes=await pool.query('select trace from atlas.market_priority_votes order by attempt');
    expect(votes.rows.map(r=>r.trace.reason)).toEqual(['transient','expired']);
  });
  it('never retries outside the hourly window or forwards late model results',async()=>{
    let now=hour+100;
    const jev=vi.fn(async()=>{ now=hour+HOUR; return yes(); });
    const r=await prioritize(pool,cycle,{clock:()=>now,jev});
    expect(jev).toHaveBeenCalledOnce();
    expect(r.outcomes.every(o=>o.choice==='monitor' && !o.slot)).toBe(true);
  });
});
