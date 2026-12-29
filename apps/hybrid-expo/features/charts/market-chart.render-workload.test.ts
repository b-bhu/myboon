import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCandlestickPaths, buildVolumePaths, xForCandleIndex } from './market-chart.geometry';
import { visibleLine, openingWindow, priceGeometry, resolveWindow, zoomCount } from './price-chart.geometry';
import { normalizeMarketCandles } from './market-chart.normalization';

function bars(length: number) {
  return Array.from({ length }, (_, i) => ({
    timeMs: i * 1000, open: i, high: i + 1, low: i - 1, close: i, volume: i,
  }));
}

test('MC1517-02 invalid duplicates cannot erase a valid replacement or turn missing volume into zero', () => {
  const [first, second] = bars(2);
  const result = normalizeMarketCandles([
    { ...second, volume: null }, first, { ...first, high: Infinity },
    { ...first, close: -1 }, { ...first, volume: -1 }, { ...first, low: 3 },
    { ...first, timeMs: NaN },
  ]);
  assert.deepEqual(result.candles, [{ ...first, close: -1 }, { ...second, volume: null }]);
  assert.deepEqual(result.issues, [
    { index: 2, code: 'invalid-ohlc' }, { index: 4, code: 'invalid-volume' },
    { index: 5, code: 'invalid-range' }, { index: 6, code: 'invalid-time' },
  ]);
});

test('MC1517-04 range, count, preset precedence and fractional zoom stops', () => {
  for (const length of [0, 1, 7, 8, 33, 34, 35]) {
    const data = bars(length);
    assert.deepEqual(openingWindow(data), { start: Math.max(0, length - 34), end: length });
    assert.deepEqual(openingWindow(data, undefined, 9), { start: Math.max(0, length - 9), end: length });
  }
  const data = bars(500);
  assert.deepEqual(openingWindow(data, { startTimeMs: -1, endTimeMs: 4000 }, 20), { start: 0, end: 5 });
  assert.deepEqual(openingWindow(data, { startTimeMs: 4000, endTimeMs: 1 }, 20), { start: 480, end: 500 });
  assert.deepEqual(resolveWindow(data.slice(10), { endTimeMs: 20000, count: 8 }), { start: 3, end: 11 });
  assert.equal(zoomCount(500, 24.1, 'in'), 24);
  assert.equal(zoomCount(500, 23.9, 'out'), 24);
  assert.equal(zoomCount(33, 24, 'out'), 33);
  assert.equal(zoomCount(7, 7, 'in'), undefined);
});

test('MC1517-03 flat signed prices and irregular sample times round trip independently of labels', () => {
  for (const value of [0, 1, -1, 1e-8, 1000000000.125]) {
    const data = [0, 10, 40].map(timeMs => ({ timeMs, open: value, close: value, low: value, high: value }));
    const plot = priceGeometry(data, openingWindow(data), 390, 340, 60, 11)!;
    assert.ok(Math.abs(plot.valueForY(plot.yForValue(value)) - value) < 1e-6);
    assert.ok(Math.abs(plot.timeForX(plot.xForTime(25)) - 25) < 1e-9);
    assert.equal(plot.xForTime(10), xForCandleIndex(plot.geometry, 1));
    assert.equal(buildVolumePaths(data, plot.geometry, true).positive, '');
    assert.doesNotMatch(buildCandlestickPaths(data, plot.geometry).positive, /NaN|Infinity/);
  }
});

test('MC1517-05 extra bars consume the gap at constant pitch, including partial history', () => {
  const data = bars(500);
  const geometry = (back: number) => priceGeometry(data, { start: 466 - back, end: 500 - back }, 354, 320, 50, 11)!.geometry;
  const live = geometry(0);
  const pitch = (300 - 51) / 34;
  assert.ok(Math.abs(live.rightPaddingWidth - 51) < 1e-9);
  for (const back of [1, 4.5, 7, 20]) {
    const g = geometry(back);
    assert.ok(Math.abs(xForCandleIndex(g, 470) - xForCandleIndex(live, 470) - back * pitch) < 1e-9);
    assert.ok(Math.abs(g.rightPaddingWidth - Math.max(0, 51 - back * pitch)) < 1e-9);
    assert.equal(g.visibleEndIndex, Math.min(499, Math.ceil(466 - back + 300 / pitch) - 1));
  }
  assert.equal(geometry(20).maximumVolume, 486);
});

test('MC1517-08/10 zero size suspends drawing, only visible rows enter both paths after resize and append', () => {
  for (const length of [500, 5000, 5001]) {
    const data = bars(length);
    const window = openingWindow(data);
    assert.equal(priceGeometry(data, window, 0, 300, 60, 11), null);
    assert.equal(priceGeometry(data, window, 320, 0, 60, 11), null);
    for (const width of [320, 375, 390, 430]) {
      for (const span of [34, 24, 8]) {
        const plot = priceGeometry(data, { start: length - span, end: length }, width, 320, 60, 11)!;
        const g = plot.geometry;
        const reads: number[] = [];
        const observed = new Proxy(data, {
          get(target, key, receiver) {
            if (typeof key === 'string' && /^\d+$/.test(key)) reads.push(Number(key));
            return Reflect.get(target, key, receiver);
          },
        });
        assert.equal(buildCandlestickPaths(observed, g).positive.split('Z').length - 1, span);
        assert.match(buildVolumePaths(observed, g, true).positive, /Q/);
        assert.equal(reads.length, span * 2);
        assert.equal(Math.min(...reads), length - span);
        assert.equal(Math.max(...reads), length - 1);
        reads.length = 0;
        assert.doesNotMatch(visibleLine(observed, plot), /NaN|Infinity/);
        assert.equal(reads.length, span + 1);
        assert.equal(Math.min(...reads), length - span - 1);
        assert.ok(g.volumeTop < g.priceBottom);
      }
    }
  }
});

test('MC1517-03 malformed adapter bypass cannot inject nonfinite path commands', () => {
  const data = bars(3);
  const plot = priceGeometry(data, openingWindow(data), 390, 340, 60, 11)!;
  const rows = [{ ...data[0], open: NaN, close: Infinity, volume: Infinity }, ...data.slice(1)];
  for (const d of [visibleLine(rows, plot), ...Object.values(buildCandlestickPaths(rows, plot.geometry)),
    ...Object.values(buildVolumePaths(rows, plot.geometry, true))]) assert.doesNotMatch(d, /NaN|Infinity/);
});
