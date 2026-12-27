import type { Match } from './model';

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
