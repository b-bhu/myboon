import test from 'node:test';
import assert from 'node:assert/strict';
import { bounds, cleanDrawings, clip, drawingNames, duplicate, hitDrawing, measureText, project, shift, single, validDrawing, type Shape } from './market-chart.drawings';
import { priceGeometry } from './price-chart.geometry';
import type { MarketDrawingKind } from './market-chart.types';

const a = { timeMs: 2000, value: 3 }, b = { timeMs: 7000, value: 7 };
const shape: Shape = { id: 'a', kind: 'trendline', anchors: [a, b] };
const rows = Array.from({ length: 10 }, (_, i) => ({ timeMs: 1000 * i, value: i }));
const plot = priceGeometry(rows, { start: 0, end: 10 }, 354, 320, 50, 11, null)!;

test('MC1519-02 valid arity, finite distinct anchors, first valid ID and retained host records', () => {
  const marker = { id: 'other', kind: 'marker', anchors: [a] };
  const invalid = [{ ...shape, id: ' ' }, ...[[], [a], [a, a], [a, b, b], [a, { ...b, value: NaN }],
    [a, { ...b, timeMs: Infinity }]].map(anchors => ({ ...shape, anchors }))];
  for (const record of invalid) assert.equal(validDrawing(record), false);
  assert.deepEqual(cleanDrawings([...invalid, shape, { ...shape, anchors: [b, a] }, marker]), [shape, marker]);
  for (const point of [{ ...a, value: 7 }, { ...a, timeMs: 4 }]) assert.ok(validDrawing({ ...shape, anchors: [a, point] }));
  for (const kind of Object.keys(drawingNames) as MarketDrawingKind[]) {
    const d = { ...shape, kind, anchors: single(kind) ? [a] : [a, b] };
    assert.ok(validDrawing(d));
    assert.ok(project(d, plot).segments.length);
  }
  assert.equal(measureText([{ ...a, value: 0 }, b], String), '+7');
  assert.equal(measureText([b, a], String), '-4 (-57.14%)');
  assert.equal(measureText([a, b], String, n => '+' + n * 100 + ' pp'), '+400 pp (+133.33%)');
});

test('MC1519-02/03 reversed fills, direction, topmost body and selected handle before bodies', () => {
  const box = { left: 0, right: 100, top: 0, bottom: 60 };
  assert.deepEqual(clip({ x: 60, y: 30 }, { x: 40, y: 30 }, box, true),
    { a: { x: 60, y: 30 }, b: { x: 0, y: 30 } });
  assert.equal(clip({ x: -5, y: 20 }, { x: -8, y: 30 }, box, true), undefined);
  const fib = project({ ...shape, kind: 'fibonacci', anchors: [b, a] }, plot);
  assert.deepEqual(fib.segments.map(s => s.ratio).filter(Boolean), [0.236, 0.382, 0.5, 0.618, 0.786]);
  assert.ok(Math.abs(fib.segments.find(s => s.ratio === 0.236)!.a.y - plot.yForValue(3 + 4 * 0.236)) < 1e-8);
  const rect = project({ ...shape, id: 'r', kind: 'rectangle', anchors: [b, a] }, plot);
  const regions = [fib, rect];
  assert.equal(hitDrawing(regions, undefined, bounds(plot), plot.xForTime(4500), plot.yForValue(5))?.id, 'r');
  assert.equal(hitDrawing(regions, 'a', bounds(plot), plot.xForTime(a.timeMs), plot.yForValue(a.value))?.index, 1);
  assert.equal(hitDrawing(regions, 'a', bounds(plot), -1, 0), undefined);
});

test('MC1519-03/04 independent duplicates translate raw values and survive reprojection', () => {
  const copy = duplicate(shape, 'b', plot);
  const moved = shift(copy, 1000, -3);
  assert.notEqual(copy.anchors[0], a);
  assert.equal(copy.anchors[0].timeMs, a.timeMs);
  assert.ok(Math.abs(Math.abs(copy.anchors[0].value - a.value) - 0.14 * 9 * 1.16) < 1e-8);
  assert.equal(moved.anchors[1].timeMs - moved.anchors[0].timeMs, 5000);
  assert.ok(Math.abs(moved.anchors[1].value - moved.anchors[0].value - 4) < 1e-8);
  const vertical = duplicate({ ...shape, kind: 'vertical', anchors: [a] }, 'v', plot);
  assert.ok(Math.abs(vertical.anchors[0].timeMs - 2000 - 0.12 * 300 / 24.9 * 1000) < 1e-8);
  for (const width of [354, 430, 320]) {
    const p = priceGeometry(rows, { start: 1, end: 9 }, width, 320, 50, 11, null)!;
    const w = width - 54;
    const pitch = (w - Math.min(56, Math.max(44, w * 0.17))) / 8;
    assert.ok(Math.abs(project(shape, p).anchors[0].x - (4 + 1.5 * pitch)) < 1);
  }
});
