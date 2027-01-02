import { URL } from 'node:url';
import * as traceModule from './feed-trace';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as activity from './activity-data';
import * as types from './token-heatmap.types';
import type { HeatmapInterval } from './token-heatmap.types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const origin = Date.parse('2026-12-13T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
function sample(interval: HeatmapInterval, now: number, price = 17, delay = 120_000) {
  return {
    chain: 'solana', source: 'jupiter', interval, limit: 20, status: 'ready',
    partial: false, stale: false, fetchedAt: iso(now), nextRefreshAt: iso(now + delay),
    tokens: [{ address: 'So11111111111111111111111111111111111111112',
      symbol: 'SOL', name: 'Solana', volumeUsd: 800, priceUsd: price,
      priceChangePct: 4, marketCapUsd: 9000, liquidityUsd: 700 }],
  };
}

type Read = { interval: string; signal: AbortSignal; answer: (value: unknown, status?: number) => void; fail: () => void };
type Result = ReturnType<typeof import('./use-token-heatmap').useTokenHeatmap>;
type Focus = { foreground: boolean; revision: number };
type Hook = (interval: HeatmapInterval, active: boolean, fetcher: typeof import('./token-heatmap.api').fetchTokenHeatmap, focus?: Focus) => Result;

async function mount(initial = true) {
  let now = origin, sequence = 0, active = initial, foreground = true, revision = 0, owner = 0;
  let interval: HeatmapInterval = '24h';
  const reads: Read[] = [];
  const timers = new Map<number, { at: number; run: () => void; repeat: number }>();
  function schedule(run: () => void, delay = 0, repeat = 0) {
    const id = ++sequence;
    timers.set(id, { at: now + Math.max(0, delay), run, repeat });
    return id;
  }
  const clear = (id: number) => { timers.delete(id); };
  class Clock extends Date {
    constructor(value?: number | string) { super(value === undefined ? now : value); }
    static now() { return now; }
  }
  const modules: Record<string, unknown> = {
    './feed-trace': traceModule,
    react: React, './activity-data': activity, './token-heatmap.types': types,
    '@/lib/api': {
      resolveApiBaseUrl: () => 'https://fixture.invalid',
      fetchWithTimeout: (url: string, options: { signal: AbortSignal }) => new Promise((resolve, reject) => {
        const target = new URL(url);
        assert.equal(target.pathname, '/market/token-heatmap');
        reads.push({ interval: target.searchParams.get('interval')!, signal: options.signal,
          answer: (value, status = 200) => resolve({ ok: status === 200, status, json: async () => value }),
          fail: () => reject(new Error('offline')) });
      }),
    },
  };
  function load(file: string) {
    const exports = {};
    const code = ts.transpileModule(readFileSync(new URL(file + '.ts', import.meta.url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText;
    runInNewContext(code, { exports, Date: Clock, AbortController, Error,
      setTimeout: schedule, clearTimeout: clear, clearInterval: clear,
      setInterval: (run: () => void, delay: number) => schedule(run, delay, delay),
      require: (id: string) => {
        if (!Object.hasOwn(modules, id)) throw new Error('Unexpected import ' + id);
        return modules[id];
      },
    });
    return exports;
  }
  const api = load('./token-heatmap.api') as typeof import('./token-heatmap.api');
  modules['./token-heatmap.api'] = api;
  const { useTokenHeatmap } = load('./use-token-heatmap') as { useTokenHeatmap: Hook };
  let state!: Result, tree!: ReactTestRenderer;
  const visible = () => activity.visibleSample(state.data, interval, state.error, now);
  const frames: { owner: number; selected: HeatmapInterval; data?: HeatmapInterval; loading: boolean; price: number | null | undefined; stale?: boolean }[] = [];
  function Probe() {
    state = useTokenHeatmap(interval, active, api.fetchTokenHeatmap, { foreground, revision });
    const shown = visible();
    React.useLayoutEffect(() => {
      frames.push({ owner, selected: interval, data: state.data?.interval, loading: state.loading,
        price: shown?.tokens[0]?.priceUsd, stale: shown?.stale });
    });
    return null;
  }
  const render = () => React.createElement(Probe, { key: owner });
  await act(async () => { tree = create(render()); });
  async function update(change: () => void) {
    await act(async () => { change(); tree.update(render()); });
  }
  async function advance(ms: number) {
    const end = now + ms;
    let count = 0;
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      assert(++count <= 30, 'timer loop without a useful delay');
      const [id, timer] = next;
      now = timer.at;
      if (timer.repeat) timer.at += timer.repeat;
      else timers.delete(id);
      await act(async () => { timer.run(); });
    }
    now = end;
  }
  return {
    reads, frames, visible, advance, get now() { return now; }, get state() { return state; },
    deadlines: () => [...timers.values()].map(t => t.at).sort((a, b) => a - b),
    replaceOwner: () => update(() => { owner++; }),
    tab: (value: boolean) => update(() => { active = value; }),
    app: (value: boolean) => update(() => { foreground = value; revision++; }),
    focus: () => update(() => { revision++; }),
    select: (value: HeatmapInterval) => update(() => { interval = value; }),
    refresh: async () => { await act(async () => { void state.load(); }); },
    answer: async (index: number, value: unknown, status = 200) => {
      assert(reads[index], 'expected pending read ' + index);
      await act(async () => { reads[index].answer(value, status); });
    },
    fail: async (index: number) => { await act(async () => { reads[index].fail(); }); },
    dispose: async () => { await act(async () => { tree.unmount(); }); },
  };
}

test('Stories stays quiet and fresh Activity values belong only to their mounted owner', async () => {
  const h = await mount(false);
  try {
    await h.advance(600_000);
    await h.focus();
    assert.equal(h.reads.length, 0);
    assert.deepEqual(h.deadlines(), []);
    await h.tab(true);
    assert.deepEqual(h.reads.map(r => r.interval), ['24h']);
    assert.equal(h.state.loading, true);
    assert.equal(h.visible(), null);
    const settled = sample('24h', h.now);
    await h.answer(0, settled);
    assert.equal(h.visible()?.tokens[0].priceUsd, 17);
    assert.equal(h.state.loading, false);
    for (const elapsed of [1, 20_000, 53_000]) {
      await h.tab(false);
      assert.deepEqual(h.deadlines(), []);
      await h.advance(elapsed);
      const start = h.frames.length;
      await h.tab(true);
      const returned = h.frames.slice(start);
      assert(returned.length > 0);
      assert(returned.every(f => !f.loading && f.price === 17 && !f.stale));
      assert.equal(h.reads.length, 1);
      assert.deepEqual(h.deadlines(), [Date.parse(settled.nextRefreshAt)]);
    }
    const before = h.now;
    assert(before < Date.parse(settled.nextRefreshAt));
    await h.replaceOwner();
    assert.equal(h.now, before);
    assert.deepEqual(h.reads.map(r => r.interval), ['24h', '24h']);
    const replacement = h.frames.filter(f => f.owner === 1);
    assert(replacement.length > 0);
    assert(replacement.every(f => f.data === undefined && f.price === undefined));
    assert.equal(h.visible(), null);
    assert.equal(h.state.loading, true);
    await h.answer(1, sample('24h', h.now, 31));
    assert.equal(h.visible()?.tokens[0].priceUsd, 31);
    assert.deepEqual(h.deadlines(), [h.now + 120_000]);
  } finally { await h.dispose(); }
  assert.deepEqual(h.deadlines(), []);
});

test('Interval round trips preserve deadlines and discard canceled answers from the cache', async () => {
  const h = await mount();
  try {
    await h.answer(0, sample('24h', origin, 17, 90_000));
    await h.advance(20_000);
    const start = h.frames.length;
    await h.select('1h');
    assert.equal(h.visible(), null);
    assert.equal(h.state.loading, true);
    assert.equal(h.reads[1]?.interval, '1h');
    await h.answer(1, sample('1h', origin - 30_000, 42, 900_000));
    assert.equal(h.visible()?.tokens[0].priceUsd, 42);
    await h.advance(30_000);
    await h.select('24h');
    assert.equal(h.visible()?.tokens[0].priceUsd, 17);
    assert.equal(h.reads.length, 2);
    assert.deepEqual(h.deadlines(), [origin + 90_000]);
    await h.advance(39_999);
    assert.equal(h.reads.length, 2);
    await h.advance(1);
    assert.equal(h.reads.length, 3);
    assert.equal(h.reads[2].interval, '24h');
    await h.select('1h');
    assert(h.reads[2].signal.aborted);
    await h.answer(2, sample('24h', h.now, 99, 900_000));
    assert.equal(h.visible()?.tokens[0].priceUsd, 42);
    assert.equal(h.reads.length, 3);
    assert.deepEqual(h.deadlines(), [origin + 270_000]);
    const revisit = h.frames.length;
    await h.select('24h');
    assert.equal(h.reads.length, 4, 'expired interval still needs a read after canceled success');
    assert.equal(h.reads[3].interval, '24h');
    assert.equal(h.state.loading, true);
    assert.notEqual(h.state.data?.tokens[0]?.priceUsd, 99);
    assert(h.frames.slice(revisit).every(f => f.price !== 99));
    await h.answer(3, sample('24h', h.now, 28));
    assert.equal(h.visible()?.tokens[0].priceUsd, 28);
    await h.select('1h');
    assert.equal(h.visible()?.tokens[0].priceUsd, 42);
    assert.deepEqual(h.deadlines(), [origin + 270_000]);
    await h.advance(179_999);
    assert.equal(h.reads.length, 4);
    await h.advance(1);
    assert.deepEqual(h.reads.map(r => r.interval), ['24h', '1h', '24h', '24h', '1h']);
    for (const frame of h.frames.slice(start)) {
      assert(!frame.data || frame.data === frame.selected);
      if (frame.price != null) assert(frame.selected === '1h' ? frame.price === 42 : [17, 28].includes(frame.price));
    }
  } finally { await h.dispose(); }
});

test('Deadline and focus share work while manual reads and overdue resumes remain effective', async () => {
  const h = await mount();
  let disposed = false;
  try {
    await h.answer(0, sample('24h', h.now));
    await h.refresh();
    assert.equal(h.reads.length, 2);
    await h.answer(1, sample('24h', h.now, 21, 45_000));
    await h.advance(44_999);
    assert.equal(h.reads.length, 2);
    await h.advance(1);
    assert.equal(h.reads.length, 3);
    await h.focus();
    await h.focus();
    assert.equal(h.reads.length, 3);
    assert.equal(h.reads[2].signal.aborted, false);
    await h.app(false);
    assert(h.reads[2].signal.aborted);
    assert.deepEqual(h.deadlines(), []);
    await h.advance(400_000);
    assert.equal(h.reads.length, 3);
    await h.app(true);
    await h.focus();
    assert.equal(h.reads.length, 4);
    await h.answer(3, sample('24h', h.now, 33, 60_000));
    await h.answer(2, sample('24h', h.now, 88));
    assert.equal(h.visible()?.tokens[0].priceUsd, 33);
    assert.deepEqual(h.deadlines(), [h.now + 60_000]);
    await h.app(false);
    assert.deepEqual(h.deadlines(), []);
    await h.advance(60_001);
    assert.equal(h.reads.length, 4);
    await h.app(true);
    assert.equal(h.reads.length, 5);
    await h.tab(false);
    assert(h.reads[4].signal.aborted);
    await h.answer(4, sample('24h', h.now, 77));
    await h.tab(true);
    assert.equal(h.reads.length, 6);
    assert.notEqual(h.visible()?.tokens[0]?.priceUsd, 77);
    await h.replaceOwner();
    assert(h.reads[5].signal.aborted);
    assert.equal(h.reads.length, 7);
    await h.answer(6, sample('24h', h.now, 55));
    await h.answer(5, sample('24h', h.now, 66));
    assert.equal(h.visible()?.tokens[0].priceUsd, 55);
    await h.refresh();
    assert.equal(h.reads.length, 8);
    await h.dispose();
    disposed = true;
    assert(h.reads[7].signal.aborted);
    const count = h.frames.length;
    await h.answer(7, sample('24h', h.now, 44));
    await h.advance(600_000);
    assert.equal(h.frames.length, count);
    assert.equal(h.reads.length, 8);
    assert.deepEqual(h.deadlines(), []);
  } finally { if (!disposed) await h.dispose(); }
});

test('Unusable provider answers revalidate and failed prices remain masked until recovery', async () => {
  const good = sample('24h', origin);
  const cases: [string, Record<string, unknown>, number?][] = [
    ['no deadline', { nextRefreshAt: null }], ['invalid deadline', { nextRefreshAt: 'bad' }],
    ['elapsed deadline', { nextRefreshAt: iso(origin) }], ['no timestamp', { fetchedAt: null }],
    ['invalid timestamp', { fetchedAt: 'bad' }], ['future timestamp', { fetchedAt: iso(origin + 1000) }],
    ['partial status', { status: 'partial', partial: true }], ['partial flag', { partial: true }],
    ['stale provider', { status: 'stale', stale: true }], ['aged', { fetchedAt: iso(origin - 300_001) }],
    ['too old', { fetchedAt: iso(origin - 1_800_000) }], ['empty', { tokens: [] }],
    ['wrong interval', { interval: '6h' }], ['invalid volume', { tokens: [{ ...good.tokens[0], volumeUsd: -1 }] }],
    ['unavailable', { status: 'unavailable', tokens: [], error: { code: 'busy', message: 'busy', retryable: true } }, 503],
  ];
  for (const [name, patch, status] of cases) {
    const h = await mount();
    try {
      await h.answer(0, { ...good, ...patch }, status);
      assert.equal(h.state.loading, false, name);
      if (name === 'stale provider' || name === 'aged') assert.equal(h.visible()?.tokens[0].priceUsd, null, name);
      if (name === 'too old' || name === 'unavailable' || name === 'wrong interval') assert.equal(h.visible(), null, name);
      if (name === 'partial status') assert.equal(h.visible()?.tokens[0].priceUsd, 17);
      if (name === 'empty') assert.equal(h.visible()?.tokens.length, 0);
      if (name === 'invalid volume') assert(h.state.error);
      await h.advance(100);
      assert.equal(h.reads.length, 1, name + ' caused an immediate retry');
      await h.tab(false);
      await h.tab(true);
      assert.equal(h.reads.length, 2, name);
      await h.answer(1, sample('24h', h.now, 25));
      assert.equal(h.visible()?.tokens[0].priceUsd, 25, name);
    } finally { await h.dispose(); }
  }
  const h = await mount();
  try {
    await h.answer(0, good);
    await h.refresh();
    await h.fail(1);
    assert(h.state.error);
    const masked = () => {
      const shown = h.visible();
      assert.equal(shown?.stale, true);
      const token = shown!.tokens[0];
      assert.deepEqual([token.priceUsd, token.priceChangePct, token.marketCapUsd, token.liquidityUsd], [null, null, null, null]);
      assert.equal(token.volumeUsd, 800);
    };
    masked();
    const start = h.frames.length;
    await h.tab(false);
    await h.tab(true);
    assert.equal(h.reads.length, 3);
    masked();
    await h.fail(2);
    await h.refresh();
    assert.equal(h.reads.length, 4);
    masked();
    assert(h.frames.slice(start).every(f => f.price == null));
    assert.equal(good.tokens[0].priceUsd, 17);
    await h.answer(3, sample('24h', h.now, 54));
    assert.equal(h.state.error, null);
    assert.equal(h.visible()?.stale, false);
    await h.tab(false);
    await h.tab(true);
    assert.equal(h.reads.length, 4);
  } finally { await h.dispose(); }
});
