import test from 'node:test';
import assert from 'node:assert/strict';
import { changedFrom, cleanStudies, compatibleStudies, computeStudy, parameters, studyInputs, studyNames, studyPath } from './market-chart.indicators';
import type { MarketStudyId, MarketStudyParameters } from './market-chart.types';

const points = (values: number[]) => values.map((value, i) => ({ timeMs: i * 1000, value }));
const bar = (close: number, timeMs: number, volume: number | null = 2) =>
  ({ timeMs, high: close + 1, low: close - 1, open: close, close, volume });
const ids = Object.keys(studyNames) as MarketStudyId[];
const run = (values: number[], id: MarketStudyId, p?: MarketStudyParameters) =>
  computeStudy(studyInputs(values.map((v, i) => bar(v, i * 1000))), id, p).traces;
function near(actual: number | undefined, expected: number) {
  assert.ok(actual !== undefined && Math.abs(actual - expected) <= Math.max(1, Math.abs(expected)) * 1e-8, actual + ' vs ' + expected);
}

test('MC1519-01/05 compatibility, first config, independent fallback, safe oversized period', () => {
  assert.deepEqual(compatibleStudies(true, false, ids), ['sma', 'ema', 'bollinger', 'rsi', 'macd', 'stochRsi']);
  assert.deepEqual(compatibleStudies(false, false, ids), ids.filter(id => id !== 'volume' && id !== 'vwap'));
  assert.deepEqual(compatibleStudies(false, true, ids), ids);
  assert.deepEqual(cleanStudies([{ id: 'ema', parameters: { period: 3 } }, { id: 'ema', parameters: {} }]),
    [{ id: 'ema', parameters: { period: 3 } }]);
  assert.deepEqual(parameters('macd', { fast: 1.2, slow: 4, signal: Infinity }), { fast: 12, slow: 4, signal: 9 });
  assert.deepEqual(parameters('bollinger', { multiplier: -1, period: 0 }), { period: 20, multiplier: 2 });
  for (const id of ['sma', 'ema', 'bollinger', 'supertrend', 'rsi', 'stochRsi', 'atr'] as const) {
    assert.ok(run([1, 2], id, { period: Number.MAX_SAFE_INTEGER }).flat().every(v => v === undefined));
  }
});

test('MC1519-05 first values, carried ATR bands, equality, strict reversal, RSI and oscillators', () => {
  const values = Array.from({ length: 40 }, (_, i) => i + 1);
  const vectors: [MarketStudyId, number, number, number?][] = [
    ['volume', 0, 2], ['vwap', 0, 1], ['sma', 19, 10.5], ['ema', 11, 6.5],
    ['bollinger', 19, 10.5], ['supertrend', 9, 16], ['atr', 13, 2], ['rsi', 14, 100],
    ['macd', 25, 7], ['macd', 33, 7, 1], ['macd', 33, 0, 2],
  ];
  for (const [id, i, value, j = 0] of vectors) {
    const trace = run(values, id)[j];
    assert.equal(trace.findIndex(v => v !== undefined), i, id);
    near(trace[i], value);
  }
  for (const id of ['sma', 'ema'] as const) assert.deepEqual(run([1, 2, 3, 4], id, { period: 3 })[0], [undefined, undefined, 2, 3]);
  const [, upper, lower] = run([1, 2, 3, 4], 'bollinger', { period: 3 });
  near(upper[2], 2 + 2 * Math.sqrt(2 / 3));
  near(lower[2], 2 - 2 * Math.sqrt(2 / 3));
  assert.deepEqual(run([10, 12, 13, 11, 10], 'supertrend', { period: 1, multiplier: 1 })[0], [12, 12, 11, 11, 12]);
  assert.deepEqual(run([10, 15, 15], 'atr', { period: 2 })[0], [undefined, 4, 3]);
  near(run(values.map(() => 4), 'rsi')[0][14], 50);
  near(run(values.slice().reverse(), 'rsi')[0][14], 0);
  assert.ok(run(values, 'stochRsi').flat().every(v => v === undefined));
  // RSI(1) alternates 100 and 0, each two-reading stochastic window spans both.
  const [k, d] = run([1, 2, 1, 2, 1, 2, 1], 'stochRsi', { period: 1, window: 2 });
  assert.equal(k.findIndex(Number.isFinite), 4);
  assert.equal(d.findIndex(Number.isFinite), 6);
  near(k[4], 100 / 3);
  near(d[6], 400 / 9);
  const alternating = run(values.map(v => v % 2), 'stochRsi');
  assert.deepEqual(alternating.map(trace => trace.findIndex(Number.isFinite)), [29, 31]);
});

test('MC1519-06 UTC gaps, zero weight, corrected bucket, volume aggregation and new session', () => {
  for (const weight of [0, null, 2]) {
    const input = studyInputs([bar(10, 0), bar(20, 1000, weight), bar(15, 2000, 0), bar(7, 86400000)]);
    const expected = weight === null ? undefined : weight === 0 ? 10 : 15;
    assert.deepEqual(computeStudy(input, 'vwap').traces[0], [10, expected, expected, 7]);
    assert.deepEqual(computeStudy(input, 'volume').traces[0], [2, weight ?? undefined, 0, 2]);
  }
  assert.deepEqual(computeStudy(studyInputs([bar(1, 0, 0)]), 'vwap').traces[0], [undefined]);
  const input = studyInputs([bar(4, 0), bar(5, 400), bar(7, 2000)], 1000);
  assert.deepEqual(computeStudy(input, 'volume').traces[0], [undefined, 4, 2]);
  assert.deepEqual(computeStudy(input, 'vwap').traces[0], [4, 4.5, undefined]);
});

test('MC1519-07/09 suffix repair equals clean replay across corrections, append, prepend, points and parameters', () => {
  for (const isPoint of [false, true]) {
    const initial = Array.from({ length: 60 }, (_, i) => bar(i % 7 + 4, 1000 * i, i === 39 ? null : 2));
    const input = (rows: typeof initial) => studyInputs(isPoint ? points(rows.map(r => r.close)).map((p, i) =>
      ({ ...p, timeMs: rows[i].timeMs })) : rows);
    for (const id of compatibleStudies(isPoint, true, ids)) {
      let rows = initial.slice();
      let old = input(rows), result = computeStudy(old, id);
      for (const i of [35, 59, 39, 60, -1]) {
        rows = rows.slice();
        if (i < 0) rows.unshift(bar(8, -1000));
        else rows[i] = bar(i === 39 ? rows[i].close : 12, i * 1000);
        const next = input(rows);
        const start = changedFrom(old, next);
        assert.equal(start, i < 0 ? 0 : isPoint && i === 39 ? rows.length : i);
        result = computeStudy(next, id, {}, result, start);
        assert.deepEqual(result, computeStudy(next, id), id + ' at ' + i);
        assert.deepEqual(result.times, rows.map(r => r.timeMs));
        old = next;
      }
      const changed = { period: 3, fast: 2 };
      assert.deepEqual(computeStudy(old, id, changed, result, 40), computeStudy(old, id, changed));
    }
  }
});

test('MC1519-06/07 VWAP missing midnight and intraday gaps recover only after repair or a complete new opening', () => {
  const minute = 60000, midnight = Date.UTC(2026, 0, 2);
  const input = (minutes: number[]) => studyInputs(minutes.map(i => bar(10 + i, midnight + i * minute, 1)), minute);
  const complete = input([-1, 0, 1, 2]);
  const control = computeStudy(complete, 'vwap');
  assert.deepEqual(control.traces[0], [9, 10, 10.5, 11]);
  for (const [minutes, expected] of [
    [[-1, 1, 2], [9, undefined, undefined]],
    [[-1, 0, 2], [9, 10, undefined]],
  ] as const) {
    const sparse = input([...minutes]);
    const missing = computeStudy(sparse, 'vwap', {}, control, changedFrom(complete, sparse));
    assert.deepEqual(missing.traces[0], [...expected]);
    assert.deepEqual(computeStudy(complete, 'vwap', {}, missing, changedFrom(sparse, complete)), control);
  }
  const late = input([-1, 1, 2, 1440, 1441]);
  assert.deepEqual(computeStudy(late, 'vwap').traces[0], [9, undefined, undefined, 1450, 1450.5]);
  // With no preceding UTC boundary in history the first supplied bucket is the seed.
  assert.deepEqual(computeStudy(input([-1, 1440]), 'vwap').traces[0], [9, 1450]);
});

test('MC1519-08 same UTC path preserves missing masks and reported zero', () => {
  const times = [0, 1000, 9000, 9100];
  assert.equal(studyPath([0, 2, undefined, 5], 0, 3, i => times[i], v => v), 'M0,0L1000,2M9100,5');
});
