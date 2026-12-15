import { coinIdentity, matchesUpdateInstrument, SOL_MINT, SOL_POOL_INSTRUMENT, type TimelineAsset } from '@myboon/shared/latest-updates';
import type { MarketHistory, ReplayActivity } from '@myboon/shared/market-data';

const HOUR = 3600000;
// The API stamps the response with its clock. Allow minor device drift only
// for that metadata. Publication and candle times must already have passed.
const MAX_AS_OF_SKEW_MS = 10_000;
function validObservation(to: number, asOf: number, now: number) {
  return to <= now && to <= asOf && asOf <= now + MAX_AS_OF_SKEW_MS;
}
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export type Window = 'at' | 'since';
// One of the 744 hourly observations is the pre-publication reference close.
export const MAX_AFTER_HOURS = 743;

export function replayUnavailable(view: Window, publishedAt: string, now: number) {
  if (view === 'at') return 'No complete price history for this window.';
  const published = timeMs(publishedAt);
  const hours = Math.floor(now / HOUR) - Math.floor(published / HOUR);
  if (published <= now && hours === 0) return 'Waiting for the first hourly price after this update.';
  if (hours > MAX_AFTER_HOURS) return 'This update is outside the hourly Replay window.';
  return 'Price history is incomplete for this period.';
}

export type Playback = { index: number; playing: boolean };
export type ReplayLine = { asset: TimelineAsset; history: MarketHistory; activity?: ReplayActivity | null };
// Require a timezone; local-time parsing can silently move a close onto the wrong grid.
export const timeMs = (value: string) => typeof value === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;

export function playback(state: Playback, command: number | 'toggle' | 'tick' | 'pause', last: number, reduced = false): Playback {
  if (last <= 0) return { index: 0, playing: false };
  if (typeof command === 'number') return { index: Math.max(0, Math.min(last, Math.round(command))), playing: false };
  if (command === 'pause') return { ...state, playing: false };
  if (command === 'toggle') {
    if (state.playing) return { ...state, playing: false };
    if (state.index === last) return { index: 0, playing: !reduced };
    if (!reduced) return { ...state, playing: true };
  } else if (!state.playing) return state;
  const index = Math.min(last, state.index + 1);
  return { index, playing: !reduced && index < last };
}

export function validIntent(asset: TimelineAsset, publication: string) {
  const identity = coinIdentity(asset.assetKey);
  const chart = asset.chart;
  if (!identity || identity.symbol !== asset.symbol || !matchesUpdateInstrument(asset.assetKey, asset.instrumentId)
    || identity.mint !== (asset.mint ?? null) || !chart || chart.currency !== 'USD' || chart.interval !== '1h') return false;
  const start = timeMs(chart.from), end = timeMs(chart.to);
  if (chart.kind === 'market') {
    return end - start === 24 * HOUR && end === Math.floor(timeMs(publication) / HOUR) * HOUR;
  }
  if (chart.kind !== undefined && chart.kind !== 'evidence') return false;
  return start % HOUR === 0 && end % HOUR === 0 && end > start && end - start <= 168 * HOUR && end <= timeMs(publication);
}

export function validateHistory(asset: TimelineAsset, publication: string, view: Window, data: MarketHistory, now = Date.now()) {
  if (!validIntent(asset, publication) || !data || data.coverage !== 'complete' || data.currency !== 'USD'
    || data.interval !== '1h' || data.instrument !== asset.instrumentId || !Array.isArray(data.points)
    || typeof data.attribution !== 'string' || !data.attribution.trim()) return null;
  if (asset.instrumentId === SOL_POOL_INSTRUMENT && (data.baseAddress !== SOL_MINT || data.quoteAddress !== USDC)) return null;
  if (asset.instrumentId?.startsWith('coin:') && (data.baseAddress != null || data.quoteAddress != null)) return null;
  const from = timeMs(data.from), to = timeMs(data.to), published = timeMs(publication), asOf = timeMs(data.asOf);
  if (!(published <= now && validObservation(to, asOf, now) && to > from) || from % HOUR || to % HOUR || data.points.length !== (to - from) / HOUR) return null;
  if (!data.points.every((point, i) => point && timeMs(point.time) === from + (i + 1) * HOUR &&
    Number.isFinite(point.close) && point.close > 0)) return null;
  if (view === 'at') {
    if (from !== timeMs(asset.chart!.from) || to !== timeMs(asset.chart!.to) || data.baseline != null) return null;
    if (!data.opening) return data;
    const { time, close } = data.opening;
    if (timeMs(time) !== from || !Number.isFinite(close) || close <= 0) return null;
    return { ...data, points: [{ time, close, volume: null }, ...data.points] };
  }
  if (data.opening != null) return null;
  const base = data.baseline;
  if (!base || !Number.isFinite(base.close) || base.close <= 0 || timeMs(base.time) !== from ||
    !(from <= published && published - from < HOUR && to > published && now - to < 2 * HOUR)) return null;
  return { ...data, points: [{ ...base, volume: null }, ...data.points] };
}

export function comparable(lines: ReplayLine[]) {
  let longest: ReplayLine[] = [];
  for (const { history } of lines) {
    if (history.points.length < 2) continue;
    const group = lines.filter(({ history: other }) =>
      other.interval === history.interval && other.currency === history.currency && timeMs(other.from) === timeMs(history.from) &&
      timeMs(other.to) === timeMs(history.to) && other.points.length === history.points.length &&
      other.points.every((point, i) => timeMs(point.time) === timeMs(history.points[i]!.time)));
    const distinct = group.filter((line, i) => group.findIndex(other => other.asset.assetKey === line.asset.assetKey) === i);
    if (distinct.length > longest.length) longest = distinct;
  }
  return longest.length > 1 ? longest : [];
}

export function validActivity(history: MarketHistory, activity: ReplayActivity, now = Date.now()) {
  const asOf = timeMs(activity.asOf);
  return Array.isArray(activity.buckets) && activity.instrument === history.instrument &&
    activity.currency === history.currency && activity.interval === history.interval &&
    timeMs(activity.from) === timeMs(history.from) && timeMs(activity.to) === timeMs(history.to) &&
    validObservation(timeMs(history.to), asOf, now) && typeof activity.attribution === 'string' &&
    !!activity.attribution.trim() && (activity.coverage === 'complete' || activity.coverage === 'partial');
}

export function activityThrough({ history, activity }: ReplayLine, index: number) {
  const unknown = { volume: null, trades: null, buy: null, sell: null };
  if (!activity || !validActivity(history, activity) || !Number.isInteger(index) || !history.points[index]) return unknown;
  // The price at the start of either window has no activity bucket.
  const offset = history.baseline || history.opening ? 1 : 0;
  if (index < offset) return unknown;
  const totals = { volumeUsd: 0, tradeCount: 0, buyVolumeUsd: 0, sellVolumeUsd: 0 };
  for (let i = offset; i <= index; i++) {
    const bucket = activity.buckets[i - offset];
    const time = timeMs(history.points[i]!.time);
    if (!bucket || timeMs(bucket.time) !== time || (bucket.endUtc !== undefined && timeMs(bucket.endUtc) !== time) ||
        bucket.coverage === 'unavailable') return unknown;
    for (const key of ['volumeUsd', 'tradeCount', 'buyVolumeUsd', 'sellVolumeUsd'] as const) {
      const n = bucket[key];
      if ((bucket.coverage === 'volume' && key !== 'volumeUsd') || n === null || n < 0 ||
          !Number.isFinite(n) || (key === 'tradeCount' && !Number.isSafeInteger(n))) totals[key] = NaN;
      else totals[key] += n;
    }
  }
  const { volumeUsd, tradeCount, buyVolumeUsd, sellVolumeUsd } = totals;
  const classified = buyVolumeUsd + sellVolumeUsd;
  const known = Number.isFinite(classified) && classified > 0;
  return { volume: Number.isFinite(volumeUsd) ? volumeUsd : null, trades: Number.isSafeInteger(tradeCount) ? tradeCount : null,
    buy: known ? buyVolumeUsd / classified * 100 : null, sell: known ? sellVolumeUsd / classified * 100 : null };
}
