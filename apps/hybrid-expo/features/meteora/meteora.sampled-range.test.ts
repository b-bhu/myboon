import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MarketHistory } from '@myboon/shared/market-data';
import { change24h, HOUR, historyWindow, poolCloses, sampledRange } from './meteora.sampled-range';

const end = Date.parse('2026-01-10T00:00:00Z');
const now = end + HOUR / 2;
const pair = { pool: 'tier', base: 'A', quote: 'B' };
const point = (offset: number, close: number) => ({ time: new Date(end + offset * HOUR).toISOString(), close, volume: null });
const history: MarketHistory = {
  instrument: 'solana:pool:tier', baseAddress: 'A', quoteAddress: 'B', ...historyWindow(now),
  currency: 'quote', interval: '1h', coverage: 'partial', asOf: new Date(now).toISOString(), attribution: 'test',
  points: [point(-168, 1), point(-167, 4), point(-24, 1), point(-1, 0), point(0, 2), point(0, 2), point(1, 2), point(-2, NaN), point(-0.5, 5)],
};

test('last complete week counts only unique positive hourly closes, recalculating inclusive bounds locally', () => {
  const closes = poolCloses(history, pair, now)!;
  assert.deepEqual(sampledRange(closes, 1, 2), { inside: 2, valid: 3, gaps: 165, share: 2 / 3 });
  assert.equal(sampledRange(closes, 2, 4)?.inside, 2);
  assert.equal(change24h(closes, now), 100);
  assert.equal(change24h(closes, now + HOUR), null);
});

test('inversion uses the displayed mints and unknown tiers, windows and samples never count as zero percent', () => {
  const inverted = poolCloses(history, { ...pair, base: 'B', quote: 'A' }, now)!;
  assert.equal(sampledRange(inverted, 0.25, 0.5)?.inside, 2);
  assert.equal(change24h(inverted, now), -50);
  assert.equal(poolCloses(history, { ...pair, pool: 'other' }, now), null);
  assert.equal(poolCloses(history, { ...pair, base: 'other' }, now), null);
  assert.equal(poolCloses(history, pair, now + HOUR), null);
  assert.equal(sampledRange(new Map(), 1, 2), null);
  assert.equal(sampledRange(inverted, 2, 1), null);
});
