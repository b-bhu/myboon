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
import { storyHref } from './feed-stories';
import { dropStaleMarketPrices } from './feed-section-cache';
import { FEED_TOKENS } from './feed-tokens';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function row(id: string, eventCount = 1): StorySummary {
  return {
    entityId: id, storySlug: id, name: id, eventCount, latestDevelopment: 'Development',
    updatedAt: new Date().toISOString(), markets: [], imageKind: null, imageUrl: null, imageAttribution: null,
  };
}
type Page = { stories: StorySummary[]; nextCursor: string | null; editionId?: string };
function fixture(ranked = false) {
  const requests: { signal: AbortSignal; cursor: string | null; resolve: (page: Page) => void; reject: (reason: Error) => void }[] = [];
  const read = (options?: { signal?: AbortSignal; cursor?: string | null }) =>
    new Promise<Page>((resolve, reject) => requests.push({ resolve, reject, signal: options!.signal!, cursor: options!.cursor ?? null }));
  let state!: ReturnType<typeof useStoryDiscovery>;
  function Discovery({ active }: { active: boolean }) {
    state = useStoryDiscovery(active, { read, ranked });
    return null;
  }
  let view!: ReactTestRenderer;
  return {
    requests, get state() { return state; },
    visible: (active: boolean) => act(() => {
      if (view) view.update(<Discovery active={active} />);
      else view = create(<Discovery active={active} />);
    }),
    resolve: (stories: StorySummary[], nextCursor: string | null = null, editionId?: string) =>
      act(async () => requests.at(-1)!.resolve({ stories, nextCursor, editionId })),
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

test('a pull aborts the old append and ignores its result, even if delivered after the next edition', async () => {
  const f = fixture(true);
  await f.visible(true);
  await f.resolve([row('x')], 'opaque+one/=', 'one');
  const old = f.state;
  await act(() => { void old.more(); void old.more(); });
  assert.equal(f.requests.length, 2);
  assert.equal(f.requests[1]!.cursor, 'opaque+one/=');
  await act(() => { void f.state.refresh(); void f.state.more(); void f.state.refresh(); });
  assert.equal(f.requests[1]!.signal.aborted, true);
  assert.equal(f.requests.length, 3);
  assert.equal(f.requests[2]!.cursor, null);
  await f.resolve([row('x'), row('y')], 'opaque+two/=', 'two');
  await act(async () => f.requests[1]!.resolve({ editionId: 'one', stories: [row('late')], nextCursor: null }));
  await act(() => { void old.more(); });
  assert.equal(f.requests.length, 3);
  assert.deepEqual(f.state.rows.map(storyKey), ['x', 'y']);
  await act(() => { void f.state.more(); });
  assert.equal(f.requests[3]!.cursor, 'opaque+two/=');
  await f.resolve([{ ...row('x'), storySlug: 'renamed' }, row('z')], null, 'two');
  assert.deepEqual(f.state.pageEnds, [2, 3]);
  assert.deepEqual(f.state.rows.map(storyKey), ['x', 'y', 'z']);
  assert.equal(f.state.editionId, 'two');
  await f.close();
});

test('a rejected cursor or different edition discards every staged row and restarts once', async () => {
  for (const failure of ['400', '410', 'different-edition', 'legacy', 'loop']) {
    const f = fixture(true);
    await f.visible(true);
    await f.resolve([row('old')], 'a', 'one');
    await act(() => { void f.state.more(); });
    if (failure === '400' || failure === '410') await f.reject('Stories request failed (' + failure + ')');
    else if (failure === 'loop') await f.resolve([row('poison')], 'a', 'one');
    else await f.resolve([row('poison')], null, failure === 'legacy' ? undefined : 'two');
    assert.deepEqual(f.requests.map(req => req.cursor), [null, 'a', null]);
    assert.deepEqual(f.state.rows.map(storyKey), ['old']);
    await f.resolve([row('fresh')], 'b', 'two');
    // The old anchor is missing, so the refresh looks one page further.
    assert.equal(f.requests[3]!.cursor, 'b');
    await f.reject('Stories request failed (410)');
    assert.equal(f.requests.length, 4);
    assert.equal(f.state.failed, 'expired');
    assert.deepEqual(f.state.rows.map(storyKey), ['old']);
    await act(() => { void f.state.retry(); });
    assert.equal(f.requests.at(-1)!.cursor, null);
    await f.resolve([row('latest')], null, 'three');
    assert.deepEqual(f.state.rows.map(storyKey), ['latest']);
    await f.close();
  }
});

test('a refresh can follow the visible entity beyond the previously loaded ranked pages', async () => {
  const f = fixture(true);
  await f.visible(true);
  await f.resolve([row('anchor')], null, 'first');
  await act(() => { void f.state.refresh(); });
  for (let page = 0; page < 3; page++) {
    await f.resolve(Array.from({ length: 30 }, (_, i) => row(page + '-' + i)), 'next-' + page, 'second');
    assert.deepEqual(f.state.rows.map(storyKey), ['anchor']);
  }
  await f.resolve([row('anchor')], 'remaining', 'second');
  assert.deepEqual(f.requests.map(request => request.cursor), [null, null, 'next-0', 'next-1', 'next-2']);
  assert.deepEqual(f.state.pageEnds, [30, 60, 90, 91]);
  assert.equal(f.state.rows[90]?.entityId, 'anchor');
  await f.close();
});

test('a ranked continuation expiry can restart into a complete recency response without splicing', async () => {
  const f = fixture(true);
  await f.visible(true);
  await f.resolve([row('old')], 'opaque', 'edition');
  await act(() => { void f.state.more(); });
  await f.reject('Stories request failed (400)');
  await f.resolve([row('x', 1), row('y', 200)]);
  assert.deepEqual(f.requests.map(r => r.cursor), [null, 'opaque', null]);
  assert.deepEqual(f.state.rows.map(storyKey), ['x', 'y']);
  assert.equal(f.state.editionId, undefined);
  assert.equal(f.state.next, null);
  await f.close();
});

function tileFixture() {
  const now = new Date();
  const hour = 3600000;
  const end = Math.floor(now.getTime() / hour) * hour;
  const candles = [2, 1].map(i => ({ timeMs: end - i * hour, close: i, high: i, low: i, open: i, volume: null }));
  const requests: { signal: AbortSignal; symbol: string; resolve: (data: typeof candles) => void }[] = [];
  const routes: string[] = [];
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': { StyleSheet: { create: (v: unknown) => v }, useWindowDimensions: () => ({ width: 350, fontScale: 1 }), View: 'View', Text: 'Text', Pressable: 'Button' },
    'react-native-gesture-handler': { GestureDetector: 'Tap', Gesture: { Tap: () => {
      const tap = { maxDistance: () => tap, onBegin: () => tap, onFinalize: () => tap, onEnd: () => tap };
      return tap;
    } } },
    'react-native-reanimated': { default: { View: 'Tile' }, useSharedValue: (value: number) => ({ value }), useAnimatedStyle: () => ({}) },
    'react-native-svg': { default: 'Svg', Path: 'Path' },
    'expo-router': { useRouter: () => ({ push: (href: string) => routes.push(href) }) },
    '../stories.api': { fetchStoryMarketCandles: (symbol: string, { signal }: { signal: AbortSignal }) =>
      new Promise(resolve => requests.push({ signal, symbol, resolve })) },
    '../feed-design': { FEED_TOKENS, monoFontFamily: () => 'mono' },
    '../feed-section-cache': { dropStaleMarketPrices },
    '../feed-mosaic': mosaic, '../story-chart-cache': cache, '../story-markers': markers,
    '../feed-stories': { storyAge: () => 'now', storyCountLabel: () => '1 update', storyHref },
    '../use-reduced-motion': { useReducedMotion: () => true },
  };
  const source = readFileSync(new URL('./components/TopicMosaic.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } });
  const loaded = {} as typeof import('./components/TopicMosaic');
  runInNewContext(outputText, { React, Date, AbortController, exports: loaded, require: (id: string) => id === '@/components/MarketCredit' ? creditFixture() : mocks[id] });
  const story = row('a');
  story.selectedItemId = 'report';
  story.markets = [{ symbol: 'BTC', displaySymbol: 'BTC', displayName: 'Bitcoin', rank: 1, price: 10, change24hPct: 1, asOf: now.toISOString() }];
  return { now, hour, story, loaded, requests, candles, routes };
}

test('only visible primary sparks refetch and only ranked tile presses carry the selected report', async () => {
  const { now, hour, story, loaded, requests, candles, routes } = tileFixture();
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
  view.root.findByType('Tile' as never).props.onAccessibilityTap();
  const band = mosaic.rankedMosaic([story], 390, 1)[0]!;
  await act(() => view.update(<loaded.TopicMosaic now={now} band={band} stories={band.items} />));
  const tile = view.root.findByType('Button' as never);
  assert.ok(tile.props.accessibilityLabel.includes(story.name) && tile.props.accessibilityLabel.includes(story.latestDevelopment));
  tile.props.onPress();
  assert.deepEqual(routes, ['/story/a?market=coin%3Abitcoin', '/story/a?market=coin%3Abitcoin&itemId=report']);
  await act(() => view.unmount());
});

test('compact tiles keep the selected headline and signed quote accessible across resize and late replies', async () => {
  const { now, story, loaded, requests, routes } = tileFixture();
  const name = 'A complete name too long for one line';
  const headline = 'The report selected for this edition, with the complete development';
  const render = (symbol: string, fontScale = 1, width = 390, visible = true) => {
    const item = { ...story, name, latestDevelopment: headline, markets: [{
      ...story.markets[0]!, symbol, displaySymbol: symbol, displayName: 'Market ' + symbol, change24hPct: -2.543,
    }] };
    const band = mosaic.rankedMosaic([item, row('second')], width, fontScale)[0]!;
    return <loaded.TopicMosaic now={now} band={band} stories={band.items} active fontScale={fontScale}
      visibleTiles={new Set(visible ? [0, 1] : [])} />;
  };
  let view!: ReactTestRenderer;
  await act(async () => { view = create(render('BTC')); });
  const first = () => view.root.findAllByType('Button' as never)[0]!;
  type Node = import('react-test-renderer').ReactTestInstance;
  const rendered = (node: Node | string): string => typeof node === 'string' ? node : node.children.map(rendered).join('');
  const content = () => first().findAllByType('Text' as never).filter(t => {
    for (let p = t.parent; p && p !== first(); p = p.parent) if (p.type === ('Text' as never)) return false;
    return true;
  }).map(t => rendered(t).trim().replace(/\s+/gu, ' '));
  assert.equal(first().props.accessibilityRole, 'button');
  assert.ok(first().props.accessibilityLabel.includes(name) && first().props.accessibilityLabel.includes(headline));
  assert.doesNotMatch(first().props.accessibilityLabel, /Market BTC|24 hours|-2\.54%/);
  assert.deepEqual(content(), [name, headline]);
  await act(async () => view.update(render('ETH')));
  assert.equal(requests.length, 0);
  assert.deepEqual(content(), [name, headline]);
  await act(async () => view.update(render('SOL', 1, 320)));
  assert.equal(requests.length, 0);
  assert.ok(first().findAllByType('Text' as never).every(t => !t.props.numberOfLines));
  assert.equal(first().props.accessible, true);
  await act(async () => view.update(render('SOL', 2, 390)));
  assert.equal(requests.length, 0);
  assert.deepEqual(content(), [name, headline]);
  assert.ok(!first().props.disabled && !first().props.accessibilityState?.disabled);
  first().props.onPress();
  assert.deepEqual(routes, ['/story/a?market=SOL&itemId=report']);
  await act(async () => view.update(render('GPU', 2, 390, false)));
  assert.equal(requests.length, 0);
  await act(() => view.unmount());
});

test('the ranked lead emphasizes a supplied amount without marking years or ordinary counts', async () => {
  const { now, story, loaded } = tileFixture();
  const item = { ...story, latestDevelopment: 'In 2026, 4 desks raised the cap to 95 million, pending review. More details follow.' };
  const band = mosaic.rankedMosaic([item], 390, 1)[0]!;
  let view!: ReactTestRenderer;
  await act(async () => { view = create(<loaded.TopicMosaic now={now} band={band} stories={band.items} />); });
  try {
    const marked = view.root.findAllByType('Text' as never).filter(n => n.parent?.type === ('Text' as never));
    assert.deepEqual(marked.map(n => n.children.join('')), ['95 million']);
    assert.equal(view.root.findAllByType('Button' as never)[0]!.props.accessibilityLabel.includes(item.latestDevelopment), true);
  } finally { await act(() => view.unmount()); }
});

test('missing, nonpositive, future or stale primary quotes render metadata and never enqueue a chart', async () => {
  const { now, story, loaded, requests } = tileFixture();
  const good = story.markets[0]!;
  const time = (seconds: number) => new Date(now.getTime() + seconds * 1000).toISOString();
  const items = [
    { ...good, change24hPct: null }, { ...good, price: 0 }, { ...good, price: -2 },
    { ...good, price: null }, { ...good, asOf: time(-901) }, { ...good, asOf: time(60) },
    { ...good, asOf: null }, { ...good, symbol: 'coin:bitcoin', asOf: time(-301) },
  ].map((market, index) => ({ ...story, entityId: String(index), markets: [market, { ...good, rank: 2 as const }] }));
  const bands = mosaic.rankedMosaic(items, 600, 1);
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(<>{bands.map(band => <loaded.TopicMosaic key={band.start} now={now} active band={band}
      visibleTiles={new Set(items.keys())} stories={band.items} />)}</>);
  });
  assert.equal(requests.length, 0);
  const tiles = view.root.findAllByType('Button' as never);
  assert.equal(tiles.length, items.length);
  for (const button of tiles) {
    assert.match(button.props.accessibilityLabel, /Development/);
    assert.doesNotMatch(button.props.accessibilityLabel, /%|1 update|24 hours/);
    assert.ok(button.findByProps({ children: 'Development' }));
  }
  await act(() => view.unmount());
});

function dataPreference(os: string, native: unknown, browser = {}) {
  const source = readFileSync(new URL('./use-story-data-preference.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } });
  const mocks: Record<string, unknown> = {
    react: React, 'react-native': { Platform: { OS: os } },
    expo: { requireOptionalNativeModule: (name: string) => {
      assert.equal(name, 'StoryDataPreference');
      return native;
    } },
  };
  const loaded = {} as typeof import('./use-story-data-preference');
  runInNewContext(outputText, { ...browser, exports: loaded, require: (id: string) => mocks[id] });
  return loaded.useStoryDataPreference;
}

test('native Stories await an explicit signal and stop chart work on Data Saver, Low Data Mode or blur', async () => {
  for (const os of ['ios', 'android']) {
    const { now, story, loaded, requests } = tileFixture();
    let preference: boolean | undefined;
    const changes: ((data: { reduced: boolean }) => void)[] = [];
    let removed = 0;
    const useReduced = dataPreference(os, {
      addListener(event: string, listener: typeof changes[number]) {
        assert.equal(event, 'onDataPreference');
        changes.push(listener);
        return { remove: () => removed++ };
      },
    });
    const useMissing = dataPreference(os, null);
    const band = mosaic.rankedMosaic([story], 390, 1)[0]!;
    function Screen({ active }: { active: boolean }) {
      const reduced = useReduced(active);
      preference = reduced;
      assert.equal(useMissing(active), true);
      return <loaded.TopicMosaic stories={[story]} band={band} visibleTiles={new Set([0])}
        active={active && !reduced} now={now} />;
    }
    let view!: ReactTestRenderer;
    await act(async () => { view = create(<Screen active />); });
    assert.deepEqual([preference, requests.length], [true, 0]);
    await act(async () => changes[0]!({ reduced: true }));
    assert.deepEqual([preference, requests.length], [true, 0]);
    await act(async () => changes[0]!({ reduced: false }));
    assert.deepEqual([preference, requests.length], [false, 0]);
    await act(async () => changes[0]!({ reduced: true }));
    assert.equal(preference, true);
    assert.equal(requests.length, 0);
    assert.ok(view.root.findByProps({ children: 'Development' }));
    await act(async () => changes[0]!({ reduced: false }));
    await act(async () => view.update(<Screen active={false} />));
    assert.equal(requests.length, 0);
    assert.equal(removed, 1);
    await act(async () => view.update(<Screen active />));
    await act(async () => changes[0]!({ reduced: false }));
    assert.deepEqual([preference, requests.length], [true, 0]);
    await act(async () => changes[1]!({ reduced: false }));
    assert.deepEqual([preference, requests.length], [false, 0]);
    await act(() => view.unmount());
    assert.equal(requests.length, 0);
    assert.equal(removed, 2);
  }
});

test('both web reduced-data preferences are observed independently', async () => {
  const media = Object.assign(new EventTarget(), { matches: true });
  const connection = Object.assign(new EventTarget(), { saveData: false });
  const useReduced = dataPreference('web', null, {
    navigator: { connection },
    window: { matchMedia: (value: string) => {
      assert.equal(value, '(prefers-reduced-data: reduce)');
      return media;
    } },
  });
  let reduced = false;
  function Screen() { reduced = useReduced(true); return null; }
  let view!: ReactTestRenderer;
  await act(() => { view = create(<Screen />); });
  assert.equal(reduced, true);
  await act(() => { media.matches = false; media.dispatchEvent(new Event('change')); });
  assert.equal(reduced, false);
  await act(() => { connection.saveData = true; connection.dispatchEvent(new Event('change')); });
  assert.equal(reduced, true);
  await act(() => view.unmount());
});

function loadMosaic(read: typeof import('./stories.api').fetchStoriesPage) {
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': { FlatList: 'List', View: 'View', Text: 'Text', Pressable: 'Pressable',
      useWindowDimensions: () => ({ width: 390, fontScale: 1 }) },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: () => {} },
    './components/TopicMosaic': { TopicMosaic: 'Group', TopicMosaicSkeleton: 'Skeleton' },
    './components/feed-section-state': { FeedSectionState: 'State' },
    './feed-design': { FEED_TOKENS: { colors: {}, type: {} } }, '@/lib/token-catalog-schedule': { requestCatalog: () => {} },
    './feed-mosaic': mosaic,
    './feed-section-cache': { dropStaleMarketPrices: (rows: StorySummary[]) => rows },
    './use-story-data-preference': { useStoryDataPreference: () => false },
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

test('visibility uses actual bounds for stacked tiles and resets on a hidden viewport', async () => {
  const loaded = loadMosaic(async () => ({ stories: Array.from({ length: 30 }, (_, i) => row(String(i))), nextCursor: null }));
  let view!: ReactTestRenderer;
  await act(async () => { view = create(<loaded.StoryMosaicList active ranked />); });
  const list = () => view.root.findByType('List' as never).props;
  const visible = () => [...list().renderItem({ item: list().data[3], index: 3 }).props.visibleTiles];
  const height = (height: number) => act(() => list().onLayout({ nativeEvent: { layout: { width: 390, height } } }));
  const scroll = (y: number) => act(() => list().onScroll({ nativeEvent: { contentOffset: { y } } }));
  assert.deepEqual(visible(), []);
  await height(1);
  await scroll(list().data[3].offset + 1);
  assert.deepEqual(visible(), [5, 6]);
  await scroll(list().data[4].offset + 1);
  assert.deepEqual(visible(), [7, 8]);
  await height(0);
  assert.deepEqual(visible(), []);
  await act(() => view.unmount());
});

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

test('the ranked list follows the first visible entity across refresh, resize and a detail return', async () => {
  const first = Array.from({ length: 30 }, (_, index) => row(String(index)));
  const next = first.slice();
  [next[1], next[9]] = [next[9]!, { ...next[1]!, storySlug: 'renamed' }];
  const pages = [first, next, first];
  const loaded = loadMosaic(async () => ({ stories: pages.shift()!, nextCursor: null }));
  const offsets: number[] = [];
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(<loaded.StoryMosaicList active ranked />, {
      createNodeMock: () => ({ scrollToOffset: ({ offset }: { offset: number }) => offsets.push(offset) }),
    });
  });
  const list = () => view.root.findByType('List' as never).props;
  assert.equal(list().data.length, 16);
  assert.deepEqual({ ...list().getItemLayout([], 1) }, { index: 1, length: list().data[1].length, offset: list().data[0].length });
  const top = (index: number) => list().data.slice(0, index).reduce((sum: number, b: mosaic.RankedBand) => sum + b.length, 0);
  await act(() => list().onScroll({ nativeEvent: { contentOffset: { y: top(1) + 17 } } }));
  await act(async () => list().onRefresh());
  const refreshed = top(5) + 17;
  assert.deepEqual(offsets, [refreshed]);
  await act(() => list().onLayout({ nativeEvent: { layout: { width: 320 } } }));
  const resized = top(5) + 17;
  const expected = resized === refreshed && offsets.length === 1 ? [refreshed] : [refreshed, resized];
  assert.deepEqual(offsets, expected);
  // Entity 1 leads the first visible row. Open entity 11 in the following row.
  // Returning must preserve the reading anchor even though the opened entity stays at rank 12.
  const group = list().renderItem({ item: list().data[6], index: 6 }).props;
  group.onOpen(next[11]);
  await act(async () => view.update(<loaded.StoryMosaicList active={false} ranked />));
  await act(async () => view.update(<loaded.StoryMosaicList active ranked />));
  assert.deepEqual(offsets, [...expected, top(1) + 17]);
  assert.equal(pages.length, 0);
  await act(() => view.unmount());
});

test('a reranked tile waits for enough trailing stories and native content height before scrolling', async () => {
  for (const [rank, total, drag] of [
    [10, 30, false], [30, 60, false], [60, 90, false], [30, 60, true],
  ] as const) {
    const initial = Array.from({ length: total }, (_, i) => row('story-' + (i + 1)));
    const updated = initial.slice();
    [updated[1], updated[rank - 1]] = [updated[rank - 1]!, updated[1]!];
    const ends = Array.from({ length: total / 30 }, (_, i) => (i + 1) * 30);
    const plan = mosaic.rankedMosaic(updated, 390, 1, ends);
    const destination = plan.find(b => b.items.some(s => s.entityId === initial[1]!.entityId))!;
    const offset = destination.offset + 17;
    const viewport = destination.length + 40;
    const calls: (string | null)[] = [];
    const loaded = loadMosaic(async options => {
      const cursor = options?.cursor ?? null;
      calls.push(cursor);
      if (calls.length === 1) return { stories: initial.slice(0, 30), nextCursor: null, editionId: 'old' };
      const start = Number(cursor);
      return { stories: updated.slice(start, start + 30), editionId: 'new',
        nextCursor: start + 30 < total ? String(start + 30) : null };
    });
    const offsets: number[] = [];
    let view!: ReactTestRenderer;
    await act(async () => {
      view = create(<loaded.StoryMosaicList active ranked />, {
        createNodeMock: () => ({ scrollToOffset: ({ offset }: { offset: number }) => offsets.push(offset) }),
      });
    });
    const list = () => view.root.findByType('List' as never).props;
    await act(() => list().onLayout({ nativeEvent: { layout: { width: 390, height: viewport } } }));
    const last = list().data.at(-1);
    list().onContentSizeChange(390, last.offset + last.length);
    await act(() => list().onScroll({ nativeEvent: { contentOffset: { y: list().data[1].offset + 17 } } }));
    list().renderItem({ item: list().data[1], index: 1 }).props.onOpen(initial[1]);
    await act(async () => view.update(<loaded.StoryMosaicList active={false} ranked />));
    await act(async () => view.update(<loaded.StoryMosaicList active ranked />));
    assert.deepEqual(calls, [null, null, '30', '60'].slice(0, total / 30 + 1));
    if (rank !== 10) {
      assert.deepEqual(offsets, []);
      list().onContentSizeChange(390, offset + viewport - 1);
      assert.deepEqual(offsets, []);
    }
    if (drag) list().onScrollBeginDrag();
    const tail = plan.at(-1)!;
    list().onContentSizeChange(390, tail.offset + tail.length + 36);
    list().onContentSizeChange(390, tail.offset + tail.length + 72);
    assert.deepEqual(offsets, drag ? [] : [offset]);
    await act(() => view.unmount());
  }
});

test('a new drag aborts a staged continuation and ignores its late result', async () => {
  const f = fixture(true);
  await f.visible(true);
  await f.resolve([row('anchor')], null, 'old');
  await act(() => { void f.state.refresh(); });
  await f.resolve([row('fresh')], 'next', 'new');
  assert.equal(f.requests[2]!.cursor, 'next');
  await act(() => f.state.cancelRestore());
  assert.equal(f.requests[2]!.signal.aborted, true);
  await f.resolve([row('anchor')], null, 'new');
  assert.equal(f.state.editionId, 'old');
  assert.equal(f.state.busy, null);
  await f.close();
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
