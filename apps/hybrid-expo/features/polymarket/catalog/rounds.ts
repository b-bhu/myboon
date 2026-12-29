import type { Match } from './model';
import { fastAssets, fastIntervals, fastSeriesSlugs } from './config';
import type { RoundLink } from '../inspection';

export type FastAsset = keyof typeof fastAssets;
export type FastInterval = keyof typeof fastIntervals;
export const fastPairs = (Object.keys(fastAssets) as FastAsset[]).flatMap(asset =>
  (Object.keys(fastIntervals) as FastInterval[]).map(interval => ({
    asset, interval, slug: fastSeriesSlugs[asset][interval],
    recurrence: interval === '1h' ? 'hourly' : interval === '1d' ? 'daily' : interval,
  })));
export type FastSeries = typeof fastPairs[number] & { id: number };
export type RoundWindow = {
  id: string; start: number; end: number; link: RoundLink;
  scheduled: boolean; active: boolean; result?: string;
};

export function roundState(row: RoundWindow, now: number) {
  if (now >= row.end) return row.result ? row.result + ' won' : 'Awaiting result';
  if (!row.scheduled) return 'Unavailable';
  if (now < row.start) return 'Upcoming';
  return row.active ? 'Live' : 'Unavailable';
}

export function roundClock(row: RoundWindow, now: number) {
  const state = roundState(row, now);
  if (state !== 'Live' && state !== 'Upcoming') return state;
  const seconds = Math.ceil(((state === 'Live' ? row.end : row.start) - now) / 1000);
  const time = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .slice(seconds >= 3600 ? 0 : 1).map(value => String(value).padStart(2, '0')).join(':');
  return state === 'Live' ? time + ' left' : 'Starts in ' + time;
}

export function isFastRound(event: Match) {
  return Boolean(
    event.slug?.includes('-updown-') ||
    event.series?.some(series => series.slug?.includes('-up-or-down-')),
  );
}

/** startDate is creation time. Only startTime and endDate bound the price window. */
export function isCurrentRound(event: Match, now = new Date()) {
  const start = Date.parse(event.schedule.startTime ?? '');
  const end = Date.parse(event.schedule.endDate ?? '');
  return event.state.active === true && event.state.closed === false && !event.state.archived
    && start <= now.getTime() && now.getTime() < end;
}
