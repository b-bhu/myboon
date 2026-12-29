import { creditFixture } from '../../components/market-credit.fixture';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { StorySummary } from './feed.types';
import { storyKey, useStoryDiscovery } from './use-story-discovery';
import * as mosaic from './feed-mosaic';
import * as cache from './story-chart-cache';
import * as markers from './story-markers';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function row(id: string, eventCount = 1): StorySummary {
  return {
    entityId: id, storySlug: id, name: id, eventCount, latestDevelopment: 'Development',
    updatedAt: new Date().toISOString(), markets: [], imageKind: null, imageUrl: null, imageAttribution: null,
  };
}
type Page = { stories: StorySummary[]; nextCursor: string | null };
function fixture() {
  const requests: { signal: AbortSignal; cursor: string | null; resolve: (page: Page) => void; reject: (reason: Error) => void }[] = [];
  const read = (options?: { signal?: AbortSignal; cursor?: string | null }) =>
    new Promise<Page>((resolve, reject) => requests.push({ resolve, reject, signal: options!.signal!, cursor: options!.cursor ?? null }));
  let state!: ReturnType<typeof useStoryDiscovery>;
  function Discovery({ active }: { active: boolean }) {
    state = useStoryDiscovery(active, { read });
    return null;
  }
  let view!: ReactTestRenderer;
  return {
    requests, get state() { return state; },
    visible: (active: boolean) => act(() => {
      if (view) view.update(<Discovery active={active} />);
      else view = create(<Discovery active={active} />);
    }),
    resolve: (stories: StorySummary[], nextCursor: string | null = null) => act(async () => requests.at(-1)!.resolve({ stories, nextCursor })),
    reject: (message: string) => act(async () => requests.at(-1)!.reject(new Error(message))),
    close: () => act(() => view.unmount()),
  };
}

test('focus revalidates a detail visit or stale tab, without polling, reordering locally or retaining hidden rows', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = fixture();
  await f.visible(true);
  await f.resolve([row('opened', 1909), row('hidden')]);
  await f.visible(false);
  await f.visible(true);
  assert.equal(f.requests.length, 1);
  f.state.opened.current = 'opened';
  await f.visible(false);
  await f.visible(true);
  assert.equal(f.requests.length, 2);
  assert.equal(f.state.rows[0]!.eventCount, 1909);
  await f.resolve([row('new'), row('opened', 1918)]);
  assert.deepEqual(f.state.rows.map(storyKey), ['new', 'opened']);
  assert.equal(f.state.rows[1]!.eventCount, 1918);
  await f.visible(false);
  t.mock.timers.tick(60_000);
  assert.equal(f.requests.length, 2);
  await f.visible(true);
  await f.resolve([]);
  assert.equal(f.requests.length, 3);
  assert.deepEqual(f.state.rows, []);
  await f.close();
});

test('paging is single flight, retries the same cursor, deduplicates entity IDs and stops on null', async () => {
  const f = fixture();
  await f.visible(true);
  await f.resolve([row('a')], 'next');
  await act(() => { void f.state.more(); void f.state.more(); });
  await f.reject('offline');
  assert.equal(f.state.failed, 'tail');
  assert.deepEqual(f.state.rows.map(storyKey), ['a']);
  await act(() => { void f.state.retry(); });
  assert.deepEqual(f.requests.map(r => r.cursor), [null, 'next', 'next']);
  await f.resolve([{ ...row('a'), storySlug: 'renamed' }, row('b')]);
  assert.deepEqual(f.state.rows.map(storyKey), ['a', 'b']);
  await act(() => { void f.state.more(); });
  assert.equal(f.requests.length, 3);
  await f.close();
});

test('a refresh recovers the visible window atomically, resuming a failed intermediate page', async () => {
  const f = fixture();
  const batch = Array.from({ length: 20 }, (_, i) => row(String(i)));
  await f.visible(true);
  await f.resolve(batch, 'tail');
  await act(() => { void f.state.more(); });
  await f.resolve([row('anchor')]);
  f.state.visible.current = { first: 2, last: 2 };
  f.state.opened.current = 'anchor';
  await f.visible(false);
  await f.visible(true);
  await f.resolve([row('new'), ...batch.slice(0, 19)], 'fresh');
  await f.reject('offline');
  assert.equal(f.state.rows[0]!.entityId, '0');
  assert.equal(f.state.rows.at(-1)!.entityId, 'anchor');
  await act(() => { void f.state.retry(); });
  await f.resolve([row('19'), row('anchor', 7)], 'further');
  assert.deepEqual(f.requests.map(r => r.cursor), [null, 'tail', null, 'fresh', 'fresh']);
  assert.equal(f.state.rows[0]!.entityId, 'new');
  assert.equal(f.state.rows.at(-1)!.eventCount, 7);
  assert.equal(f.state.next, 'further');
  await f.close();
});

test('cursor loops and expired cursors restart from the head, blurred responses cannot overwrite a newer visit', async () => {
  for (const loop of [true, false]) {
    const f = fixture();
    await f.visible(true);
    await f.visible(false);
    assert.equal(f.requests[0]!.signal.aborted, true);
    await f.visible(true);
    await f.resolve([row('a')], 'next');
    await act(async () => f.requests[0]!.resolve({ stories: [row('late')], nextCursor: null }));
    await act(() => { void f.state.more(); });
    if (loop) await f.resolve([row('b')], 'next');
    else await f.reject('Stories request failed (400)');
    assert.equal(f.state.failed, 'expired');
    assert.deepEqual(f.state.rows.map(storyKey), ['a']);
    await act(() => { void f.state.retry(); });
    assert.equal(f.requests.at(-1)!.cursor, null);
    await f.resolve([row('new')]);
    assert.deepEqual(f.state.rows.map(storyKey), ['new']);
    await f.close();
  }
});

test('only visible primary sparks refetch on refresh, rejecting old windows and late results', async () => {
  const now = new Date();
  const hour = 3600000;
  const end = Math.floor(now.getTime() / hour) * hour;
  const candles = [2, 1].map(i => ({ timeMs: end - i * hour, close: i, high: i, low: i, open: i, volume: null }));
  const requests: { signal: AbortSignal; symbol: string; resolve: (data: typeof candles) => void }[] = [];
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': { StyleSheet: { create: (v: unknown) => v }, useWindowDimensions: () => ({ width: 350, fontScale: 1 }), View: 'View', Text: 'Text' },
    'react-native-gesture-handler': { GestureDetector: 'Tap', Gesture: { Tap: () => {
      const tap = { maxDistance: () => tap, onBegin: () => tap, onFinalize: () => tap, onEnd: () => tap };
      return tap;
    } } },
    'react-native-reanimated': { default: { View: 'Tile' }, useSharedValue: (value: number) => ({ value }), useAnimatedStyle: () => ({}) },
    'react-native-svg': { default: 'Svg', Path: 'Path' },
    'expo-router': { useRouter: () => ({}) },
    '../stories.api': { fetchStoryMarketCandles: (symbol: string, { signal }: { signal: AbortSignal }) =>
      new Promise(resolve => requests.push({ signal, symbol, resolve })) },
    '../feed-design': { FEED_TOKENS: { colors: {}, type: {} }, monoFontFamily: () => 'mono' },
    '../feed-mosaic': mosaic, '../story-chart-cache': cache, '../story-markers': markers,
    '../feed-stories': { storyAge: () => 'now', storyCountLabel: () => '1' },
    '../use-reduced-motion': { useReducedMotion: () => true },
  };
  const source = readFileSync(new URL('./components/TopicMosaic.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } });
  const loaded = {} as typeof import('./components/TopicMosaic');
  runInNewContext(outputText, { React, Date, AbortController, exports: loaded, require: (id: string) => id === '@/components/MarketCredit' ? creditFixture() : mocks[id] });
  const story = row('a');
  story.markets = [{ symbol: 'BTC', displaySymbol: 'BTC', displayName: 'Bitcoin', rank: 1, price: 10, change24hPct: 1, asOf: now.toISOString() }];
  const render = (revision: number, active = true) => <loaded.TopicMosaic now={now} stories={[story]} active={active} revision={revision} />;
  let view!: ReactTestRenderer;
  await act(() => { view = create(render(1, false)); });
  assert.equal(requests.length, 0);
  await act(() => view.update(render(1)));
  await act(async () => requests[0]!.resolve(candles));
  const paths = () => view.root.findAllByType('Path' as never).length;
  assert.equal(paths(), 1);
  await act(() => view.update(render(2)));
  assert.equal(paths(), 0);
  await act(() => view.update(render(3)));
  assert.equal(requests[1]!.signal.aborted, true);
  await act(async () => requests[1]!.resolve(candles));
  await act(async () => requests[2]!.resolve(candles.map(c => ({ ...c, timeMs: c.timeMs - 24 * hour }))));
  assert.equal(paths(), 0);
  assert.deepEqual(requests.map(r => r.symbol), ['BTC', 'BTC', 'BTC']);
  const credits = () => view.root.findAllByProps({ children: 'Powered by CoinGecko API' });
  assert.equal(credits().length, 0);
  story.markets = [{ ...story.markets[0]!, symbol: 'coin:bitcoin' }];
  await act(() => view.update(render(4)));
  assert.equal(credits().length, 1);
  await act(() => view.unmount());
});

function loadMosaic(read: typeof import('./stories.api').fetchStoriesPage) {
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': { FlatList: 'List', View: 'View', Text: 'Text', Pressable: 'Pressable' },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: () => {} },
    './components/TopicMosaic': { TopicMosaic: 'Group', TopicMosaicSkeleton: 'Skeleton' },
    './components/feed-section-state': { FeedSectionState: 'State' },
    './feed-design': { FEED_TOKENS: { colors: {}, type: {} } },
    './feed-mosaic': mosaic,
    './feed-section-cache': { dropStaleMarketPrices: (rows: StorySummary[]) => rows },
    './use-story-discovery': { storyKey, useStoryDiscovery: (active: boolean, options: { ranked?: boolean }) =>
      useStoryDiscovery(active, { ...options, read }) },
  };
  const source = readFileSync(new URL('./AllStoriesScreen.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } });
  const loaded = {} as typeof import('./AllStoriesScreen');
  runInNewContext(outputText, { React, exports: loaded, require: (id: string) => id === '@/components/MarketCredit' ? creditFixture() : mocks[id] });
  return loaded;
}

test('ranked Stories retries in place, handles empty data and keeps the cached list after a refresh failure', async () => {
  const requests: { ranked?: boolean; cursor?: string | null; resolve: (page: Page) => void; reject: (error: Error) => void }[] = [];
  const loaded = loadMosaic(options => new Promise<Page>((resolve, reject) => requests.push({ ...options, resolve, reject })));
  let view!: ReactTestRenderer;
  await act(() => { view = create(<loaded.StoryMosaicList active ranked />); });
  const list = () => view.root.findByType('List' as never);
  const original = list();
  assert.equal(list().props.ListEmptyComponent.type, 'Skeleton');
  assert.equal(list().props.ListHeaderComponent, null);
  await act(async () => requests[0]!.reject(new Error('offline')));
  const [message, button] = list().props.ListEmptyComponent.props.children;
  assert.equal(message.props.children, 'Stories unavailable');
  assert.equal(button.props.children.props.children, 'Try again');
  await act(() => { button.props.onPress(); button.props.onPress(); });
  assert.equal(requests.length, 2);
  await act(async () => requests[1]!.resolve({ stories: [], nextCursor: null }));
  assert.equal(list().props.ListEmptyComponent.props.title, 'No stories yet');
  await act(() => list().props.onRefresh());
  await act(async () => requests[2]!.resolve({ stories: [row('cached')], nextCursor: 'cursor' }));
  await act(() => list().props.onRefresh());
  await act(async () => requests[3]!.reject(new Error('offline')));
  assert.equal(list().props.data[0].items[0].entityId, 'cached');
  const inline = view.root.findByType('State' as never);
  assert.equal(inline.props.title, 'Stories unavailable');
  await act(() => inline.props.onRetry());
  assert.equal(list().props.data[0].items[0].entityId, 'cached');
  await act(async () => requests[4]!.resolve({ stories: [row('fresh')], nextCursor: null }));
  assert.equal(list().props.data[0].items[0].entityId, 'fresh');
  assert.equal(list(), original);
  assert.ok(requests.every(request => request.ranked && request.cursor === null));
  await act(() => view.unmount());
});

test('a reopened, reranked tile restores its group and measured position once', async () => {
  const initial = Array.from({ length: 20 }, (_, i) => row(String(i)));
  const fresh = [...initial.slice(1), initial[0]!];
  const pages = [initial, fresh];
  const loaded = loadMosaic(async () => ({ stories: pages.shift()!, nextCursor: null }));
  const jumps: { index: number; viewOffset?: number }[] = [];
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(<loaded.StoryMosaicList active />, {
      createNodeMock: () => ({ scrollToIndex: (args: { index: number }) => jumps.push(args) }),
    });
  });
  const group = (index: number) => {
    const list = view.root.findByType('List' as never).props;
    return list.renderItem({ item: list.data[index], index }).props;
  };
  group(0).onOpen(initial[0]);
  await act(async () => view.update(<loaded.StoryMosaicList active={false} />));
  await act(async () => view.update(<loaded.StoryMosaicList active />));
  const target = group(1).restore;
  assert.equal(target.key, '0');
  target.position(820);
  target.position(820);
  assert.deepEqual(jumps.map(j => [j.index, j.viewOffset]), [[1, undefined], [1, -820]]);
  await act(() => view.unmount());
});
