import type { ChartProjection, MarketDrawing, MarketDrawingKind, MarketPoint } from './market-chart.types';

export const drawingNames: Record<MarketDrawingKind, string> = {
  trendline: 'Trendline', horizontal: 'Horizontal', vertical: 'Vertical', ray: 'Ray',
  rectangle: 'Rectangle', fibonacci: 'Fibonacci', measure: 'Measure',
};
export type Shape = MarketDrawing & { kind: MarketDrawingKind };
export const single = (kind: string) => kind === 'vertical' || kind === 'horizontal';
export const equalPoint = (a: MarketPoint, b: MarketPoint) => a.timeMs === b.timeMs && a.value === b.value;
export function validDrawing(d: MarketDrawing): d is Shape {
  return typeof d?.id === 'string' && !!d.id.trim() && typeof d.kind === 'string' &&
    Object.prototype.hasOwnProperty.call(drawingNames, d.kind) && Array.isArray(d.anchors) &&
    d.anchors.length === (single(d.kind) ? 1 : 2) &&
    Array.from(d.anchors).every(p => Number.isFinite(p?.timeMs) && Number.isFinite(p?.value)) &&
    (single(d.kind) || !equalPoint(d.anchors[0], d.anchors[1]));
}
export function cleanDrawings(records: readonly MarketDrawing[]) {
  const seen = new Set<string>();
  return records.filter(d => {
    if (!d || typeof d.kind !== 'string' || typeof d.id !== 'string' || !d.id.trim() || seen.has(d.id)) return false;
    if (Object.prototype.hasOwnProperty.call(drawingNames, d.kind) && !validDrawing(d)) return false;
    seen.add(d.id);
    return true;
  });
}
export function shift(d: Shape, dt: number, dv: number): Shape {
  return { ...d, anchors: d.anchors.map(p => ({ timeMs: p.timeMs + dt, value: p.value + dv })) };
}
export function duplicate(d: Shape, id: string, plot: ChartProjection): Shape {
  const g = plot.geometry;
  const vertical = d.kind === 'vertical';
  const mid = d.anchors.reduce((sum, p) => sum + plot.yForValue(p.value), 0) / d.anchors.length;
  const dt = (plot.timeForX(g.plotRight) - plot.timeForX(g.plotLeft)) * 0.12;
  const dv = (g.maximumPrice - g.minimumPrice) * 0.14;
  return { ...shift(d, vertical ? (plot.xForTime(d.anchors[0].timeMs) > g.plotRight / 2 ? -dt : dt) : 0,
    vertical ? 0 : mid > g.volumeBottom * 0.45 ? dv : -dv), id };
}
export function measureText([a, b]: readonly MarketPoint[], price: (n: number) => string, format?: (n: number) => string) {
  const delta = b.value - a.value;
  const sign = (n: number) => n < 0 ? '-' : '+';
  const pct = delta / a.value * 100;
  return (format ? format(delta) : sign(delta) + price(Math.abs(delta))) +
    (a.value === 0 ? '' : ' (' + sign(pct) + Math.abs(pct).toFixed(2) + '%)');
}

type XY = { x: number; y: number };
export type Box = { left: number; right: number; top: number; bottom: number };
type Segment = { a: XY; b: XY; ratio?: number };
export function bounds(plot: ChartProjection): Box {
  const g = plot.geometry;
  return { left: g.plotLeft, right: g.plotRight, top: 0, bottom: g.volumeBottom };
}
// Parametric clipping preserves direction even when both endpoints are off screen.
export function clip(a: XY, b: XY, box: Box, ray = false): Segment | undefined {
  let lo = 0, hi = ray ? Infinity : 1;
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const [v, delta, min, max] of [[a.x, dx, box.left, box.right], [a.y, dy, box.top, box.bottom]]) {
    if (delta === 0) {
      if (v < min || v > max) return;
    } else {
      const t = (min - v) / delta, u = (max - v) / delta;
      lo = Math.max(lo, Math.min(t, u));
      hi = Math.min(hi, Math.max(t, u));
    }
  }
  if (lo > hi || !Number.isFinite(hi + lo)) return;
  const at = (t: number) => ({ x: a.x + dx * t, y: a.y + dy * t });
  return { a: at(lo), b: at(hi) };
}
export function project(d: Shape, plot: ChartProjection) {
  const box = bounds(plot);
  const anchors = d.anchors.map(p => ({ x: plot.xForTime(p.timeMs), y: plot.yForValue(p.value) }));
  const [a, b = a] = anchors;
  const segments: Segment[] = [];
  let fill: Box | undefined;
  // Before the first tap the cursor alone is visible for two-point tools.
  if (!single(d.kind) && anchors.length < 2) return { id: d.id, anchors, fill, segments };
  function line(from: XY, to: XY, ratio?: number) {
    const s = clip(from, to, box, d.kind === 'ray');
    if (s) segments.push({ ...s, ratio });
  }
  if (d.kind === 'horizontal') line({ ...a, x: box.left }, { ...a, x: box.right });
  else if (d.kind === 'vertical') line({ ...a, y: box.top }, { ...a, y: box.bottom });
  else if (d.kind === 'rectangle' || d.kind === 'fibonacci') {
    const left = Math.max(box.left, Math.min(a.x, b.x)), right = Math.min(box.right, Math.max(a.x, b.x));
    const top = Math.max(box.top, Math.min(a.y, b.y)), bottom = Math.min(box.bottom, Math.max(a.y, b.y));
    if (left <= right && top <= bottom) fill = { left, right, top, bottom };
    line(a, { ...a, x: b.x });
    line(b, { ...b, x: a.x });
    line(a, { ...a, y: b.y });
    line(b, { ...b, y: a.y });
    if (d.kind === 'fibonacci') {
      for (const ratio of [0.236, 0.382, 0.5, 0.618, 0.786]) {
        const y = b.y + (a.y - b.y) * ratio;
        line({ x: a.x, y }, { x: b.x, y }, ratio);
      }
    }
  } else line(a, b);
  return { id: d.id, anchors, fill, segments };
}
export type Region = ReturnType<typeof project>;
export function inside(box: Box, x: number, y: number) {
  'worklet';
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}
export function hitDrawing(regions: Region[], selected: string | undefined, box: Box, x: number, y: number) {
  'worklet';
  if (!inside(box, x, y)) return;
  const active = regions.find(r => r.id === selected);
  if (active) {
    let best = 24, index = -1;
    active.anchors.forEach((a, i) => {
      if (!inside(box, a.x, a.y)) return;
      const distance = Math.hypot(a.x - x, a.y - y);
      if (distance <= best) { best = distance; index = i; }
    });
    if (index >= 0) return { id: active.id, index };
  }
  for (let i = regions.length - 1; i >= 0; i--) {
    const r = regions[i];
    if (r.fill && inside(r.fill, x, y)) return { id: r.id, index: -1 };
    for (const { a, b } of r.segments) {
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - a.x - t * dx, y - a.y - t * dy) <= 18) return { id: r.id, index: -1 };
    }
  }
}
