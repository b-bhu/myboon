import type { CalendarEvent, CalendarResult } from './calendar.types';
import { occurrenceKey } from './event-reminders';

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
