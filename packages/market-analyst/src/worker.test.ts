import { it, expect, vi } from 'vitest';
import type { Instrument, Point } from '../../entity-manager/src/market-evidence/anchors.js';
import { HOUR, DAY, MINUTE, expected, collect, resolveTargets, rangeFor } from './windows.js';
import { settings, runCycle } from './worker.js';

const end = Date.parse('2026-12-22T15:00Z');
const assetId='11000000-0000-4000-8000-000000000001';
const m: Instrument = {assetId,verified:true,provider:'hyperliquid',kind:'crypto',currency:'USD',baseUnit:'AST',
  market:'perp',venue:'hyperliquid',instrumentId:'AST',schedule:'continuous'};
const allow = [{ assetId, cohort:'perps' }];
const target = resolveTargets(allow,[m]).targets[0];
function candles(start: number, n: number): Point[] {
  return Array.from({length:n},(_,i)=>{
    const at=start+(i+1)*5*MINUTE;
    return {at, retrievedAt:end+1, reference:'ref-'+at, price:25, candle:{start:at-5*MINUTE,
      open:24, high:26, low:23, volume:2,unit:'AST'}};
  });
}

it('does absolutely no work by default, even with invalid configuration',async()=>{
  expect(settings({ENTITY_MANAGER_VERIFIED_INSTRUMENTS:'x'})).toBeNull();
  const request = vi.fn();
  expect(await runCycle(null,{request,pool:null!,clock:()=>{throw Error('clock');}})).toEqual({mode:'disabled'});
  expect(request).not.toHaveBeenCalled();
  expect(settings({MARKET_ANALYST_ENABLED:'true'})).toMatchObject({budget:120,concurrency:4});
  expect(()=>settings({MARKET_ANALYST_ENABLED:'true',MARKET_ANALYST_BUDGET:'121'})).toThrow();
});
it('never infers a match from a ticker and rejects duplicate cohort primaries',()=>{
  expect(resolveTargets(allow,[]).targets).toHaveLength(0);
  expect(resolveTargets(allow,[m,m]).targets).toHaveLength(0);
  expect(resolveTargets([...allow,...allow],[m]).targets).toHaveLength(0);
  expect(resolveTargets(allow,[{...m,verified:false} as unknown as Instrument]).targets).toHaveLength(0);
});
it('builds complete UTC intervals only, with time, volume unit and citations',()=>{
  const slots=expected(m,end,null);
  expect(slots).toHaveLength(14*24+4);
  expect(rangeFor(slots).to).toBe(end);
  const recent=slots.slice(-4);
  const bars=candles(end-4*HOUR,49);
  const read=(xs:Point[])=>collect(target,recent,xs,end+5,end);
  const windows=read(bars);
  expect(windows).toHaveLength(5);
  expect(windows.at(-1)).toMatchObject({duration:4,open:24,price:25,turnover:96,unit:'AST',historical:false});
  expect(windows.at(-1)?.references).toHaveLength(48);
  expect(windows[0].historical).toBe(true);
  for (const invalid of [undefined,{...bars[47],price:NaN},{...bars[47],retrievedAt:end+10},
    {...bars[47],at:end+1},{...bars[47],candle:{...bars[47].candle!,volume:null}}]) {
    const xs=bars.slice(0,47);
    if (invalid) xs.push(invalid);
    expect(read(xs).some(w=>w.close===end)).toBe(false);
  }
  expect(read([...bars,{...bars[47],price:24}]).some(w=>w.close===end)).toBe(false);
});
it('handles half-hour opens, shortened sessions, closed days and prior trading sessions',()=>{
  const sessions=Array.from({length:17},(_,i)=>{
    const open=end-(16-i)*DAY-4*HOUR-30*MINUTE;
    return {open,close:open+(i===16?150:270)*MINUTE};
  });
  const market:Instrument={...m,schedule:{verified:true,from:end-25*DAY,until:end+DAY,sessions}};
  const slots=expected(market,end,null);
  expect(slots.length).toBe(15*4+2);
  const earlyClose = sessions.map((s,i)=>i===10 ? {...s,close:s.open+2*HOUR}
    : {...s,close:s.open+4*HOUR});
  const today=expected({...market,schedule:{verified:true,from:end-25*DAY,until:end+DAY,sessions:earlyClose}},end,null);
  expect(today.filter(s=>s.index===3 && s.session!==earlyClose.at(-1)!.open)).toHaveLength(14);
  expect(slots.at(-1)).toMatchObject({index:1,close:end-150*MINUTE});
  expect(expected(market,end,slots.at(-1)!.close)).toEqual([]);
  expect(expected(market,end+DAY,null)).toEqual([]);
  const bars=candles(sessions.at(-1)!.open,30);
  expect(collect({...target,instrument:market},slots.slice(-2),bars,end+1,end).map(w=>w.duration)).toEqual([1,1]);
});
