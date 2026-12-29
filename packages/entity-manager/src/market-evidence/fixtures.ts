import { HOUR, type Instrument, type Point } from './anchors.js';
export const cutoff = Date.parse('2026-12-22T15:00:00Z');
export const assetId = '01900000-0000-4000-8000-000000000001';
export const perp: Instrument = { assetId, provider: 'hyperliquid', market: 'perp', venue: 'hyperliquid',
  instrumentId: 'xyz:TEST', currency: 'USD', baseUnit: 'TEST', kind: 'crypto', verified: true, schedule: 'continuous' };
export const btc: Instrument = { ...perp, assetId: assetId.slice(0,-1)+'2', instrumentId:'BTC', baseUnit:'BTC', kind:'bitcoin' };
export const spot: Instrument = { ...perp, assetId: assetId.slice(0,-1)+'3', provider:'coingecko', venue:'coingecko', instrumentId:'test-coin', market:'spot' };
export const item = { itemId: assetId.slice(0,-1)+'4', revision:'1', entityId:assetId.slice(0,-1)+'5',
  eventAt:cutoff-HOUR, ingestedAt:cutoff-2_000, cutoff, predecessorAt:cutoff-3*HOUR };
export const point = (at:number, price:number):Point => ({ at, price, retrievedAt:cutoff+1000, reference:'provider:'+at });
