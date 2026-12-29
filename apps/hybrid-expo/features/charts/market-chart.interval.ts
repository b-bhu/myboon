import type { IntervalIntent, MarketInterval, MarketSeries } from './market-chart.types';
import { normalizeMarketCandles, normalizeMarketPoints } from './market-chart.normalization';

export function validIntervals(input: readonly MarketInterval[] = []) {
  const ids = new Set<string>();
  return input.filter(({ id, label, durationMs }) => {
    if (typeof id !== 'string' || !id.trim() || ids.has(id) || typeof label !== 'string' || !label.trim() || !Number.isFinite(durationMs) || durationMs <= 0) return false;
    ids.add(id);
    return true;
  });
}

/** Compare the requested duration before clamping the local zoom. */
export function pinchTarget(intervals: readonly MarketInterval[], eligible: readonly string[] | undefined,
  activeId: string, ceilingId: string, duration: number, opening = 34) {
  if (!eligible || !Number.isFinite(duration) || duration <= 0) return;
  const limit = intervals.find(i => i.id === ceilingId);
  if (!limit) return;
  const options = intervals.filter(i => (i.id === activeId || eligible.includes(i.id)) && i.durationMs <= limit.durationMs)
    .sort((a, b) => a.durationMs - b.durationMs);
  let index = options.findIndex(i => i.id === activeId);
  if (index < 0) return;
  while (index > 0 && duration <= options[index - 1].durationMs * opening * 0.85) index--;
  while (index + 1 < options.length && duration > options[index].durationMs * opening) index++;
  if (options[index].id !== activeId) return options[index];
}

/** A pending destination can still have a different requested viewport. */
export function equivalentInterval(pending: IntervalIntent | null | undefined, next: Omit<IntervalIntent, 'requestId'>) {
  return !!pending && pending.marketKey === next.marketKey && pending.seriesKey === next.seriesKey &&
    pending.targetId === next.targetId && pending.reason === next.reason &&
    pending.visibleDurationMs === next.visibleDurationMs && pending.focalTimeMs === next.focalTimeMs &&
    pending.relativeX === next.relativeX && pending.atLiveEdge === next.atLiveEdge;
}

export interface MarketSnapshot {
  readonly marketKey: string;
  readonly intervalId: string;
  readonly seriesKey: string;
  readonly series: MarketSeries;
}
export interface IntervalReply extends MarketSnapshot {
  readonly requestId: string;
}

/** Host boundary. A stale reply cannot end a different pending request. */
export function resolveInterval(source: MarketSnapshot, pending: IntervalIntent | undefined, reply: IntervalReply, expectedSeriesKey: string) {
  if (!pending || pending.targetId === source.intervalId || !source.marketKey.trim() || !source.seriesKey.trim() || !pending.requestId.trim() ||
    reply.seriesKey !== expectedSeriesKey || source.marketKey !== pending.marketKey || source.seriesKey !== pending.seriesKey ||
    reply.requestId !== pending.requestId || reply.marketKey !== source.marketKey ||
    reply.intervalId !== pending.targetId || reply.seriesKey === source.seriesKey ||
    !reply.seriesKey.trim() || source.series.kind !== reply.series.kind) return 'stale';
  const series: MarketSeries = reply.series.kind === 'points'
    ? { kind: 'points', data: normalizeMarketPoints(reply.series.data).points }
    : { kind: 'candles', data: normalizeMarketCandles(reply.series.data).candles };
  if (!series.data.length || !Number.isFinite(pending.focalTimeMs) ||
    series.data[0].timeMs > pending.focalTimeMs || series.data[series.data.length - 1].timeMs < pending.focalTimeMs) {
    return 'unavailable';
  }
  return { ...reply, series, transition: pending };
}

export interface HistoryPage {
  readonly seriesKey: string;
  readonly cursor: number;
  readonly requestId: number;
}
export interface HistoryState {
  readonly pending?: HistoryPage;
  readonly failed?: HistoryPage;
  readonly exhausted?: boolean;
}

export function requestPage(state: HistoryState, page: HistoryPage, retry = false): HistoryState {
  if (state.pending || state.exhausted) return state;
  if (state.failed && (!retry || state.failed.seriesKey !== page.seriesKey ||
    state.failed.cursor !== page.cursor || state.failed.requestId === page.requestId)) return state;
  return { pending: page };
}

export function finishPage(state: HistoryState, page: HistoryPage, outcome: 'success' | 'error' | 'empty'): HistoryState {
  const current = state.pending;
  if (!current || current.requestId !== page.requestId || current.cursor !== page.cursor ||
    current.seriesKey !== page.seriesKey) return state;
  if (outcome === 'error') return { failed: current };
  return { exhausted: outcome === 'empty' };
}
