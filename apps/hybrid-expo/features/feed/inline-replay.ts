import { coinIdentity, SOL_MINT, type TimelineAsset } from '@myboon/shared/latest-updates';
import type { MarketHistory, ReplayActivity } from '@myboon/shared/market-data';

const HOUR = 3600000;
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export type Window = 'at' | 'since';
export type Playback = { index: number; playing: boolean };
export type ReplayLine = { asset: TimelineAsset; history: MarketHistory; activity?: ReplayActivity | null };
export const timeMs = (value: string) => Date.parse(value);

export function playback(state: Playback, command: number | 'toggle' | 'tick' | 'pause', last: number, reduced = false): Playback {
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
  if (!identity || identity.symbol !== asset.symbol || identity.instrumentId !== asset.instrumentId
    || identity.mint !== (asset.mint ?? null) || !chart || chart.currency !== 'USD' || chart.interval !== '1h') return false;
  const start = timeMs(chart.from), end = timeMs(chart.to);
  return start % HOUR === 0 && end % HOUR === 0 && end > start && end - start <= 168 * HOUR && end <= timeMs(publication);
}

export function validateHistory(asset: TimelineAsset, publication: string, view: Window, data: MarketHistory, now = Date.now()) {
  if (!validIntent(asset, publication) || !data || data.coverage !== 'complete' || data.currency !== 'USD'
    || data.interval !== '1h' || data.instrument !== asset.instrumentId || !Array.isArray(data.points)
    || !data.attribution?.trim()) return null;
  if (asset.mint === SOL_MINT && (data.baseAddress !== SOL_MINT || data.quoteAddress !== USDC)) return null;
  const from = timeMs(data.from), to = timeMs(data.to), published = timeMs(publication), asOf = timeMs(data.asOf);
  if (!(to <= asOf && asOf <= now && to > from) || from % HOUR || to % HOUR || data.points.length !== (to - from) / HOUR) return null;
  if (!data.points.every((point, i) => point && timeMs(point.time) === from + (i + 1) * HOUR &&
    Number.isFinite(point.close) && point.close > 0)) return null;
  if (view === 'at') {
    if (from !== timeMs(asset.chart!.from) || to !== timeMs(asset.chart!.to) || data.points.length < 2) return null;
    return data;
  }
  const base = data.baseline;
  if (!base || !Number.isFinite(base.close) || base.close <= 0 || timeMs(base.time) !== from ||
    !(from <= published && published - from < HOUR && to > published && now - to < 2 * HOUR)) return null;
  return { ...data, points: [{ ...base, volume: null }, ...data.points] };
}

export function comparable(lines: ReplayLine[]) {
  let longest: ReplayLine[] = [];
  for (const { history } of lines) {
    const group = lines.filter(({ history: other }) =>
      other.currency === history.currency && timeMs(other.from) === timeMs(history.from) &&
      timeMs(other.to) === timeMs(history.to) && other.points.length === history.points.length &&
      other.points.every((point, i) => timeMs(point.time) === timeMs(history.points[i]!.time)));
    if (group.length > longest.length) longest = group;
  }
  return longest.length > 1 ? longest : [];
}

export function activityThrough({ history, activity }: ReplayLine, index: number) {
  const unknown = { volume: null, trades: null, buy: null, sell: null };
  if (!Array.isArray(activity?.buckets)) return unknown;
  const scope = activity as ReplayActivity & Partial<MarketHistory>;
  if (scope.instrument !== history.instrument || scope.currency !== history.currency ||
      scope.interval !== history.interval || scope.from !== history.from || scope.to !== history.to) return unknown;
  const points = history.points.slice(timeMs(history.points[0]!.time) === timeMs(history.from) ? 1 : 0, index + 1);
  if (!points.length || !points.every((point, i) => timeMs(point.time) === timeMs(activity.buckets[i]?.time ?? ''))) return unknown;
  function sum(key: 'volumeUsd' | 'tradeCount' | 'buyVolumeUsd' | 'sellVolumeUsd') {
    let total = 0;
    for (let i = 0; i < points.length; i++) {
      const n = activity!.buckets[i]![key];
      if (n === null || n < 0 || !Number.isFinite(n) || (key === 'tradeCount' && !Number.isInteger(n))) return null;
      total += n;
    }
    return total;
  }
  const buy = sum('buyVolumeUsd'), sell = sum('sellVolumeUsd');
  const classified = buy !== null && sell !== null ? buy + sell : 0;
  return { volume: sum('volumeUsd'), trades: sum('tradeCount'),
    buy: classified ? 100 * buy! / classified : null, sell: classified ? 100 * sell! / classified : null };
}
