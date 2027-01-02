import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { TokenIdentity } from './token-identity.core';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const h = React.createElement;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ref = 'perp:kPEPE-PERP';
const second = 'mint:So11111111111111111111111111111111111111112';
const icon = '/tokens/icon/pepe';
function identity(key = ref, iconUrl: string | null = icon): TokenIdentity {
  return { key, iconUrl, assetId: null, symbol: key === ref ? 'kPEPE' : 'SOL',
    name: key === ref ? 'Pepe' : 'Solana', decimals: 9, mint: key === ref ? null : key.slice(5),
    verified: true, category: 'crypto', fallbackLetter: key === ref ? 'K' : 'S', source: 'static' };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const pass = ({ children }: any) => children ?? null;
const noop = () => {};
const response = (identities: unknown) => ({ ok: true, status: 200, json: async () => ({ identities }) });

function fixture(entry: 'stories' | 'other' = 'stories') {
  let now = 0, serial = 0, selected = true, consumers = 0, mounted = false;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const schedule = (fn: () => void, delay = 0) => {
    const id = ++serial; timers.set(id, { at: now + delay, fn }); return id;
  };
  const listeners = new Set<(state: string) => void>();
  const AppState = { currentState: 'active', addEventListener(event: string, fn: (state: string) => void) {
    assert.equal(event, 'change'); listeners.add(fn); return { remove: () => listeners.delete(fn) };
  } };
  const events: Array<[string, number]> = [];
  const mark = (name: string) => events.push([name, now]);
  const times = (name: string) => events.filter(e => e[0] === name).map(e => e[1]);
  const bulk: ReturnType<typeof deferred<any>>[] = [];
  const reads: { refs: string[]; answer: ReturnType<typeof deferred<any>> }[] = [];
  const observers: any[] = [];
  const requests: { url: string; options: any; observer: any }[] = [];
  const transportErrors: unknown[] = [];
  function verifyTransport() {
    assert.deepEqual(transportErrors, [], 'transport arguments must be readable');
    for (const { url, options, observer } of requests) {
      const parsed = new URL(url);
      assert.equal(parsed.origin, 'https://fixture.invalid');
      if (parsed.pathname === '/tokens/catalog') {
        assert.equal(options.method ?? 'GET', 'GET');
        assert.ok(observer, 'catalog read must be observed');
        assert.equal(options.feedRead, observer);
        assert.notEqual(options.cache, 'no-store');
        assert.equal(parsed.search, '');
      } else {
        assert.equal(parsed.pathname, '/tokens/resolve');
        assert.equal(options.cache, 'no-store');
        assert.equal(options.method ?? 'GET', 'GET');
        assert.ok(parsed.searchParams.get('refs'));
      }
    }
    assert.equal(requests.length, bulk.length + reads.length);
    assert.equal(observers.length, bulk.length);
  }
  const api = {
    resolveApiBaseUrl: () => 'https://fixture.invalid',
    observeCatalogRead: () => {
      mark('catalog-start');
      const observer = { parsed: () => mark('catalog-parsed'), finish: (outcome: string) => mark('catalog-' + outcome) };
      observers.push(observer); return observer;
    },
    fetchWithTimeout: (url: string, options: any = {}) => {
      requests.push({ url, options, observer: observers.at(-1) });
      try {
        const parsed = new URL(url);
        const answer = deferred<any>();
        if (parsed.pathname === '/tokens/catalog') {
          mark('bulk'); bulk.push(answer); return answer.promise;
        }
        const refs = options.method === 'POST' ? JSON.parse(options.body).refs : (parsed.searchParams.get('refs') ?? '').split(',');
        mark('target'); reads.push({ refs, answer }); return answer.promise;
      } catch (error) { transportErrors.push(error); return Promise.reject(error); }
    },
  };
  let page: any = { rows: [], pageEnds: [], busy: 'head', failed: null, next: null, revision: 0 };
  const pageListeners = new Set<() => void>();
  const visible = { current: { first: 0, last: 0 } }, opened = { current: undefined };
  function useStoryDiscovery(active: boolean) {
    React.useEffect(() => { if (active) mark('page'); }, [active]);
    const state = React.useSyncExternalStore(fn => { pageListeners.add(fn); return () => pageListeners.delete(fn); }, () => page);
    return { ...state, visible, opened, retry: () => mark('retry'), more: noop, refresh: noop, cancelRestore: noop };
  }
  const visits: any[] = [];
  function useFeedTraceVisit(value: any) {
    React.useLayoutEffect(() => {
      visits.push({ ...value, at: now });
      if (value.selected && value.tappableTiles > 0) mark('tiles');
      if (value.selected && value.empty) mark('empty');
      if (value.selected && value.failed) mark('failed');
    });
  }
  function FlatList(props: any) {
    return h('list', { onLayout: props.onLayout }, props.data.length
      ? props.renderItem({ item: props.data[0], index: 0 }) : props.ListEmptyComponent, props.ListFooterComponent);
  }
  const native = { AppState, Platform: { OS: 'ios' }, View: 'view', Text: 'text', Pressable: 'press',
    ActivityIndicator: 'spinner', FlatList, StyleSheet: { create: (styles: any) => styles },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }) };
  const Stack = Object.assign(() => null, { Screen: () => null });
  const stubs: Record<string, any> = {
    react: React, 'react/jsx-runtime': { jsx: (type: any, props: any, key: any) => h(type, key == null ? props : { ...props, key }),
      jsxs: (type: any, props: any, key: any) => h(type, key == null ? props : { ...props, key }), Fragment: React.Fragment },
    'react-native': native, 'expo-router': { Stack, useRouter: () => ({}), usePathname: () => entry === 'stories' ? '/feed' : '/market',
      useLocalSearchParams: () => ({ tab: 'Stories' }), useGlobalSearchParams: () => entry === 'stories' ? { tab: 'Stories' } : {} },
    'expo-status-bar': { StatusBar: () => null }, 'react-native-reanimated': {},
    'react-native-gesture-handler': { GestureHandlerRootView: pass }, 'react-native-keyboard-controller': { KeyboardProvider: pass },
    '@/features/feed/components/feed-notifications': { NotificationListener: () => null },
    '@/features/polymarket/AlertListener': { AlertListener: () => null },
    '@/providers/PrivyProvider': { PrivyProvider: pass }, '@/providers/WalletProvider': { WalletProvider: pass },
    '@/components/ErrorBoundary': { ErrorBoundary: pass }, '@/features/wallet/WalletSheetProvider': { WalletSheetProvider: pass },
    '@/hooks/usePolymarketWallet': { PolymarketWalletProvider: pass }, '@/lib/api': api,
    '@/components/MarketCredit': { MarketCreditScope: pass, MarketCreditSummary: () => null },
    '@react-navigation/native': { useIsFocused: () => true }, 'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: noop },
    './components/TopicMosaic': { TopicMosaic: 'tile', TopicMosaicSkeleton: 'skeleton' },
    './components/feed-section-state': { FeedSectionState: 'section' }, './feed-trace': { useFeedTraceVisit },
    './feed-mosaic': { rankedMosaic: (rows: any[]) => rows.length ? [{ items: rows, start: 0, offset: 0, length: 120,
      placements: [{ index: 0, top: 0, height: 120 }] }] : [], firstVisibleBand: (bands: any[]) => bands[0], restoreMosaicOffset: () => 0 },
    './feed-section-cache': { dropStaleMarketPrices: (rows: any[]) => rows },
    './use-story-discovery': { useStoryDiscovery, storyKey: (row: any) => row.id },
    './use-story-data-preference': { useStoryDataPreference: () => false }, './feed-design': { FEED_TOKENS: { colors: {}, type: {} } },
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    './use-timeline': { useReadingKey: () => 'reader' }, './components/FeedHeader': { FeedHeader: () => null },
    './components/ui/SegmentedTabs': { SegmentedTabs: 'tabs' }, './components/latest-list': { LatestList: () => null },
    './ActivityScreen': 'activity', './CalendarScreen': 'calendar', './feed.constants': { FEED_COLORS: {} },
    './feed-home': { feedTabKey: () => null, isFeedV5Enabled: () => true },
    './feed-state': { feedEntry: (_: boolean, params: any) => ({ tab: params.tab }), resolveFeedTab: (_: boolean, tab = 'Stories') => tab },
    './legacy-latest': { idleLatest: { phase: 'idle' }, releaseLatest: noop }, './stories.api': {}, './widget-state': {},
  };
  const cache = new Map<string, any>();
  const files = ['app/_layout', 'features/feed/FeedScreen', 'features/feed/AllStoriesScreen', 'lib/token-identity',
    'lib/token-identity.core', 'lib/token-identity.store', 'lib/token-catalog-schedule'];
  function load(name: string, parent = root): any {
    if (Object.hasOwn(stubs, name)) return stubs[name];
    const path = name.startsWith('@/') ? resolve(root, name.slice(2)) : resolve(parent, name);
    const file = files.find(item => resolve(root, item) === path);
    assert.ok(file, `Unexpected dependency ${name}`);
    if (cache.has(path)) return cache.get(path);
    const filename = path + (file.startsWith('lib/') ? '.ts' : '.tsx');
    const code = ts.transpileModule(readFileSync(filename, 'utf8'), { fileName: filename, compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    const exports = {}; cache.set(path, exports);
    runInNewContext(code, { exports, require: (id: string) => load(id, dirname(path)), __DEV__: false, console,
      Date: class extends Date { static now() { return now; } }, setTimeout: schedule, clearTimeout: (id: number) => timers.delete(id),
      queueMicrotask, AbortController, URL, Promise }, { filename });
    return exports;
  }
  const Root = load('@/app/_layout').default, Tabs = load('@/features/feed/FeedScreen').FeedTabs;
  const token = load('@/lib/token-identity');
  const frames: { owner: number; at: number; label: string; letter: string; url: string | null }[] = [];
  let refs = [ref];
  function Consumer({ owner }: { owner: number }) {
    const map = token.useTokenIdentities(refs);
    const item = map.get(refs[0]) ?? token.fallbackIdentity(refs[0]);
    React.useLayoutEffect(() => { frames.push({ owner, at: now, label: item.name, letter: item.fallbackLetter, url: item.iconUrl }); });
    return h('identity', { label: item.name, icon: item.iconUrl }, item.iconUrl ?? item.fallbackLetter);
  }
  let tree!: ReactTestRenderer;
  const render = () => h(React.Fragment, null, h(Root, { catalogEntry: entry }),
    selected && h(Tabs, { active: true, feedV5: true, bottomPadding: 0 }),
    ...Array.from({ length: consumers }, (_, i) => h(Consumer, { key: i, owner: i })));
  const update = async (fn: () => void = noop) => { await act(async () => { fn(); tree.update(render()); }); };
  const mount = async (feed = true) => { selected = feed; await act(async () => { tree = create(render()); mounted = true; }); };
  const dispose = async () => {
    try { if (mounted) await act(async () => { tree.unmount(); mounted = false; }); }
    finally { verifyTransport(); }
  };
  const advance = async (to: number) => {
    assert.ok(to >= now); let count = 0;
    for (;;) {
      const next = [...timers].filter(([, job]) => job.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      assert.ok(++count < 100, 'automatic scheduling loop'); timers.delete(next[0]); now = next[1].at;
      await act(async () => { next[1].fn(); });
    }
    now = to; await act(async () => {});
  };
  const outcome = async (kind: 'ready' | 'empty' | 'failed') => { await act(async () => {
    page = { ...page, busy: null, revision: page.revision + 1, failed: kind === 'failed' ? 'head' : null,
      rows: kind === 'ready' ? [{ id: 'one', title: 'A real tile' }] : [], pageEnds: kind === 'ready' ? [1] : [] };
    pageListeners.forEach(fn => fn());
  }); };
  const find = (type: string) => tree.root.findAllByType(type as any);
  const layout = async () => { await act(async () => { find('list')[0].props.onLayout({ nativeEvent: { layout: { width: 390, height: 600 } } }); }); };
  const state = async (value: string) => { await act(async () => { AppState.currentState = value; [...listeners].forEach(fn => fn(value)); }); };
  const demand = async (count = 2, keys = [ref]) => update(() => { consumers = count; refs = keys; });
  const tab = async (value: string) => { await act(async () => { find('tabs')[0].props.onChange(value); }); };
  const answer = async (request: ReturnType<typeof deferred<any>>, data: unknown) => { await act(async () => {
    if (data instanceof Error) request.reject(data); else request.resolve(response(data));
  }); };
  return { mount, dispose, update, advance, outcome, layout, state, demand, tab, answer, find, times, bulk, reads,
    frames, listeners, timers, visits, pageListeners, token };
}

test('Cold mosaic commits release one catalog read and expose the measured scheduling tradeoff', async t => {
  const results = [];
  for (const mode of ['eager', 'deferred'] as const) {
    const f = fixture(mode === 'eager' ? 'other' : 'stories');
    try {
      await f.mount(); assert.deepEqual(f.times('page'), [0]); assert.equal(f.find('skeleton').length, 1);
      await f.advance(60);
      if (mode === 'eager') { assert.equal(f.bulk.length, 1); await f.answer(f.bulk[0], [identity()]); }
      await f.advance(80); await f.outcome('ready'); assert.equal(f.find('tile').length, 1);
      const beforeLayout = f.bulk.length;
      await f.advance(100); await f.layout(); assert.ok(f.times('tiles').includes(100));
      assert.equal(f.bulk.length, 1);
      await f.advance(120); await f.demand(); await f.advance(145);
      if (f.reads.length) await f.answer(f.reads[0].answer, [identity()]);
      await f.advance(160);
      if (mode === 'deferred') await f.answer(f.bulk[0], [identity()]);
      await f.update(); await f.layout(); await f.advance(200);
      const start = f.times('catalog-start')[0], finish = f.times('catalog-success')[0];
      const result = { mode, overlapMs: Math.max(0, Math.min(f.times('tiles')[0], finish) - Math.max(f.times('page')[0], start)),
        targetedReads: f.reads.length, firstCorrectIconMs: f.frames.find(frame => frame.url === icon)?.at };
      t.diagnostic(JSON.stringify(result)); results.push(result);
      assert.equal(beforeLayout, mode === 'eager' ? 1 : 0);
      assert.deepEqual(f.times('bulk'), [mode === 'eager' ? 0 : 100]);
      assert.deepEqual(f.times('catalog-parsed'), [mode === 'eager' ? 60 : 160]);
      assert.deepEqual(f.times('catalog-success'), f.times('catalog-parsed'));
      assert.deepEqual(f.reads.map(r => r.refs), mode === 'eager' ? [] : [[ref]]);
    } finally { await f.dispose(); }
  }
  assert.deepEqual(results, [{ mode: 'eager', overlapMs: 60, targetedReads: 0, firstCorrectIconMs: 120 },
    { mode: 'deferred', overlapMs: 0, targetedReads: 1, firstCorrectIconMs: 145 }]);
  for (const kind of ['empty', 'failed'] as const) {
    const f = fixture();
    try {
      await f.mount(); await f.layout(); await f.advance(500); assert.equal(f.bulk.length, 0);
      await f.outcome(kind); assert.deepEqual(f.times('bulk'), [500]); assert.equal(f.bulk.length, 1);
      assert.ok(f.times(kind).includes(500)); await f.advance(510);
      if (kind === 'empty') assert.equal(f.find('section')[0].props.title, 'No stories yet');
      else { assert.equal(f.find('press').length, 1); await act(async () => { f.find('press')[0].props.onPress(); }); assert.deepEqual(f.times('retry'), [510]); }
      await f.advance(520); await f.update(); await f.advance(530); await f.outcome(kind);
      assert.deepEqual(f.times('bulk'), [500]); assert.equal(f.reads.length, 0);
    } finally { await f.dispose(); }
  }
});

test('Exact demand and a tab departure each unlock the catalog while direct market entry stays eager', async () => {
  for (const trigger of ['demand', 'departure'] as const) {
    const f = fixture();
    try {
      await f.mount(); await f.advance(10); assert.equal(f.bulk.length, 0);
      if (trigger === 'departure') { await f.tab('Activity'); assert.equal(f.find('activity')[0].props.active, true); assert.deepEqual(f.times('bulk'), [10]); }
      await f.demand(); assert.deepEqual(f.times('bulk'), [10]); assert.deepEqual(f.times('target'), [10]);
      assert.deepEqual(f.reads.map(r => r.refs), [[ref]]); assert.deepEqual(f.find('identity').map(n => n.children[0]), ['K', 'K']);
      await f.advance(15); await f.demand(1); await f.answer(f.reads[0].answer, [identity()]);
      assert.equal(f.find('identity')[0].props.icon, icon); assert.equal(f.find('identity')[0].props.label, 'Pepe');
      await f.tab('Stories'); await f.outcome('ready'); await f.layout(); await f.update();
      await f.answer(f.bulk[0], [identity(ref, null), identity(second, '/tokens/icon/sol')]);
      assert.equal(f.find('identity')[0].props.icon, icon); await f.demand(1, [second]);
      assert.equal(f.find('identity')[0].props.icon, '/tokens/icon/sol'); assert.equal(f.reads.length, 1); assert.equal(f.bulk.length, 1);
    } finally { await f.dispose(); }
  }
  const market = fixture('other');
  try { await market.mount(false); assert.deepEqual(market.times('bulk'), [0]); assert.equal(market.reads.length, 0); await market.update(); assert.equal(market.bulk.length, 1); }
  finally { await market.dispose(); }
});

test('Suspended release survives foreground races without reviving a disposed root', async () => {
  const f = fixture();
  try {
    await f.mount(); await f.state('background'); await f.advance(20); await f.outcome('empty');
    await f.advance(100); assert.equal(f.bulk.length, 0); assert.ok(f.visits.some(v => v.empty && !v.foreground));
    await f.state('active'); await f.state('active'); await f.update(); assert.deepEqual(f.times('bulk'), [100]);
    await f.dispose(); assert.equal(f.listeners.size, 0); assert.equal(f.pageListeners.size, 0);
    await f.mount(); await f.demand(1); await f.state('background'); await f.state('active');
    assert.equal(f.bulk.length, 1); await f.answer(f.bulk[0], [identity()]); await f.dispose();
    await f.mount(); await f.advance(1000); assert.equal(f.bulk.length, 1);
  } finally { await f.dispose(); }
  assert.equal(f.listeners.size, 0); assert.equal(f.timers.size, 0);
  const abandoned = fixture();
  try {
    await abandoned.mount(); await abandoned.state('background'); await abandoned.outcome('failed');
    const stale = [...abandoned.listeners]; await abandoned.dispose(); assert.equal(abandoned.listeners.size, 0);
    await abandoned.state('active'); await act(async () => { stale.forEach(fn => fn('active')); });
    await abandoned.outcome('ready'); await abandoned.advance(60000); assert.equal(abandoned.bulk.length, 0); assert.equal(abandoned.timers.size, 0);
  } finally { await abandoned.dispose(); }
});

test('Rejected and corrupt catalogs preserve mounted labels and allow independent icon recovery', async () => {
  for (const failure of [new Error('offline'), { wrong: true }, [identity(ref, '/wrong'), null],
    ...[{ decimals: -1 }, { verified: 'false' }, { source: 'third-party' }, { category: 1 },
      { mint: 42 }, { assetId: {} }].map(invalid => [{ ...identity(ref, '/wrong'), ...invalid }])]) {
    const f = fixture();
    try {
      await f.mount(); await f.demand(); assert.equal(f.bulk.length, 1); assert.equal(f.reads.length, 1);
      await f.answer(f.reads[0].answer, [identity()]); assert.deepEqual(f.find('identity').map(n => n.props.icon), [icon, icon]);
      await f.demand(2, [second]); assert.equal(f.reads.length, 2); assert.deepEqual(f.reads[1].refs, [second]);
      assert.deepEqual(f.find('identity').map(n => n.children[0]), ['S', 'S']);
      await f.answer(f.bulk[0], failure); await f.advance(1000); await f.update();
      assert.equal(f.find('skeleton').length, 1); assert.equal(f.find('press').length, 0);
      assert.deepEqual(f.find('identity').map(n => n.children[0]), ['S', 'S']);
      await f.answer(f.reads[1].answer, [identity(second, '/tokens/icon/sol')]);
      assert.deepEqual(f.find('identity').map(n => n.props.icon), ['/tokens/icon/sol', '/tokens/icon/sol']);
      await f.demand(2); assert.deepEqual(f.find('identity').map(n => n.props.icon), [icon, icon]);
      assert.deepEqual(f.find('identity').map(n => n.props.label), ['Pepe', 'Pepe']);
      await f.outcome('ready'); await f.layout(); await f.advance(61000); assert.equal(f.bulk.length, 1); assert.equal(f.reads.length, 2);
      assert.equal(f.find('tile').length, 1); assert.equal(f.visits.some(v => v.failed), false);
    } finally { await f.dispose(); }
  }
  for (const targeted of [[], [identity(ref, null)]]) {
    const late = fixture();
    try {
      await late.mount(); await late.demand(); assert.equal(late.bulk.length, 1);
      assert.deepEqual(late.reads.map(r => r.refs), [[ref]]);
      await late.advance(10); await late.answer(late.reads[0].answer, targeted);
      assert.deepEqual(late.find('identity').map(n => n.children[0]), ['K', 'K']);
      assert.deepEqual(late.find('identity').map(n => n.props.icon), [null, null]);
      if (targeted.length) assert.deepEqual(late.find('identity').map(n => n.props.label), ['Pepe', 'Pepe']);
      await late.advance(39); assert.ok(late.frames.every(frame => frame.url === null && frame.letter === 'K'));
      assert.deepEqual([...new Set(late.frames.map(frame => frame.owner))].sort(), [0, 1]);
      await late.advance(40); await late.answer(late.bulk[0], [identity()]);
      assert.deepEqual(late.find('identity').map(n => n.props.icon), [icon, icon]);
      const correct = late.frames.filter(frame => frame.url === icon);
      assert.deepEqual([...new Set(correct.map(frame => frame.owner))].sort(), [0, 1]);
      for (const owner of [0, 1]) assert.equal(correct.find(frame => frame.owner === owner)?.at, 40);
      await late.advance(50); await late.update(); assert.deepEqual(late.times('catalog-success'), [40]);
      assert.deepEqual(late.times('target'), [0]); assert.equal(late.reads.length, 1); assert.equal(late.bulk.length, 1);
    } finally { await late.dispose(); }
  }
});