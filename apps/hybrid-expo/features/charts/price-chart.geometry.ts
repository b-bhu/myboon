import { xForCandleIndex, yForPrice, type MarketChartGeometry } from './market-chart.geometry';
import type { IndexViewport, MarketSample } from './market-chart.types';
import { clamp, clampViewport, createInitialViewport } from './market-chart.viewport';

const stops = [34, 24, 17, 12, 8];

export interface PriceRange {
  readonly startTimeMs: number;
  readonly endTimeMs: number;
}

function lowerBound(data: readonly MarketSample[], time: number, after = false) {
  let lo = 0;
  let hi = data.length;
  while (lo < hi) {
    const i = Math.floor((lo + hi) / 2);
    if (data[i].timeMs < time || (after && data[i].timeMs === time)) lo = i + 1;
    else hi = i;
  }
  return lo;
}

export function closestSampleTime(data: readonly MarketSample[], time: number) {
  const next = lowerBound(data, time);
  if (next === 0) return data[0].timeMs;
  const earlier = data[next - 1].timeMs;
  if (next === data.length) return earlier;
  const later = data[next].timeMs;
  return time - earlier <= later - time ? earlier : later;
}

export function openingWindow(data: readonly MarketSample[], range?: PriceRange, count?: number) {
  if (range && Number.isFinite(range.startTimeMs) && Number.isFinite(range.endTimeMs)) {
    const start = lowerBound(data, range.startTimeMs);
    const end = lowerBound(data, range.endTimeMs, true);
    if (end > start) return { start, end };
  }
  return createInitialViewport(data.length, count && Number.isFinite(count) && count > 0 ? count : stops[0], 1);
}

export function zoomCount(length: number, span: number, direction: 'in' | 'out', bounds: Bounds = {}) {
  const sizes = [Infinity, ...stops, 0].map(n => density(length, n, bounds));
  return direction === 'in' ? sizes.find(n => n < span) : sizes.reverse().find(n => n > span);
}

// A null end tracks live. History is anchored to a timestamp across snapshot replacements.
export interface PriceWindow {
  readonly endTimeMs: number | null;
  readonly count: number;
  readonly centerTimeMs?: number;
  readonly focalX?: number;
  readonly relativeX?: number;
}

export function resolveWindow(data: readonly MarketSample[], window: PriceWindow): IndexViewport {
  const end = window.endTimeMs === null ? data.length : lowerBound(data, window.endTimeMs, true);
  return clampViewport({ start: end - window.count, end }, data.length, 1);
}

export function priceGeometry(
  data: readonly MarketSample[], requested: IndexViewport, width: number, height: number,
  axisWidth: number, font: number, quote?: number | null, centerTimeMs?: number,
  scale = 1, focalX?: number,
  options: { volumes?: readonly (number | undefined)[]; lower?: boolean; includePrices?: readonly number[]; levels?: readonly number[]; relativeX?: number } = {},
) {
  const plotLeft = 4;
  const plotRight = width - axisWidth;
  const plotWidth = plotRight - plotLeft;
  const plotTop = font + 5;
  const axisTop = height - Math.max(48, font + 20);
  const pane = options.lower ? Math.max(0, Math.min(88, Math.max(44, height * 0.21), axisTop - plotTop - font - 48)) : 0;
  const volumeBottom = axisTop - pane;
  const priceBottom = volumeBottom - font;
  const priceHeight = priceBottom - plotTop;
  const span = requested.end - requested.start;
  if ((centerTimeMs !== undefined && !Number.isFinite(centerTimeMs))
    || (focalX !== undefined && !Number.isFinite(focalX))) return null;
  if (![width, height, axisWidth, font, span, requested.start].every(Number.isFinite)
    || plotWidth <= 1 || priceHeight <= 1 || span <= 0 || !data.length
    || requested.start < 0 || requested.end > data.length) return null;

  // Extend the right clip into history without changing the pitch.
  const gap = Math.min(plotWidth / 2, clamp(plotWidth * 0.17, 44, 56));
  const pitch = (plotWidth - gap) / span;
  const horizontalSpan = plotWidth / pitch;
  function indexForTime(time: number) {
    if (data.length === 1) return 0;
    const i = clamp(lowerBound(data, time) - 1, 0, data.length - 2);
    return i + (time - data[i].timeMs) / (data[i + 1].timeMs - data[i].timeMs);
  }

  // Slot centers are half a pitch from the edge. The full plot includes
  // the live allowance, even when historical candles occupy that space.
  if (options.relativeX !== undefined) focalX = plotLeft + options.relativeX * plotWidth;
  const projectedStart = centerTimeMs === undefined ? requested.start
    : clamp(indexForTime(centerTimeMs) + 0.5 - (focalX === undefined ? horizontalSpan / 2 : (focalX - plotLeft) / pitch), 0, data.length - span);
  // Round-tripping epoch milliseconds can put an exact slot boundary a few
  // billionths below its index. Avoid including a phantom preceding candle.
  if (!Number.isFinite(projectedStart) || !Number.isFinite(horizontalSpan)) return null;
  const nearest = Math.round(projectedStart);
  const start = Math.abs(projectedStart - nearest) < 1e-7 ? nearest : projectedStart;
  const viewport = { start, end: start + span };
  const rightPaddingWidth = Math.max(0, gap - (data.length - viewport.end) * pitch);
  const visibleStartIndex = Math.floor(viewport.start);
  const visibleEndIndex = Math.min(data.length, Math.ceil(viewport.start + horizontalSpan)) - 1;
  const live = quote != null && Number.isFinite(quote) ? quote : null;
  let low = Infinity;
  let high = -Infinity;
  let maximumVolume = 0;
  for (let i = visibleStartIndex; i <= visibleEndIndex; i++) {
    const row = data[i];
    if ('value' in row) {
      low = Math.min(low, row.value);
      high = Math.max(high, row.value);
    } else {
      low = Math.min(low, row.low);
      high = Math.max(high, row.high);
      maximumVolume = Math.max(maximumVolume, (options.volumes ? options.volumes[i] : row.volume) ?? 0);
    }
  }
  if (live !== null && centerTimeMs === undefined && requested.end === data.length) {
    low = Math.min(low, live);
    high = Math.max(high, live);
  }
  const room = (high - low) * 0.65 * clamp((span - 22) / 12, 0, 1);
  const floor = low - room;
  const ceiling = high + room;
  for (const value of options.levels ?? []) {
    if (!Number.isFinite(value)) continue;
    low = Math.max(floor, Math.min(low, value));
    high = Math.min(ceiling, Math.max(high, value));
  }
  for (const value of options.includePrices ?? []) {
    if (!Number.isFinite(value)) continue;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  const pad = high === low ? Math.max(Math.abs(low) * 0.005, 1e-8) : (high - low) * 0.08;
  const midpoint = low + (high - low) / 2;
  const half = ((high - low) / 2 + pad) / clamp(scale, 0.25, 8);
  const minimumPrice = midpoint - half;
  const maximumPrice = midpoint + half;
  const range = maximumPrice - minimumPrice;
  if (!Number.isFinite(range) || range <= 0 || !Number.isFinite(horizontalSpan)) return null;
  const geometry: MarketChartGeometry = {
    width, height, plotLeft, plotRight, plotWidth, plotTop, priceBottom, priceHeight,
    volumeBottom, volumeTop: volumeBottom - (volumeBottom - plotTop) * 0.155,
    timeAxisY: (axisTop + height) / 2, horizontalSpan, rightPaddingWidth,
    viewport, visibleStartIndex, visibleEndIndex, minimumPrice, maximumPrice, maximumVolume,
    candleWidth: Math.max(1, pitch * 0.74),
  };

  // Interpolate between adjacent sample centers, including irregular UTC intervals.
  function xForTime(time: number) {
    return xForCandleIndex(geometry, indexForTime(time));
  }
  function timeForX(x: number) {
    if (data.length === 1) return data[0].timeMs;
    const index = viewport.start + (x - plotLeft) / pitch - 0.5;
    const i = clamp(Math.floor(index), 0, data.length - 2);
    return data[i].timeMs + (index - i) * (data[i + 1].timeMs - data[i].timeMs);
  }
  return {
    geometry, live, xForTime, timeForX, pitch, axisTop,
    // A historical anchor can project onto the last slot without following it.
    atLiveEdge: centerTimeMs === undefined && requested.end === data.length,
    nearest(x: number) {
      const time = timeForX(clamp(x, plotLeft, plotRight));
      const i = lowerBound(data, time);
      if (i <= visibleStartIndex) return visibleStartIndex;
      if (i > visibleEndIndex) return visibleEndIndex;
      return time - data[i - 1].timeMs <= data[i].timeMs - time ? i - 1 : i;
    },
    yForValue: (value: number) => yForPrice(geometry, value),
    valueForY: (y: number) => maximumPrice - (y - plotTop) / priceHeight * range,
  };
}


export type PriceProjection = NonNullable<ReturnType<typeof priceGeometry>>;

export function inspectionTime(time: number) {
  const date = new Date(time);
  if (!Number.isFinite(date.getTime())) return String(time);
  const month = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][date.getUTCMonth()];
  return `${month} ${date.getUTCDate()} ${date.toISOString().slice(11, 16)} UTC`;
}

interface Bounds {
  minimumVisibleCandles?: number;
  maximumVisibleCandles?: number;
}
export function density(length: number, count: number, bounds: Bounds = {}) {
  const min = bounds.minimumVisibleCandles;
  const max = bounds.maximumVisibleCandles;
  const lower = min && Number.isFinite(min) && min > 0 ? Math.max(1, min) : 8;
  const upper = max && Number.isFinite(max) && max > 0 ? Math.max(1, max) : 34;
  return Math.min(length, clamp(count, Math.min(lower, upper), upper));
}

export function panWindow(plot: PriceProjection, count: number, length: number, dx: number): PriceWindow {
  const g = plot.geometry;
  const start = clamp(g.viewport.start - dx / plot.pitch, 0, length - count);
  if (start >= length - count) return { count, endTimeMs: null };
  const center = plot.timeForX((g.plotLeft + g.plotRight) / 2 + (start - g.viewport.start) * plot.pitch);
  return { count, centerTimeMs: center, endTimeMs: center };
}

/** Pin the sampled UTC time under a moving pointer until the real live edge clamps it. */
export function focalWindow(plot: PriceProjection, length: number, count: number, time: number, x: number): PriceWindow {
  const g = plot.geometry;
  const slot = g.viewport.start + (plot.xForTime(time) - g.plotLeft) / plot.pitch;
  const pitch = plot.pitch * (g.viewport.end - g.viewport.start) / count;
  if (plot.atLiveEdge && slot - (x - g.plotLeft) / pitch >= length - count - 1e-7) return { count, endTimeMs: null };
  return { count, endTimeMs: time, centerTimeMs: time, focalX: x };
}

export function sampleValue(row: MarketSample) {
  return 'value' in row ? row.value : row.close;
}

export function visibleLine(data: readonly MarketSample[], plot: PriceProjection) {
  const g = plot.geometry;
  let path = '';
  const last = Math.min(data.length - 1, g.visibleEndIndex + 1);
  for (let i = Math.max(0, g.visibleStartIndex - 1); i <= last; i++) {
    const x = xForCandleIndex(g, i);
    const y = plot.yForValue(sampleValue(data[i]));
    if (Number.isFinite(x) && Number.isFinite(y)) path += (path ? 'L' : 'M') + x.toFixed(2) + ',' + y.toFixed(2);
  }
  return path;
}
