import type { MarketPoint } from '@/features/charts';
import { normalizeMarketPoints } from '@/features/charts/market-chart.normalization';
import type { BinaryDetail } from './details';

// The SDK accepts at most 15 days per request, at least 60s per bucket.
// There is no verified starting timestamp for "All".
const ranges = {
  '1H': [3600, 60],
  '6H': [21600, 180],
  '1D': [86400, 600],
  '1W': [604800, 3600],
} as const;
export type OddsRange = keyof typeof ranges;
export const oddsRanges = Object.keys(ranges) as OddsRange[];
export type RoundBounds = { start: number; end: number };
export type OddsWindow = { from: number; through: number; bucketMs: number };

export type HistoryTiming = Pick<BinaryDetail, 'observedEnd' | 'deadline' | 'closed' | 'resolved'>;

// Only use the detail's vetted cutoff, after the fixture reader has removed
// kickoff-equivalent deadlines. Losing access is not evidence of market closure.
export function historicalEnd(timing?: HistoryTiming) {
  if (!timing || (!timing.closed && !timing.resolved)) return undefined;
  return timing.observedEnd ?? timing.deadline ?? undefined;
}

export function oddsWindow(range: OddsRange, now: number, round?: RoundBounds, settledAt?: number | null): OddsWindow {
  if (round) return {
    from: round.start, through: Math.min(now, round.end - 1),
    bucketMs: round.end - round.start <= 14_400_000 ? 60_000 : 300_000,
  };
  const [seconds, bucket] = ranges[range];
  const through = Math.min(now, settledAt ?? now);
  return { from: through - seconds * 1000, through, bucketMs: bucket * 1000 };
}

export function probability(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

export function oddsSamples(raw: readonly MarketPoint[], window: OddsWindow) {
  return normalizeMarketPoints(raw.filter(p => p.timeMs >= window.from && p.timeMs <= window.through &&
    probability(p.value))).points;
}

// A stream tick is a real midpoint at the venue timestamp. Keep one observation
// per interval in the rolling tail, and never let a delayed tick rewrite history.
export function appendObservation(history: MarketPoint[], tick: MarketPoint, window: OddsWindow) {
  const last = history.at(-1);
  if (!probability(tick.value) || !(tick.timeMs >= window.from && tick.timeMs <= window.through)
    || (last && tick.timeMs <= last.timeMs)) return history;
  const bucket = (point: MarketPoint) => Math.floor(point.timeMs / window.bucketMs);
  const retain = last && bucket(last) === bucket(tick) ? history.slice(0, -1) : history;
  return [...retain.filter(p => p.timeMs >= window.from), tick];
}

export function hasGaps(points: MarketPoint[], bucketMs: number) {
  return points.some((p, i) => i > 0 && p.timeMs - points[i - 1].timeMs > bucketMs * 1.5);
}

export function partial(points: MarketPoint[], window: OddsWindow) {
  return !points.length || points[0].timeMs - window.from > window.bucketMs
    || window.through - points.at(-1)!.timeMs > window.bucketMs || hasGaps(points, window.bucketMs);
}

export function percent(value: number) {
  return probability(value) ? Number((value * 100).toFixed(2)) + '%' : '';
}

export function change(value: number, first: number) {
  const diff = Number(((value - first) * 100).toFixed(2));
  return (diff > 0 ? '+' : '') + diff + ' pp';
}

export function stamp(timeMs: number) {
  return new Date(timeMs).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
}
