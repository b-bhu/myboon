import { xForCandleIndex, yForPrice, type MarketChartGeometry } from './market-chart.geometry';
import type { IndexViewport, MarketCandle } from './market-chart.types';
import { clamp, clampViewport, createInitialViewport } from './market-chart.viewport';

const stops = [34, 24, 17, 12, 8];

export interface PriceRange {
  readonly startTimeMs: number;
  readonly endTimeMs: number;
}

function lowerBound(data: readonly MarketCandle[], time: number, after = false) {
  let lo = 0;
  let hi = data.length;
  while (lo < hi) {
    const i = Math.floor((lo + hi) / 2);
    if (data[i].timeMs < time || (after && data[i].timeMs === time)) lo = i + 1;
    else hi = i;
  }
  return lo;
}

export function openingWindow(data: readonly MarketCandle[], range?: PriceRange, count?: number) {
  if (range && Number.isFinite(range.startTimeMs) && Number.isFinite(range.endTimeMs)) {
    const start = lowerBound(data, range.startTimeMs);
    const end = lowerBound(data, range.endTimeMs, true);
    if (end > start) return { start, end };
  }
  return createInitialViewport(data.length, count && Number.isFinite(count) && count > 0 ? count : stops[0], 1);
}

export function zoomCount(length: number, span: number, direction: 'in' | 'out') {
  const sizes = stops.map(n => Math.min(length, n));
  return direction === 'in' ? sizes.find(n => n < span) : sizes.reverse().find(n => n > span);
}

// A null end tracks live. History is anchored to a timestamp across snapshot replacements.
export interface PriceWindow {
  readonly endTimeMs: number | null;
  readonly count: number;
  readonly centerTimeMs?: number;
}

export function resolveWindow(data: readonly MarketCandle[], window: PriceWindow): IndexViewport {
  const end = window.endTimeMs === null ? data.length : lowerBound(data, window.endTimeMs, true);
  return clampViewport({ start: end - window.count, end }, data.length, 1);
}

export function priceGeometry(
  data: readonly MarketCandle[], requested: IndexViewport, width: number, height: number,
  axisWidth: number, font: number, quote?: number | null, centerTimeMs?: number,
) {
  const plotLeft = 4;
  const plotRight = width - axisWidth;
  const plotWidth = plotRight - plotLeft;
  const plotTop = font + 5;
  const volumeBottom = height - font - 12;
  const priceBottom = volumeBottom - font;
  const priceHeight = priceBottom - plotTop;
  const span = requested.end - requested.start;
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
  const projectedStart = centerTimeMs === undefined ? requested.start
    : clamp(indexForTime(centerTimeMs) + 0.5 - horizontalSpan / 2, 0, data.length - span);
  // Round-tripping epoch milliseconds can put an exact slot boundary a few
  // billionths below its index. Avoid including a phantom preceding candle.
  const nearest = Math.round(projectedStart);
  const start = Math.abs(projectedStart - nearest) < 1e-7 ? nearest : projectedStart;
  const viewport = { start, end: start + span };
  const rightPaddingWidth = Math.max(0, gap - (data.length - viewport.end) * pitch);
  const visibleStartIndex = Math.floor(viewport.start);
  const visibleEndIndex = Math.min(data.length, Math.ceil(viewport.start + horizontalSpan)) - 1;
  const live = quote != null && Number.isFinite(quote) ? quote : null;
  let low = live ?? Infinity;
  let high = live ?? -Infinity;
  let maximumVolume = 0;
  for (let i = visibleStartIndex; i <= visibleEndIndex; i++) {
    const row = data[i];
    low = Math.min(low, row.low);
    high = Math.max(high, row.high);
    maximumVolume = Math.max(maximumVolume, row.volume ?? 0);
  }
  const pad = high === low ? Math.max(Math.abs(low) * 0.005, 1e-8) : (high - low) * 0.08;
  const minimumPrice = low - pad;
  const maximumPrice = high + pad;
  const range = maximumPrice - minimumPrice;
  if (!Number.isFinite(range) || range <= 0 || !Number.isFinite(horizontalSpan)) return null;
  const geometry: MarketChartGeometry = {
    width, height, plotLeft, plotRight, plotWidth, plotTop, priceBottom, priceHeight,
    volumeBottom, volumeTop: volumeBottom - (volumeBottom - plotTop) * 0.155,
    timeAxisY: height - font / 2 - 5, horizontalSpan, rightPaddingWidth,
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
    geometry, live, xForTime, timeForX,
    yForValue: (value: number) => yForPrice(geometry, value),
    valueForY: (y: number) => maximumPrice - (y - plotTop) / priceHeight * range,
  };
}
