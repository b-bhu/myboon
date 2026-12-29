import { it, expect } from 'vitest';
import { type Cohort, type Reference, type Sample, type Frame, breadth } from './index.js';
import { HOUR, instrumentKey, resolveTargets, type Window } from '../windows.js';
import { detect, SHADOW } from '../detection/index.js';

const frame:Frame={duration:4,close:Date.parse('2026-12-22T15:00Z'),session:null,
  asOf:Date.parse('2026-12-22T15:05Z'),policy:SHADOW};
const basis={assetClass:'crypto',representation:'derivative',calendar:'continuous',market:'perp',currency:'USD'} as const;
function ref(i:number):Reference {
  const assetId='01900000-0000-4000-8000-'+String(i).padStart(12,'0');
  const [target]=resolveTargets([{assetId,cohort:'crypto-usd'}],[{assetId,verified:true,market:'perp',provider:'hyperliquid',
    venue:'hyperliquid',currency:'USD',baseUnit:'AST'+i,instrumentId:'AST'+i,kind:'crypto',schedule:'continuous'}]).targets;
  return { ...basis,underlyingId:assetId,target,verifiedAt:frame.close-HOUR };
}
// Use the actual detector so flat returns, thin history and thresholds agree.
function reading(r:Reference,move:number):Sample {
  const windows=Array.from({length:85},(_,index):Window=>{
    const close=frame.close-index*4*HOUR;
    return {id:[r.target.key,4,close].join('|'),session:null,index:0,open:100,price:index?100:100+move,
      unit:r.target.instrument.baseUnit,turnover:index?10:20,duration:4,start:close-4*HOUR,close,retrievedAt:close+1000,
      historical:index!==0,references:Array.from({length:48},(_,j)=>close+':'+j)};
  });
  return {observation:detect(r.target,windows,frame.asOf).at(-1)!,knownAt:frame.close+1000};
}
function fixture(moves=[3,4,4,4,4,8,-5,0,0,0]) {
  const members=moves.map((_,i)=>ref(i));
  const cohort:Cohort={...basis,id:'crypto-usd',version:'v1',members};
  const samples=members.map((m,i)=>reading(m,moves[i]));
  return {members,cohort,samples};
}

it('groups exactly six of ten, retains the opposite mover and the exceptional positive return',()=>{
  const {cohort,samples}=fixture();
  const r=breadth(cohort,frame,samples);
  expect(r).toMatchObject({expected:10,usable:10,available:true,up:6,down:1,medianPct:3.5,
    group:{direction:'up',numerator:6,denominator:10}});
  expect(r.observations.map(o=>o.reason)).toEqual(['no_alert','represented','represented','represented','represented',
    'outlier','opposing','no_alert','no_alert','no_alert']);
  expect(r.observations.filter(o=>o.investigate).map(o=>o.deviationPp)).toEqual([4.5,-8.5]);
  expect(r.group?.observationIds).toHaveLength(10);
});

it('preserves the exact three-point negative deviation and excludes a smaller one',()=>{
  const {cohort,samples}=fixture([-4,-4,-4,-4,-4,-4,-7,-6.99,0,0]);
  const r=breadth(cohort,frame,samples);
  expect(r.group?.direction).toBe('down');
  expect(r.observations.filter(o=>o.investigate).map(o=>o.deviationPp)).toEqual([-3]);
});

it('uses 80% coverage and at least ten usable instruments, without changing valid individual alerts',()=>{
  const {cohort,samples}=fixture(Array(15).fill(6));
  const enough=breadth(cohort,frame,samples.slice(0,12));
  expect(enough.group?.denominator).toBe(12);
  expect(enough.excluded).toHaveLength(3);
  for(const sparse of [breadth(cohort,frame,samples.slice(0,11)),breadth({...cohort,members:cohort.members.slice(0,10)},frame,samples.slice(0,9))]) {
    expect(sparse).toMatchObject({available:false,group:null,medianPct:null});
    expect(sparse.observations.every(o=>o.investigate && o.reason==='sparse' && o.deviationPp===null)).toBe(true);
  }
});

it('never counts a duplicate venue twice, and is stable under reorder, retries and future membership',()=>{
  const {members,cohort,samples}=fixture();
  const first=breadth(cohort,frame,samples);
  const future={...ref(19),verifiedAt:frame.asOf+1};
  expect(breadth({...cohort,members:[...members,members[0],future].reverse()},frame,
    [...samples,samples[0],reading(future,9)].reverse())).toEqual(first);
  const venue={...ref(12),underlyingId:members[0].underlyingId};
  expect(breadth({...cohort,members:[...members,venue]},frame,[...samples,reading(venue,4)])).toMatchObject({
    expected:10,usable:9,group:null,excluded:[{reason:'ambiguous_reference'}]});
  expect(breadth({...cohort,version:'v2'},frame,samples).group?.id).not.toBe(first.group!.id);
});

it('isolates asset class, representation, market type, quote currency, trading session and availability',()=>{
  const {cohort,members,samples}=fixture();
  const changed: Reference[] = members.map(m=>({...m}));
  changed[0].assetClass='equity';
  changed[1].representation='tokenized';
  changed[2].market='spot';
  changed[3].currency='EUR';
  changed[4].calendar='NYSE';
  samples[5].observation.session=frame.close-4*HOUR;
  samples[6].knownAt=frame.asOf+1;
  samples[7].observation.close-=HOUR;
  samples[8].observation.duration=1;
  expect(breadth({...cohort,members:changed},frame,samples)).toMatchObject({usable:1,expected:10,group:null});
});

it('does not claim a wave below 60%, including conflicting evidence',()=>{
  const {cohort,samples}=fixture([3,3,4,4,5,2.99,0,0,0,0]);
  expect(breadth(cohort,frame,samples)).toMatchObject({available:true,group:null,up:5});
  const other={...samples[0],observation:{...samples[0].observation,signedPct:4}};
  const r=breadth(cohort,frame,[other,...samples]);
  expect(r.excluded[0].reason).toBe('conflicting_windows');
});

it('rejects multiple contracts that all draw from the same CoinGecko price series',()=>{
  const market='spot';
  const members:Reference[]=Array.from({length:10},(_,i)=>{
    const m=ref(i);
    const instrument={...m.target.instrument,market:'spot' as const,provider:'coingecko' as const,venue:'coingecko',
      instrumentId:'same-coin',network:'network-'+i,contract:'contract-'+i};
    return {...m,market,representation:'native',target:{...m.target,instrument,
      key:[m.target.cohort,instrument.assetId,instrumentKey(instrument),instrument.baseUnit].join('|')}};
  });
  const cohort:Cohort={...basis,id:'crypto-usd',market,representation:'native',members,version:'v1'};
  expect(breadth(cohort,frame,members.map(m=>reading(m,5)))).toMatchObject({expected:10,usable:0,group:null});
});

it('requires an authentic detector identifier, complete citations and a supported decision',()=>{
  const {cohort,samples}=fixture();
  for(const change of [{references:[]},{references:Array(48).fill('reused')},{id:'other'},{reason:'unsupported'}]) {
    const changed=samples.map(s=>({...s,observation:{...s.observation,...change}})) as Sample[];
    expect(breadth(cohort,frame,changed)).toMatchObject({usable:0,group:null});
  }
  const limited=samples.map(s=>({...s,observation:{...s.observation,reason:'insufficient_history' as const,
    quality:'insufficient' as const,metrics:null}}));
  expect(breadth(cohort,frame,limited)).toMatchObject({usable:10,group:{direction:'up'}});
});
