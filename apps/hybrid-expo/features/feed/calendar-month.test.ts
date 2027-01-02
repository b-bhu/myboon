import { URL } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as dates from './feed-calendar';
import * as occurrences from './calendar-occurrence';
import type { CalendarEvent, CalendarResult } from './calendar.types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const localRequire = createRequire(import.meta.url);
const modules = new Map<string, unknown>([
  ['react', React], ['./feed-calendar', dates], ['./calendar-occurrence', occurrences],
  ['./feed-section-cache', { readSectionCache: async () => null, writeSectionCache: async () => {} }],
]);
function loadModule(name: string): any {
  if (modules.has(name)) return modules.get(name);
  if (name !== './use-feed-section' && name !== './calendar-month') return localRequire(name);
  const url = new URL(name + '.ts', import.meta.url);
  const js = ts.transpileModule(readFileSync(url, 'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
  } }).outputText;
  const mod = { exports: {} };
  modules.set(name, mod.exports);
  runInThisContext('(function(exports, require, module) {\n' + js + '\n})', { filename: url.pathname })(mod.exports, loadModule, mod);
  return mod.exports;
}
const { useFeedSection } = loadModule('./use-feed-section');
const first = '2026-10-01', last = '2026-10-31', before = '2026-09-30', after = '2026-11-01';
const middle = '2026-10-15';
function event(id: string, at: string, title = id): CalendarEvent {
  return { id, title, date: at.slice(0, 10), startsAt: at, timePrecision: 'time',
    type: 'economic', source: 'backpack', sourceUrl: 'https://example.test/calendar',
    entitySlug: 'us-cpi', country: 'US', currency: 'USD', impact: 'High', unit: '%',
    previous: 2, estimate: 3, actual: null, change: null, changePercentage: null };
}
const ordinary = event('ordinary', middle + 'T12:00:00Z');
const east = event('east', before + 'T22:30:00Z');
const west = event('west', after + 'T01:30:00Z');
const sources = () => ['economic', 'earnings'].map(type => ({ type, status: 'ready', invalidEvents: 0 }));
const badSource = { sources: sources().map(s => s.type === 'earnings' ? { ...s, status: 'stale' } : s) };
type Request = { from: string; to: string; signal: AbortSignal;
  resolve: (value: CalendarResult) => void; reject: (error: Error) => void };
function answer(r: Request, events: CalendarEvent[], patch: Record<string, unknown>) {
  assert.ok(events.every(e => e.date >= r.from && e.date <= r.to), 'Fixture records must belong to their requested UTC range');
  return { range: { from: r.from, to: r.to, timeZone: 'UTC' }, events, sources: sources(),
    status: 'ready', stale: false, partial: false, generatedAt: '2026-09-20T00:00:00Z',
    nextRefreshAt: null, ...patch } as unknown as CalendarResult;
}
type CalendarView = {
  selectedDay: string; selectDay: (day: string) => void; dayEvents: CalendarEvent[];
  warning: '' | 'Some events may be missing.' | 'Showing the last available schedule.';
  unavailable: boolean; empty: boolean; retryable: boolean; sheetEvent: CalendarEvent | null;
  close: () => void; captureStoryReturn: (scrollY: number) => void;
};
type Section = { data: CalendarResult | null; loading: boolean; error: string | null;
  load: (silent?: boolean) => Promise<void>; calendar?: CalendarView };
async function step(fn: () => void) { await act(async () => { fn(); }); }
async function mount(day = middle, eventId?: string) {
  const requests: Request[] = [], reconciled: CalendarResult[] = [], opened: string[] = [], scrolls: number[] = [];
  const frames: { ids: string[]; unavailable: boolean; empty: boolean; sheet: string | null }[] = [];
  let state!: Section, root!: ReactTestRenderer, active = true, foreground = true, focused = true;
  let month = first, initialDay = day, disposed = false;
  const read = (from: string, to: string, signal: AbortSignal) => new Promise<CalendarResult>((resolve, reject) => {
    requests.push({ from, to, signal, resolve, reject });
  });
  const reconcile = (data: CalendarResult) => { reconciled.push(structuredClone(data)); };
  const onOpen = (item: CalendarEvent) => { opened.push(item.id); };
  const scrollTo = (y: number) => { scrolls.push(y); };
  function Probe() {
    const range = dates.monthRange(month);
    const fetchMain = React.useCallback((signal: AbortSignal) => read(range.from, range.to, signal), [range.from, range.to]);
    const result: Section = useFeedSection(fetchMain, active, { calendar: {
      monthDate: month, initialDay, eventId, focused, foreground, read, reconcile, onOpen, scrollTo,
    } });
    React.useLayoutEffect(() => {
      state = result;
      const v = result.calendar;
      if (v) frames.push({ ids: result.data?.events.map(e => e.id) ?? [], unavailable: v.unavailable,
        empty: v.empty, sheet: v.sheetEvent?.id ?? null });
    });
    return null;
  }
  const tree = () => React.createElement(Probe, { key: month });
  await step(() => { root = create(tree()); });
  const update = (change: () => void) => step(() => { change(); root.update(tree()); });
  const view = () => { assert.ok(state.calendar, 'Expose the mounted Calendar controller'); return state.calendar; };
  const batch = (offset = 0, from = first, to = last, left = before, right = after) => {
    const calls = requests.slice(offset, offset + 3);
    assert.deepEqual(calls.map(r => [r.from, r.to]).sort(), [[from, to], [left, left], [right, right]].sort(),
      'Launch the capped month and both one-day requests in parallel');
    return { main: calls.find(r => r.from === from)!, left: calls.find(r => r.from === left)!, right: calls.find(r => r.from === right)! };
  };
  return { requests, reconciled, opened, scrolls, frames, view, batch, get state() { return state; },
    give: (r: Request, events: CalendarEvent[] = [], patch: Record<string, unknown> = {}) => step(() => r.resolve(answer(r, events, patch))),
    fail: (r: Request) => step(() => r.reject(new Error('Read failed'))),
    select: (value: string) => step(() => view().selectDay(value)),
    reload: (silent = false) => step(() => { void state.load(silent); }),
    activate: (value: boolean) => update(() => { active = value; }),
    foreground: (value: boolean) => update(() => { foreground = value; }),
    focus: (value: boolean) => update(() => { focused = value; }),
    next: () => update(() => { month = after; initialDay = after; }),
    dispose: async () => { if (!disposed) { disposed = true; await step(() => root.unmount()); } },
  };
}
type Harness = Awaited<ReturnType<typeof mount>>;
async function scenario(zone: string, run: (open: (day?: string, id?: string) => Promise<Harness>) => Promise<void>) {
  const prior = process.env.TZ, mounted: Harness[] = [];
  process.env.TZ = zone;
  occurrences.takeCalendarReturn();
  try {
    await run(async (day, id) => { const h = await mount(day, id); mounted.push(h); return h; });
  } finally {
    for (const h of mounted) await h.dispose();
    occurrences.takeCalendarReturn();
    if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior;
  }
}
function coverage(data: CalendarResult | null | undefined, from: string, to: string) {
  assert.ok(data);
  assert.deepEqual([data.range.from, data.range.to, data.range.timeZone], [from, to, 'UTC']);
}
const ids = (events: CalendarEvent[]) => events.map(e => e.id);
const incomplete = 'Some events may be missing.', retained = 'Showing the last available schedule.';

test('October accepts a day selection before either neighbor and holds early neighbors until October arrives', async () => {
  await scenario('Asia/Kolkata', async open => {
    const h = await open(first), a = h.batch();
    assert.equal(h.requests.length, 3);
    await h.give(a.main, [ordinary]);
    coverage(h.state.data, first, last);
    assert.equal(h.state.loading, false);
    assert.equal(h.view().warning, incomplete);
    assert.equal(h.view().empty, false);
    await h.select(middle);
    assert.equal(h.view().selectedDay, middle);
    assert.deepEqual(ids(h.view().dayEvents), ['ordinary']);
    assert.equal(h.view().warning, '');
    await h.give(a.left, [east]);
    assert.equal(h.view().selectedDay, middle);
    assert.deepEqual(h.scrolls, []);
    assert.equal(h.requests.length, 3);
    await h.dispose();
    const reverse = await open(first), b = reverse.batch();
    await reverse.give(b.right, [west]);
    assert.equal(reverse.state.data, null);
    await reverse.give(b.left, [east]);
    assert.equal(reverse.state.data, null);
    assert.equal(reverse.state.loading, true);
    assert.equal(reverse.reconciled.length, 0);
    assert.ok(reverse.frames.every(f => !f.ids.length && !f.empty));
    await reverse.give(b.main, [ordinary], { status: 'partial', partial: true });
    coverage(reverse.state.data, before, after);
    assert.deepEqual(ids(reverse.view().dayEvents), ['east']);
    assert.equal(reverse.view().warning, incomplete);
    assert.ok(reverse.frames.every(f => !f.ids.length || f.ids.includes('ordinary')));
  });
});

test('Each verified UTC neighbor contributes unique local rows while the month wins conflicting identities', async () => {
  for (const side of ['left', 'right'] as const) {
    const left = side === 'left';
    await scenario(left ? 'Asia/Kolkata' : 'America/New_York', async open => {
      const day = left ? first : last, edge = left ? east : west, opposite = left ? west : east;
      const own = event('shared', day + 'T12:00:00Z', 'Main title');
      const conflicting = event('shared', left ? before + 'T23:00:00Z' : after + 'T02:00:00Z', 'Old title');
      const h = await open(day), a = h.batch();
      await h.give(a.main, [own]);
      await h.give(a[side], [edge, conflicting, { ...edge }]);
      coverage(h.state.data, left ? before : first, left ? last : after);
      assert.deepEqual(h.view().dayEvents.map(e => e.title), left ? ['east', 'Main title'] : ['Main title', 'west']);
      assert.equal(h.view().warning, '');
      await h.give(left ? a.right : a.left, [opposite]);
      coverage(h.state.data, before, after);
      assert.deepEqual(ids(h.state.data!.events).sort(), ['east', 'shared', 'west']);
      assert.deepEqual(h.state.data!.events.find(e => e.id === 'shared'), own);
      await h.dispose();
      for (const patch of [{ stale: true }, { partial: true }, { status: 'partial' }, { status: 'stale' },
        { status: 'unavailable' }, { sources: sources().slice(1) }, { sources: sources().slice(0, 1) },
        ...[0, 1].flatMap(i => [{ status: 'stale' }, { invalidEvents: 1 }].map(bad => ({
          sources: sources().map((s, j) => i === j ? { ...s, ...bad } : s),
        })))]) {
        const x = await open(day), b = x.batch();
        await x.give(b.main);
        await x.give(left ? b.right : b.left);
        await x.give(b[side], [edge], patch);
        coverage(x.state.data, left ? first : before, left ? after : last);
        assert.equal(x.view().warning, incomplete);
        assert.equal(x.view().empty, false);
        assert.deepEqual(x.view().dayEvents, []);
        assert.ok(x.reconciled.every(r => left ? r.range.from === first : r.range.to === last));
        await x.dispose();
      }
      const empty = await open(day), c = empty.batch();
      await empty.give(c.main);
      await empty.give(c.left);
      await empty.give(c.right);
      coverage(empty.state.data, before, after);
      assert.equal(empty.view().warning, '');
      assert.equal(empty.view().empty, true);
    });
  }
});

test('A linked occurrence survives invalid coverage and retry while Story restoration waits for its exact match', async () => {
  await scenario('Asia/Kolkata', async open => {
    const h = await open(first, east.id), a = h.batch();
    await h.give(a.main, [ordinary]);
    assert.ok(h.reconciled.length > 0);
    coverage(h.reconciled.at(-1), first, last);
    await h.give(a.right);
    await h.give(a.left, [east], badSource);
    coverage(h.state.data, first, after);
    assert.deepEqual(h.opened, []);
    assert.equal(h.view().warning, incomplete);
    assert.equal(h.view().retryable, true);
    assert.ok(h.frames.every(f => !f.unavailable && !f.empty && !f.sheet));
    await h.reload();
    const retry = h.batch(3);
    await h.give(retry.main, [ordinary]);
    assert.deepEqual(h.opened, []);
    assert.equal(h.view().warning, incomplete);
    await h.give(retry.left, [east]);
    coverage(h.state.data, before, last);
    assert.equal(h.view().warning, '');
    assert.deepEqual(h.opened, ['east']);
    assert.equal(h.view().sheetEvent?.id, 'east');
    assert.equal(h.view().selectedDay, first);
    await step(() => h.view().captureStoryReturn(317));
    const saved = occurrences.peekCalendarReturn();
    assert.ok(saved);
    assert.equal(saved.scrollY, 317);
    await h.give(retry.right);
    assert.deepEqual(h.opened, ['east']);
    assert.ok(h.frames.every(f => !f.unavailable && !f.empty));
    assert.ok(h.reconciled.every(r => r.range.from !== before || ids(r.events).includes('east')));
    coverage(h.reconciled.at(-1), before, after);
    await h.dispose();
    const back = await open(first), b = back.batch();
    await back.focus(false);
    await back.give(b.main, [event('other', first + 'T08:00:00Z', east.title)]);
    await back.focus(true);
    assert.deepEqual(occurrences.peekCalendarReturn(), saved);
    assert.equal(back.view().sheetEvent, null);
    assert.deepEqual(back.scrolls, []);
    await back.give(b.left, [east]);
    assert.equal(back.view().sheetEvent?.id, 'east');
    assert.equal(back.view().selectedDay, first);
    assert.deepEqual(back.scrolls, [317]);
    assert.ok(!occurrences.peekCalendarReturn());
    await step(() => back.view().close());
    await back.give(b.right);
    assert.equal(back.view().sheetEvent, null);
    assert.deepEqual(back.scrolls, [317]);
    assert.ok(back.frames.every(f => !f.unavailable));
    await back.dispose();
    const manual = await open(first, east.id), c = manual.batch();
    await manual.give(c.main, [ordinary]);
    await manual.select(middle);
    await manual.give(c.left, [east]);
    assert.deepEqual(manual.opened, []);
    assert.equal(manual.view().selectedDay, middle);
    await manual.dispose();
    const absent = await open(first, 'missing'), d = absent.batch();
    await absent.give(d.main, [ordinary]);
    await absent.give(d.right);
    assert.equal(absent.view().unavailable, false);
    await absent.give(d.left);
    coverage(absent.state.data, before, after);
    assert.equal(absent.view().warning, '');
    assert.equal(absent.view().unavailable, true);
    assert.deepEqual(absent.opened, []);
  });
});

test('Failed refresh preserves the entire prior schedule and abandoned reads cannot affect recovery', async () => {
  await scenario('Asia/Kolkata', async open => {
    const h = await open(first), a = h.batch();
    await h.give(a.left, [east]);
    await h.fail(a.main);
    assert.ok(h.state.error);
    assert.equal(h.state.data === null, true);
    assert.equal(h.state.loading, false);
    assert.equal(h.view().retryable, true);
    assert.equal(h.reconciled.length, 0);
    await h.reload();
    const b = h.batch(3);
    assert.ok(a.right.signal.aborted);
    await h.give(a.right, [west]);
    assert.equal(h.state.data === null, true);
    await h.give(b.main, [ordinary]);
    await h.fail(b.left);
    await h.give(b.right, [west]);
    coverage(h.state.data, first, after);
    assert.equal(h.state.error, null);
    assert.equal(h.view().warning, incomplete);
    assert.equal(h.view().retryable, true);
    const previous = structuredClone(h.state.data), count = h.reconciled.length;
    assert.deepEqual(ids(previous!.events).sort(), ['ordinary', 'west']);
    const unchanged = () => {
      assert.deepEqual(h.state.data, previous);
      coverage(h.state.data, first, after);
      assert.equal(h.reconciled.length, count);
    };
    await h.reload(true);
    const c = h.batch(6);
    assert.equal(h.state.loading, false);
    await h.give(c.left, [east]);
    unchanged();
    await h.give(c.main, [], { status: 'unavailable' });
    unchanged();
    assert.ok(h.state.error);
    assert.equal(h.view().warning, retained);
    assert.equal(h.view().retryable, true);
    await h.reload();
    const d = h.batch(9);
    await h.give(d.main, [ordinary]);
    assert.equal(h.view().warning, incomplete);
    await h.give(d.left, [east]);
    coverage(h.state.data, before, last);
    assert.equal(h.view().warning, '');
    assert.equal(h.state.error, null);
    assert.deepEqual(ids(h.view().dayEvents), ['east']);
    await h.reload(true);
    const e = h.batch(12);
    assert.ok(d.right.signal.aborted);
    await h.give(e.main, [ordinary], { stale: true, status: 'stale' });
    assert.equal(h.view().warning, retained);
    await h.reload(true);
    const fresh = h.batch(15);
    assert.ok(e.left.signal.aborted && e.right.signal.aborted);
    await h.give(fresh.main, [event('fresh', middle + 'T10:00:00Z')]);
    const checkpoint = h.reconciled.length;
    await h.give(e.left, [east]);
    await h.give(d.right, [west]);
    await h.give(c.right, [west]);
    assert.equal(h.reconciled.length, checkpoint);
    assert.deepEqual(ids(h.state.data!.events), ['fresh']);
    await h.next();
    assert.ok(fresh.left.signal.aborted && fresh.right.signal.aborted);
    const november = (offset: number) => h.batch(offset, after, '2026-11-30', last, '2026-12-01');
    const n = november(18);
    await h.give(fresh.left, [east]);
    assert.equal(h.state.data === null, true);
    assert.equal(h.reconciled.length, checkpoint);
    await h.activate(false);
    assert.ok(Object.values(n).every(r => r.signal.aborted));
    await h.give(n.main, [west]);
    await h.give(n.left, [event('old', last + 'T23:00:00Z')]);
    assert.equal(h.state.data === null, true);
    assert.equal(h.reconciled.length, checkpoint);
    await h.activate(true);
    const resumed = november(21);
    await h.foreground(false);
    assert.ok(Object.values(resumed).every(r => r.signal.aborted));
    await h.give(resumed.main, [west]);
    assert.equal(h.state.data === null, true);
    assert.equal(h.reconciled.length, checkpoint);
    await h.foreground(true);
    const final = november(24);
    await h.dispose();
    assert.ok(Object.values(final).every(r => r.signal.aborted));
    await h.give(final.main, [west]);
    assert.equal(h.reconciled.length, checkpoint);
  });
});