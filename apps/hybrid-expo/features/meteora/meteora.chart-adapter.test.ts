import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MeteoraOhlcvCandle } from '@myboon/shared/meteora';

import { adaptMeteoraCandles, dailyBars, currentRead, depthBars, plotIndex } from './meteora.chart-adapter';

test('price levels use bin units and reverse both quote and axis for inverted pools', () => {
  const token = { address: 'a', decimals: 9, name: 'Solana', symbol: 'SOL', verified: true, iconUrl: null };
  const pool = { tokenX: token, tokenY: { ...token, decimals: 6, symbol: 'USDC' } };
  const depth = { activeBinId: 10, bins: [
    { binId: 9, xAtomic: '0', yAtomic: '2000000', price: '2' },
    { binId: 10, xAtomic: '500000000', yAtomic: '1000000', price: '4' },
    { binId: 11, xAtomic: '1000000000', yAtomic: '0', price: '8' },
  ] };
  const plain = depthBars(depth, pool, false)!;
  assert.equal(plain.focus, 1);
  assert.equal(plain.quote, 'USDC');
  assert.deepEqual(plain.values, [2, 3, 8]);
  assert.deepEqual(plain.heights, [0.25, 0.375, 1]);
  const flipped = depthBars(depth, pool, true)!;
  assert.equal(flipped.quote, 'SOL');
  assert.deepEqual(flipped.prices, [0.125, 0.25, 0.5]);
  assert.deepEqual(flipped.values, [1, 0.75, 1]);
  assert.equal(depthBars({ ...depth, activeBinId: 12 }, pool, false), null);
  depth.bins[1].xAtomic = '';
  assert.equal(depthBars(depth, pool, false), null);
});

test('dragging selects the correct bar and clamps both edges', () => {
  assert.deepEqual([-5, 0, 150, 299, 320].map(x => plotIndex(x, 300, 69)), [0, 0, 34, 68, 68]);
  assert.equal(plotIndex(150, 300, 24), 12);
});

test('sparse completed hours leave gaps without a partial total, and old pools stay hidden', () => {
  const hours = Array.from({ length: 24 }, (_, i) => ({
    startSec: i * 3600, feesUsd: i === 5 ? null : '1', volumeUsd: i ? '10' : '0',
  }));
  assert.equal(dailyBars(hours, 'Fees').total, null);
  assert.equal(dailyBars(hours, 'Fees').heights[5], null);
  assert.equal(dailyBars(hours, 'Volume').total, 230);
  assert.equal(dailyBars(hours, 'Volume').heights[0], 0);
  assert.equal(currentRead('new', { pool: 'old', value: hours }), undefined);
});

function candle(timestamp: number, overrides: Partial<MeteoraOhlcvCandle> = {}): MeteoraOhlcvCandle {
  return {
    timestamp,
    timestampIso: '',
    open: '10',
    high: '12',
    low: '8',
    close: '11',
    volume: '1250',
    ...overrides,
  };
}

test('Meteora candles preserve OHLCV and normalize seconds to chart milliseconds', () => {
  assert.deepEqual(adaptMeteoraCandles([candle(1_700_000_000)]).candles, [{
    timeMs: 1_700_000_000_000,
    open: 10,
    high: 12,
    low: 8,
    close: 11,
    volume: 1250,
  }]);
});

test('inverted quotes reciprocate prices and reverse high/low without changing volume', () => {
  assert.deepEqual(adaptMeteoraCandles([candle(1_700_000_000)], true).candles, [{
    timeMs: 1_700_000_000_000,
    open: 1 / 10,
    high: 1 / 8,
    low: 1 / 12,
    close: 1 / 11,
    volume: 1250,
  }]);
});

test('out-of-order timestamps are sorted and second/millisecond duplicates keep the last candle', () => {
  const result = adaptMeteoraCandles([
    candle(1_700_000_060),
    candle(1_700_000_000),
    candle(1_700_000_000_000, { close: '10.5' }),
  ]);
  assert.deepEqual(result.candles.map((entry) => entry.timeMs), [1_700_000_000_000, 1_700_000_060_000]);
  assert.equal(result.candles[0].close, 10.5);
  assert.deepEqual(result.duplicateTimes, [1_700_000_000_000]);
});

test('invalid or zero prices and malformed ranges are rejected in either quote direction', () => {
  for (const inverted of [false, true]) {
    const result = adaptMeteoraCandles([
      candle(1),
      candle(2, { close: '0' }),
      candle(3, { open: 'bad' }),
      candle(4, { high: '9' }),
    ], inverted);
    assert.equal(result.candles.length, 1);
    assert.equal(result.rejectedRows, 3);
  }
});
