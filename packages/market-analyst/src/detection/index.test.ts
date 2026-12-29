import { describe, expect, it } from 'vitest';
import { HOUR, DAY, collect, resolveTargets, type Target, type Window } from '../windows.js';
import { detect, INPUT_VERSION, REPLAY, SHADOW } from './index.js';

const end = Date.parse('2026-12-22T12:00:00Z');
const assetId = '11000000-0000-4000-8000-000000000001';
const [target] = resolveTargets([{assetId,cohort:'native-perps'}],[{
  assetId,provider:'hyperliquid',market:'perp',venue:'hyperliquid',instrumentId:'AST',currency:'USD',
  baseUnit:'AST',kind:'crypto',verified:true,schedule:'continuous',
}]).targets;

function bar(close:number, pct=0, turnover=100, duration:1|4=1, other:Partial<Window>={}):Window {
  return { id:[target.key,duration,close].join('|'), start:close-duration*HOUR, close, duration,
    session:null,index:0,price:100+pct,open:100,turnover,unit:'AST',retrievedAt:close+1,historical:false,
    references:Array.from({length:duration*12},(_,i)=>close+'-'+i), ...other };
}
const prior=(n=336,pct=0,d:1|4=1)=>Array.from({length:n},(_,i)=>bar(end-(i+1)*HOUR*d,pct,100,d));
function last(windows:Window[],t=target) { return detect(t,windows,end+10).at(-1)!; }

describe('rolling-shadow-v1 on market-windows-v1',()=>{
  it.each([
    [0,0,100,'below_move'], [0,3.9999,1000,'below_move'], [0,4,200,'qualified'],
    [0,-4,199.999,'below_turnover'], [0,7.999,110,'below_turnover'], [0,-8,1,'qualified'],
    [2,5.999,220,'below_move'], [2,-6,200,'qualified'], [3,8.99,1200,'below_move'], [3,9,1,'qualified'],
  ] as const)('typical %d, signed %d, volume %d -> %s',(typical,move,volume,reason)=>{
    const result=last([...prior(84,typical,4),bar(end,move,volume,4)]);
    expect(result).toMatchObject({reason,policy:SHADOW,inputVersion:INPUT_VERSION,quality:'complete',
      direction:move===0?'flat':move>0?'up':'down',baseline:{expected:84,samples:84}});
    expect(result.metrics!.signedPct).toBeCloseTo(move);
  });

  it('keeps decimal boundaries exact on low-priced instruments',()=>{
    const result=last([...prior(84,0,4),bar(end,0,200,4,{open:0.01,price:0.0104})]);
    expect(result).toMatchObject({reason:'qualified',signedPct:4});
  });
  it('compares both median positions without rounding a repeating decimal',()=>{
    const repeated=prior(84,0,4).map(w=>({...w,open:6,price:7}));
    const w=bar(end,0,200,4,{open:6,price:9});
    expect(last([...repeated,w])).toMatchObject({reason:'qualified',metrics:{signedPct:50,thresholdPct:50}});
    expect(last([...repeated.slice(1),w]).reason).toBe('qualified');
  });

  it('preserves the exact 2x turnover boundary from the worker candle totals',()=>{
    const bars=Array.from({length:12},(_,i)=>({
      at:end-HOUR+(i+1)*HOUR/12,price:104,retrievedAt:end+1,reference:'bar-'+i,
      candle:{start:end-HOUR+i*HOUR/12,open:100,high:105,low:99,volume:0.01,unit:'AST'},
    }));
    const [w]=collect(target,[bar(end)],bars,end+1,end);
    expect(last([...prior().map(x=>({...x,turnover:0.06})),w])).toMatchObject({
      reason:'qualified',metrics:{turnoverMultiple:2}});
  });

  it('isolates units, interval endpoints and the precise 80% coverage cutoff',()=>{
    const current=bar(end,7,220,4);
    const sparse=prior(67,1,4);
    const overlap=bar(end-HOUR,4,200,4);
    expect(last([...sparse,overlap,current])).toMatchObject({reason:'insufficient_history',metrics:null});
    const extra=bar(end-68*4*HOUR,1,100,4);
    expect(last([...sparse,{...extra,unit:'USD'},current]).baseline.samples).toBe(67);
    expect(last([...sparse,extra,current])).toMatchObject({reason:'qualified',quality:'partial',
      metrics:{typicalPct:1,meanTurnover:100,turnoverMultiple:2.2}});
    expect(last([...prior(268),bar(end,8)]).reason).toBe('insufficient_history');
    expect(last([...prior(269),bar(end,8)]).reason).toBe('qualified');
  });

  it('preserves a reversal and stable identities through retries, future revisions and input reordering',()=>{
    const original=bar(end,9);
    const history=[...prior(84,1,4),bar(end,8,100,4),...prior(336),original];
    const later=[{...original,price:130,retrievedAt:end+30},bar(end+HOUR,-10)];
    const one=detect(target,history,end+10).filter(o=>o.close===end);
    const two=detect(target,[...later,...history.reverse(),original],end+2*HOUR);
    expect(two.filter(o=>o.close===end)).toEqual(one);
    expect(two.filter(o=>o.reason==='qualified').map(o=>o.direction)).toEqual(['up','up','down']);
    expect(new Set(two.map(o=>o.id)).size).toBe(two.length);
  });

  it('keeps a gap distinct from a valid flat interval and never consumes future corrections',()=>{
    const w=bar(end,10,200,4);
    for (const invalid of [{price:0},{open:-1},{turnover:0},{turnover:Infinity},{references:[]},{start:end-HOUR}])
      expect(last([{...w,...invalid}])).toMatchObject({reason:'invalid_window',signedPct:null,metrics:null});
    const recent=prior(68,2,4);
    recent[0].retrievedAt=end+50;
    expect(detect(target,[...recent,w],end+100).at(-1)!.baseline.samples).toBe(67);
    expect(last([w,{...w,price:115}]).reason).toBe('ambiguous_input');
    expect(last([...prior(84,0,4),bar(end,0,110,4)]).reason).toBe('below_move');
  });

  it('uses the same cash session slot and never mistakes an overnight jump for an intraday move',()=>{
    const sessions=Array.from({length:15},(_,i)=>({open:end-(14-i)*DAY-HOUR, close:end-(14-i)*DAY+4*HOUR}));
    const cash:Target={...target,instrument:{...target.instrument,
      schedule:{verified:true,from:end-16*DAY,until:end+DAY,sessions}}};
    const windows=sessions.map((s,i)=>bar(s.open+HOUR,1,100,1,{session:s.open,
      ...(i===14?{open:150,price:151}: {})}));
    expect(last(windows,cash)).toMatchObject({reason:'below_move',baseline:{samples:14}});
    expect(last([...windows.slice(0,9),windows[14]],cash).reason).toBe('insufficient_history');
    expect(last([{...windows[14],session:null}],cash).reason).toBe('unsupported_calendar');
    expect(last([...windows.slice(0,14),{...windows[14],price:138}],cash)).toMatchObject({reason:'qualified',direction:'down'});
  });
});

it('freezes December at midnight, chooses the first qualifying close and prioritizes one hour',()=>{
  const midnight=end-12*HOUR;
  const samples=[...prior(360),...prior(90,0,4)].filter(w=>w.close<=midnight);
  const burst=[bar(end,8,200,4),bar(end,5,200),bar(end+HOUR,-15),bar(end+DAY,8)];
  const replay=detect(target,[...samples,...burst],end+2*DAY,REPLAY);
  const events=replay.filter(o=>o.reason==='qualified');
  expect(events.map(o=>[o.close,o.duration])).toEqual([[end,1],[end+DAY,1]]);
  expect(events[0]).toMatchObject({policy:'december-replay-v1',inputVersion:'market-windows-v1',
    baseline:{samples:335},metrics:{typicalPct:0,turnoverMultiple:2,thresholdPct:4}});
  expect(replay.find(o=>o.close===end+HOUR)?.baseline.ids).toEqual(events[0].baseline.ids);
  expect(replay.filter(o=>o.reason==='daily_repeat')).toHaveLength(2);
});

it('uses one December baseline for midnight and later closes, excluding late prior receipts',()=>{
  const day=end-12*HOUR;
  const bars=Array.from({length:336},(_,i)=>bar(day-(i+1)*HOUR));
  bars[4].retrievedAt=day+3*HOUR;
  const targets=[0,1,5].map(n=>bar(day+n*HOUR,8));
  const result=detect(target,[...bars,...targets],end+1,REPLAY).slice(-3);
  expect(result.map(r=>r.baseline.samples)).toEqual([334,334,334]);
  expect(result.map(r=>r.baseline.ids)).toEqual(Array(3).fill(result[0].baseline.ids));
  expect(result[0].baseline.ids).not.toContain(bars[4].id);
});
