import type { MarketCandle, StoryMarker } from '@myboon/shared/stories';
import { validateMarketCandle } from '../charts/market-chart.normalization';
import { storyRanges } from './story-markers';

type Range = typeof storyRanges[number];
type Chart = {
  candles: MarketCandle[];
  from: string;
  to: string;
  // Undefined until the entire marker response has loaded. [] is a confirmed empty window.
  markers?: StoryMarker[];
  markerRevision?: number;
};
export type ChartCache = ReadonlyMap<string, Chart>;
const capacity = 3 * storyRanges.length; // Three ranked markets per story.

export function chartKey(slug: string, symbol: string, range: Range) {
  return JSON.stringify([slug, symbol, range.label, range.interval, range.hours, range.count]);
}

// Global OHLC may publish the last close just after a UTC boundary.
function ageLimit(step: number, spot: boolean) {
  return step * 2 + (spot ? (step === 86_400_000 ? 40 : 20) * 60_000 : 0);
}

export function currentChart(cache: ChartCache, key: string, now: number, step: number, spot = false) {
  const entry = cache.get(key);
  if (!entry) return;
  const age = now - entry.candles.at(-1)!.timeMs;
  return age >= step && age <= ageLimit(step, spot) ? entry : undefined;
}

export function closedWindow(series: MarketCandle[], range: Range, now: number, spot = false) {
  const step = range.hours * 3600000;
  const candles = series.filter(row => row.timeMs + step <= now).slice(-range.count);
  if (candles.length < 2 || !candles.every((row, i) => !validateMarketCandle(row) && row.low > 0 &&
    row.timeMs % step === 0 && (i === 0 || row.timeMs > candles[i - 1]!.timeMs)) ||
    now - candles.at(-1)!.timeMs > ageLimit(step, spot) ||
    (spot && candles.some((row, i) => i > 0 && row.timeMs - candles[i - 1]!.timeMs !== step))) throw new Error('Missing closes');
  return {
    candles,
    from: new Date(candles[0]!.timeMs).toISOString(),
    to: new Date(candles.at(-1)!.timeMs + step).toISOString(),
  };
}

export function storeWindow(cache: ChartCache, key: string, window: ReturnType<typeof closedWindow>): ChartCache {
  const last = cache.get(key);
  const next = new Map(cache);
  next.delete(key);
  if (next.size >= capacity) next.delete(next.keys().next().value!);
  const markers = last?.from === window.from && last.to === window.to ? last.markers : undefined;
  next.set(key, { ...window, markers, markerRevision: markers && last?.markerRevision });
  return next;
}

export function storeMarkers(cache: ChartCache, key: string, from: string, to: string, markers: StoryMarker[], markerRevision = 0): ChartCache {
  const entry = cache.get(key);
  if (entry?.from !== from || entry.to !== to) return cache;
  return new Map(cache).set(key, { ...entry, markers, markerRevision });
}
