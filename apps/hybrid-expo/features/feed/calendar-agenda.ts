import type { CalendarEvent } from './calendar.types';
import { calendarDateLabel, calendarHistoryRequest, eventCardSummary, eventLocalDate, eventLocalTime, monthRange, shiftDate } from './feed-calendar';

export type Release = Extract<CalendarEvent, { type: 'economic' }>;
export const shortDate = (day: string) => calendarDateLabel(day, { day: 'numeric', month: 'short' });
export const weekday = (day: string) => calendarDateLabel(day, { weekday: 'short' });

const aliases: Record<string, string> = {
  'us-cpi': 'US CPI inflation', 'us-jobs-report-nfp': 'US nonfarm payrolls',
  'us-gdp': 'US GDP growth', 'fomc-rate-decision': 'Fed rate decision',
  'us-ppi': 'US producer prices', 'us-retail-sales': 'US retail sales',
};

export function agendaTitle(event: CalendarEvent) {
  if (event.type === 'earnings') return event.symbol;
  return aliases[event.entitySlug ?? ''] ?? [event.country, event.title].filter(Boolean).join(' ');
}

export function startTime(event: CalendarEvent) {
  return event.timePrecision === 'time' && event.startsAt ? Date.parse(event.startsAt) : NaN;
}

export function timeLabel(event: CalendarEvent) {
  return Number.isFinite(startTime(event)) ? eventLocalTime(event) : 'Time unconfirmed';
}

export function agendaFigures(event: CalendarEvent) {
  return eventCardSummary(event).figures.map(({ label, value }) =>
    ({ label: label === 'Consensus' ? 'Forecast' : label, value }));
}

export function weekRange(start: string) {
  const first = monthRange(start);
  const last = monthRange(shiftDate(start, 6));
  const leading = shiftDate(first.from, -1);
  const trailing = shiftDate(last.to, 1);
  // A full month is authoritative for both inner edges. Only fetch the two
  // outside UTC dates separately, so a busy split week still has bounded reads.
  const months = first.from === last.from ? [first] : [first, last];
  const ranges = [...months, { from: leading, to: leading }, { from: trailing, to: trailing }];
  return { ranges, from: first.from, to: last.to };
}

export function searchCalendar(events: CalendarEvent[], query: string, now: number) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return events.filter(event => {
    if (!terms.length) return startTime(event) > now && calendarHistoryRequest(event);
    const date = eventLocalDate(event);
    const haystack = [agendaTitle(event), event.title, event.entitySlug, date, shortDate(date),
      calendarDateLabel(date, { weekday: 'long', month: 'long', day: 'numeric' }),
      event.type === 'economic' ? event.country : event.symbol].join(' ').toLowerCase();
    return terms.every(term => haystack.includes(term));
  });
}

/** An unconfirmed time or country cannot establish that two releases coincide. */
export function releaseGroups(events: CalendarEvent[]) {
  const groups = new Map<string, Release[]>();
  for (const event of events) {
    if (event.type !== 'economic') continue;
    const instant = startTime(event);
    const id = Number.isFinite(instant) && event.country
      ? JSON.stringify([eventLocalDate(event), instant, event.country]) : event.id;
    const group = groups.get(id);
    if (group) group.push(event);
    else groups.set(id, [event]);
  }
  return [...groups.values()];
}
