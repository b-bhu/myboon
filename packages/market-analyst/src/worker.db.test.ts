import pg from 'pg';
import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { createThrowawayDatabase } from '../../atlas-schema/src/index.js';
import { DAY, HOUR, MINUTE, resolveTargets } from './windows.js';
import { claim, queue, cite, finish } from './store.js';
import { runCycle, type Settings } from './worker.js';

const url = process.env.MARKET_ANALYST_TEST_ADMIN_URL;
const hour = Date.parse('2026-12-22T15:00Z');
const config = (n=1): Settings => {
  const allow=Array.from({length:n},(_,i)=>({
    assetId:'10000000-0000-4000-8000-'+String(i+1).padStart(12,'0'), cohort:'perps',
  }));
  return {allow,concurrency:1,budget:120,provider:120,registry:allow.map(({assetId},i)=>({
    assetId, verified:true,provider:'hyperliquid',instrumentId:'AST'+i,venue:'hyperliquid',currency:'USD',
    baseUnit:'BASE',kind:'crypto',market:'perp',schedule:'continuous',
  }))};
};

describe.skipIf(!url)('isolated worker',()=>{
  let db:Awaited<ReturnType<typeof createThrowawayDatabase>>, pool:pg.Pool, now:number;
  let missing: number | undefined;
  const clock=()=>now;
  const request=vi.fn<typeof fetch>(async(_url,opts)=>{
    const {req}=JSON.parse(String(opts?.body));
    expect(req.interval).toBe('5m');
    const bars=[];
    for(let t=req.startTime;t<req.endTime;t+=5*MINUTE) {
      if (t===missing) continue;
      bars.push({s:req.coin,t,T:t+5*MINUTE-1,i:'5m',o:'9',c:'10',h:'11',l:'8',v:'2'});
    }
    return Response.json(bars);
  });
  const run=(c=config())=>runCycle(c,{clock,request,pool});
  const rows=async(sql:string)=>(await pool.query(sql)).rows;
  beforeAll(async()=>{
    db=await createThrowawayDatabase(url!);
    pool=new pg.Pool({connectionString:db.url,options:'-c role=market_analyst_worker'});
  },90000);
  afterAll(async()=>{await pool?.end();await db?.drop();});
  beforeEach(async()=>{
    now=hour+5000;
    missing=undefined;
    request.mockClear();
    const admin=new pg.Client({connectionString:db.url});
    await admin.connect();
    try {
      await admin.query('truncate atlas.market_checkpoints, atlas.market_observations, atlas.market_attempts, atlas.market_citations');
    } finally {await admin.end();}
  });

  it('leases once, repairs gaps and preserves the exact cited bar beyond retention',async()=>{
    missing=hour-2*HOUR;
    await Promise.all([run(),run()]);
    expect(request).toHaveBeenCalledTimes(1);
    const checkpoint=async()=>Number((await rows('select observed_through from atlas.market_checkpoints'))[0].observed_through);
    expect(await checkpoint()).toBe(hour-2*HOUR);
    expect(await rows('select 1 from atlas.market_observations where duration=1')).toHaveLength(339);
    expect(await rows('select 1 from atlas.market_observations where duration=4 and close_ms='+hour)).toHaveLength(0);
    await run();
    expect(request).toHaveBeenCalledTimes(1);
    missing=undefined;
    now+=HOUR;
    expect((await run()).counts).toMatchObject({covered:1});
    expect(await checkpoint()).toBe(hour+HOUR);
    const saved=await rows('select * from atlas.market_observations where duration=4 and close_ms='+hour);
    expect(saved[0].evidence).toMatchObject({turnover:96,historical:true});
    const proof=await cite(pool,saved[0].observation_id);
    await queue(pool,[],hour+37*DAY);
    expect(await rows('select 1 from atlas.market_observations')).toHaveLength(0);
    expect(await cite(pool,saved[0].observation_id)).toEqual(proof);
    expect(await rows('select 1 from atlas.market_attempts')).toHaveLength(2);
    await expect(rows('select * from atlas.signals')).rejects.toMatchObject({code:'42501'});
  });
  it('repairs an incomplete four-hour window even if its final hour was complete',async()=>{
    await run();
    missing=hour-HOUR;
    now+=HOUR;
    expect((await run()).counts).toMatchObject({gap:1});
    expect((await rows('select observed_through from atlas.market_checkpoints'))[0].observed_through).toBe(String(hour));
    missing=undefined;
    now+=HOUR;
    await run();
    expect(await rows('select 1 from atlas.market_observations where duration=4 and close_ms='+(hour+HOUR))).toHaveLength(1);
  });
  it('retains the initial bootstrap start across a first-bar gap',async()=>{
    missing=hour-340*HOUR;
    await run();
    expect((await rows('select observed_through from atlas.market_checkpoints'))[0].observed_through).toBeNull();
    missing=undefined;
    now+=HOUR;
    await run();
    expect(await rows('select 1 from atlas.market_observations where close_ms='+(hour-339*HOUR))).toHaveLength(2);
  });
  it('expires a crashed lease, rejects stale commits and rolls back the checkpoint with a bad write',async()=>{
    const cfg=config(), [target]=await queue(pool,resolveTargets(cfg.allow,cfg.registry).targets,hour);
    const lost=(await claim(pool,target,hour,now,cfg))!;
    expect(lost).toBeDefined();
    now+=3*MINUTE;
    const fresh=(await claim(pool,target,hour,now,cfg))!;
    expect(fresh.token).not.toBe(lost.token);
    expect(await finish(pool,target,lost,{through:hour,reason:'covered',windows:[]},now)).toBe(false);
    await expect(finish(pool,target,fresh,{through:hour,reason:'covered',windows:[{} as never]},now)).rejects.toThrow();
    expect((await rows('select * from atlas.market_checkpoints'))[0].observed_through).toBeNull();
    now+=3*MINUTE;
    await run();
    expect(await rows('select 1 from atlas.market_observations where duration=1')).toHaveLength(340);
  });
  it('enforces the budget across restarts and rotates starved targets ahead of failed attempts',async()=>{
    const cfg={...config(3),budget:1};
    request.mockRejectedValueOnce(Error('offline'));
    await run(cfg);
    await run(cfg);
    expect(request).toHaveBeenCalledTimes(1);
    expect(await rows('select 1 from atlas.market_checkpoints where starvation=1')).toHaveLength(2);
    now+=HOUR;
    await run(cfg);
    expect(request).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(request.mock.calls[1][1]?.body)).req.coin).toBe('AST1');
  });
  it('never substitutes rolling volume for completed spot turnover',async()=>{
    const cfg=config();
    cfg.registry[0]={...cfg.registry[0],provider:'coingecko',venue:'coingecko',market:'spot',instrumentId:'spot'};
    expect((await run(cfg)).counts).toMatchObject({unsupported_turnover:1});
    expect(request).not.toHaveBeenCalled();
    expect(await rows('select 1 from atlas.market_observations')).toHaveLength(0);
  });
  it('caps concurrency across processes and rejects a stale overlapping lease',async()=>{
    const cfg={...config(6),concurrency:4};
    const targets=await queue(pool,resolveTargets(cfg.allow,cfg.registry).targets,hour);
    const leases=await Promise.all(targets.map(t=>claim(pool,t,hour,now,cfg)));
    expect(leases.filter(Boolean)).toHaveLength(4);
    expect(await rows('select 1 from atlas.market_attempts')).toHaveLength(4);
  });
  it('honors retry-after across instruments, processes and cycles',async()=>{
    request.mockResolvedValueOnce(new Response(null,{status:429,headers:{'Retry-After':'7200'}}));
    await run(config(3));
    now+=HOUR;
    await run(config(3));
    expect(request).toHaveBeenCalledTimes(1);
    expect(await rows('select 1 from atlas.market_observations')).toHaveLength(0);
    now+=HOUR;
    await run(config(3));
    expect(request).toHaveBeenCalledTimes(4);
  });
});
