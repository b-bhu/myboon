import { afterEach, expect, it, vi } from 'vitest';
import { HOUR, MINUTE } from '../market-evidence/anchors.js';
import { captureItemMarketEvidence } from '../market-evidence/capture.js';
import { cutoff, perp, spot, item, assetId } from '../market-evidence/fixtures.js';
import { createResearch, workerResearch, type Request } from './index.js';
import type { Capability } from './adapters.js';

const entityId=item.entityId;
const DAY=24*HOUR;
function cap(capability:string,provider:string,selector:string):Capability {
  return {capability,provider,selector,verified:true,batch_id:'batch',source_batch:'source',
    recorded_at:new Date(cutoff-DAY).toISOString(),sources:['verified-source']};
}
const descriptors=[cap('tvl','llama','test-protocol'),cap('liquidity','llama_chains','Test'),
  cap('filings','sec','0000000100'),cap('perp','hyperliquid',perp.instrumentId),cap('spot','coingecko',spot.instrumentId)];
const lookup=(...capabilities:string[]):Request=>({mode:'investigation',entityId,cutoff,capabilities});
const accepted={mode:'editor' as const,entityId,cutoff,item:{id:item.itemId,revision:'1',summary:'An earnings update'}};
const answer=(choice:string)=>({choice,probabilities:{[choice]:1}});
const period='2026-09-30';
const submissions={cik:100,filings:{recent:{
  reportDate:[period,period,period],form:['10-Q/A','10-Q/A','10-Q'],
  accessionNumber:['0000000100-26-000003','0000000100-26-000002','0000000100-26-000001'],
  acceptanceDateTime:[cutoff+2000,cutoff-1000,cutoff-DAY].map(t=>new Date(t).toISOString()),
}}};
const tvl=(at:number,value=200)=>Response.json({slug:'test-protocol',tvl:[{date:at/1000,totalLiquidityUSD:value}]});
function setup(fetchImpl:typeof fetch,opts:{research?:Capability[];registry?:typeof perp[];clock?:()=>number}={}) {
  return createResearch({
    profile:async()=>({fields:{},research:opts.research ?? descriptors}),registry:opts.registry ?? [perp,spot],
    secAgent:'test contact',fetchImpl,clock:opts.clock ?? (()=>cutoff),
  },new Map());
}
afterEach(()=>vi.useRealTimers());

it('records one amended accession, rechecks supersession, and refuses future or live evidence in a replay',async()=>{
  let now=cutoff;
  const request=vi.fn(async()=>Response.json(submissions));
  const run=setup(request,{clock:()=>now});
  const input={...lookup('filings'),filingPeriod:period};
  const [r]=await run(input);
  expect(r.evidence).toMatchObject({unit:'form',value:'10-Q/A',period,availableAt:cutoff-1000});
  expect(r.evidence?.reference).toContain('000002-index.html');
  now+=3000;
  const [amended]=await run({...input,cutoff:now});
  expect(amended.evidence?.reference).toContain('000003-index.html');
  const recorded=[amended.evidence!,r.evidence!];
  expect(await run({...input,historical:true,recorded})).toEqual([r]);
  expect((await run({...input,cutoff:cutoff-2000,historical:true,recorded}))[0].status).toBe('unavailable');
  expect((await run({...input,historical:true}))[0].status).toBe('unavailable');
  expect(request).toHaveBeenCalledTimes(2);
});

it('distinguishes completed chain days from live protocol readings, including zero and stale',async()=>{
  const midnight=Math.floor(cutoff/DAY)*DAY;
  const run=setup(async(url,opts)=>{
    expect(opts?.redirect).toBe('error');
    expect(String(url)).toBe('https://api.llama.fi/v2/historicalChainTvl/Test');
    return Response.json([{date:midnight/1000,tvl:99},{date:(midnight-DAY)/1000,tvl:0}]);
  });
  expect((await run(lookup('liquidity')))[0].evidence).toMatchObject({period:'day',value:0,unit:'USD',observedAt:midnight});
  expect((await setup(async()=>tvl(cutoff-HOUR-1000))(lookup('tvl')))[0].status).toBe('stale');
  expect((await setup(async()=>tvl(cutoff+1000))(lookup('tvl')))[0].status).toBe('unavailable');
});

it('separates cache by entity and expires samples by observation time, even after a hit',async()=>{
  let now=cutoff,n=0;
  const run=setup(async()=>tvl(now,++n),{clock:()=>now});
  const input=lookup('tvl');
  const original=await run(input);
  now+=2000;
  expect(await run({...input,cutoff:now})).toEqual(original);
  expect((await run({...input,entityId:assetId,cutoff:now}))[0].evidence?.value).toBe(2);
  now+=HOUR;
  expect((await run({...input,cutoff:now}))[0].evidence?.value).toBe(3);
  expect((await run({...input,cutoff:cutoff-1000}))[0].evidence).toBeNull();
});

it('limits selected IDs, rejects model URLs, malformed pins and ambiguous instruments before a request',async()=>{
  const fetchImpl=vi.fn(async()=>Response.json({}));
  const run=setup(fetchImpl,{research:[...descriptors,cap('unsafe','llama','https://example.org')],
    registry:[spot,{...spot,assetId}]});
  const [bad]=await run({...accepted,jev:async()=>answer('https://example.org')});
  expect(bad.status).toBe('unavailable');
  const result=await run(lookup('spot','spot','unsafe','missing','filings'));
  expect(result.map(r=>r.status)).toEqual(['limited','unsupported','unsupported','unsupported']);
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(await run({...accepted,jev:async()=>answer('none')})).toEqual([]);
});

it('binds spot and perp responses to verified instruments and reuses the exact item snapshot first',async()=>{
  const market=await captureItemMarketEvidence({item,assetIds:[spot.assetId],registry:[spot],clock:()=>cutoff,
    adapters:{coingecko:async()=>[{at:cutoff,price:54,retrievedAt:cutoff,reference:'spot-reference'}],hyperliquid:async()=>[]}});
  const request=vi.fn(async(url:Parameters<typeof fetch>[0])=>{
    if (String(url).includes('coingecko')) return Response.json({prices:[[cutoff,45],[cutoff+1,1000]]});
    const candle={s:perp.instrumentId,t:cutoff-5*MINUTE,T:cutoff-1,i:'5m',c:'35'};
    return Response.json([{...candle,s:'WRONG',c:'99'},candle]);
  });
  const run=setup(request);
  const result=await run({...lookup('spot','perp'),market});
  expect(result.map(r=>r.evidence?.value)).toEqual([54,35]);
  expect(request).toHaveBeenCalledOnce();
  const other=await run({...lookup('spot'),market,entityId:assetId});
  expect(other[0].evidence?.value).toBe(45);
  expect(request).toHaveBeenCalledTimes(2);
});

it('applies Retry-After and treats identity mismatches as missing',async()=>{
  let now=cutoff;
  const fetchImpl=vi.fn(async()=>new Response(null,{status:429,headers:{'Retry-After':'10'}}));
  const run=setup(fetchImpl,{clock:()=>now});
  expect((await run(lookup('spot')))[0].status).toBe('limited');
  now+=5000;
  expect((await run(lookup('spot')))[0].status).toBe('limited');
  expect(fetchImpl).toHaveBeenCalledOnce();
  const wrong=setup(async()=>Response.json({...submissions,cik:101}));
  expect((await wrong(lookup('filings')))[0].evidence).toBeNull();
});

it('includes selection in the five second deadline, keeps a cached answer and a filing beside a hung adapter',async()=>{
  vi.useFakeTimers({now:cutoff});
  const abort=vi.fn();
  const request=vi.fn(async(url:Parameters<typeof fetch>[0],init?:RequestInit)=>{
    if(String(url).includes('llama')) return tvl(cutoff);
    if(String(url).includes('sec.gov')) return Response.json(submissions);
    init?.signal?.addEventListener('abort',abort);
    return new Promise<Response>(()=>{});
  });
  const run=setup(request,{clock:Date.now});
  const [cached]=await run(lookup('tvl'));
  const choices=['tvl','perp','filings','spot'];
  const jev=vi.fn(async()=>{
    await new Promise(r=>setTimeout(r,1000));
    return answer(choices.shift()!);
  });
  const result=run({...accepted,jev});
  await vi.advanceTimersByTimeAsync(4999);
  expect(abort).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  const values=await result;
  expect(values[0]).toEqual(cached);
  expect(values[1].status).toBe('timeout');
  expect(values[2].evidence?.value).toBe('10-Q/A');
  expect(abort).toHaveBeenCalledOnce();
  expect(jev).toHaveBeenCalledTimes(3);
  expect(request).toHaveBeenCalledTimes(3);
});

it('aborts a hanging selector before making any provider call',async()=>{
  vi.useFakeTimers({now:cutoff});
  const request=vi.fn(async()=>Response.json({}));
  const run=setup(request,{clock:Date.now});
  const abort=vi.fn();
  const pending=run({...accepted,jev:async(_state,_q,_choices,signal)=>{
    signal!.addEventListener('abort',abort);
    return new Promise<never>(()=>{});
  }});
  await vi.advanceTimersByTimeAsync(5000);
  expect((await pending)[0].status).toBe('timeout');
  expect(abort).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
});
it('routes only an approved descriptor through the worker and uses the recorded revision at the same cutoff',async()=>{
  const market=await captureItemMarketEvidence({item,assetIds:[spot.assetId],registry:[spot],clock:()=>cutoff,
    adapters:{coingecko:async()=>[{at:cutoff,price:55,retrievedAt:cutoff,reference:'exact-reference'}],hyperliquid:async()=>[]}});
  const recorded_at=new Date(cutoff-DAY).toISOString();
  const query=vi.fn().mockResolvedValueOnce({rows:[{
    entity_id:entityId,batch_id:'trusted',entity_type:'asset',proposed_subtype:'coin',source_batch:'trusted',
    recorded_at,fields:{},review_flags:[],research:[{capability:'spot',provider:'coingecko',
      selector:spot.instrumentId,verified:true,source_ref:'market-pin'}],
  }]}).mockResolvedValueOnce({rows:[{snapshot:market[0]}]});
  const options={
    ENTITY_MANAGER_PROFILE_APPROVALS:JSON.stringify([{entity_id:entityId,batch_id:'trusted',approved_at:recorded_at}]),
    ENTITY_MANAGER_VERIFIED_INSTRUMENTS:JSON.stringify([spot]),
  };
  const blocked=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('unexpected provider request'));
  const run=workerResearch({query},options);
  const [r]=await run({...accepted,jev:async()=>answer('spot')});
  expect(blocked).not.toHaveBeenCalled();
  blocked.mockRestore();
  expect(r.evidence?.reference).toBe('exact-reference');
  expect(query.mock.calls[0][0].values[0]).toBe(entityId);
  expect(query.mock.calls[1][1]).toEqual([item.itemId,'1',new Date(cutoff)]);
});
it('preserves earlier selections after a repeated vote is rejected by the model client',async()=>{
  const run=setup(async()=>tvl(cutoff));
  const jev=vi.fn().mockResolvedValueOnce(answer('tvl')).mockRejectedValueOnce(Error('jev pick.choice is not one of the choices'));
  const results=await run({...accepted,jev});
  expect(results.find(r=>r.capability==='tvl')?.evidence?.value).toBe(200);
  expect(results.find(r=>r.capability==='selection')?.status).toBe('unavailable');
});
it('requires a unique asset mapping and consistent approved identifiers before dispatch',async()=>{
  const request=vi.fn(async()=>Response.json({}));
  const run=createResearch({clock:()=>cutoff,registry:[spot,{...spot,instrumentId:'other-coin'}],fetchImpl:request,
    secAgent:'contact',profile:async()=>({fields:{provider_ids:{...descriptors[0],value:'OtherChain'},
      issuer_id:{...descriptors[2],value:'0000000001'}},research:descriptors})},new Map());
  const results=await run(lookup('spot','liquidity','filings'));
  expect(results.map(r=>r.status)).toEqual(['unsupported','unsupported','unsupported']);
  expect(request).not.toHaveBeenCalled();
});
it('refuses a citation when the underlying provider ID has been reassigned',async()=>{
  let pin='111';
  const run=createResearch({clock:()=>cutoff,profile:async()=>({fields:{provider_ids:{...descriptors[0],value:pin}},
    research:descriptors}),fetchImpl:async()=>Response.json({id:'111',tvl:[{date:cutoff/1000,totalLiquidityUSD:3}]})},new Map());
  const [original]=await run(lookup('tvl'));
  expect(original.evidence?.value).toBe(3);
  pin='222';
  const [later]=await run({...lookup('tvl'),historical:true,recorded:[original.evidence!]});
  expect(later.status).toBe('unavailable');
});
it('excludes filings accepted a fraction of a millisecond after the cutoff',async()=>{
  const recent={...submissions.filings.recent,acceptanceDateTime:['2026-12-22T15:00:00.000123Z']};
  const run=setup(async()=>Response.json({cik:100,filings:{recent}}));
  expect((await run(lookup('filings')))[0].status).toBe('unavailable');
});
