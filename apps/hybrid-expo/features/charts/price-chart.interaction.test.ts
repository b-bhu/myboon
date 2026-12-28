import assert from 'node:assert/strict';
import test from 'node:test';
import { density, focalWindow, inspectionTime, panWindow, priceGeometry, resolveWindow, zoomCount } from './price-chart.geometry';

const bars = Array.from({ length: 500 }, (_, i) => ({
  timeMs: i * 60000 + (i >= 50 ? 1800000 : 0), open: 90, high: 110, low: 90, close: 100,
}));
const plot = (start: number, span: number, time?: number, x?: number, scale = 1) =>
  priceGeometry(bars, { start, end: start + span }, 354, 320, 50, 11, null, time, scale, x)!;

test('MC1518-03 · Price cumulative pan consumes live allowance with constant fractional pitch', () => {
  const live = plot(466, 34);
  const pitch = 249 / 34;
  for (const dx of [pitch / 4, 21, 51, 72, 72 + pitch / 4, 72, 0, -100, 5000]) {
    const window = panWindow(live, 34, 500, dx);
    const view = priceGeometry(bars, resolveWindow(bars, window), 354, 320, 50, 11, null, window.centerTimeMs)!;
    assert.equal(view.pitch, pitch);
    assert.ok(Math.abs(view.geometry.rightPaddingWidth - Math.max(0, 51 - Math.max(dx, 0))) < 1e-7);
    assert.ok(Math.abs(view.xForTime(bars[470].timeMs) - live.xForTime(bars[470].timeMs)
      - Math.max(0, Math.min(dx, 466 * pitch))) < 1e-6);
    assert.equal(window.endTimeMs === null, dx <= 0);
  }
});

test('MC1518-02/03 · Price irregular UTC focal time, earlier tie, gap clamp and independent magnification', () => {
  const before = plot(32, 34);
  const x = 4 + 18 * 249 / 34;
  const time = (bars[49].timeMs + bars[50].timeMs) / 2;
  assert.ok(Math.abs(before.timeForX(x) - time) < 1e-6);
  assert.equal(before.nearest(x), 49);
  assert.equal(before.nearest(x + 0.01), 50);
  assert.equal(plot(466, 34).nearest(303), 499);
  const pinched = focalWindow(before, bars.length, 19.5, time, x + 18);
  const after = plot(32, pinched.count, pinched.centerTimeMs, pinched.focalX);
  const live = plot(466, 34);
  const atEdge = focalWindow(live, 500, 34, live.timeForX(130), 130);
  assert.equal(atEdge.endTimeMs, null);
  assert.notEqual(focalWindow(live, 500, 34, live.timeForX(130), 131).endTimeMs, null);
  assert.ok(Math.abs(after.xForTime(time) - x - 18) < 1);
  assert.equal(zoomCount(500, 19.5, 'in'), 17);
  assert.equal(zoomCount(500, 19.5, 'out'), 24);
  assert.equal(density(500, 300), 34);
  assert.equal(density(500, 1), 8);
  assert.equal(density(7, 12), 7);
  const reversed = plot(32, 34, after.timeForX(x + 18), x);
  assert.ok(Math.abs(reversed.xForTime(bars[49].timeMs) - before.xForTime(bars[49].timeMs)) < 1);
  const scaled = plot(32, 34, undefined, undefined, 2);
  assert.equal(scaled.yForValue(100), before.yForValue(100));
  assert.ok(Math.abs(scaled.geometry.maximumPrice - 105.8) < 1e-6);
  assert.equal(inspectionTime(Date.UTC(2026, 11, 24, 16)), 'Dec 24 16:00 UTC');
});

test('MC1518-03 · Price neutral focal transforms retain a clamped history anchor', () => {
  const original = plot(491, 8);
  const x = 154;
  const time = original.timeForX(x);
  const zoom = focalWindow(original, 500, 12, time, x);
  assert.equal(zoom.endTimeMs, time);
  const clamped = plot(488, 12, zoom.centerTimeMs, zoom.focalX);
  assert.equal(clamped.geometry.viewport.end, 500);
  assert.equal(clamped.atLiveEdge, false);
  const neutral = focalWindow(clamped, 500, 12, clamped.timeForX(x), x);
  assert.notEqual(neutral.endTimeMs, null);
  const reversed = focalWindow(original, 500, 8, time, x);
  assert.equal(plot(491, 8, reversed.centerTimeMs, x).geometry.viewport.start, 491);
});
