import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { fetchCalendar } from './calendar.api';
import { weekRange } from './calendar-agenda';
import { verified, verifiedBoundary } from './calendar-month';
import type { CalendarEvent, CalendarResult } from './calendar.types';
import { reconcileReminders } from './components/feed-notifications';
import { eventLocalDate, eventsByDay, shiftDate } from './feed-calendar';

const refreshInterval = 5 * 60_000;

type Page = { data?: CalendarResult; failed?: boolean; pending?: boolean };
type Pages = Record<string, Page>;

function describe(range: ReturnType<typeof weekRange>, pages: Pages) {
  const sources = range.ranges.map(({ from, to }) => ({ from, to, ...pages[from] }));
  const main = sources.filter(item => item.from !== item.to);
  const usable = main.some(item => item.data);
  const loading = sources.some(page => page.pending);
  const unavailable = !usable && !main.some(page => page.pending);
  const records = new Map<string, CalendarEvent>();
  // Read order is independent of request completion order. Full months win.
  for (const { data } of sources) {
    for (const event of data?.events ?? []) {
      if (!records.has(event.id)) records.set(event.id, event);
    }
  }
  const events = [...records.values()].filter(event => {
    const day = eventLocalDate(event);
    return day >= range.from && day <= range.to;
  });
  const byDay = eventsByDay(events);
  const pageFor = (utcDay: string) => sources.find(page => utcDay >= page.from && utcDay <= page.to);
  const covered = (utcDay: string) => {
    const page = pageFor(utcDay);
    return !!page?.data && !page.failed && verified(page.data);
  };
  const confirmed = (day: string) => covered(day) && covered(shiftDate(day, -1)) && covered(shiftDate(day, 1));
  const stale = sources.some(page => page.data && (page.failed || page.data.stale || page.data.status === 'stale'));
  const incomplete = sources.some(page => page.failed || (page.data && !verified(page.data)));
  const warning = stale ? 'Showing the last available schedule.' : incomplete ? 'Some events may be missing.' : '';
  const generated = main.map(page => Date.parse(page.data?.generatedAt ?? '')).filter(Number.isFinite);
  return {
    usable, unavailable, loading, warning, confirmed, byDay, pageFor,
    occurrence: (id: string) => records.get(id),
    events: Object.keys(byDay).sort().flatMap(day => byDay[day]!),
    generated: generated.length ? Math.min(...generated) : undefined,
    from: range.from, to: range.to,
  };
}

/** Keep usable months visible as each independent read (including UTC edges) settles. */
export function useCalendarWeek(start: string, active: boolean) {
  const month = start.slice(0, 7);
  const endMonth = shiftDate(start, 6).slice(0, 7);
  const range = useMemo(() => weekRange(start), [start]);
  const key = month + endMonth;
  const [snapshot, setSnapshot] = useState<{ key: string; pages: Pages }>({ key: '', pages: {} });
  const request = useRef<AbortController | null>(null);
  const settled = useRef<{ key: string; at: number } | null>(null);
  const load = useCallback(() => {
    if (!active) return;
    request.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    settled.current = null;
    setSnapshot(previous => ({ key, pages: Object.fromEntries(range.ranges.map(({ from }) =>
      [from, { ...(previous.key === key ? previous.pages[from] : {}), pending: true }])) }));
    const tasks = range.ranges.map(async ({ from, to }) => {
      const result = await fetchCalendar(from, to, signal).catch(() => null);
      if (signal.aborted) return;
      const valid = result && (from === to ? verifiedBoundary(result, from) : result.status !== 'unavailable');
      if (valid && from !== to && verified(result)) reconcileReminders(result);
      setSnapshot(previous => {
        if (previous.key !== key) return previous;
        const page = valid ? { data: result } : { data: previous.pages[from]?.data, failed: true };
        return { key, pages: { ...previous.pages, [from]: page } };
      });
    });
    void Promise.all(tasks).then(() => { if (!signal.aborted) settled.current = { key, at: Date.now() }; });
  }, [active, key, range]);

  useLayoutEffect(() => {
    const cached = settled.current;
    if (active && (!cached || cached.key !== key || Date.now() - cached.at >= refreshInterval)) load();
    return () => request.current?.abort();
  }, [active, key, load]);
  useFocusedAppStateInterval(load, refreshInterval, { enabled: active });
  const data = useMemo(() => describe(range, snapshot.key === key ? snapshot.pages : {}), [range, key, snapshot]);
  return { ...data, load };
}
