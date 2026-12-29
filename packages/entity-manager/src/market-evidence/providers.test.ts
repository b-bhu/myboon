import { it, expect, vi } from 'vitest';
import { captureItemMarketEvidence } from './capture.js';
import { marketAdapters, exactMapping, verified } from './providers.js';
import { perp, btc, spot, item, cutoff, assetId, point } from './fixtures.js';
import { evidenceOptions } from '../config.js';

it('requires exact mappings, excludes incomplete hours and never treats rolling volume as turnover', async () => {
  const calls=vi.fn(async (url:RequestInfo|URL, init?:RequestInit)=>{
    expect(init?.redirect).toBe('error');
    if(init?.method==='POST'){
      expect(JSON.parse(String(init.body)).req.coin).toBe('xyz:TEST');
      const candle={s:'xyz:TEST',i:'5m',t:cutoff-300000,T:cutoff-1,h:'40',l:'35',c:'37',v:'1'};
      return Response.json([candle,{...candle,s:'TEST',c:'777'},{...candle,t:cutoff,T:cutoff+299999}]);
    }
    expect(String(url)).toContain('/coins/test-coin/market_chart/range');
    return Response.json({prices:[[cutoff,32]],total_volumes:[[cutoff,4000]]});
  });
  const clock=()=>cutoff+1000;
  const adapters=marketAdapters(clock,calls);
  const [a,b]=await captureItemMarketEvidence({item,assetIds:[assetId,spot.assetId],registry:[perp,spot],clock,adapters});
  expect(a.end.price).toBe(37);
  expect(b.end.price).toBe(32);
  expect(b.windows['24h'].volume.value).toBeNull();
  expect(exactMapping(assetId,[perp,{...spot,assetId}])).toBeUndefined();
  expect(exactMapping(assetId,[JSON.parse(JSON.stringify({...perp,verified:false}))])).toBeUndefined();
  expect(exactMapping(spot.assetId,[{...spot,network:'network'}])).toBeUndefined();
  expect(evidenceOptions({})).toBeUndefined();
  expect(evidenceOptions({ENTITY_MANAGER_MARKET_EVIDENCE:'true',ENTITY_MANAGER_VERIFIED_INSTRUMENTS:'invalid'})).toBeUndefined();
});

it('rejects UUID case aliases before selecting either instrument or making a provider request', async () => {
  const id = 'abcdef00-0000-4000-8000-000000000001';
  const canonical = { ...spot, assetId: id, instrumentId: 'token-one' };
  const alias = { ...spot, assetId: id.toUpperCase(), instrumentId: 'token-two' };
  expect(verified(alias)).toBe(false);
  expect(exactMapping(id, [canonical])).toBe(canonical);
  expect(exactMapping(alias.assetId, [canonical])).toBeUndefined();
  const registry = [alias, canonical];
  for (const mapping of registry) expect(exactMapping(mapping.assetId, registry)).toBeUndefined();
  const request = vi.fn(async () => [point(cutoff, 10)]);
  const input = { item, assetIds: [alias.assetId, id], registry, clock: () => cutoff + 1000,
    adapters: { hyperliquid: request, coingecko: request } };
  expect(await captureItemMarketEvidence(input)).toMatchObject([
    { assetId: id, instrument: undefined, end: { reason: 'ambiguous_mapping' } },
  ]);
  expect(request).not.toHaveBeenCalled();
  expect(await captureItemMarketEvidence({ ...input, registry: [canonical] })).toMatchObject([
    { assetId: id, instrument: { assetId: id, instrumentId: 'token-one' } },
  ]);
  expect(request).toHaveBeenCalledOnce();
});

it('bounds hung providers, isolates rate limits and never calls on invalid time',async()=>{
  const slow=vi.fn(async()=>new Promise<never>(()=>{}));
  const input={item,assetIds:[assetId,spot.assetId],registry:[perp,btc,spot],clock:()=>cutoff+1000,timeoutMs:20,
    adapters:{hyperliquid:slow,coingecko:async()=>[point(cutoff,10)]}};
  const [s,t]=await captureItemMarketEvidence(input);
  expect(s.end.reason).toBe('timeout');
  expect(t.end.price).toBe(10);
  const unavailable=await captureItemMarketEvidence({...input,adapters:marketAdapters(input.clock,async()=>new Response(null,{status:429}))});
  expect(unavailable[0].end.reason).toBe('provider_failed');
  slow.mockClear();
  const invalid=await captureItemMarketEvidence({...input,item:{...item,eventAt:NaN}});
  expect(invalid[0].end.reason).toBe('invalid_time');
  expect(slow).not.toHaveBeenCalled();
});
