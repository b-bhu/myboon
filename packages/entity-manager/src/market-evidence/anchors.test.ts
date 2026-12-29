import { it, expect } from 'vitest';
import { anchor, change, HOUR, MINUTE, WEEK, type Schedule } from './anchors.js';
import { captureItemMarketEvidence } from './capture.js';
import { perp, btc, item, point, cutoff, assetId } from './fixtures.js';

it('enforces freshness, closed sessions and verified holiday and early-close coverage', () => {
  const a = (n:number) => anchor(cutoff,[point(cutoff-n,30)],'continuous');
  expect(a(5*MINUTE).price).toBe(30);
  expect(a(5*MINUTE+1)).toMatchObject({status:'stale',price:null});
  expect(a(-1).price).toBeNull();
  const hours: Schedule = { verified:true, from:cutoff-WEEK, until:cutoff+WEEK,
    sessions:[{open:cutoff-4*HOUR,close:cutoff}] };
  const closed = anchor(cutoff+72*HOUR,[point(cutoff,30),point(cutoff+72*HOUR,90)],hours);
  expect(closed).toMatchObject({status:'closed',price:30,observedAt:cutoff});
  expect(change(a(0),closed)).toEqual({value:null,reason:'closed'});
  expect(anchor(cutoff+72*HOUR,[point(cutoff-1,30)],hours).reason).toBe('no_price');
  expect(anchor(hours.until,[],hours).reason).toBe('no_calendar');
  expect(change(a(0),{...a(0),price:0}).value).toBeNull();
});

it('aligns all windows including a strict previous event, independently of ingestion and retrieval', async () => {
  const adapter = async (m: typeof perp) => [item.predecessorAt, cutoff-HOUR, cutoff-4*HOUR, cutoff-24*HOUR, cutoff-WEEK, cutoff, cutoff+1]
    .map(t => point(t,t>cutoff?999:t===cutoff?(m===btc?110:133):100));
  const [s] = await captureItemMarketEvidence({item,assetIds:[assetId],registry:[perp,btc],clock:()=>cutoff+1000,
    adapters:{hyperliquid:adapter,coingecko:adapter}});
  expect(s.event).toMatchObject({observedAt:item.eventAt,price:100,historical:true});
  expect(s.ingestedAt).toBe(cutoff-2000);
  expect(s.end.price).toBe(133);
  expect(s.windows.previous.start.observedAt).toBe(item.predecessorAt);
  for(const w of Object.values(s.windows)){
    expect(w.changePct.value).toBeCloseTo(33);
    expect(w.btcChange.value).toBeCloseTo(10);
    expect(w.differencePp.value).toBeCloseTo(23);
    expect(w.volume.value).toBeNull();
  }
});

it('ignores partial candles and separates interval coverage, price and benchmark failures', async () => {
  const bars = Array.from({length:14},(_,i)=>({
    ...point(cutoff-HOUR+i*5*MINUTE, 100+i),candle:{start:cutoff-HOUR+(i-1)*5*MINUTE,high:102+i,low:99+i,volume:3,unit:'TEST'},
  }));
  const capture = async (points:typeof bars) => (await captureItemMarketEvidence({
    item:{...item,predecessorAt:null},assetIds:[assetId],registry:[perp,{...btc,currency:'EUR'}],clock:()=>cutoff+HOUR,
    adapters:{hyperliquid:async()=>points,coingecko:async()=>[]},
  }))[0];
  const s=await capture(bars);
  expect(s.end.price).toBe(112);
  expect(s.windows['1h']).toMatchObject({volume:{value:36},unit:'TEST',high:{value:114},low:{value:100},differencePp:{value:null}});
  expect(s.windows.previous.changePct.reason).toBe('no_predecessor');
  const lagged = await capture(bars.map(p=>({...p,at:p.at-30_000,candle:{...p.candle,start:p.candle.start-30_000}})));
  expect(lagged.windows['1h'].volume.value).toBe(36);
  const gap=await capture(bars.filter((_,i)=>i!==4));
  expect(gap.windows['1h'].volume.value).toBeNull();
  expect(gap.windows['1h'].changePct.value).toBeCloseTo(12);
  expect(gap.windows['4h'].changePct.value).toBeNull();
});

it('rejects future fetches and suppresses both benchmark outputs when observation times differ',async()=>{
  const adapter = async (m: typeof perp) => m === btc
    ? [point(item.eventAt-MINUTE,10),point(cutoff,20)]
    : [point(item.eventAt,20),point(cutoff,30),{...point(cutoff,999),retrievedAt:cutoff+HOUR}];
  const [s] = await captureItemMarketEvidence({item,assetIds:[assetId],registry:[perp,btc],clock:()=>cutoff+1000,
    adapters:{hyperliquid:adapter,coingecko:adapter}});
  expect(s.end.price).toBe(30);
  expect(s.windows['1h'].changePct.value).toBeCloseTo(50);
  expect(s.windows['1h'].btcChange).toEqual({value:null,reason:'incomparable'});
  expect(s.windows['1h'].differencePp).toEqual({value:null,reason:'incomparable'});
});

it('requests the actual verified close before the normal 7d lookup range',async()=>{
  const close=cutoff-WEEK-HOUR;
  const schedule: Schedule={verified:true,from:close-2*HOUR,until:cutoff+HOUR,
    sessions:[{open:close-HOUR,close},{open:cutoff-4*HOUR,close:cutoff+HOUR}]};
  const adapter=async()=>[point(close,8),point(cutoff,12)];
  const [s]=await captureItemMarketEvidence({item,assetIds:[assetId],registry:[{...perp,schedule}],
    clock:()=>cutoff+1000,adapters:{hyperliquid:adapter,coingecko:adapter}});
  expect(s.windows['7d'].start).toMatchObject({status:'closed',price:8,observedAt:close});
  expect(s.windows['7d'].changePct.value).toBeNull();
});
