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

export function reminderFor(event: CalendarEvent, now = Date.now()): Reminder | null {
  const at = Date.parse(event.startsAt ?? '');
  if (event.timePrecision !== 'time' || !(at > now)) return null;
  // Backpack's event ID includes the clock. A same-day correction can
  // preserve the occurrence only when there is one exact series/title match.
  const key = JSON.stringify([event.date, event.type, event.type === 'economic' ? event.country : event.symbol, event.title]);
  return { eventId: event.id, day: event.date, at, key, type: event.type };
}

export function reminderQueue(scheduler: Scheduler) {
  let pending = Promise.resolve();
  function queue(task: () => Promise<void>) {
    const next = pending.then(task);
    pending = next.catch(() => {});
    return next;
  }
  const remove = (entry: Reminder) => scheduler.cancel(entry.eventId);
  return {
    remove: (entry: Reminder) => queue(() => remove(entry)),
    add: (event: CalendarEvent) => queue(async () => {
      if (!reminderFor(event)) throw new Error('This occurrence has no future scheduled time.');
      if (!await scheduler.permission()) throw new Error('Allow notifications in Android settings, then retry.');
      const entry = reminderFor(event);
      if (!entry) throw new Error('This occurrence has passed.');
      if (!(await scheduler.list()).some(row => row.eventId === entry.eventId && row.at === entry.at))
        await scheduler.schedule(entry);
    }),
    sync: (calendar: CalendarResult) => queue(async () => {
      if (calendar.stale || calendar.status !== 'ready') return;
      for (const row of await scheduler.list()) {
        if (row.day < calendar.range.from || row.day > calendar.range.to ||
          !calendar.sources.some(source => source.type === row.type && source.status === 'ready' && !source.invalidEvents)) continue;
        const candidates = calendar.events.map(event => reminderFor(event))
          .filter((value): value is Reminder => value?.key === row.key);
        if (candidates.some(value => value.eventId === row.eventId && value.at === row.at)) continue;
        await remove(row);
        if (candidates.length === 1) await scheduler.schedule(candidates[0]!);
      }
    }),
  };
}
