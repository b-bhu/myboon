import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as api from './stories.api';
import { useStoryDiscovery } from './use-story-discovery';
import { warmTokenIdentityCatalog } from '../../lib/token-identity';
import type { StorySummary } from './feed.types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
type Route = 'stories' | 'detail' | 'calendar' | 'activity';
type Purpose = 'stories' | 'catalog' | 'tileCandles' | 'detail' | 'item' | 'price' | 'markers' | 'detailChart' | 'month' | 'edge' | 'heatmap' | 'timeline' | 'indicators' | 'report';
type Visit = { route: Route; selected: boolean; foreground: boolean; loading: boolean; failed: boolean; empty: boolean; tappableTiles?: number; readableReports?: number; gridReady?: boolean; usefulSections?: number };
type Read = { attempt: number; route: Route; purpose: Purpose; start: number; response?: number; parsed?: number; end: number; elapsed: number; outcome: string; cohort?: string };
type Summary = { journey: string; requests: number; peak: number; reads: Read[]; marks: { route: Route; kind: string; at: number }[]; decisions: { purpose: Purpose; kind: string; at: number; attempt?: number }[] };
type Capture = { end(): void; retained(): number };
type TraceAPI = {
  beginFeedTrace(options: { mode?: 'development' | 'benchmark'; enabled?: boolean; now: () => number; sink: (summary: Summary) => void; limit?: number }): Capture;
  useFeedTraceVisit(input: Visit): void;
  readTileChart(story: StorySummary, signal: AbortSignal): Promise<readonly unknown[]>;
  tileChartConcurrency: number;
};
const trace = api as unknown as Partial<TraceAPI>;
const epoch = Date.parse('2026-01-02T12:00:00.000Z');
const stamp = new Date(epoch).toISOString();
function row(id: string, index = 1) {
  const assetId = '00000000-0000-4000-8000-' + String(index).padStart(12, '0');
  const symbol = 'coin:' + id;
  const instrument = { provider: 'coingecko', market: 'spot', instrumentId: id, currency: 'USD', baseUnit: id.toUpperCase() };
  return { entityId: id, storySlug: id, name: id, latestDevelopment: 'Readable development', updatedAt: stamp,
    eventCount: 1, rank: index, selectedItemId: assetId, imageKind: null, imageUrl: null, imageAttribution: null,
    markets: [{ symbol, displayName: id, displaySymbol: id.toUpperCase(), rank: 1, price: 103, asOf: stamp, change24hPct: 2 }],
    currentAssets: [{ assetId, name: id, symbol: id.toUpperCase(), role: 'primary', type: 'token', instrument,
      price: 103, asOf: stamp, change24hPct: 2, quote: { price: 103, priceUsd: 103, asOf: stamp, change24hPct: 2 } }] };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function environment(t: TestContext, enabled = true, limit = 128) {
  let time = 0;
  const sink: Summary[] = [];
  const calls: { url: string; signal: AbortSignal; wire: ReturnType<typeof deferred<Response>>; body: ReturnType<typeof deferred<unknown>>; parses: number }[] = [];
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: epoch });
  t.mock.method(globalThis, 'fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const wire = deferred<Response>(), body = deferred<unknown>();
    calls.push({ url: String(input), signal: init!.signal!, wire, body, parses: 0 });
    return wire.promise;
  });
  const now = () => time;
  const capture = trace.beginFeedTrace?.({ ...(enabled ? { mode: 'benchmark' as const, enabled: true } : {}), now, sink: value => sink.push(value), limit });
  t.after(() => { capture?.end(); });
  const at = (n: number) => { assert.ok(n >= time); const delta = n - time; time = n; t.mock.timers.tick(delta); };
  const response = async (i: number, n: number, status = 200) => {
    at(n);
    const call = calls[i]!;
    await act(async () => {
      call.wire.resolve({ ok: status >= 200 && status < 300, status, json: () => { call.parses++; return call.body.promise; } } as Response);
    });
  };
  const parse = async (i: number, n: number, value: unknown) => {
    at(n); assert.equal(calls[i]!.parses, 1);
    await act(async () => { calls[i]!.body.resolve(value); });
  };
  const chart = async (i: number, arrival: number, parsed: number, id: string) => {
    const url = new URL(calls[i]!.url);
    assert.equal(url.pathname.endsWith('/market/story-candles'), true);
    assert.equal(url.searchParams.get('instrumentId'), 'coin:' + id);
    await response(i, arrival);
    await parse(i, parsed, { symbol: 'coin:' + id, interval: url.searchParams.get('interval'),
      candles: [1, 2, 3].map(k => ({ timeMs: epoch - (4 - k) * 3600000, open: 100, high: 105, low: 99, close: 100 + k, volume: 12 })) });
  };
  const finish = (n: number) => {
    at(n); assert.ok(capture, 'Opted-in reads must produce a local capture');
    capture.end(); assert.equal(sink.length, 1);
    const s = sink[0]!;
    assert.ok(typeof s.journey === 'string' && s.journey.length > 0);
    assert.equal(new Set(s.reads.map(r => r.attempt)).size, s.reads.length);
    for (const r of s.reads) {
      assert.ok(Number.isSafeInteger(r.attempt)); assert.equal(r.elapsed, r.end - r.start);
      assert.ok(r.end >= r.start);
      if (r.response !== undefined) assert.ok(r.start <= r.response && r.response <= r.end);
      if (r.parsed !== undefined) assert.ok(r.response !== undefined && r.response <= r.parsed && r.parsed <= r.end);
    }
    return s;
  };
  return { at, now, calls, capture, sink, response, parse, chart, finish };
}
function discovery(t: TestContext) {
  let state!: ReturnType<typeof useStoryDiscovery>;
  let view: ReactTestRenderer | undefined;
  function Controller({ active }: { active: boolean }) {
    state = useStoryDiscovery(active, { ranked: true, read: api.fetchStoriesPage });
    return null;
  }
  t.after(async () => { await act(async () => { view?.unmount(); }); });
  return { get state() { return state; }, show: async (active: boolean) => {
    await act(async () => {
      const element = React.createElement(Controller, { active });
      if (view) view.update(element); else view = create(element);
    });
  } };
}
function visits(t: TestContext) {
  const useVisit = trace.useFeedTraceVisit;
  assert.equal(typeof useVisit, 'function', 'Committed route state must be observable');
  let view: ReactTestRenderer | undefined;
  function Controller(input: Visit) { useVisit!(input); return null; }
  const close = async () => { await act(async () => { view?.unmount(); view = undefined; }); };
  t.after(close);
  return { close, show: async (route: Route, patch: Partial<Visit> = {}) => {
    const input: Visit = { route, selected: true, foreground: true, loading: true, empty: false, failed: false, ...patch };
    await act(async () => {
      const element = React.createElement(Controller, input);
      if (view) view.update(element); else view = create(element);
    });
  } };
}
const ordered = (s: Summary) => [...s.reads].sort((a, b) => a.start - b.start);
const caught = (p: Promise<unknown>) => p.then(() => 'resolved', () => 'rejected');
const directChart = (symbol: string) => api.fetchStoryMarketCandles(symbol, { interval: '1h', count: 24, tracePurpose: 'tileCandles' } as Parameters<typeof api.fetchStoryMarketCandles>[1]);

test('Opening measures three eligible instruments independently after the first tile commit', async t => {
  const f = environment(t), d = discovery(t);
  await d.show(true); f.at(2);
  const catalog = warmTokenIdentityCatalog();
  assert.equal(f.calls.length, 2);
  assert.match(f.calls[0]!.url, /stories\?markets=spot&discovery=ranked$/);
  assert.match(f.calls[1]!.url, /tokens\/catalog$/);
  await f.response(1, 5); await f.parse(1, 8, { identities: [] }); assert.equal(await catalog, 0);
  await f.response(0, 20); assert.equal(d.state.rows.length, 0);
  const ids = ['alpha', 'beta', 'gamma'];
  await f.parse(0, 24, { stories: ids.map((id, i) => row(id, i + 1)), nextCursor: null });
  assert.equal(d.state.rows.length, 3);
  assert.ok(f.capture, 'The opening must be recorded');
  const v = visits(t); await v.show('stories', { loading: false, tappableTiles: 0 });
  const read = trace.readTileChart;
  assert.equal(typeof read, 'function', 'Use the production tile reader and its existing eligibility checks');
  const jobs: Promise<readonly unknown[]>[] = [];
  for (let i = 0; i < 3; i++) {
    f.at(25 + i);
    await act(async () => { jobs.push(read!(d.state.rows[i]!, new AbortController().signal)); });
  }
  assert.equal(f.calls.length, 5);
  f.at(30); await v.show('stories', { loading: false, tappableTiles: d.state.rows.length });
  assert.equal(f.sink.length, 0);
  for (const [i, arrival, parsed] of [[2, 34, 35], [0, 39, 43], [1, 50, 56]] as const) {
    await f.chart(i + 2, arrival, parsed, ids[i]!); assert.equal((await jobs[i]!).length, 3);
  }
  await v.close(); const s = f.finish(60);
  assert.equal(s.requests, 5); assert.equal(s.peak, 3);
  assert.deepEqual(ordered(s).map(r => [r.purpose, r.route, r.start, r.response, r.parsed, r.end, r.elapsed, r.outcome]), [
    ['stories', 'stories', 0, 20, 24, 24, 24, 'success'], ['catalog', 'stories', 2, 5, 8, 8, 6, 'empty'],
    ['tileCandles', 'stories', 25, 39, 43, 43, 18, 'success'], ['tileCandles', 'stories', 26, 50, 56, 56, 30, 'success'],
    ['tileCandles', 'stories', 27, 34, 35, 35, 8, 'success']]);
  assert.deepEqual(s.marks.filter(m => m.kind === 'usableCommit').map(m => m.at), [30]);
  assert.equal(s.marks.some(m => m.kind === 'nativeFrame'), false); assert.equal(f.calls.length, 5);
});

test('Real chart contention shares reads while canceled retries and late replies stay isolated', async t => {
  const f = environment(t), d = discovery(t);
  await d.show(true); await f.response(0, 3, 503); assert.equal(d.state.failed, 'head');
  f.at(4); await act(async () => { void d.state.retry(); }); assert.equal(f.calls.length, 2);
  f.at(8); await d.show(false); assert.equal(f.calls[1]!.signal.aborted, true);
  f.at(10); await d.show(true); assert.equal(f.calls.length, 3);
  await f.response(1, 11);
  await act(async () => { f.calls[1]!.body.resolve({ stories: [row('obsolete')] }); });
  assert.equal(d.state.rows.length, 0);
  await f.response(2, 15);
  await f.parse(2, 17, { stories: Array.from({ length: 20 }, (_, i) => row('asset' + i, i + 1)), nextCursor: null });
  assert.equal(d.state.rows[0]!.entityId, 'asset0');
  f.at(18); const timeout = caught(api.fetchStoriesPage({ ranked: true }));
  f.at(15017); assert.equal(f.calls[3]!.signal.aborted, false);
  f.at(15018); assert.equal(f.calls[3]!.signal.aborted, true);
  f.calls[3]!.wire.reject(Object.assign(new Error('deadline'), { name: 'AbortError' }));
  assert.equal(await timeout, 'rejected');
  assert.ok(f.capture, 'Retry and timeout attempts must be captured');
  const read = trace.readTileChart, capacity = trace.tileChartConcurrency;
  assert.ok(read && capacity && Number.isInteger(capacity) && capacity < d.state.rows.length);
  const jobs: Promise<readonly unknown[]>[] = [];
  for (let i = 0; i <= capacity; i++) {
    f.at(15020 + i);
    await act(async () => { jobs.push(read(d.state.rows[i]!, new AbortController().signal)); });
  }
  assert.equal(f.calls.length, 4 + capacity);
  let sharedDone = false;
  f.at(15045); const shared = read(d.state.rows[0]!, new AbortController().signal).then(value => { sharedDone = true; return value; });
  await act(async () => {}); assert.equal(sharedDone, false); assert.equal(f.calls.length, 4 + capacity);
  await f.chart(4, 15046, 15047, 'asset0');
  assert.deepEqual(await shared, await jobs[0]!); assert.equal(sharedDone, true);
  assert.equal(f.calls.length, 5 + capacity);
  f.at(15048); const cached = await read(d.state.rows[0]!, new AbortController().signal);
  assert.deepEqual(cached, await jobs[0]!); assert.equal(f.calls.length, 5 + capacity);
  for (let i = 1; i <= capacity; i++) await f.chart(4 + i, 15050 + 2 * i, 15051 + 2 * i, 'asset' + i);
  await Promise.all(jobs); const s = f.finish(15100);
  assert.equal(s.requests, 5 + capacity); assert.equal(s.peak, capacity); assert.equal(f.calls.length, s.requests);
  assert.deepEqual(ordered(s).slice(0, 4).map(r => [r.start, r.response, r.end, r.outcome]), [[0, 3, 3, 'rejected'], [4, undefined, 8, 'aborted'], [10, 15, 17, 'success'], [18, undefined, 15018, 'timedOut']]);
  const charts = ordered(s).filter(r => r.purpose === 'tileCandles');
  assert.equal(charts.length, capacity + 1); assert.equal(charts.at(-1)!.start, 15047);
  assert.ok(charts.every(r => r.outcome === 'success'));
  const decisions = s.decisions.filter(x => x.purpose === 'tileCandles');
  assert.ok(decisions.some(x => x.kind === 'queue' && x.at === 15020 + capacity));
  assert.deepEqual(decisions.filter(x => x.kind === 'join').map(x => [x.at, x.attempt]), [[15045, charts[0]!.attempt]]);
  assert.deepEqual(decisions.filter(x => x.kind === 'cache').map(x => x.at), [15048]);
});

test('Visible commits survive a detail revalidation retained tabs and background delivery', async t => {
  const f = environment(t), d = discovery(t);
  await d.show(true); await f.response(0, 1); await f.parse(0, 2, { stories: [row('open')], nextCursor: null });
  assert.equal(d.state.rows.length, 1);
  const v = visits(t), calendar = visits(t), activity = visits(t);
  f.at(3); await v.show('stories', { loading: false, tappableTiles: 0 });
  f.at(4); await v.show('stories', { loading: false, tappableTiles: 1 });
  d.state.opened.current = 'open'; f.at(5); await d.show(false); await v.show('stories', { selected: false });
  const reader = visits(t); f.at(6); await reader.show('detail');
  const detail = api.fetchStoryDetail('open');
  f.at(7); await reader.show('detail', { foreground: false });
  await f.response(1, 8); await f.parse(1, 9, { story: row('open'), events: [{ text: 'Report', eventAt: stamp }] });
  assert.equal((await detail).events.length, 1);
  await reader.show('detail', { foreground: false, loading: false, readableReports: 1 });
  f.at(10); await reader.show('detail'); f.at(11); await reader.show('detail', { loading: false, readableReports: 1 });
  f.at(12); await reader.close(); await d.show(true); assert.equal(f.calls.length, 3);
  assert.equal(d.state.rows[0]!.entityId, 'open'); await v.show('stories', { loading: false, tappableTiles: 1 });
  await f.response(2, 13); await f.parse(2, 14, { stories: [row('fresh')], nextCursor: null });
  assert.equal(d.state.rows[0]!.entityId, 'fresh'); await v.show('stories', { loading: false, tappableTiles: 1 });
  f.at(15); await d.show(false); await v.show('stories', { selected: false, tappableTiles: 1 }); await calendar.show('calendar');
  f.at(16); await calendar.show('calendar', { loading: false, gridReady: false });
  f.at(17); await calendar.show('calendar', { loading: false, gridReady: true });
  f.at(18); await calendar.show('calendar', { selected: false, gridReady: true }); await activity.show('activity');
  f.at(19); await calendar.show('calendar', { selected: false, failed: true }); await activity.show('activity', { loading: false, usefulSections: 0 });
  f.at(20); await activity.show('activity', { loading: false, usefulSections: 1 });
  f.at(21); await activity.close(); await calendar.close(); await v.close();
  const expected: [Route, string, number][] = [['stories','enter',3],['stories','usableCommit',4],['stories','exit',5],['detail','enter',6],['detail','background',7],['detail','resume',10],['detail','usableCommit',11],['detail','exit',12],['stories','enter',12],['stories','usableCommit',12],['stories','exit',15],['calendar','enter',15],['calendar','usableCommit',17],['calendar','exit',18],['activity','enter',18],['activity','usableCommit',20],['activity','exit',21]];
  let n = 25;
  for (const route of ['stories', 'detail', 'calendar', 'activity'] as const) for (const kind of ['empty', 'retry'] as const) {
    f.at(n); await v.show(route); expected.push([route, 'enter', n]);
    f.at(n + 2); await v.show(route, { loading: false, empty: kind === 'empty', failed: kind === 'retry' }); expected.push([route, kind, n + 2]);
    f.at(n + 3); await v.close(); expected.push([route, 'exit', n + 3]); n += 5;
  }
  const s = f.finish(n); assert.deepEqual(s.marks.map(m => [m.route, m.kind, m.at]), expected);
  assert.deepEqual(ordered(s).map(r => [r.route, r.purpose, r.start, r.end]), [['stories','stories',0,2],['detail','detail',6,9],['stories','stories',12,14]]);
});

test('Edition evidence partitions ranked opens while ordinary reads stay silent', async t => {
  const f = environment(t, false); const plain = api.fetchStoriesPage({ ranked: true });
  await f.response(0, 1); await f.parse(0, 2, { stories: [], editionId: 'edition-private' });
  assert.equal((await plain).editionId, 'edition-private'); f.capture?.end();
  assert.equal(f.calls.length, 1); assert.equal(f.sink.length, 0);
  const active = trace.beginFeedTrace?.({ enabled: true, mode: 'benchmark', now: f.now, sink: s => f.sink.push(s), limit: 32 });
  t.after(() => { active?.end(); });
  for (const [i, ranked, edition] of [[1, true, true], [2, true, false], [3, false, true]] as const) {
    f.at(i * 3); const page = api.fetchStoriesPage({ ranked });
    await f.response(i, i * 3 + 1); await f.parse(i, i * 3 + 2, { stories: [], ...(edition ? { editionId: 'edition-private' } : {}) });
    assert.equal((await page).editionId, ranked && edition ? 'edition-private' : undefined);
  }
  assert.equal(f.calls.length, 4); assert.equal(f.calls[0]!.url, f.calls[1]!.url); assert.equal(f.calls[1]!.url, f.calls[2]!.url);
  assert.doesNotMatch(f.calls[3]!.url, /discovery=/); active?.end();
  assert.equal(f.sink.length, 1, 'Only explicit benchmark capture emits a summary');
  assert.deepEqual(ordered(f.sink[0]!).map(r => [r.cohort, r.outcome]), [['rankedEdition', 'empty'], ['rankedWithoutEdition', 'empty'], ['legacy', 'empty']]);
  assert.equal(f.sink[0]!.requests, 3); assert.equal(f.calls.length, 4);
});

test('Traced private inputs are absent from bounded output and disposal isolates late reads', async t => {
  const f = environment(t, true, 16);
  const first = api.fetchStoriesPage({ ranked: true, cursor: 'cursorSentinel' });
  assert.match(f.calls[0]!.url, /cursorSentinel/); await f.response(0, 2);
  await f.parse(0, 4, { stories: [{ ...row('entitySentinel'), latestDevelopment: 'messageSentinel', address: 'addressSentinel', accountKey: 'accountSentinel', authorization: 'authSentinel' }], editionId: 'editionSentinel' });
  assert.equal((await first).stories.length, 1);
  f.at(5); const broken = caught(api.fetchStoriesPage()); await f.response(1, 6); f.at(7);
  f.calls[1]!.body.reject(new SyntaxError('exceptionSentinel')); assert.equal(await broken, 'rejected');
  f.at(8); const invalid = caught(api.fetchStoriesPage()); await f.response(2, 9); await f.parse(2, 10, { stories: 'payloadSentinel' });
  assert.equal(await invalid, 'rejected'); f.at(11); const pending = directChart('coin:instrumentSentinel');
  f.at(12); const rejected = caught(api.fetchStoryDetail('addressSentinel?account=accountSentinel&authorization=authSentinel'));
  assert.match(f.calls[4]!.url, /authSentinel/); f.at(13); f.calls[4]!.wire.reject(new Error('transportSentinel'));
  assert.equal(await rejected, 'rejected'); assert.ok(f.capture, 'Bounded capture must own the active reads');
  assert.ok(f.capture.retained() > 0 && f.capture.retained() <= 16);
  const s = f.finish(15); assert.equal(s.requests, 5);
  assert.deepEqual(ordered(s).map(r => [r.purpose, r.start, r.response, r.end, r.outcome]), [['stories',0,2,4,'success'],['stories',5,6,7,'invalid'],['stories',8,9,10,'invalid'],['tileCandles',11,undefined,15,'unfinished'],['detail',12,undefined,13,'rejected']]);
  const serialized = JSON.stringify(f.sink); assert.doesNotMatch(serialized, /sentinel|https?:|markets=|authorization|SyntaxError|latestDevelopment/i);
  assert.equal(f.capture.retained(), 0);
  const later: Summary[] = [];
  const next = trace.beginFeedTrace!({ enabled: true, mode: 'benchmark', now: f.now, sink: value => later.push(value), limit: 16 });
  await f.response(3, 19); await f.parse(3, 20, { symbol: 'coin:instrumentSentinel', interval: '1h', candles: [] }); assert.deepEqual(await pending, []);
  for (let i = 0; i < 25; i++) {
    const page = api.fetchStoriesPage({ cursor: 'privateSentinel' + i }); await f.response(5 + i, 21 + i * 2); await f.parse(5 + i, 22 + i * 2, { stories: [] }); await page;
    assert.ok(next.retained() <= 16);
  }
  f.capture.end(); next.end(); assert.equal(JSON.stringify(f.sink), serialized);
  assert.equal(f.capture.retained(), 0); assert.equal(next.retained(), 0); assert.equal(later.length, 1);
  const fresh = later[0]!; assert.equal(fresh.requests, 25); assert.equal(fresh.peak, 1);
  assert.ok(fresh.reads.length > 0 && fresh.reads.length + fresh.marks.length + fresh.decisions.length <= 16);
  assert.ok(fresh.reads.every(r => r.purpose === 'stories' && r.outcome === 'empty'));
  assert.doesNotMatch(JSON.stringify(later), /sentinel/i); assert.notEqual(fresh.journey, s.journey); assert.equal(f.calls.length, 30);
});