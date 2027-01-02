import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useFeedSection } from './use-feed-section';
import { useReportPages } from './use-report-pages';
import { fetchCalendar } from './calendar.api';
import { groupStoryDays, useStoryDays } from './use-story-days';
import { useStoryDetail } from './use-story-detail';
import { FEED_HOME_STORAGE_KEYS } from './feed-section-cache';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

// AsyncStorage is a native module and cannot load under `tsx`: stub it before
// the first persistence call, the features/chain/activation.test.ts way. The
// backing is a real key/value map, not a spy.
const disk = new Map<string, string>();
let failNextRead = false;
const asyncStorageId = require.resolve('@react-native-async-storage/async-storage');
require.cache[asyncStorageId] = {
  id: asyncStorageId,
  filename: asyncStorageId,
  loaded: true,
  exports: {
    __esModule: true,
    default: {
      getItem: async (key: string) => {
        if (failNextRead) {
          failNextRead = false;
          throw new Error('simulated storage read failure');
        }
        return disk.get(key) ?? null;
      },
      setItem: async (key: string, value: string) => { disk.set(key, value); },
      removeItem: async (key: string) => { disk.delete(key); },
    },
  },
} as never;

/** Persists an envelope the way the app writes one, ready for a hook mount to read. */
function seedSaved(key: string, payload: unknown, savedAt = Date.now()) {
  disk.set(key, JSON.stringify({ version: 1, savedAt, payload }));
}

/** Drains the read-then-fetch microtask chain of a mount inside act. */
async function settle() {
  for (let hop = 0; hop < 20; hop += 1) await Promise.resolve();
}

test('module polls apply silently; errors retain readable data; late cancelled results cannot replace it', async () => {
  let next: () => Promise<string[]> = async () => ['old'];
  const fetcher = () => next();
  let section!: ReturnType<typeof useFeedSection<string[]>>;
  function Harness() { section = useFeedSection(fetcher); return null; }
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(createElement(Harness)); });
  assert.deepEqual(section.data, ['old']);
  // A queued poll returning fresh data updates the section in place (#797):
  // no pending queue to apply, and no loading flash.
  next = async () => ['new', 'old'];
  await act(async () => { await section.load(true); });
  assert.deepEqual(section.data, ['new', 'old']);
  assert.equal(section.loading, false);
  next = async () => { throw new Error('offline'); };
  await act(async () => { await section.load(); });
  assert.deepEqual(section.data, ['new', 'old']);
  assert.equal(section.error, 'offline');
  let resolveOld!: (value: string[]) => void;
  next = () => new Promise((resolve) => { resolveOld = resolve; });
  let oldRequest!: Promise<void>;
  await act(async () => { oldRequest = section.load(); });
  next = async () => ['recovered'];
  await act(async () => { await section.load(); resolveOld(['obsolete']); await oldRequest; });
  assert.deepEqual(section.data, ['recovered']);
  assert.equal(section.error, null);
  await act(async () => renderer.unmount());
});

test('report polling keeps the wider latest-updates page, deduplicates overlap, and retries a failed tail', async () => {
  const original = globalThis.fetch;
  let total = 30;
  let failWider = false;
  const limits: number[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.match(url.pathname, /\/latest-updates$/);
    assert.equal(url.searchParams.get('offset'), null);
    const limit = Number(url.searchParams.get('limit'));
    limits.push(limit);
    if (limit > 20 && failWider) return new Response('nope', { status: 503 });
    const count = Math.min(total, limit);
    const updates = Array.from({ length: count }, (_, index) => {
      const id = total - index;
      return {
        id: String(id),
        entitySlug: `entity-${id}`,
        entityName: `Entity ${id}`,
        entityType: 'asset',
        headline: `Report ${id}`,
        whatHappened: 'Summary',
        howWeGotHere: 'Background',
        whatToWatch: 'Next',
        publishedAt: new Date(Date.UTC(2026, 9, 6) + id * 1000).toISOString(),
        sources: [],
      };
    });
    return Response.json({ updates });
  };
  let pages!: ReturnType<typeof useReportPages>;
  function Harness() { pages = useReportPages(); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(Harness)); });
    assert.equal(pages.items.length, 20);
    assert.equal(pages.items[0]?.id, '30');
    await act(async () => { await pages.loadMore(); });
    assert.equal(pages.items.length, 30);
    total = 32;
    // The five-minute poll applies in place (#797): no pending queue to clear.
    await act(async () => { await pages.refresh(true); });
    assert.equal(pages.items.length, 32);
    assert.equal(pages.items[0]?.id, '32');
    assert.equal(new Set(pages.items.map((item) => item.id)).size, 32);
    failWider = true;
    await act(async () => { await pages.loadMore(); });
    assert.ok(pages.olderError);
    assert.equal(pages.items.length, 32);
    failWider = false;
    await act(async () => { await pages.loadMore(); });
    assert.equal(pages.olderError, null);
    assert.equal(pages.items.length, 32);
    assert.equal(new Set(pages.items.map((item) => item.id)).size, 32);
    assert.deepEqual(limits, [20, 30, 20, 30, 30]);
  } finally { if (renderer) await act(async () => renderer.unmount()); globalThis.fetch = original; }
});

test('calendar adapter distinguishes 503 unavailable from a successful empty period and rejects a wrong range', async () => {
  const original = globalThis.fetch;
  const result = { range: { from: '2026-10-06', to: '2026-10-06', timeZone: 'UTC' }, events: [], sources: [], status: 'unavailable' };
  try {
    globalThis.fetch = async () => Response.json(result, { status: 503 });
    assert.equal((await fetchCalendar('2026-10-06', '2026-10-06')).status, 'unavailable');
    globalThis.fetch = async () => Response.json({ ...result, status: 'ready' });
    assert.equal((await fetchCalendar('2026-10-06', '2026-10-06')).status, 'ready');
    await assert.rejects(fetchCalendar('2026-10-07', '2026-10-07'), /could not be loaded/);
  } finally { globalThis.fetch = original; }
});

test('spot quote refresh stays on the linked coin, preserves reading state and ignores background results', async () => {
  const original = globalThis.fetch;
  const requests: URL[] = [];
  const asOf = new Date(Date.now() - 60_000).toISOString();
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    requests.push(url);
    if (url.pathname === '/market/snapshots') return Response.json({items:[
      {assetKey:'wrapped-bitcoin', priceUsd:1, asOf, stale:false},
      {assetKey:'bitcoin', priceUsd:48000, asOf, change24hPct:2, stale:false},
    ]});
    return Response.json({
      story:{storySlug:'bitcoin', name:'Bitcoin', latestDevelopment:'Latest', eventCount:2, updatedAt:asOf,
        markets:[{symbol:'coin:bitcoin',displaySymbol:'BTC',displayName:'Bitcoin',rank:1,price:null}]},
      events:[{text:'Event',eventAt:asOf}],
    });
  };
  let story!: ReturnType<typeof useStoryDetail>;
  function Harness() { story = useStoryDetail('bitcoin'); return null; }
  let view!: ReactTestRenderer;
  try {
    await act(async () => { view = create(createElement(Harness)); });
    const previous = story.detail;
    await act(async () => { await story.refreshMarkets(true, () => false); });
    assert.equal(story.detail, previous);
    await act(async () => { await story.refreshMarkets(true); });
    assert.equal(story.detail?.story.markets[0]?.price,48000);
    assert.equal(story.detail?.events,previous?.events);
    assert.equal(story.detail?.pagination,previous?.pagination);
    assert.deepEqual(requests.slice(1).map(url => url.searchParams.get('assets')),['bitcoin','bitcoin']);
  } finally {
    await act(async () => { view.unmount(); });
    globalThis.fetch = original;
  }
});

test('V5 resolves a selected report beyond page one, keeps it through overlap and refresh, and drops withdrawn data', async () => {
  const original = globalThis.fetch;
  const itemId = '30000000-0000-4000-8000-000000000001';
  const eventAt = '2026-12-11T00:15:00Z';
  const source = { kind: 'original', itemId, revision: '1', publisher: 'News', label: 'Document', link: null,
    publishedAt: eventAt, observedAt: eventAt, availableAt: eventAt };
  const item = { id: itemId, itemId, eventAt, revision: '1', text: 'Original', sources: [source],
    report: { headline: 'Edited', summary: 'Withdrawn summary', itemId, revision: '1' } };
  const newer = { id: 'newer', eventAt: '2026-12-11T02:00:00Z', text: 'Newer' };
  const first = { id: 'first', eventAt: '2026-12-11T01:00:00Z', text: 'First' };
  const story = { storySlug: 'orchard', entityId: 'tree', name: 'Orchard', latestDevelopment: newer.text,
    updatedAt: newer.eventAt, eventCount: 21 };
  const requests: string[] = [];
  let mode = 'initial';
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/items/' + itemId)) {
      requests.push('direct');
      return mode === 'missing' ? new Response(null, { status: 404 }) :
        Response.json({ storySlug: story.storySlug, entityId: story.entityId, item });
    }
    const offset = Number(url.searchParams.get('offset'));
    requests.push(String(offset));
    if (mode === 'failed') return new Response(null, { status: 503 });
    if (mode === 'initial') return Response.json({ story, events: offset ? [first, item] : [first],
      pagination: { total: 21, offset, limit: 20, nextOffset: offset ? null : 20, hasMore: !offset } });
    const visible = mode === 'missing' ? [] : [mode === 'revoked' ? { ...item, report: null, sources: [] } : item];
    return Response.json({ story, events: [newer, first, ...visible],
      pagination: { total: 3, offset: 0, limit: 20, nextOffset: null, hasMore: false } });
  };
  let state!: ReturnType<typeof useStoryDetail>;
  function Harness({ id }: { id?: string }) { state = useStoryDetail('orchard', { itemId: id }); return null; }
  let view!: ReactTestRenderer;
  try {
    await act(async () => { view = create(createElement(Harness, { id: itemId })); });
    assert.deepEqual(requests, ['0', 'direct']);
    assert.equal(state.selectedEvent?.report?.headline, 'Edited');
    assert.equal(state.expanded, true);
    assert.equal(state.detail?.detachedId, itemId);
    await act(async () => { await state.loadEarlierMemories(); });
    assert.deepEqual(requests, ['0', 'direct', '20']);
    assert.deepEqual(state.detail?.events.map(e => e.id), ['first', itemId]);
    assert.equal(state.detail?.detachedId, undefined);
    mode = 'newer';
    await act(async () => { await state.retry(); });
    assert.deepEqual(state.detail?.events.map(e => e.id), ['newer', 'first', itemId]);
    assert.equal(state.selectedEvent?.itemId, itemId);
    mode = 'failed';
    const previous = state.detail;
    await act(async () => { await state.retry(); });
    assert.equal(state.detail, previous);
    assert.equal(state.refreshError, true);
    mode = 'revoked';
    await act(async () => { await state.retry(); });
    assert.equal(state.selectedEvent?.text, 'Original');
    assert.doesNotMatch(JSON.stringify(state.detail), /Withdrawn summary|Document/);
    mode = 'missing';
    await act(async () => { await state.retry(); });
    assert.equal(state.unavailable, true);
    assert.equal(state.detail, null);
    await act(async () => { view.update(createElement(Harness, { key: 'default' })); });
    assert.equal(state.selectedEvent?.id, 'newer');
    await act(async () => { state.selectEvent(state.detail!.events[1]!); });
    await act(async () => { await state.retry(); });
    assert.equal(state.selectedEvent?.id, 'first');
  } finally { if (view) await act(async () => view.unmount()); globalThis.fetch = original; }
});

test('V5 complete history, price retries and superseded direct reads respect current report visibility', async () => {
  const original = globalThis.fetch;
  const itemId = '3a000000-0000-4000-8000-000000000001';
  const eventAt = '2026-12-11T00:15:00Z';
  const source = { kind: 'original', itemId, revision: '1', publisher: 'News', label: 'Withdrawn document', link: null,
    publishedAt: eventAt, observedAt: eventAt, availableAt: eventAt };
  const a = { id: itemId, itemId, eventAt, revision: '1', text: 'Original A', sources: [source],
    report: { headline: 'Edited', summary: 'Withdrawn summary', itemId, revision: '1' } };
  const b = { id: '3b000000-0000-4000-8000-000000000002', eventAt: '2026-12-11T00:01:00Z', text: 'Original B' };
  const story = { storySlug: 'orchard', entityId: 'tree', name: 'Orchard', latestDevelopment: a.text,
    updatedAt: eventAt, eventCount: 2, markets: [{ symbol: 'ABC', displaySymbol: 'ABC', displayName: 'ABC', rank: 1, price: null }] };
  const page = (events: unknown[], total = events.length, offset = 0, entityId = 'tree') => {
    const hasMore = offset + events.length < total;
    return Response.json({ story: { ...story, entityId, eventCount: total }, events, pagination: {
      limit: events.length, offset, total, hasMore, nextOffset: hasMore ? offset + events.length : null } });
  };
  const head = { id: 'new', eventAt: '2026-12-12T00:15:00Z', text: 'New arrival' };
  let read = () => page([a, b]);
  let exact = async () => new Response(null, { status: 503 });
  let limit = '';
  let directReads = 0;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.includes('/items/')) {
      assert.equal(url.pathname.split('/').at(-1), itemId);
      directReads++;
      return exact();
    }
    limit = url.searchParams.get('limit')!;
    return read();
  };
  let state!: ReturnType<typeof useStoryDetail>;
  function Harness() { state = useStoryDetail('orchard', { itemId: itemId.toUpperCase() }); return null; }
  let view!: ReactTestRenderer;
  const mount = async (key: string) => {
    await act(async () => {
      const element = createElement(Harness, { key });
      if (view) view.update(element);
      else view = create(element);
    });
    assert.equal(state.selectedEvent?.report?.summary, 'Withdrawn summary');
  };
  try {
    await mount('complete');
    read = () => page([b]);
    await act(async () => { await state.retry(); });
    assert.equal(state.unavailable, true);
    assert.equal(state.detail === null, true);
    assert.equal(directReads, 0, 'a complete page is definitive, even when exact reads would fail');

    read = () => page([a, b]);
    await mount('quote');
    read = () => page([{ ...a, report: null, sources: [] }], 2);
    await act(async () => { await state.refreshMarkets(false); });
    assert.equal(limit, '1');
    assert.equal(state.selectedEvent?.text, 'Original A');
    assert.deepEqual(state.detail?.events.map(event => event.id), [a.id, b.id]);
    assert.doesNotMatch(JSON.stringify(state.detail), /Withdrawn/);
    read = () => page([a], 2, 0, 'different');
    await act(async () => { await state.refreshMarkets(false); });
    assert.equal(state.unavailable, true);
    assert.equal(state.detail, null);

    for (const path of ['refresh', 'pagination']) {
      read = () => path === 'pagination' ? page([head, b], 3) : page([a, b]);
      exact = async () => Response.json({ storySlug: 'orchard', entityId: 'tree', item: a });
      await mount(path);
      read = () => path === 'pagination' ? page([b], 3, 2) : page([head, b], 3);
      let release!: (response: Response) => void;
      const pending = new Promise<Response>(resolve => { release = resolve; });
      exact = () => pending;
      const before: number = directReads;
      let work!: Promise<void>;
      await act(async () => { work = path === 'pagination' ? state.loadEarlierMemories() : state.retry(); });
      assert.equal(directReads, before + 1);
      await act(async () => { state.selectEvent(state.detail!.events.find(event => event.id === b.id)!); });
      await act(async () => { release(new Response(null, { status: 404 })); await work; });
      assert.equal(state.selectedEvent?.id, b.id);
      assert.equal(state.expanded, true);
      assert.equal(state.unavailable, false);
      assert.equal(state.refreshError || state.loadMoreError, false);
      assert.doesNotMatch(JSON.stringify(state.detail), /Withdrawn/);
    }
  } finally { if (view) await act(async () => view.unmount()); globalThis.fetch = original; }
});

test('V5 commits withdrawals before the next await and a newer price read invalidates an older history window', async () => {
  const original = globalThis.fetch;
  const row = (rank: number) => {
    const itemId = '30000000-0000-4000-8000-' + String(rank).padStart(12, '0');
    const eventAt = new Date(Date.UTC(2026, 11, 11, 12, rank > 100 ? 200 - rank : -rank)).toISOString();
    return { id: itemId, itemId, eventAt, revision: '1', text: 'Original ' + rank, sources: [
      { kind: 'original', itemId, revision: '1', publisher: 'News', label: 'Document ' + rank, link: null,
        publishedAt: eventAt, observedAt: eventAt, availableAt: eventAt }],
      report: { headline: 'Title ' + rank, summary: 'Summary ' + rank, itemId, revision: '1' } };
  };
  const head = Array.from({ length: 20 }, (_, i) => row(i + 1));
  const a = head[18]!;
  const b = head[19]!;
  const withdrawn = { ...a, report: null, sources: [] };
  const newer = Array.from({ length: 20 }, (_, i) => row(i + 101));
  const page = (events: unknown[], total: number, offset = 0) => {
    const hasMore = offset + events.length < total;
    return Response.json({ story: { storySlug: 'orchard', entityId: 'tree', name: 'Orchard', latestDevelopment: 'Latest',
      updatedAt: a.eventAt, eventCount: total, markets: [{ symbol: 'ABC', displaySymbol: 'ABC', displayName: 'ABC', rank: 1, price: null }] },
      events, pagination: { limit: events.length, offset, total, hasMore, nextOffset: hasMore ? offset + events.length : null } });
  };
  const failed = () => new Response(null, { status: 503 });
  let read: (url: URL) => Response | Promise<Response>;
  globalThis.fetch = async input => read(new URL(String(input)));
  let state!: ReturnType<typeof useStoryDetail>;
  function Harness({ id }: { id: string }) { state = useStoryDetail('orchard', { itemId: id }); return null; }
  let view!: ReactTestRenderer;
  const mount = async (key: string, id: string) => {
    read = () => page(head, 21);
    await act(async () => {
      const element = createElement(Harness, { key, id });
      if (view) view.update(element);
      else view = create(element);
    });
  };
  try {
    for (const outcome of ['removed', 'revised']) {
      await mount(outcome, a.id);
      let release!: (response: Response) => void;
      const held = new Promise<Response>(resolve => { release = resolve; });
      read = url => url.pathname.endsWith(a.id) ? held : url.pathname.endsWith(b.id) ? failed() : page(newer, 21);
      let pending!: Promise<void>;
      await act(async () => { pending = state.retry(); });
      await act(async () => { state.selectEvent(state.detail!.events[19]!); });
      await act(async () => {
        release(outcome === 'removed' ? new Response(null, { status: 404 }) :
          Response.json({ entityId: 'tree', storySlug: 'orchard', item: withdrawn }));
        await pending;
      });
      assert.equal(state.refreshError, true);
      assert.equal(state.selectedEvent?.id, b.id);
      assert.equal(state.detail?.events.some(event => event.id === a.id), outcome === 'revised');
      assert.doesNotMatch(JSON.stringify(state.detail), /Summary 19|Document 19/);
    }
    await mount('aborted', b.id);
    let release!: (response: Response) => void;
    const direct = new Promise<Response>(resolve => { release = resolve; });
    read = url => url.pathname.endsWith(b.id) ? direct : page([row(0), ...head.slice(0, 18), withdrawn], 21);
    let pending!: Promise<void>;
    await act(async () => { pending = state.retry(); });
    assert.doesNotMatch(JSON.stringify(state.detail), /Summary 19|Document 19/);
    read = failed;
    await act(async () => { await state.retry(); });
    await act(async () => { release(failed()); await pending; });
    assert.equal(state.refreshError, true);
    assert.doesNotMatch(JSON.stringify(state.detail), /Summary 19|Document 19/);

    const first = head[0]!;
    const older = row(21);
    const assertFirstWithdrawn = () => {
      const event = state.detail?.events[0];
      assert.equal(event?.id, first.id);
      assert.equal(event?.report, null);
      assert.deepEqual(event?.sources, []);
    };
    for (const outcome of ['success', 'error']) {
      await mount('marker-' + outcome, first.id);
      assert.equal(state.selectedEvent?.report?.summary, first.report.summary);
      assert.equal(state.selectedEvent?.sources?.[0]?.label, 'Document 1');
      const exact = new Promise<Response>(resolve => { release = resolve; });
      read = url => url.pathname.endsWith(older.id) ? exact : page([{ ...first, report: null, sources: [] }], 21);
      let opening!: Promise<boolean>;
      await act(async () => { opening = state.openMarker(older.id, older.eventAt, new AbortController().signal); });
      await act(async () => { await state.refreshMarkets(false); });
      assert.equal(state.selectedEvent?.id, first.id);
      assertFirstWithdrawn();
      await act(async () => {
        if (outcome === 'error') {
          release(failed());
          await assert.rejects(opening);
        } else {
          release(Response.json({ entityId: 'tree', storySlug: 'orchard', item: older }));
          assert.equal(await opening, true);
        }
      });
      assert.equal(state.selectedEvent?.id, outcome === 'error' ? first.id : older.id);
      assertFirstWithdrawn();
      assert.equal(state.detail?.pagination.nextOffset, 20);
    }

    await mount('price', head[0]!.id);
    const tail = new Promise<Response>(resolve => { release = resolve; });
    read = url => url.searchParams.get('offset') === '20' ? tail : page([head[0]], 1);
    await act(async () => { pending = state.loadEarlierMemories(); });
    assert.equal(state.loadingMore, true);
    await act(async () => { await state.refreshMarkets(false); });
    assert.equal(state.loadingMore, false);
    assert.equal(state.detail?.events.length, 1);
    await act(async () => { release(page([row(21)], 21, 20)); await pending; });
    assert.deepEqual(state.detail?.events.map(item => item.id), [head[0]!.id]);
    assert.equal(state.detail?.pagination.total, 1);
  } finally { if (view) await act(async () => view.unmount()); globalThis.fetch = original; }
});

test('V5 direct and paginated reads update active assets without promoting report-time links', async () => {
  const original = globalThis.fetch;
  const id = '00000000-0000-4000-8000-000000000090';
  const primary = { assetId: id, name: 'Orchard', type: 'stock', symbol: 'ORC', role: 'primary', instrument: null };
  const related = { ...primary, role: 'secondary', assetId: '00000000-0000-4000-8000-000000000004',
    sourceItemId: id, category: 'reaction', reason: 'Earlier link', observedAt: new Date(Date.now() - 60000).toISOString(),
    expiresAt: new Date(Date.now() + 60000).toISOString() };
  const story = { entityId: 'e', storySlug: 'news', name: 'News', eventCount: 21,
    latestDevelopment: 'Latest', updatedAt: '2026-12-14T00:00:00Z' };
  const item = { id, itemId: id, revision: '1', eventAt: '2026-12-13T12:30:00Z', text: 'Report',
    report: null, sources: [], itemAssets: [primary, related] };
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/items/' + id))
      return Response.json({ entityId: 'e', storySlug: 'news', item, currentAssets: [primary] });
    const tail = url.searchParams.get('offset') === '20';
    return Response.json({ story: { ...story, currentAssets: tail ? [] : [primary, related] },
      events: tail ? [item] : [{ id: 'first', text: 'First', eventAt: story.updatedAt }],
      pagination: { offset: tail ? 20 : 0, total: 21, limit: 20, nextOffset: tail ? null : 20, hasMore: !tail } });
  };
  let state!: ReturnType<typeof useStoryDetail>;
  function Harness() { state = useStoryDetail('news', { itemId: id }); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(Harness)); });
    assert.deepEqual(state.detail?.story.currentAssets, [primary]);
    assert.deepEqual(state.selectedEvent?.itemAssets, [primary, related]);
    await act(async () => { await state.loadEarlierMemories(); });
    assert.deepEqual(state.detail?.story.currentAssets, []);
    assert.deepEqual(state.selectedEvent?.itemAssets, [primary, related]);
  } finally { if (renderer) await act(async () => renderer.unmount()); globalThis.fetch = original; }
});

test('an exact item that rebinds a reused instrument cannot inherit a price or a pending spot quote', async () => {
  const original = globalThis.fetch;
  const id = '00000000-0000-4000-8000-000000000098';
  const instrument = { provider: 'coingecko', market: 'spot', instrumentId: 'orchard', currency: 'USD', baseUnit: 'ORC' };
  const old = { role: 'primary', assetId: '00000000-0000-4000-8000-000000000021', name: 'Orchard', symbol: 'ORC', type: 'coin', instrument };
  const replacement = { ...old, assetId: '00000000-0000-4000-8000-000000000022' };
  const story = { entityId: 'e', storySlug: 'news', name: 'News', eventCount: 21, currentAssets: [old],
    latestDevelopment: 'Latest', updatedAt: '2026-12-14T00:00:00Z', markets: [{ symbol: 'coin:orchard', rank: 1,
      displayName: 'Orchard', displaySymbol: 'ORC', price: 40, asOf: new Date(Date.now() - 3000).toISOString() }] };
  const item = { id, itemId: id, revision: '1', eventAt: '2026-12-13T12:30:00Z', text: 'Report', report: null, sources: [] };
  let release!: (response: Response) => void;
  const quote = new Promise<Response>(resolve => { release = resolve; });
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/items/' + id)) return Response.json({ entityId: 'e', storySlug: 'news', item, currentAssets: [replacement] });
    if (url.pathname.endsWith('/snapshots')) return quote;
    return Response.json({ story, events: [{ id: 'first', text: 'First', eventAt: story.updatedAt }],
      pagination: { offset: 0, total: 21, limit: 20, nextOffset: 20, hasMore: true } });
  };
  let state!: ReturnType<typeof useStoryDetail>;
  function Harness() { state = useStoryDetail('news', {}); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(Harness)); });
    let request!: Promise<void>;
    await act(async () => { request = state.refreshMarkets(true); });
    await act(async () => { await state.openMarker(id, item.eventAt, new AbortController().signal); });
    assert.deepEqual(state.detail?.story.currentAssets, [replacement]);
    assert.equal(state.detail?.story.markets[0]?.price, null);
    await act(async () => {
      release(Response.json({ items: [{ assetKey: 'orchard', stale: false, priceUsd: 44, asOf: new Date().toISOString() }] }));
      await request;
    });
    assert.equal(state.detail?.story.markets[0]?.price, null);
    const current = { ...replacement, instrument: { ...instrument, instrumentId: 'orchard-two' } };
    globalThis.fetch = async () => Response.json({ story: { ...story, currentAssets: [current],
      markets: [{ ...story.markets[0], symbol: 'coin:orchard-two', price: 7 }] }, events: [item] });
    await act(async () => { await state.refreshMarkets(false); });
    assert.equal(state.detail?.story.markets[0]?.symbol, 'coin:orchard-two');
    assert.equal(state.detail?.story.markets[0]?.price, 7);
  } finally { if (renderer) await act(async () => renderer.unmount()); globalThis.fetch = original; }
});

test('a late perpetual price page cannot restore withdrawn bindings or clear a newer exact report', async () => {
  const original = globalThis.fetch;
  const id = '00000000-0000-4000-8000-000000000098';
  const instrument = { provider: 'hyperliquid', market: 'perp', instrumentId: 'ORC', currency: 'USD', baseUnit: 'ORC' };
  const old = { role: 'primary', assetId: '00000000-0000-4000-8000-000000000021', name: 'Orchard', symbol: 'ORC', type: 'coin', instrument };
  const replacement = { ...old, assetId: '00000000-0000-4000-8000-000000000022' };
  const item = { id, itemId: id, revision: '1', eventAt: '2026-12-13T12:30:00Z', text: 'Report', report: null, sources: [] };
  const secondary = { ...replacement, role: 'secondary', symbol: 'REL', instrument: { ...instrument, instrumentId: 'REL' },
    sourceItemId: id, category: 'reaction', reason: 'Related', observedAt: new Date(Date.now() - 60000).toISOString(),
    expiresAt: new Date(Date.now() + 60000).toISOString() };
  const page = (price: number | null, currentAssets = [old]) => Response.json({
    story: { entityId: 'e', storySlug: 'news', name: 'News', eventCount: 21, currentAssets,
      latestDevelopment: 'Latest', updatedAt: '2026-12-14T00:00:00Z', markets: [{ symbol: 'ORC', rank: 1,
        displayName: 'Orchard', displaySymbol: 'ORC', price, asOf: price ? new Date().toISOString() : null }] },
    events: [{ id: 'first', text: 'First', eventAt: '2026-12-14T00:00:00Z' }],
    pagination: { offset: 0, total: 21, limit: price ? 1 : 20, nextOffset: price ? 1 : 20, hasMore: true },
  });
  let state!: ReturnType<typeof useStoryDetail>;
  let chartController!: AbortController;
  function Chart({ revision }: { revision: number }) {
    useLayoutEffect(() => {
      const controller = new AbortController();
      chartController = controller;
      return () => controller.abort();
    }, [revision]);
    return null;
  }
  function Harness() {
    state = useStoryDetail('news', {});
    const asset = state.detail?.story.currentAssets?.[0];
    return asset ? createElement(Chart, { key: asset.assetId, revision: state.selectionRevision }) : null;
  }
  let renderer!: ReactTestRenderer;
  try {
    for (const scenario of ['revoked', 'rebound', 'missing', 'quote-first', 'marker-then-quote', 'marker-then-item',
      'marker-withdrawal', 'marker-remove', 'marker-rebind', 'marker-explicit-abort', 'marker-reselect',
      'marker-secondary', 'marker-secondary-error', 'error', 'abort']) {
      const markerFirst = scenario.startsWith('marker-');
      const checkCancellation = markerFirst && !scenario.startsWith('marker-then-');
      const secondaryChange = scenario.startsWith('marker-secondary');
      const itemFails = scenario === 'error' || scenario === 'marker-withdrawal' || scenario === 'marker-secondary-error';
      const initialAssets = secondaryChange ? [old, secondary] : [old];
      const quoteFirst = scenario === 'quote-first' || scenario === 'marker-then-quote';
      const currentAssets = scenario === 'revoked' ? [] : [replacement];
      let release!: (response: Response) => void;
      const quote = new Promise<Response>(resolve => { release = resolve; });
      let resolveItem!: () => void;
      const itemGate = new Promise<void>(resolve => { resolveItem = resolve; });
      let itemSignal!: AbortSignal;
      globalThis.fetch = async (input, options) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/items/' + id)) {
          itemSignal = options?.signal as AbortSignal;
          await itemGate;
          if (itemFails) return new Response(null, { status: 503 });
          return Response.json({ entityId: 'e', storySlug: 'news', item,
            currentAssets: checkCancellation ? initialAssets : currentAssets });
        }
        if (url.searchParams.get('limit') === '1') return quote;
        return page(null, initialAssets);
      };
      await act(async () => {
        const element = createElement(Harness, { key: scenario });
        if (renderer) renderer.update(element);
        else renderer = create(element);
      });
      const pagination = state.detail?.pagination;
      const controller = chartController;
      let request!: Promise<void>;
      const retryPrice = async () => { request = state.refreshMarkets(false); };
      if (!markerFirst && scenario !== 'error' && scenario !== 'abort') await act(retryPrice);
      let opening!: Promise<boolean>;
      let jumps = 0;
      await act(async () => { opening = state.openMarker(id, item.eventAt, controller.signal, () => { jumps++; }); });
      if (markerFirst) await act(retryPrice);
      if (checkCancellation) {
        const removed = scenario === 'marker-withdrawal' || scenario === 'marker-remove';
        const chartSurvives = secondaryChange || scenario === 'marker-reselect';
        const confirmed = removed ? [] : chartSurvives ? [old] : [replacement];
        assert.deepEqual(state.detail?.story.currentAssets, initialAssets);
        await act(async () => {
          release(page(44, confirmed));
          await request;
          if (scenario === 'marker-explicit-abort') {
            assert.equal(controller.signal.aborted, false);
            controller.abort();
            assert.equal(itemSignal.aborted, true);
            resolveItem();
            assert.equal(await opening, false);
          }
        });
        assert.deepEqual(state.detail?.story.currentAssets, confirmed);
        assert.equal(controller.signal.aborted, !chartSurvives);
        assert.equal(itemSignal.aborted, !chartSurvives);
        if (scenario === 'marker-reselect') {
          await act(async () => { state.selectEvent(state.selectedEvent!, false); });
          assert.equal(itemSignal.aborted, true);
        }
        if (scenario !== 'marker-explicit-abort') await act(async () => {
          resolveItem();
          if (itemFails) await assert.rejects(opening);
          else assert.equal(await opening, scenario === 'marker-secondary');
        });
        assert.deepEqual(state.detail?.story.currentAssets, confirmed);
        assert.equal(state.selectedEvent?.id, scenario === 'marker-secondary' ? id : 'first');
        assert.equal(jumps, scenario === 'marker-secondary' ? 1 : 0);
        assert.deepEqual(state.detail?.pagination, pagination);
        if (!removed) assert.equal(state.detail?.story.markets[0]?.price, 44);
        continue;
      }
      if (scenario === 'error' || scenario === 'abort') {
        if (scenario === 'abort') {
          controller.abort();
          assert.equal(itemSignal.aborted, true);
        }
        await act(async () => {
          resolveItem();
          if (scenario === 'error') await assert.rejects(opening);
          else assert.equal(await opening, false);
        });
        assert.equal(state.selectedEvent?.id, 'first');
        globalThis.fetch = async () => page(45, [replacement]);
        await act(async () => { await state.refreshMarkets(false); });
        assert.deepEqual(state.detail?.story.currentAssets, [replacement]);
        assert.equal(state.detail?.story.markets[0]?.price, 45);
        continue;
      }
      const finishItem = async () => { resolveItem(); assert.equal(await opening, true); };
      if (!quoteFirst) {
        await act(finishItem);
        assert.deepEqual(state.detail?.story.currentAssets, currentAssets);
      }
      await act(async () => {
        release(scenario === 'missing' ? new Response(null, { status: 404 }) : page(44));
        await request;
      });
      if (scenario === 'marker-then-quote') {
        assert.equal(controller.signal.aborted, false);
        assert.equal(itemSignal.aborted, false);
        assert.equal(state.detail?.story.markets[0]?.price, 44);
      }
      if (quoteFirst) await act(finishItem);
      assert.equal(jumps, 1);
      assert.deepEqual(state.detail?.story.currentAssets, currentAssets);
      assert.equal(state.detail?.story.markets[0]?.price, null);
      assert.equal(state.selectedEvent?.id, id);
      assert.equal(state.unavailable, false);
      assert.equal(state.detail?.detachedId, id);
      assert.deepEqual(state.detail?.pagination, pagination);
      if (markerFirst) {
        globalThis.fetch = async () => page(45, currentAssets);
        await act(async () => { await state.refreshMarkets(false); });
        assert.equal(state.detail?.story.markets[0]?.price, 45);
        assert.equal(state.selectedEvent?.id, id);
        assert.deepEqual(state.detail?.pagination, pagination);
      }
    }
  } finally { if (renderer) await act(async () => renderer.unmount()); globalThis.fetch = original; }
});

test('V5 opens an older marker only by its exact entity, item and event time, without changing pagination', async () => {
  const original = globalThis.fetch;
  const id = '00000000-0000-4000-8000-000000000030';
  const eventAt = '2026-12-13T12:30:00Z';
  const story = { entityId: 'e', storySlug: 'news', name: 'News', eventCount: 30,
    latestDevelopment: 'Latest', updatedAt: '2026-12-14T00:00:00Z' };
  const older = { id, itemId: id, revision: '1', eventAt, text: 'Older item', report: null, sources: [] };
  const rows = Array.from({ length: 20 }, (_, n) => ({ id: String(n), text: 'Report ' + n, eventAt: story.updatedAt }));
  const exact = () => Response.json({ entityId: 'e', storySlug: 'news', item: older });
  let reply: () => Response | Promise<Response> = exact;
  globalThis.fetch = async input => new URL(String(input)).pathname.endsWith('/items/' + id)
    ? reply() : Response.json({ story, events: rows, pagination: { offset: 0, total: 30, limit: 20, nextOffset: 20, hasMore: true } });
  let state!: ReturnType<typeof useStoryDetail>;
  function Harness() { state = useStoryDetail('news', {}); return null; }
  let renderer!: ReactTestRenderer;
  let scrolls = 0;
  const controller = new AbortController();
  const open = (time: string) => state.openMarker(id, time, controller.signal, () => { scrolls++; });
  try {
    await act(async () => { renderer = create(createElement(Harness)); });
    const first = state.selectedEvent;
    await act(async () => { assert.equal(await open(story.updatedAt), false); });
    assert.equal(state.selectedEvent, first);
    let release!: (response: Response) => void;
    reply = () => new Promise<Response>(resolve => { release = resolve; });
    let pending!: Promise<boolean>;
    for (const reopen of [false, true]) {
      const previous = state.selectionRevision;
      await act(async () => { pending = open(eventAt); });
      await act(async () => {
        state.selectEvent(first!, false);
        if (reopen) state.selectEvent(first!, true);
      });
      await act(async () => { release(exact()); assert.equal(await pending, false); });
      assert.ok(state.selectionRevision > previous);
      assert.equal(state.selectedEvent, first);
      assert.equal(state.expanded, reopen);
      assert.equal(scrolls, 0);
    }
    await act(async () => { pending = open(eventAt); });
    await act(async () => { state.selectEvent(state.detail!.events[4]!); });
    await act(async () => { release(exact()); assert.equal(await pending, false); });
    assert.equal(state.selectedEvent?.id, '4');
    assert.equal(scrolls, 0);
    reply = exact;
    await act(async () => { assert.equal(await open('2026-12-13T14:30:00+02:00'), true); });
    assert.equal(state.selectedEvent?.itemId, id);
    assert.equal(state.detail?.events.at(-1)?.text, 'Older item');
    assert.equal(state.detail?.detachedId, id);
    assert.equal(state.detail?.pagination.nextOffset, 20);
    assert.equal(scrolls, 1);
    controller.abort();
    assert.equal(await open(eventAt), false);
    assert.equal(scrolls, 1);
  } finally { if (renderer) await act(async () => renderer.unmount()); globalThis.fetch = original; }
});

test('closing/switching/retrying Story aborts older-page requests and cannot leak their failures into the new view', async () => {
  const original = globalThis.fetch;
  let resolveEarlier!: (value: Response) => void;
  let oldSignal!: AbortSignal;
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    const slug = url.pathname.split('/').at(-1)!;
    if (url.searchParams.get('offset') === '20') {
      oldSignal = options?.signal as AbortSignal;
      return new Promise((resolve) => { resolveEarlier = resolve; });
    }
    return Response.json({ story: { storySlug: slug, name: slug, latestDevelopment: 'Latest', eventCount: 21, updatedAt: '2026-10-06T12:00:00Z' },
      events: [{ text: `Event ${slug}`, eventAt: '2026-10-06T12:00:00Z' }], pagination: { limit: 20, offset: 0, total: 21, hasMore: true, nextOffset: 20 } });
  };
  let story!: ReturnType<typeof useStoryDetail>;
  function Harness({ slug }: { slug?: string }) { story = useStoryDetail(slug); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(Harness, { slug: 'a' })); });
    let pending!: Promise<void>;
    await act(async () => { pending = story.loadEarlierMemories(); });
    await act(async () => { renderer.update(createElement(Harness, { slug: 'b' })); });
    assert.equal(oldSignal.aborted, true);
    await act(async () => { resolveEarlier(new Response('{}', { status: 503 })); await pending; });
    assert.equal(story.detail?.story.storySlug, 'b');
    assert.equal(story.loadMoreError, false);
    assert.equal(story.loadingMore, false);
    await act(async () => { pending = story.loadEarlierMemories(); });
    await act(async () => { story.retry(); });
    assert.equal(oldSignal.aborted, true);
    await act(async () => { resolveEarlier(new Response('{}', { status: 503 })); await pending; });
    assert.equal(story.detail?.events.length, 1);
    assert.equal(story.loadMoreError, false);
    await act(async () => { pending = story.loadEarlierMemories(); });
    await act(async () => { renderer.update(createElement(Harness, {})); });
    assert.equal(oldSignal.aborted, true);
    await act(async () => { resolveEarlier(new Response('{}', { status: 503 })); await pending; });
    assert.equal(story.detail, null);
    assert.equal(story.loadMoreError, false);
  } finally { if (renderer) await act(async () => renderer.unmount()); globalThis.fetch = original; }
});

test('a successful Home-section fetch (empty included) is persisted and a fresh mount shows it before the network returns', async () => {
  disk.clear();
  const emptyFetcher = () => Promise.resolve([]); // stable identity, like the app's callers
  let first!: ReturnType<typeof useFeedSection<string[]>>;
  function EmptyHarness() { first = useFeedSection<string[]>(emptyFetcher, true, { storageKey: FEED_HOME_STORAGE_KEYS.updates }); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(EmptyHarness)); await settle(); });
    // The empty result was persisted, not skipped.
    assert.deepEqual(first.data, []);
    assert.deepEqual((JSON.parse(disk.get(FEED_HOME_STORAGE_KEYS.updates)!) as { payload: string[] }).payload, []);
    await act(async () => renderer.unmount());

    // A cold mount reads the copy and shows it while the fresh fetch is still hanging.
    let releaseNetwork!: (value: string[]) => void;
    const blockedFetcher = () => new Promise<string[]>((resolve) => { releaseNetwork = resolve; });
    let second!: ReturnType<typeof useFeedSection<string[]>>;
    function SavedHarness() {
      second = useFeedSection<string[]>(blockedFetcher, true, { storageKey: FEED_HOME_STORAGE_KEYS.updates });
      return null;
    }
    await act(async () => { renderer = create(createElement(SavedHarness)); await settle(); });
    assert.deepEqual(second.data, []); // the saved copy, empty list and all
    assert.equal(second.loading, true); // the fetch is running, but no placeholder replaces the saved copy
    const savedEnvelope = JSON.parse(disk.get(FEED_HOME_STORAGE_KEYS.updates)!) as { payload: string[] };
    assert.deepEqual(savedEnvelope.payload, []); // a fetch that has not succeeded does not rewrite the copy

    // The first fresh response swaps in and is persisted.
    await act(async () => { releaseNetwork(['fresh']); await settle(); });
    assert.deepEqual(second.data, ['fresh']);
    assert.deepEqual((JSON.parse(disk.get(FEED_HOME_STORAGE_KEYS.updates)!) as { payload: string[] }).payload, ['fresh']);
  } finally { if (renderer) await act(async () => renderer.unmount()); }
});

test('after a saved copy the first load swaps in immediately and is persisted; a silent poll applies in place', async () => {
  disk.clear();
  seedSaved(FEED_HOME_STORAGE_KEYS.stories, ['saved']);
  let respond!: (value: string[]) => void; // resolver of the most recent request
  const fetcher = () => new Promise<string[]>((resolve) => { respond = resolve; });
  let section!: ReturnType<typeof useFeedSection<string[]>>;
  function Harness() { section = useFeedSection<string[]>(fetcher, true, { storageKey: FEED_HOME_STORAGE_KEYS.stories }); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(Harness)); await settle(); });
    assert.deepEqual(section.data, ['saved']); // hydrated while the first fetch hangs

    // The first fresh fetch applies immediately and is persisted.
    await act(async () => { respond(['fresh']); await settle(); });
    assert.deepEqual(section.data, ['fresh']);
    assert.deepEqual((JSON.parse(disk.get(FEED_HOME_STORAGE_KEYS.stories)!) as { payload: string[] }).payload, ['fresh']);

    // A silent poll also applies in place (#797), with no loading flash.
    await act(async () => { void section.load(true); await settle(); });
    await act(async () => { respond(['changed', 'fresh']); await settle(); });
    assert.deepEqual(section.data, ['changed', 'fresh']);
    assert.equal(section.loading, false);
  } finally { if (renderer) await act(async () => renderer.unmount()); }
});

test('a payload arriving while the section is mid-press is not applied until the press ends', async () => {
  disk.clear();
  seedSaved(FEED_HOME_STORAGE_KEYS.stories, ['saved']);
  const hold = { current: false };
  let respond!: (value: string[]) => void;
  const fetcher = () => new Promise<string[]>((resolve) => { respond = resolve; });
  let section!: ReturnType<typeof useFeedSection<string[]>>;
  function Harness() { section = useFeedSection<string[]>(fetcher, true, { storageKey: FEED_HOME_STORAGE_KEYS.stories, holdRef: hold }); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(Harness)); await settle(); });
    assert.deepEqual(section.data, ['saved']); // hydrated

    hold.current = true; // a tile is pressed
    await act(async () => { respond(['fresh']); await settle(); });
    assert.deepEqual(section.data, ['saved']); // the swap waits for the press
    assert.equal(section.loading, false); // the hold does not flash the loading state

    hold.current = false;
    await act(async () => { section.release(); await settle(); });
    assert.deepEqual(section.data, ['fresh']);
    // A successful fetch was persisted even though its swap was held.
    assert.deepEqual((JSON.parse(disk.get(FEED_HOME_STORAGE_KEYS.stories)!) as { payload: string[] }).payload, ['fresh']);

    // Releasing with nothing held is a no-op.
    await act(async () => { section.release(); await settle(); });
    assert.deepEqual(section.data, ['fresh']);
  } finally { if (renderer) await act(async () => renderer.unmount()); }
});

test('a silent poll returning a new story applies on release when the section is mid-press', async () => {
  disk.clear();
  seedSaved(FEED_HOME_STORAGE_KEYS.stories, ['saved']);
  const hold = { current: false };
  let respond!: (value: string[]) => void;
  const fetcher = () => new Promise<string[]>((resolve) => { respond = resolve; });
  let section!: ReturnType<typeof useFeedSection<string[]>>;
  function Harness() { section = useFeedSection<string[]>(fetcher, true, { storageKey: FEED_HOME_STORAGE_KEYS.stories, holdRef: hold }); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(Harness)); await settle(); });
    assert.deepEqual(section.data, ['saved']);
    await act(async () => { respond(['fresh']); await settle(); }); // the mount's first fetch applies while idle
    assert.deepEqual(section.data, ['fresh']);

    hold.current = true; // a tile is pressed
    await act(async () => { void section.load(true); await settle(); });
    await act(async () => { respond(['polled']); await settle(); });
    assert.deepEqual(section.data, ['fresh']); // the polled story waits for the press
    assert.equal(section.loading, false); // a silent poll never flashes the loading state

    hold.current = false;
    await act(async () => { section.release(); await settle(); });
    assert.deepEqual(section.data, ['polled']); // applied on release
    assert.deepEqual((JSON.parse(disk.get(FEED_HOME_STORAGE_KEYS.stories)!) as { payload: string[] }).payload, ['polled']);
  } finally { if (renderer) await act(async () => renderer.unmount()); }
});

test('an error after a saved copy keeps the copy and surfaces the existing last-loaded path', async () => {
  disk.clear();
  seedSaved(FEED_HOME_STORAGE_KEYS.updates, ['saved']);
  let fail = false;
  const fetcher = () => fail ? Promise.reject(new Error('offline')) : Promise.resolve(['saved']);
  let section!: ReturnType<typeof useFeedSection<string[]>>;
  function Harness() { section = useFeedSection<string[]>(fetcher, true, { storageKey: FEED_HOME_STORAGE_KEYS.updates }); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(Harness)); await settle(); });
    assert.deepEqual(section.data, ['saved']);
    assert.equal(section.error, null);

    fail = true;
    await act(async () => { await section.load(); await settle(); });
    assert.equal(section.error, 'offline');
    assert.deepEqual(section.data, ['saved']); // the last-loaded copy stays readable
    assert.equal(section.loading, false);
    // A thrown fetch never overwrites the saved copy.
    assert.deepEqual((JSON.parse(disk.get(FEED_HOME_STORAGE_KEYS.updates)!) as { payload: string[] }).payload, ['saved']);
  } finally { if (renderer) await act(async () => renderer.unmount()); }
});

test('a corrupt or expired saved copy is no copy: today\'s placeholder stays until the first response', async () => {
  const hangingFetcher = () => new Promise<string[]>(() => { /* the response never arrives */ });
  let section!: ReturnType<typeof useFeedSection<string[]>>;
  function Harness() { section = useFeedSection<string[]>(hangingFetcher, true, { storageKey: FEED_HOME_STORAGE_KEYS.updates }); return null; }
  let renderer!: ReactTestRenderer;
  try {
    disk.clear();
    disk.set(FEED_HOME_STORAGE_KEYS.updates, '{corrupt');
    await act(async () => { renderer = create(createElement(Harness)); await settle(); });
    assert.equal(section.data, null);
    assert.equal(section.loading, true); // the placeholder shows
    assert.equal(disk.has(FEED_HOME_STORAGE_KEYS.updates), false); // the corrupt entry was removed
    await act(async () => renderer.unmount());

    disk.clear();
    seedSaved(FEED_HOME_STORAGE_KEYS.updates, ['old'], Date.now() - 25 * 60 * 60 * 1000);
    await act(async () => { renderer = create(createElement(Harness)); await settle(); });
    assert.equal(section.data, null);
    assert.equal(section.loading, true);
    assert.equal(disk.has(FEED_HOME_STORAGE_KEYS.updates), false);
    await act(async () => renderer.unmount());

    // Nearly 24 hours old still shows (the exact boundary is covered in feed-section-cache.test.ts).
    disk.clear();
    seedSaved(FEED_HOME_STORAGE_KEYS.updates, ['edge'], Date.now() - 23 * 60 * 60 * 1000);
    await act(async () => { renderer = create(createElement(Harness)); await settle(); });
    assert.deepEqual(section.data, ['edge']);
  } finally { if (renderer) await act(async () => renderer.unmount()); }
});

test('callers with no storage key stay memory-only', async () => {
  disk.clear();
  const memoryFetcher = () => Promise.resolve(['m']);
  let section!: ReturnType<typeof useFeedSection<string[]>>;
  function Harness() { section = useFeedSection<string[]>(memoryFetcher, true); return null; }
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => { renderer = create(createElement(Harness)); await settle(); });
    assert.deepEqual(section.data, ['m']);
    assert.equal(disk.size, 0); // nothing was persisted
    await act(async () => { section.release(); }); // no held payload, no-op
    assert.deepEqual(section.data, ['m']);
  } finally { if (renderer) await act(async () => renderer.unmount()); }
});

test('Story refresh retains readable pages on failure, replaces them together on success and hides a removed story', async () => {
  const original = globalThis.fetch;
  const asOf = new Date(Date.now() - 1000).toISOString();
  const page = (ids: number[], offset: number, nextOffset: number | null) => Response.json({
    story: { storySlug: 'btc', name: 'Bitcoin', latestDevelopment: 'Latest', eventCount: 60, updatedAt: asOf,
      markets: [{ symbol: 'coin:bitcoin', displaySymbol: 'BTC', displayName: 'Bitcoin', rank: 1, price: null }] },
    events: ids.map(id => ({ id: String(id), text: 'Development ' + id, eventAt: asOf })),
    pagination: { limit: ids.length, offset, total: 60, hasMore: true, nextOffset },
  });
  const ids = Array.from({ length: 20 }, (_, i) => i);
  const calls: string[] = [];
  let respond: () => Promise<Response> = async () => page(ids, 0, 20);
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname === '/market/snapshots') return Response.json({ items: [
      { assetKey: 'bitcoin', priceUsd: 10, asOf, stale: false },
    ] });
    calls.push(url.searchParams.get('limit') + '/' + url.searchParams.get('offset'));
    return respond();
  };
  let story!: ReturnType<typeof useStoryDetail>;
  function Harness() { story = useStoryDetail('btc'); return null; }
  let view!: ReactTestRenderer;
  try {
    await act(async () => { view = create(createElement(Harness)); });
    await act(async () => { await story.refreshMarkets(true); });
    respond = async () => page([19, 20, 21], 20, 23);
    await act(async () => { await story.loadEarlierMemories(); });
    const previous = story.detail;
    assert.equal(previous?.events.length, 22);
    assert.equal(previous?.story.markets[0]?.price, 10);
    let complete!: (value: Response) => void;
    respond = () => new Promise(resolve => { complete = resolve; });
    let pending!: Promise<void>;
    await act(async () => { pending = story.retry(); await story.loadEarlierMemories(); });
    assert.equal(story.detail, previous);
    assert.equal(story.refreshing, true);
    assert.equal(story.loading, false);
    await act(async () => { complete(new Response('', { status: 503 })); await pending; });
    assert.equal(story.detail, previous);
    assert.equal(story.refreshRevision, 0);
    assert.equal(story.refreshError, true);
    assert.equal(story.error, false);
    assert.equal(story.refreshing, false);
    respond = async () => page([99, ...ids, 20], 0, 22);
    await act(async () => { await story.retry(); });
    assert.equal(story.refreshRevision, 1);
    assert.equal(story.refreshError, false);
    assert.equal(story.detail?.story.markets[0]?.price, 10);
    assert.deepEqual(story.detail?.events.map(event => event.id), [99, ...ids, 20].map(String));
    respond = async () => page([20, 21], 22, 22);
    await act(async () => { await story.loadEarlierMemories(); await story.loadEarlierMemories(); });
    assert.equal(story.detail?.pagination.hasMore, false);
    assert.deepEqual(calls, ['20/0', '20/20', '22/0', '22/0', '20/22']);
    respond = async () => new Response('', { status: 404 });
    await act(async () => { await story.retry(); });
    assert.equal(story.detail, null);
    assert.equal(story.error, true);
    assert.equal(story.refreshRevision, 1);
    assert.equal(story.refreshError, false);
  } finally {
    if (view) await act(async () => view.unmount());
    globalThis.fetch = original;
  }
});

test('Story refresh across the server limit commits only a complete current window', async () => {
  const original = globalThis.fetch;
  let version = 'initial';
  let finishOld!: (value: Response) => void;
  const at = '2026-10-06T12:00:00Z';
  globalThis.fetch = async input => {
    const params = new URL(String(input)).searchParams;
    const offset = Number(params.get('offset'));
    const limit = Number(params.get('limit'));
    if (version === 'old' && offset === 50) return new Promise(resolve => { finishOld = resolve; });
    if (version === 'failed' && offset === 50) return new Response('', { status: 503 });
    return Response.json({
      story: { storySlug: 'btc', name: version, latestDevelopment: 'Latest', eventCount: 80, updatedAt: at },
      events: Array.from({ length: limit }, (_, i) => ({ id: String(i + offset), text: version, eventAt: at })),
    });
  };
  let story!: ReturnType<typeof useStoryDetail>;
  function Harness() { story = useStoryDetail('btc'); return null; }
  let view!: ReactTestRenderer;
  try {
    await act(async () => { view = create(createElement(Harness)); });
    await act(async () => { await story.loadEarlierMemories(); await story.loadEarlierMemories(); });
    const previous = story.detail;
    assert.equal(previous?.events.length, 60);
    version = 'failed';
    await act(async () => { await story.retry(); });
    assert.equal(story.detail, previous);
    assert.equal(story.refreshError, true);
    version = 'old';
    let pending!: Promise<void>;
    await act(async () => { pending = story.retry(); });
    assert.equal(story.detail, previous);
    version = 'new';
    await act(async () => { await story.retry(); });
    await act(async () => { finishOld(new Response('', { status: 404 })); await pending; });
    assert.equal(story.refreshRevision, 1);
    assert.equal(story.detail?.events.length, 60);
    assert.ok(story.detail?.events.every(event => event.text === 'new'));
    assert.equal(story.detail?.pagination.nextOffset, 60);
  } finally {
    if (view) await act(async () => view.unmount());
    globalThis.fetch = original;
  }
});


test('Story days stay contiguous after switching away from a direct historical selection', () => {
  const today = Date.parse('2026-12-31T00:00:00Z');
  const lead = { id: 'lead', text: 'Lead', eventAt: '2026-12-31T00:00:00Z',
    imageUrl: null, imageAttribution: null, imageKind: null };
  const older = { ...lead, id: 'older', text: 'Older', eventAt: '2026-12-20T00:00:00Z' };
  for (const detached of [older, { ...older, eventAt: '2026-11-30T00:00:00Z' }]) {
    assert.deepEqual(groupStoryDays([lead, detached], lead, detached.id, today).days, []);
  }
  const loaded = groupStoryDays([lead, older], lead, undefined, today);
  assert.deepEqual(loaded.days.map(day => day.rows[0]?.text), ['Older']);
});

test('V5 Story shows 15 items across any dates, even after paging Reports and refreshing withdrawn copy', async t => {
  const now = Date.parse('2026-12-31T23:59:50Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const original = globalThis.fetch;
  const calls: string[] = [];
  let fail = true;
  let withdrawn = false;
  const itemId = '30000000-0000-4000-8000-000000000002';
  const eventAt = '2026-12-30T23:59:59Z';
  const paragraph = 'ZEC added $2.3 million, then paused. "Exact" — no rewrite. ' + 'Unabridged. '.repeat(40) + 'End.';
  const selected = { id: 'head', eventAt: '2026-12-31T23:00:00Z', text: 'Opening.' };
  const prior = { id: itemId, itemId, eventAt, revision: '1', text: 'Original',
    sources: [{ kind: 'original', itemId, revision: '1', publisher: 'News', label: 'Document', link: null,
      publishedAt: eventAt, observedAt: eventAt, availableAt: eventAt }],
    report: { headline: 'Edited', summary: paragraph, itemId, revision: '1' } };
  const other = { id: 'other', eventAt: '2026-12-31T22:00:00Z', text: 'Also today.' };
  const history = Array.from({ length: 12 }, (_, i) => ({ id: 'old-' + i,
    eventAt: new Date(Date.UTC(2026, 11, 1, 12 - i)).toISOString(), text: 'History ' + i }));
  const oldest = { id: 'oldest', eventAt: '2026-11-30T23:59:59Z', text: 'Only in Reports.' };
  const story = { storySlug: 'zcash', entityId: 'coin', name: 'Zcash', latestDevelopment: selected.text,
    updatedAt: selected.eventAt, eventCount: 16 };
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    const offset = Number(url.searchParams.get('offset'));
    const limit = Number(url.searchParams.get('limit'));
    calls.push(url.pathname + ':' + limit + '/' + offset);
    if (fail && offset) return new Response(null, { status: 503 });
    const all = [selected, other, withdrawn ? { ...prior, report: null, sources: [] } : prior, ...history, oldest];
    // A newer arrival shifts one row across the page boundary while reading Reports.
    if (offset) all.unshift({ ...selected, id: 'incoming' });
    const events = all.slice(offset, offset + limit);
    const hasMore = offset + limit < all.length;
    return Response.json({ story, events, pagination: { total: all.length, offset, limit,
      nextOffset: hasMore ? offset + limit : null, hasMore } });
  };
  let reader!: ReturnType<typeof useStoryDetail>;
  let result!: ReturnType<typeof useStoryDays>;
  function Probe() {
    reader = useStoryDetail('zcash', {});
    result = useStoryDays(reader.detail?.events ?? [], reader.selectedEvent, reader.detail?.detachedId, true);
    return null;
  }
  let renderer!: ReactTestRenderer;
  const rows = () => result.days.flatMap(day => day.rows.map(row => row.text));
  const expected = ['Also today.', paragraph, ...history.map(item => item.text)];
  try {
    await act(async () => { renderer = create(createElement(Probe)); });
    assert.equal(reader.selectedEvent?.id, selected.id);
    assert.deepEqual(rows(), expected);
    assert.deepEqual(calls, ['/stories/zcash:15/0']);
    await act(async () => { await reader.loadEarlierMemories(); });
    assert.equal(reader.loadMoreError, true);
    assert.deepEqual(rows(), expected);
    fail = false;
    await act(async () => { await reader.loadEarlierMemories(); });
    assert.equal(reader.detail?.events.length, 16);
    assert.equal(reader.detail?.events[15]?.text, oldest.text);
    assert.deepEqual(rows(), expected);
    assert.deepEqual(result.days.map(d => [d.label, d.date]), [['Today', '31 Dec'], ['Yesterday', '30 Dec'], ['Tuesday', '1 Dec']]);
    withdrawn = true;
    await act(async () => { await reader.retry(); });
    assert.deepEqual(rows(), ['Also today.', 'Original', ...history.map(item => item.text)]);
    assert.deepEqual(calls, ['/stories/zcash:15/0', '/stories/zcash:15/15', '/stories/zcash:15/15', '/stories/zcash:16/0']);
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    globalThis.fetch = original;
  }
});
