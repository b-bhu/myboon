import { useEffect, useState } from 'react';
import type { CalendarHistoryResponse } from '@myboon/shared/calendar';
import type { CalendarEvent } from './calendar.types';
import { fetchCalendarHistory } from './calendar.api';
import { calendarHistoryRequest } from './feed-calendar';

export function useCalendarHistory(event: CalendarEvent | null) {
  return useHistoryState(event).history;
}

export function useHistoryState(event: CalendarEvent | null) {
  const request = calendarHistoryRequest(event);
  const entity = request?.entity, before = request?.before, series = event?.seriesId;
  const key = JSON.stringify([entity, before, series]);
  const [result, setResult] = useState<{ key: string; data: CalendarHistoryResponse | null; failed: boolean } | null>(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!entity || !before) return;
    const controller = new AbortController();
    setResult(null);
    void fetchCalendarHistory(entity, before, controller.signal, series).then(data => {
      if (!controller.signal.aborted) setResult({ key, data, failed: false });
    }, () => {
      if (!controller.signal.aborted) setResult({ key, data: null, failed: true });
    });
    return () => controller.abort();
  }, [entity, before, series, attempt, key]);
  const current = result?.key === key ? result : null;
  return { history: current?.data ?? null, supported: !!request, failed: current?.failed, retry: () => retry(n => n + 1) };
}
