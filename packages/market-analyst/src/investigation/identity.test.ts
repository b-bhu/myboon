import { expect, it } from 'vitest';
import { corroboration, type Measurement } from './identity.js';

const first:Measurement={
  changePct:10,
  ref:{underlyingId:'example',assetClass:'token',representation:'native',calendar:'continuous',
    currency:'USD',market:'spot',verifiedAt:1,target:{key:'original',cohort:'tokens',instrument:{
      venue:'venue-a',provider:'coingecko',instrumentId:'example',kind:'crypto',market:'spot',assetId:'id',
      baseUnit:'BASE',currency:'USD',verified:true,schedule:'continuous',
    }}},
  window:{id:'first',start:1,close:3600001,duration:1,session:null,index:0,open:100,price:110,
    turnover:100,unit:'BASE',retrievedAt:3600002,references:['source-a'],historical:false},
};

// Model comparable verified inputs to the comparison rule in isolation.
// These fictional venues are deliberately absent from the live registry.
function independent() {
  const other=structuredClone(first);
  other.ref.target.instrument.venue='venue-b';
  other.window.references=['source-b'];
  return other;
}
it('requires independent matching markets and timing, preserving opposing directions',()=>{
  const second=independent();
  expect(corroboration(first,second)).toBe('confirmed');
  expect(corroboration(first,{...second,changePct:-3})).toBe('disputed');
  const mirror=independent();
  mirror.ref.target.instrument.venue='venue-a';
  mirror.ref.target.instrument.provider='hyperliquid';
  expect(corroboration(first,mirror)).toBe('mirror');
  expect(corroboration(first,{...second,window:first.window})).toBe('mirror');
  for (const ref of [{representation:'tokenized' as const},{market:'perp' as const},{currency:'EUR'},
    {underlyingId:'other'},{assetClass:'equity'},{calendar:'session'}])
    expect(corroboration(first,{...second,ref:{...second.ref,...ref}})).toBe('incomparable');
  for (const window of [{start:2},{close:3600000},{session:1}])
    expect(corroboration(first,{...second,window:{...second.window,...window}})).toBe('incomparable');
});
