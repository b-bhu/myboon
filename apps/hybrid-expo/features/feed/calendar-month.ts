import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CalendarEvent, CalendarResult } from './calendar.types';
import {
  calendarOccurrenceKey, calendarScheduledAt, peekCalendarReturn, refreshedOccurrence,
  restoreCalendarOccurrence, restoredCalendarDay, saveCalendarReturn, takeCalendarReturn,
} from './calendar-occurrence';
import { eventLocalDate, eventsByDay, monthRange, shiftDate } from './feed-calendar';

export interface CalendarMonthOptions {
  monthDate: string;
  initialDay: string;
  eventId?: string;
  focused: boolean;
  foreground: boolean;
  read: (from: string, to: string, signal: AbortSignal) => Promise<CalendarResult>;
  reconcile: (data: CalendarResult) => void;
  onOpen: (event: CalendarEvent, selectedDay?: string) => void;
  scrollTo: (y: number) => void;
  onSelectDay?: (day: string) => void;
  sheetEvent?: CalendarEvent | null;
  onClose?: () => void;
  onRefresh?: (data: CalendarResult) => void;
  onCapture?: () => void;
}

type Warning = '' | 'Some events may be missing.' | 'Showing the last available schedule.';

export interface CalendarView {
  selectedDay: string;
  selectDay: (day: string) => void;
  dayEvents: CalendarEvent[];
  warning: Warning;
  unavailable: boolean;
  empty: boolean;
  retryable: boolean;
  sheetEvent: CalendarEvent | null;
  openEvent: (event: CalendarEvent) => void;
  close: () => void;
  captureStoryReturn: (scrollY: number) => void;
}

function verified(result: CalendarResult) {
  return result.status === 'ready' && result.stale === false && result.partial === false &&
    ['economic', 'earnings'].every(type => result.sources.some(source =>
      source.type === type && source.status === 'ready' && source.invalidEvents === 0));
}

function validBoundaryEvents(result: CalendarResult, day: string) {
  return Array.isArray(result.events) && result.events.every(event =>
    event !== null && typeof event === 'object' &&
    typeof event.id === 'string' && event.id.trim() !== '' &&
    typeof event.title === 'string' && event.title.trim() !== '' &&
    event.date === day && (event.type === 'economic' || event.type === 'earnings') &&
    (event.startsAt == null || (typeof event.startsAt === 'string' &&
      Number.isFinite(Date.parse(event.startsAt)) && new Date(event.startsAt).toISOString().slice(0, 10) === day)) &&
    (event.timePrecision !== 'time' || event.startsAt != null));
}

function mergeMonth(month: CalendarResult, left: CalendarResult | null, right: CalendarResult | null): CalendarResult {
  const records = new Map<string, CalendarEvent>();
  for (const result of [month, left, right]) {
    if (!result) continue;
    for (const event of result.events) {
      if (!records.has(event.id)) records.set(event.id, event);
    }
  }
  return {
    ...month,
    range: {
      ...month.range,
      from: left?.range.from ?? month.range.from,
      to: right?.range.to ?? month.range.to,
    },
    events: Array.from(records.values()),
  };
}

function warningFor(data: CalendarResult | null, error: string | null, day: string, from: string, to: string): Warning {
  if (error || data?.stale || data?.status === 'stale') return 'Showing the last available schedule.';
  if (!data) return '';
  if (!verified(data) || day < from || day > to ||
    (day === from && data.range.from >= from) || (day === to && data.range.to <= to)) {
    return 'Some events may be missing.';
  }
  return '';
}

/** A keyed Calendar month owns one generation of three parallel reads. */
export function useCalendarMonth(
  fetchMain: (signal: AbortSignal) => Promise<CalendarResult>,
  active: boolean,
  options?: CalendarMonthOptions,
) {
  const enabled = !!options && active && options.foreground;
  const monthDate = options?.monthDate;
  const [data, setData] = useState<CalendarResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const latest = useRef(options);
  const [localDay, setLocalDay] = useState(() => options
    ? restoredCalendarDay(peekCalendarReturn(), options.initialDay) : '');
  const [localSheet, setLocalSheet] = useState<CalendarEvent | null>(null);
  const [lastEventId, setLastEventId] = useState(options?.eventId);
  const [pending, setPending] = useState(options?.eventId);
  // Only a changed input can rearm a consumed or manually cancelled link.
  if (lastEventId !== options?.eventId) {
    setLastEventId(options?.eventId);
    setPending(options?.eventId);
  }
  const awaitingReturn = useRef(!!options && !!peekCalendarReturn());
  const departing = useRef(false);
  const selectedDay = options?.onSelectDay ? options.initialDay : localDay;
  const sheetEvent = options?.sheetEvent === undefined ? localSheet : options.sheetEvent;
  const range = monthDate ? monthRange(monthDate) : null;
  const from = range?.from ?? '';
  const to = range?.to ?? '';

  useLayoutEffect(() => {
    latest.current = options;
    if (options && (!options.focused || !active)) {
      departing.current = false;
      awaitingReturn.current = !!peekCalendarReturn();
    }
  });

  const load = useCallback(async (silent = false) => {
    const current = latest.current;
    if (!enabled || !current || !from || !to) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setLoading(!silent);
    let main: CalendarResult | null = null;
    let left: CalendarResult | null = null;
    let right: CalendarResult | null = null;
    const publish = () => {
      if (signal.aborted || request.current !== controller || !main) return;
      const next = mergeMonth(main, left, right);
      setData(next);
      setError(null);
      setLoading(false);
      if (verified(next)) latest.current?.reconcile?.(next);
    };
    const edge = async (day: string, side: 'left' | 'right') => {
      try {
        const result = await current.read(day, day, signal);
        if (signal.aborted || !verified(result) || result.range.from !== day ||
          result.range.to !== day || result.range.timeZone !== 'UTC' || !validBoundaryEvents(result, day)) return;
        if (side === 'left') left = result;
        else right = result;
        publish();
      } catch {
        // An unconfirmed UTC day cannot establish absence or fail the month.
      }
    };
    try {
      const month = fetchMain(signal);
      void edge(shiftDate(from, -1), 'left');
      void edge(shiftDate(to, 1), 'right');
      const result = await month;
      if (signal.aborted) return;
      if (result.status === 'unavailable') throw new Error('Calendar unavailable');
      main = result;
      publish();
    } catch (cause) {
      if (signal.aborted) return;
      controller.abort();
      setLoading(false);
      setError(cause instanceof Error ? cause.message : 'Calendar unavailable');
    }
  }, [enabled, fetchMain, from, to]);

  useLayoutEffect(() => {
    if (!monthDate) return;
    if (enabled) void load();
    else setLoading(false);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [enabled, load, monthDate]);

  const cancelStoryReturn = useCallback(() => {
    if (!awaitingReturn.current || departing.current) return;
    awaitingReturn.current = false;
    takeCalendarReturn();
  }, []);
  const selectDay = useCallback((day: string) => {
    cancelStoryReturn();
    setPending(undefined);
    setLocalDay(day);
    latest.current?.onSelectDay?.(day);
  }, [cancelStoryReturn]);
  const openEvent = useCallback((event: CalendarEvent, day = eventLocalDate(event)) => {
    setPending(undefined);
    setLocalDay(day);
    setLocalSheet(event);
    latest.current?.onOpen(event, day);
  }, []);
  const close = useCallback(() => {
    setLocalSheet(null);
    latest.current?.onClose?.();
  }, []);
  const captureStoryReturn = useCallback((scrollY: number) => {
    if (!sheetEvent) return;
    departing.current = true;
    awaitingReturn.current = true;
    if (latest.current?.onCapture) {
      latest.current.onCapture();
      return;
    }
    saveCalendarReturn({
      selectedDay,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      filters: {},
      occurrenceKey: calendarOccurrenceKey(sheetEvent),
      occurrenceId: sheetEvent.id,
      sourceEventId: sheetEvent.id,
      scheduledAt: calendarScheduledAt(sheetEvent),
      scrollY,
    });
  }, [selectedDay, sheetEvent]);

  const warning = warningFor(data, error, selectedDay, from, to);
  const linked = pending ? data?.events.find(event => event.id === pending) : undefined;
  const focused = options?.focused;
  useEffect(() => {
    if (!enabled || !focused || !data || departing.current) return;
    if (awaitingReturn.current) {
      const saved = peekCalendarReturn();
      if (saved) {
        const exact = data.events.find(event =>
          calendarOccurrenceKey(event) === saved.occurrenceKey &&
          calendarScheduledAt(event) === saved.scheduledAt);
        // A recurrence fallback cannot displace an exact match still pending on an edge.
        if (!exact && warningFor(data, error, saved.selectedDay, from, to)) return;
        const match = exact ?? restoreCalendarOccurrence(data.events, saved);
        awaitingReturn.current = false;
        takeCalendarReturn();
        if (match) openEvent(match, saved.selectedDay);
        else selectDay(saved.selectedDay);
        latest.current?.scrollTo(saved.scrollY);
        return;
      }
      awaitingReturn.current = false;
    }
    if (linked) {
      openEvent(linked);
      return;
    }
    if (!sheetEvent) return;
    const next = refreshedOccurrence(sheetEvent, data);
    if (next === sheetEvent) return;
    if (!next && (warningFor(data, error, eventLocalDate(sheetEvent), from, to) ||
      sheetEvent.date < data.range.from || sheetEvent.date > data.range.to)) return;
    if (latest.current?.onRefresh) latest.current.onRefresh(data);
    else if (next) openEvent(next);
    else close();
  }, [enabled, focused, data, error, linked, sheetEvent, from, to, openEvent, selectDay, close]);

  const dayEvents = data ? eventsByDay(data.events)[selectedDay] ?? [] : [];
  const definitive = enabled && !!data && !warning;
  const calendar: CalendarView | undefined = options ? {
    selectedDay, selectDay, dayEvents, warning,
    unavailable: definitive && !!pending && !linked,
    empty: definitive && dayEvents.length === 0,
    retryable: !!error || !!warning,
    sheetEvent,
    openEvent: (event) => {
      cancelStoryReturn();
      openEvent(event);
    },
    close, captureStoryReturn,
  } : undefined;
  return { data, loading, error, load, calendar };
}
