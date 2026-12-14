import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CalendarEvent, CalendarResult } from './calendar.types';
import { reminderFor, reminderQueue, type Reminder } from './event-reminders';

const event = { id: 'before', type: 'economic', title: 'CPI', date: '2099-11-01', country: 'US',
  startsAt: '2099-11-01T12:00:00Z', timePrecision: 'time' } as CalendarEvent;
const month = { sources: [{ type: 'economic', status: 'ready', invalidEvents: 0 }], status: 'ready',
  range: { from: event.date, to: event.date }, events: [event] } as CalendarResult;

test('reminders serialize taps, reject denial, reconcile corrections and ignore stale calendars', async () => {
  const entries = new Map<string, Reminder>();
  let allowed = false, count = 0;
  const queue = reminderQueue({
    permission: async () => allowed, list: async () => [...entries.values()],
    schedule: async row => { count++; entries.set(row.eventId, row); }, cancel: async id => { entries.delete(id); },
  });
  await assert.rejects(queue.add(event));
  assert.equal(entries.size, 0);
  allowed = true;
  await Promise.all([queue.add(event), queue.add(event)]);
  assert.equal(count, 1);
  assert.equal(entries.get('before')?.at, Date.parse(event.startsAt!));
  await queue.sync({ ...month, stale: true, events: [] });
  assert.equal(entries.size, 1);
  await queue.sync({ ...month, events: [{ ...event, startsAt: '2099-11-01T13:00:00Z', id: 'after' }] });
  assert.deepEqual([...entries.keys()], ['after']);
  await queue.sync({ ...month, events: [] });
  assert.equal(entries.size, 0);
  assert.equal(reminderFor(event, Date.parse(event.startsAt!)), null);
  assert.equal(reminderFor({ ...event, startsAt: null }), null);
});
