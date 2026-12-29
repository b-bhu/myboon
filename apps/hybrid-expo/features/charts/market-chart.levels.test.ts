import test from 'node:test';
import assert from 'node:assert/strict';
import { validLevels, levelLayout } from './market-chart.levels';
import { normalizeMarketPoints } from './market-chart.normalization';
import { priceGeometry } from './price-chart.geometry';

test('MC1517-02/03 points retain real endpoints, last valid duplicate and precision', () => {
  const result = normalizeMarketPoints([{ timeMs: 5, value: 0.1 }, { timeMs: 1, value: 0 },
    { timeMs: 5, value: 1 }, { timeMs: 5, value: Infinity }, { timeMs: NaN, value: 1 }]);
  assert.deepEqual(result.points, [{ timeMs: 1, value: 0 }, { timeMs: 5, value: 1 }]);
  assert.deepEqual(result.issues, [{ index: 3, code: 'invalid-value' }, { index: 4, code: 'invalid-time' }]);
  for (const value of [-1, 0, 1, 1e-8, 1000000000.125]) {
    const plot = priceGeometry([{ timeMs: 1, value }], { start: 0, end: 1 }, 320, 260, 80, 11)!;
    const y = plot.yForValue(value);
    assert.ok(Math.abs(plot.yForValue(plot.valueForY(y)) - y) <= 1);
    assert.equal(plot.geometry.maximumVolume, 0);
  }
});

test('MC1518-07 stable collision layout keeps true anchors and excludes invalid levels', () => {
  const level = (id: string, value: number) => ({ id, value, label: id, accessibilityLabel: id });
  const levels = validLevels([level('B', NaN), level('B', 50), level('A', 50), level('A', 40),
    level('', 0), level('C', 200), level('D', -1)]);
  assert.deepEqual(validLevels([
    { ...level('X', 0), tone: 'bad' as never }, { ...level('X', 1), label: 'x'.repeat(33) },
    { ...level('X', 2), accessibilityLabel: ' ' }, level('X', 3),
  ]), [level('X', 3)]);
  const result = levelLayout(levels, n => 100 - n, 100, 20, 50);
  assert.deepEqual(result.map(r => r.level.id), ['C', 'A', 'B', 'D']);
  assert.deepEqual(result.map(r => r.raw), [-100, 50, 50, 101]);
  assert.deepEqual(result.map(r => r.arrow), ['↑ ', '', '', '↓ ']);
  const dense = levelLayout(levels, n => n, 60, 20, 30);
  assert.equal(dense.filter(r => r.badge !== null).length, 2);
  assert.ok(dense.every(r => r.badge === null || Math.abs(r.badge - 30) >= 20));
  const points = Array.from({ length: 34 }, (_, timeMs) => ({ timeMs, value: timeMs % 2 }));
  function ceiling(span: number, levels: number[], includePrices: number[] = []) {
    return priceGeometry(points, { start: 0, end: span }, 320, 260, 60, 11,
      null, undefined, 1, undefined, { levels, includePrices })!.geometry.maximumPrice;
  }
  assert.equal(ceiling(22, [2]), ceiling(22, []));
  assert.ok(ceiling(34, [2]) > ceiling(34, []));
  assert.ok(ceiling(22, [], [5]) > 5);
  const signed = priceGeometry(points, { start: 0, end: 22 }, 320, 260, 60, 11,
    null, undefined, 1, undefined, { includePrices: [-5] });
  assert.ok(signed && signed.geometry.minimumPrice < -5);
});
