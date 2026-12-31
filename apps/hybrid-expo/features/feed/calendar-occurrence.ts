import type { CalendarEvent, CalendarResult } from './calendar.types';
import { occurrenceKey } from './event-reminders';

/** Captured before leaving Calendar for a Story. Restored on back. */
export interface CalendarReturnContext {
  selectedDay: string
  timeZone: string
  filters: Record<string, never>
  agenda?: {
    start: string
    expanded: string[]
    query: string | null
    searchY: number
    occurrenceDay: string
    seriesId?: string | null
    history: Record<string, boolean>
  }
  occurrenceKey: string
  occurrenceId: string
  sourceEventId: string
  scheduledAt: string | null
  scrollY: number
}

let pendingReturn: CalendarReturnContext | null = null;

/** Stable across reschedules. Reminder identity stays in event-reminders.ts. */
export function calendarOccurrenceKey(event: CalendarEvent): string {
  return JSON.stringify([event.type, event.type === 'economic' ? event.country : event.symbol, event.entitySlug ?? '']);
}

export function calendarScheduledAt(event: CalendarEvent): string | null {
  return event.startsAt ?? event.date;
}

export function restoredCalendarDay(saved: CalendarReturnContext | null, fallback: string): string {
  if (saved && /^\d{4}-\d\d-\d\d$/.test(saved.selectedDay)) return saved.selectedDay;
  return fallback;
}

export function saveCalendarReturn(context: CalendarReturnContext): void {
  pendingReturn = context;
}

export function peekCalendarReturn(): CalendarReturnContext | null {
  return pendingReturn;
}

export function takeCalendarReturn(): CalendarReturnContext | null {
  const current = pendingReturn;
  pendingReturn = null;
  return current;
}

export function restoreCalendarOccurrence(
  events: CalendarEvent[],
  context: CalendarReturnContext,
): CalendarEvent | null {
  const matches = events.filter(event => calendarOccurrenceKey(event) === context.occurrenceKey);
  if (matches.length === 1) return matches[0]!;
  const timed = matches.filter(event => calendarScheduledAt(event) === context.scheduledAt);
  return timed.length === 1 ? timed[0]! : null;
}

// An unavailable source cannot confirm a withdrawal. Keep the last known
// event until the response actually covers its UTC day and source.
export function refreshedOccurrence(current: CalendarEvent, result: CalendarResult): CalendarEvent | null {
  if (result.stale || result.status === 'unavailable' || result.status === 'stale' ||
      current.date < result.range.from || current.date > result.range.to) return current;
  const source = result.sources.find(row => row.type === current.type);
  if (!source || source.status !== 'ready') return current;
  const exact = result.events.find(event => event.id === current.id);
  if (exact) return exact;
  if (source.invalidEvents || result.partial || result.status !== 'ready') return current;
  const key = occurrenceKey(current);
  const corrections = result.events.filter(event => event.date === current.date && occurrenceKey(event) === key);
  return corrections.length === 1 ? corrections[0]! : null;
}
