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

test('explicit offsets keep the same instant after a timezone change and floating times are ineligible', () => {
  const zone = process.env.TZ;
  try {
    for (const tz of ['Asia/Kolkata', 'America/Los_Angeles']) {
      process.env.TZ = tz;
      const entry = reminderFor({ ...event, startsAt: '2099-11-01T17:30:00+05:30' });
      assert.equal(entry?.at, Date.UTC(2099, 10, 1, 12));
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
  assert.equal(reminderFor({ ...event, startsAt: '2099-11-01T12:00:00' }), null);
  assert.equal(reminderFor({ ...event, timePrecision: 'date' }), null);
});

test('only authoritative data reconciles, and an ambiguous correction never transfers consent', async () => {
  const entry = reminderFor(event)!;
  const cancelled: string[] = [];
  const queue = reminderQueue({
    list: async () => [entry], cancel: async id => { cancelled.push(id); },
    permission: async () => assert.fail('prompted during sync'),
    schedule: async () => assert.fail('transferred consent'),
  });
  for (const overrides of [
    { partial: true }, { status: 'unavailable' as const },
    { sources: [{ ...month.sources[0]!, invalidEvents: 1 }] },
    { sources: [{ ...month.sources[0]!, status: 'stale' as const }] },
    { range: { ...month.range, from: '2099-11-02', to: '2099-11-30' } },
  ]) await queue.sync({ ...month, events: [], ...overrides });
  assert.deepEqual(cancelled, []);
  await queue.sync({ ...month, events: [
    { ...event, id: 'date-only', startsAt: null, timePrecision: 'date' },
    { ...event, id: 'other' },
  ] });
  assert.deepEqual(cancelled, [event.id]);
});

test('failed correction removes the obsolete time, still cancels other events and allows manual retry', async () => {
  const removed = { ...event, id: 'removed', title: 'Jobs' };
  const entries = new Map([event, removed].map(value => [value.id, reminderFor(value)!]));
  const corrected = { ...event, startsAt: '2099-11-01T13:00:00Z' };
  let failed = true;
  const queue = reminderQueue({
    list: async () => [...entries.values()], permission: async () => true,
    cancel: async id => { entries.delete(id); },
    schedule: async row => {
      if (failed) throw new Error('Scheduler unavailable');
      entries.set(row.eventId, row);
    },
  });
  await assert.rejects(queue.sync({ ...month, events: [corrected] }));
  assert.equal(entries.size, 0);
  failed = false;
  await queue.add(corrected);
  assert.deepEqual([...entries.values()], [reminderFor(corrected)]);
  await queue.remove(reminderFor(corrected)!);
  assert.equal(entries.size, 0);
});

test('reminders stay eligible when a storyTarget is present or an item was withdrawn', () => {
  const linked = { ...event, storyTarget: { entityId: 'entity', storySlug: 'us-cpi', itemId: 'item' } };
  const withdrawn = { ...event, storyTarget: { entityId: 'entity', storySlug: 'us-cpi' } };
  assert.deepEqual(reminderFor(linked), reminderFor(event));
  assert.deepEqual(reminderFor(withdrawn), reminderFor(event));
  assert.equal(reminderFor(linked)?.eventId, event.id);
});
