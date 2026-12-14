import type { CalendarEvent, CalendarResult } from './calendar.types';

export type Reminder = {
  eventId: string; day: string; at: number; key: string; type: CalendarEvent['type'];
};

export interface Scheduler {
  permission: () => Promise<boolean>;
  schedule: (entry: Reminder) => Promise<void>;
  cancel: (id: string) => Promise<void>;
  list: () => Promise<Reminder[]>;
}

export class NotificationsDisabled extends Error {
  constructor() { super('Allow notifications in Android settings, then retry.'); }
}

// Backpack's ID includes the clock. Only a unique same-day match can
// recover the occurrence after a clock correction.
export function occurrenceKey(event: CalendarEvent): string {
  return JSON.stringify([event.date, event.type, event.type === 'economic' ? event.country : event.symbol, event.title]);
}

export function reminderFor(event: CalendarEvent, now = Date.now()): Reminder | null {
  if (event.timePrecision !== 'time' || !event.startsAt || !/T.*(?:Z|[+-]\d\d:\d\d)$/i.test(event.startsAt)) return null;
  const at = Date.parse(event.startsAt);
  if (!(at > now)) return null;
  return { eventId: event.id, day: event.date, at, key: occurrenceKey(event), type: event.type };
}

export function reminderQueue(scheduler: Scheduler) {
  let pending = Promise.resolve();
  function queue(task: () => Promise<void>) {
    const next = pending.then(task);
    pending = next.catch(() => {});
    return next;
  }
  return {
    remove: (entry: Reminder) => queue(() => scheduler.cancel(entry.eventId)),
    add: (event: CalendarEvent) => queue(async () => {
      const initial = reminderFor(event);
      if (!initial) throw new Error('This occurrence has no future scheduled time.');
      if ((await scheduler.list()).some(row => row.eventId === initial.eventId && row.at === initial.at)) return;
      if (!await scheduler.permission()) throw new NotificationsDisabled();
      const entry = reminderFor(event);
      if (!entry) throw new Error('This occurrence has passed.');
      await scheduler.schedule(entry);
    }),
    sync: (calendar: CalendarResult) => queue(async () => {
      if (calendar.stale || calendar.partial || calendar.status !== 'ready') return;
      const scheduled = new Map((await scheduler.list()).map(row => [row.eventId, row]));
      let failed = false;
      for (const row of [...scheduled.values()]) {
        if (row.day < calendar.range.from || row.day > calendar.range.to ||
          !calendar.sources.some(source => source.type === row.type && source.status === 'ready' && source.invalidEvents === 0)) continue;
        const exact = calendar.events.find(event => event.id === row.eventId);
        const matches = exact ? [exact] : calendar.events.filter(event => occurrenceKey(event) === row.key);
        const next = matches.length === 1 ? reminderFor(matches[0]!) : null;
        if (next?.eventId === row.eventId && next.at === row.at) continue;
        try {
          // Never leave an obsolete alarm armed if scheduling its replacement fails.
          await scheduler.cancel(row.eventId);
          scheduled.delete(row.eventId);
          if (next && !scheduled.has(next.eventId)) {
            await scheduler.schedule(next);
            scheduled.set(next.eventId, next);
          }
        } catch { failed = true; }
      }
      if (failed) throw new Error('Could not update all calendar reminders.');
    }),
  };
}
