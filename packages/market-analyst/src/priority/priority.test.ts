import { it, expect, vi } from 'vitest';
import type { Breadth } from '../breadth/index.js';
import { HOUR } from '../windows.js';
import { candidates } from './candidates.js';
import { allocate, decide } from './decisions.js';
import { hour, watch, yes } from './fixtures.js';

function wave(duration:1|4):Breadth {
  const observations:Breadth['observations']=Array.from({length:10},(_,i)=>({
    underlyingId:'member-'+i,investigate:i===9,reason:i===9?'outlier':'represented',deviationPp:i===9?duration+4:0,
    observation:{id:'id-'+i+'-'+duration,assetId:'asset-'+i,reason:'qualified',metrics:{signedPct:5,absolutePct:5,turnoverMultiple:3,typicalPct:1,meanTurnover:10,thresholdPct:4},
      policy:'rolling-shadow-v1',inputVersion:'market-windows-v1',cohort:'cohort',unit:'AST',signedPct:5,
      baseline:{expected:84,samples:84,ids:[]},session:null,index:0,start:hour-duration*HOUR,
      instrument:'wire-'+i, windowId:'window-'+i,duration,close:hour,direction:'up',historical:false,
      references:['ref-'+i],quality:'complete'},
  }));
  return { frame:{duration,close:hour,policy:'rolling-shadow-v1',asOf:hour+10,session:null}, group:{
    id:'wave-'+duration,direction:'up',numerator:10,denominator:10,medianPct:5,
    observationIds:observations.map(r=>r.observation.id)},membershipId:'group-1',observations,
    available:true,expected:10,usable:10,medianPct:5,up:10,down:0,excluded:[]};
}
const entity=(id:string)=>'subject-'+id.slice(6);

it('combines repeated waves and same-entity windows with a due watch, keeping every reference',()=>{
  const result=candidates(hour,[wave(4),wave(1),wave(1)],entity,new Map(),[watch(9),watch(9)]);
  expect(result).toHaveLength(2);
  const a=result.find(c=>c.representative.kind==='asset')!;
  expect(a.representative.id).toBe('obs-9');
  expect(a.evidence.map(e=>e.id)).toEqual(['obs-9','id-9-4','id-9-1']);
  expect(a.watchIds).toEqual(['watch-9']);
  const b=result.find(c=>c.representative.kind==='wave')!;
  expect(b.evidence).toHaveLength(2);
  expect(b.evidence[0].references).toHaveLength(10);
});

it('folds a sparse overlapping duration into its wave before voting in either order',()=>{
  const full=wave(1), sparse=wave(4);
  full.observations[9]={...full.observations[9],reason:'represented',investigate:false,deviationPp:0};
  sparse.group=null;
  sparse.available=false;
  sparse.usable=9;
  sparse.observations=sparse.observations.slice(0,9).map(r=>({...r,investigate:true,reason:'sparse',deviationPp:null}));
  const result=candidates(hour,[full,sparse],entity);
  expect(result).toEqual(candidates(hour,[sparse,full],entity));
  expect(result).toHaveLength(1);
  expect(result[0].representative.kind).toBe('wave');
  for(const r of sparse.observations) expect(result[0].representative.references)
    .toEqual(expect.arrayContaining([r.observation.id,r.observation.windowId,...r.observation.references]));
  expect(candidates(hour,[full,{...sparse,membershipId:'other'}],entity)).toHaveLength(10);
  // The tenth-of-a-percent laggard was never part of the wave numerator.
  full.observations[2].observation.signedPct=0.1;
  full.observations[2].reason='no_alert';
  full.group!.numerator=9;
  sparse.observations[2].observation.metrics!.signedPct=20;
  sparse.observations[0].observation.direction='down';
  sparse.observations[1].reason='outlier';
  const others=candidates(hour,[full,sparse],entity).filter(c=>c.representative.kind==='asset');
  expect(others.map(c=>c.representative.id).sort()).toEqual(['id-0-4','id-1-4','id-2-4']);
});

it('keeps disjoint watch moves separate and joins intervals connected by a longer window',()=>{
  const earlier=watch(1),later=watch(1),bridge=watch(1);
  earlier.id='earlier';
  earlier.observation.id='past';
  earlier.observation.close-=23*HOUR;
  const run=(due:ReturnType<typeof watch>[])=>candidates(hour,[],entity,new Map(),due);
  expect(run([earlier,later])).toHaveLength(2);
  expect(run([later,earlier])).toEqual(run([earlier,later]));
  earlier.observation.close=hour-HOUR;
  expect(run([earlier,later])).toHaveLength(2);
  bridge.id='bridge';
  bridge.observation.id='long';
  bridge.observation.duration=4;
  expect(run([later,bridge,earlier]).map(c=>c.watchIds)).toEqual([['bridge','earlier','watch-1']]);
});

it('skips future watches, future closes, replay and historical imports',()=>{
  const w=wave(1);
  w.observations.forEach(o=>o.observation.historical=true);
  const replay=wave(4);
  replay.frame.policy='december-replay-v1';
  expect(candidates(hour,[w,replay],entity,new Map(),[{...watch(2),dueAt:hour+1}])).toEqual([]);
  expect(candidates(hour-HOUR,[wave(4)],entity)).toEqual([]);
});
it('sends only neutral evidence and normalizes a choice without spreading editorial hints',async()=>{
  const [c]=candidates(hour,[],entity,new Map(),[watch(1)]);
  const jev=vi.fn(async(_state:unknown,_question:string,_choices:string[])=>yes());
  const result=await decide(c,jev,500);
  expect(result.score).toBeCloseTo(2/3);
  const [state,,choices]=jev.mock.calls[0];
  expect(choices).toEqual(['investigate','monitor','suppress']);
  expect(state).toMatchObject({unresolvedWatch:true,novel:false,persistence:2,
    representative:{turnoverMultiple:3,deviationPp:1,quality:'complete'}});
  expect(JSON.stringify(state)).not.toContain('subject-1');
});

it('orders recorded votes deterministically by probability, deviation, time, then ID',async()=>{
  const watches=[watch(0),watch(1),watch(2),watch(3),watch(4)];
  watches[0].observation.deviationPp=null;
  watches[1].observation.deviationPp=-3;
  watches[2].observation.deviationPp=3;
  watches[2].observation.close-=HOUR;
  const rows=await Promise.all(candidates(hour,[],entity,new Map(),watches).map(async candidate=>({
    candidate,vote:await decide(candidate,async()=>candidate.representative.id==='obs-4'
      ? {...yes(),probabilities:{investigate:0.5,monitor:0.4,suppress:0.1}}:yes(),500),
  })));
  const ordered=allocate(rows,3);
  expect(ordered.map(o=>o.candidate.representative.id)).toEqual(['obs-2','obs-1','obs-3','obs-0','obs-4']);
  expect(allocate(rows.reverse(),3)).toEqual(ordered);
  expect(ordered[3]).toMatchObject({choice:'monitor',reason:'capacity',slot:null});
});
it('monitors malformed, incomplete and zero-total answers without inventing scores',async()=>{
  const [c]=candidates(hour,[],entity,new Map(),[watch(0)]);
  for(const answer of [undefined,{choice:'yes',probabilities:yes().probabilities},
    {choice:'investigate',probabilities:{investigate:0,monitor:0,suppress:0}},
    {choice:'monitor',probabilities:{...yes().probabilities,investigate:NaN}}]) {
    expect(await decide(c,async()=>answer!,500)).toMatchObject({choice:'monitor',reason:'malformed',score:null});
  }
});

it('retains exception participation for investigation without changing the wave, key or model input',async()=>{
  const rows=candidates(hour,[wave(1)],entity);
  expect(rows).toHaveLength(2);
  const asset=rows.find(c=>c.representative.kind==='asset')!;
  expect(asset.benchmark).toMatchObject({moving:10,usable:10,expected:10,available:true,meanTurnover:10});
  const group=rows.find(c=>c.representative.kind==='wave')!;
  expect(group.representative.participation).toEqual({moving:10,usable:10,expected:10});
  const jev=vi.fn(async(_state:unknown)=>yes());
  await decide(asset,jev,500);
  await decide({...asset,benchmark:undefined},jev,500);
  expect(jev.mock.calls[0][0]).toEqual(jev.mock.calls[1][0]);
  expect(jev.mock.calls[0][0]).toMatchObject({representative:{participation:null}});
});
