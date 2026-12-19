import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MeteoraOhlcvSeries } from '@myboon/shared/meteora';
import { HOUR_MS, poolPriceDay, quotePrice } from './meteora.price-day';

const hour = Date.UTC(2026, 11, 19, 12);
function series(): MeteoraOhlcvSeries {
  return {
    timeframe: '1h', startTime: 0, endTime: hour,
    candles: Array.from({ length: 26 }, (_, i) => ({
      timestamp: (hour + (i - 25) * HOUR_MS) / 1000, timestampIso: '',
      open: i === 1 ? '100' : '110', close: '110', volume: '0',
      low: i === 0 ? '1' : '80', high: i === 25 ? '999' : '120',
    })),
  };
}

test('uses the opening price of exactly the 24 completed hours and the current quote', () => {
  const data = series();
  data.candles.reverse();
  const direct = poolPriceDay(data, 115, false, hour)!;
  assert.equal(direct.low, 80);
  assert.equal(direct.high, 120);
  assert.equal(direct.marker, 0.875);
  assert.equal(direct.change?.toFixed(2), '15.00');
  assert.equal(poolPriceDay(data, 140, false, hour)?.marker, 1);
  assert.equal(poolPriceDay(data, 50, false, hour)?.marker, 0);
});

test('inversion exchanges high and low, and uses the reciprocal return', () => {
  const data = series();
  data.candles.forEach(c => { c.timestamp *= 1000; });
  const inverse = poolPriceDay(data, 125, true, hour)!;
  assert.equal(inverse.low, 1 / 120);
  assert.equal(inverse.high, 1 / 80);
  assert.equal(inverse.change?.toFixed(2), '-20.00');
  assert.equal(inverse.marker, 0);
});

test('partial, ambiguous, invalid or non-hourly history never stands in for a day', () => {
  for (const mutate of [
    (s: MeteoraOhlcvSeries) => { s.timeframe = '4h'; },
    (s: MeteoraOhlcvSeries) => { s.candles.splice(8, 1); },
    (s: MeteoraOhlcvSeries) => { s.candles.push(s.candles[6]); },
    (s: MeteoraOhlcvSeries) => { s.candles[12].timestamp += 60; },
    (s: MeteoraOhlcvSeries) => { s.candles[11].low = '0'; },
  ]) {
    const data = series();
    mutate(data);
    assert.equal(poolPriceDay(data, 100, false, hour), null);
  }
});

test('missing or stale current quote preserves known extrema without a marker or change', () => {
  for (const quote of [null, 0, NaN, -1]) {
    assert.deepEqual(poolPriceDay(series(), quote, false, hour),
      { low: 80, high: 120, marker: null, change: null });
  }
  const data = series();
  data.candles.forEach(c => { c.open = c.low = c.high = c.close = '100'; });
  assert.equal(poolPriceDay(data, 100, false, hour)?.marker, 0.5);
  assert.equal(quotePrice(59.334, 'USDC/SOL'), '$59.33');
  assert.equal(quotePrice(1 / 59.33, 'SOL/USDC'), '0.01685');
  assert.equal(quotePrice(Infinity, 'SOL/USDC'), '—');
});
