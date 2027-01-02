import { creditFixture } from '../../components/market-credit.fixture';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { MarketCandle, StoryMarker } from '@myboon/shared/stories';
import * as cache from './story-chart-cache';
import * as mosaic from './feed-mosaic';
import * as markers from './story-markers';

const hour = 3600000;
const now = Date.parse('2026-12-14T11:30:00Z');
const candle = (hours: number): MarketCandle => ({
  timeMs: Math.floor(now / hour) * hour - hours * hour,
  close: 100 + hours, open: 100, low: 98, high: 105 + hours, volume: null,
});
const range = markers.storyRanges[1]!;
const key = cache.chartKey('story', 'BTC', range);
const event: StoryMarker = { id: 'a', text: 'Event', occurredAt: new Date(candle(1).timeMs).toISOString(), kind: 'development' };

test('ranked sparks share one provider window and enforce three in-flight requests through cancellation', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const requests: { symbol: string; signal: AbortSignal; resolve: (bars: MarketCandle[]) => void; reject: () => void }[] = [];
  const subscribe = cache.createSparkQueue((symbol, options) => {
    assert.equal(options?.interval, '1h');
    assert.equal(options?.count, 25);
    return new Promise((resolve, reject) => requests.push({ symbol, resolve, reject, signal: options!.signal! }));
  });
  const seen: string[] = [];
  const ask = (symbol: string, id = symbol, revision = 1) => subscribe(symbol, revision, result => {
    seen.push(id + ':' + result.closes.join(','));
  });
  const stop = ask('BTC');
  const stopTwin = ask('BTC', 'twin');
  ask('coin:bitcoin');
  ask('ETH');
  const removeQueued = ask('unused');
  ask('XYZ');
  await Promise.resolve();
  const names = () => requests.map(r => r.symbol);
  assert.deepEqual(names(), ['BTC', 'coin:bitcoin', 'ETH']);
  stop!();
  assert.equal(requests[0]!.signal.aborted, false);
  stopTwin!();
  removeQueued!();
  assert.equal(requests[0]!.signal.aborted, true);
  ask('BTC', 'new');
  await Promise.resolve();
  assert.equal(requests.length, 3);
  const valid = [candle(2), candle(1)];
  requests[2]!.reject();
  await Promise.resolve();
  assert.deepEqual(names(), ['BTC', 'coin:bitcoin', 'ETH', 'XYZ']);
  requests[1]!.resolve(valid);
  await Promise.resolve();
  assert.equal(names().at(-1), 'BTC');
  requests[4]!.resolve([candle(3), candle(1)]);
  requests[0]!.resolve(valid);
  requests[3]!.resolve([candle(25), candle(24)]);
  await Promise.resolve();
  assert.deepEqual(seen, ['coin:bitcoin:102,101', 'new:103,101']);
  ask('BTC', 'warm');
  ask('BTC', 'refresh', 2);
  await Promise.resolve();
  assert.equal(requests.length, 6);
  assert.equal(seen.at(-1), 'warm:103,101');
  requests[5]!.resolve(valid);
  await Promise.resolve();
  assert.equal(seen.at(-1), 'refresh:102,101');
  assert.deepEqual(JSON.parse(cache.sparkKey('coin:bitcoin', 1, now)).slice(0, 4), ['coingecko', 'coin:bitcoin', 24, '1h']);
  assert.deepEqual(JSON.parse(cache.sparkKey('BTC', 1, now)).slice(0, 4), ['hyperliquid', 'BTC', 24, '1h']);
  assert.notEqual(cache.sparkKey('BTC', 1, now), cache.sparkKey('BTC', 1, now + hour));
  ask('LATE');
  await Promise.resolve();
  t.mock.timers.tick(hour / 2);
  requests[6]!.resolve(valid);
  await Promise.resolve();
  assert.equal(seen.at(-1), 'refresh:102,101');
});

test('toolbar intervals use closed candles, exact event time and tap targets clear of adjacent groups', () => {
  const steps = [300_000, hour, 4 * hour, 24 * hour];
  assert.equal(markers.storyChartTime(now), '14 Dec · 11:30 UTC');
  for (const [i, option] of markers.storyRanges.entries()) {
    const step = steps[i]!;
    const end = Math.floor(now / step) * step;
    const series = Array.from({ length: 49 }, (_, j) => ({ ...candle(1), timeMs: end - (48 - j) * step }));
    const { candles } = cache.closedWindow(series, option, now);
    assert.equal(candles.length, 48);
    const at = (j: number) => ({ ...event, id: String(j), occurredAt: new Date(series[j]!.timeMs).toISOString() });
    const groups = markers.clusterMarkers([at(47), at(48), at(1), at(0)], candles, step, 280);
    assert.deepEqual(groups.map(g => g.items.map(item => item.id)), [['0', '1'], ['47']]);
    assert.equal(markers.containingCandle(candles, end - 1, step), 47);
  }
});

test('timeline selection uses only ranges that have a closed candle for the entry', () => {
  const { rangeForEvent, spotRanges, storyRanges } = markers;
  assert.equal(rangeForEvent(spotRanges, range, candle(48).timeMs, now), range);
  assert.equal(rangeForEvent(spotRanges, range, candle(49).timeMs, now).interval, '4h');
  assert.equal(rangeForEvent(spotRanges, range, candle(200).timeMs, now).interval, '1d');
  assert.equal(rangeForEvent(spotRanges, range, candle(2000).timeMs, now), range);
  assert.equal(rangeForEvent(spotRanges, range, candle(0).timeMs, now), range);
  assert.equal(rangeForEvent(storyRanges, range, candle(0).timeMs, now).interval, '5m');
  assert.equal(rangeForEvent(spotRanges, storyRanges[3]!, candle(1).timeMs, now), range);
});

test('only valid closed candles are reused within the freshness limit', () => {
  const window = cache.closedWindow([candle(2), candle(1), candle(0)], range, now);
  assert.deepEqual(window.candles, [candle(2), candle(1)]);
  const entries = cache.storeWindow(new Map(), key, window);
  assert.ok(cache.currentChart(entries, key, now, hour));
  assert.equal(cache.currentChart(entries, key, now + hour, hour), undefined);
  assert.equal(cache.currentChart(entries, key, now - hour, hour), undefined);
  for (const series of [
    [candle(1)], [candle(3), candle(2)], [candle(1), candle(2)], [candle(1), candle(1)],
    [{ ...candle(2), close: 0 }, candle(1)], [{ ...candle(2), timeMs: candle(2).timeMs + 1 }, candle(1)],
    [{ ...candle(2), high: 90 }, candle(1)], [{ ...candle(2), volume: -1 }, candle(1)],
  ]) assert.throws(() => cache.closedWindow(series, range, now));
});

test('spot tolerates bounded publication lag but never gaps, including in warm windows', () => {
  for (const option of markers.spotRanges) {
    const step = option.hours * hour;
    const end = Math.floor(now / step) * step;
    const limit = end + (option.interval === '1d' ? 40 : 20) * 60_000;
    const bars = [3, 2].map(offset => ({ ...candle(1), timeMs: end - offset * step }));
    const window = cache.closedWindow(bars, option, limit, true);
    const entries = cache.storeWindow(new Map(), key, window);
    assert.deepEqual(cache.currentChart(entries, key, limit, step, true)?.candles, bars);
    assert.equal(cache.currentChart(entries, key, limit + 1, step, true), undefined);
    assert.equal(cache.currentChart(entries, key, limit, step), undefined);
    assert.throws(() => cache.closedWindow(bars, option, limit + 1, true));
    assert.throws(() => cache.closedWindow(bars, option, limit));
    assert.throws(() => cache.closedWindow([{ ...candle(1), timeMs: end - 5 * step }, ...bars], option, limit, true));
  }
});

test('entries are bounded and isolated by story, symbol, range and exact marker window', () => {
  const window = cache.closedWindow([candle(2), candle(1)], range, now);
  let entries = cache.storeWindow(new Map(), key, window);
  for (const other of [
    cache.chartKey('other', 'BTC', range), cache.chartKey('story', 'ETH', range),
    cache.chartKey('story', 'BTC', markers.storyRanges[0]!),
  ]) assert.equal(entries.has(other), false);
  entries = cache.storeMarkers(entries, key, window.from, window.to, [event]);
  entries = cache.storeWindow(entries, key, window);
  assert.deepEqual(entries.get(key)?.markers, [event]);
  const wider = cache.closedWindow([candle(3), candle(2), candle(1)], range, now);
  entries = cache.storeWindow(entries, key, wider);
  assert.equal(entries.get(key)?.markers, undefined);
  assert.equal(cache.storeMarkers(entries, key, window.from, window.to, [event]), entries);
  for (let i = 0; i < 30; i++) entries = cache.storeWindow(entries, String(i), wider);
  assert.equal(entries.size, 3 * markers.storyRanges.length);
  assert.equal(entries.has(key), false);
});

function pending<T>(queue: { resolve: (data: T) => void; reject: () => void; signal: AbortSignal }[], signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => queue.push({ resolve, reject, signal }));
}

function loadMarkets(mocks: Record<string, unknown>) {
  const source = readFileSync(new URL('./components/StoryMarketsSection.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React,
  } }).outputText;
  const components = {} as { StoryMarketsSection: React.ComponentType<Record<string, unknown>> };
  runInNewContext(code, { React, Date, AbortController, setInterval, clearInterval, exports: components, require: (name: string) => name === '@/components/MarketCredit' ? creditFixture() : mocks[name] });
  return components;
}

test('V5 chart binds identity, cancels stale reads, and highlights changes without reopening the report', async t => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  t.mock.timers.enable({ apis: ['Date'], now });
  const candles: Parameters<typeof pending<MarketCandle[]>>[0] = [];
  const remote: Parameters<typeof pending<StoryMarker[]>>[0] = [];
  const changes: string[] = [];
  const { StoryMarketsSection } = loadMarkets({
    react: React,
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: (x: unknown) => x } },
    '@/features/charts/market-chart-toolbar': { MarketChartToolbar: 'Toolbar' },
    '@/features/charts/story-market-plot': { StoryMarketPlot: 'Plot' },
    './StoryChartEvent': { ReportChartEvent: 'Reports' }, '../feed-design': { FEED_TOKENS: { colors: {} } },
    '../story-chart-cache': cache, '../story-markers': markers, '../feed-mosaic': mosaic,
    '../stories.api': {
      fetchStoryMarketCandles: (_: string, options: { signal: AbortSignal }) => pending(candles, options.signal),
      fetchMarkers: (_: string, __: string, ___: string, ____: string, signal: AbortSignal) => pending(remote, signal),
    },
    './feed-section-state': { FeedSectionState: 'State' },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: () => {} },
  });
  const eventAt = new Date(candle(1).timeMs + 1000).toISOString();
  const a = { id: 'a', eventAt, text: 'A', imageKind: null, imageAttribution: null, imageUrl: null };
  const b = { ...a, id: 'b', text: 'B' };
  const c = { ...a, id: 'c', text: 'C', eventAt: new Date(candle(2).timeMs).toISOString() };
  const entries = [b, a, c];
  const market = { symbol: 'BTC', displaySymbol: 'BTC', displayName: 'Bitcoin', rank: 1,
    price: 100, asOf: new Date(now).toISOString(), change24hPct: 1 };
  const instrument = { provider: 'hyperliquid' as const, instrumentId: 'BTC', assetId: 'asset' };
  const identity = { entityId: 'entity', instrument };
  assert.notEqual(cache.chartKey('s', 'BTC', range, identity), cache.chartKey('s', 'BTC', range, { ...identity, entityId: 'other' }));
  assert.equal(cache.matchingInstrument('BTC', { ...instrument, provider: 'coingecko' }), false);
  assert.equal(cache.matchingInstrument('coin:bitcoin', { ...instrument, instrumentId: 'coin:bitcoin' }), false);
  assert.equal(cache.matchingInstrument('coin:bitcoin', { ...instrument, provider: 'coingecko', instrumentId: 'bitcoin' }), true);
  const open = async (id: string, _time: string, _signal: AbortSignal) => { changes.push(id); return true; };
  const render = (assetId: string, selected = a, symbol = 'BTC', selectionRevision = 1, onOpen = open) => React.createElement(StoryMarketsSection, {
    active: true, publish: () => {}, market, story: { storySlug: 's', markets: [market] },
    select: () => changes.push('legacy'), selected: null,
    reports: { ...identity, instrument: { ...instrument, assetId, instrumentId: symbol },
      events: entries, selected, selectionRevision, hasMore: true, open: onOpen },
  });
  let view!: ReactTestRenderer;
  await act(async () => { view = create(render('first')); });
  const plot = () => view.root.findByType('Plot' as never).props;
  const annotation = () => view.root.findByType('Reports' as never).props;
  const interval = (value: string) => act(async () => { view.root.findByType('Toolbar' as never).props.onTimeframeChange(value); });
  await act(async () => {
    view.root.find(node => !!node.props.onLayout).props.onLayout({ nativeEvent: { layout: { width: 350 } } });
    candles[0]!.resolve([candle(2), candle(1)]);
  });
  assert.equal(plot().selectedGroup, 1);
  assert.equal(plot().groups[1].count, 2);
  assert.equal(plot().groups[1].accessibilityLabel, 'Choose from 2 updates');
  assert.equal(plot().groups[0].accessibilityLabel, 'Open update at 2026-12-14 09:00:00 UTC');
  assert.equal(plot().selectedAt, -1, 'no price point at the event');
  assert.equal(annotation().observed.observedAt, candle(1).timeMs + hour);
  await act(async () => plot().onGroupPress(1));
  assert.deepEqual(annotation().choices.map((m: StoryMarker) => m.developmentId), ['a', 'b']);
  assert.deepEqual(changes, []);
  await act(async () => { await annotation().choose(annotation().choices[1]); });
  assert.deepEqual(changes, ['b']);
  await act(async () => { view.update(render('first', c)); });
  assert.equal(plot().selectedGroup, 0);
  assert.deepEqual(changes, ['b']);
  await act(async () => plot().onGroupPress(0));
  assert.deepEqual(changes, ['b', 'c']);
  let signal!: AbortSignal;
  let finish!: (value: boolean) => void;
  await act(async () => { view.update(render('first', c, 'BTC', 2, async (_, __, request) => {
    signal = request;
    return new Promise<boolean>(resolve => { finish = resolve; });
  })); });
  await act(async () => { plot().onGroupPress(0); });
  assert.ok(view.root.findByProps({ title: 'Loading update' }));
  await act(async () => { view.update(render('first', c, 'BTC', 3)); });
  assert.equal(signal.aborted, true);
  await act(async () => finish(false));
  assert.equal(view.root.findAllByType('State' as never).length, 0);
  await interval('4h');
  assert.ok(remote[0]!.signal.aborted);
  assert.equal(plot().selectedGroup, -1);
  await act(async () => { view.update(render('second', c)); });
  assert.ok(candles[1]!.signal.aborted);
  await act(async () => { candles[1]!.resolve([candle(2), candle(1)]); remote[0]!.resolve([event]); });
  assert.equal(plot().loading, true);
  await act(async () => { candles[2]!.reject(); });
  assert.ok(view.root.findByProps({ children: 'Price unavailable' }));
  await act(async () => { view.root.findByProps({ children: 'Try again' }).parent!.props.onPress(); });
  assert.equal(candles.length, 4);
  await act(async () => { view.update(render('second', c, 'other')); });
  assert.ok(candles[3]!.signal.aborted);
  assert.equal(view.root.findByType('State' as never).props.title, 'Price unavailable');
  assert.deepEqual(changes, ['b', 'c']);
  await act(async () => view.unmount());
});

test('an absent bar never moves the event marker onto a later quote or reuses a Latest-only title', () => {
  const bars = [candle(3), candle(1)];
  const source = new Date(candle(2).timeMs + 1000).toISOString();
  const item = { id: 'id', eventAt: source, text: 'Original', imageKind: null, imageUrl: null, imageAttribution: null };
  const visible = markers.reportMarkers([item], [
    { ...event, developmentId: item.id, text: 'Withdrawn' }, { ...event, updateId: 'legacy' },
    { ...event, developmentId: 'older', text: 'Withdrawn older', occurredAt: new Date(candle(3).timeMs).toISOString() },
  ]);
  assert.deepEqual(visible.map(row => row.text), ['Original', 'Open report']);
  assert.equal(markers.containingCandle(bars, Date.parse(source), hour), -1);
  assert.equal(markers.firstLaterClose(bars, Date.parse(source), hour)?.observedAt, candle(1).timeMs + hour);
  assert.deepEqual(markers.clusterMarkers(visible, bars, hour, 320).map(group => group.at), [0]);
});

test('range changes restore the last chart and timeline, ignore late requests and distinguish missing markers from empty', async t => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  t.mock.timers.enable({ apis: ['Date'], now });
  const candles: Parameters<typeof pending<MarketCandle[]>>[0] = [];
  const events: Parameters<typeof pending<StoryMarker[]>>[0] = [];
  const previews: ((items: StoryMarker[]) => void)[] = [];
  const requests: string[] = [];
  let tick!: () => void;
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': { FlatList: 'List', View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: (x: unknown) => x } },
    '@/features/charts/market-chart-toolbar': { MarketChartToolbar: 'Toolbar' },
    '@/features/charts/story-market-plot': { StoryMarketPlot: 'Plot' },
    './StoryChartEvent': { StoryChartEvent: 'Events' },
    '../feed-design': { FEED_TOKENS: { colors: {} } },
    '../story-chart-cache': cache, '../story-markers': markers, '../feed-mosaic': mosaic,
    '../stories.api': {
      fetchStoryMarketCandles: (symbol: string, options: { signal: AbortSignal; interval: string }) => {
        requests.push(symbol + '/' + options.interval);
        return pending(candles, options.signal);
      },
      fetchMarkers: (_slug: string, _symbol: string, _from: string, _to: string, signal: AbortSignal,
        preview: (items: StoryMarker[]) => void) => {
        previews.push(preview);
        return pending(events, signal);
      },
    },
    './ui/SegmentedTabs': { SegmentedTabs: 'Tabs' },
    './feed-section-state': { FeedSectionState: 'State' },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: (callback: () => void) => { tick = callback; } },
  };
  const components = loadMarkets(mocks);
  let timeline: StoryMarker[] = [];
  const publish = (rows: StoryMarker[]) => { timeline = rows; };
  let retries = 0;
  const selections: (StoryMarker | null)[] = [];
  function Reader({active, age, selected, reranked, refreshRevision}: {
    active: boolean; age: number; selected: StoryMarker | null; reranked: boolean; refreshRevision: number;
  }) {
    const [chosen, change] = React.useState('xyz:GOOGL');
    const markets = ['xyz:GOOGL', 'coin:bitcoin'].map((symbol, i) => ({
      symbol, rank: reranked ? 2 - i : i + 1, price: 100, change24hPct: 1, asOf: new Date(now - age).toISOString(),
      displaySymbol: i ? 'BTC' : 'GOOGL', displayName: i ? 'Bitcoin' : 'Alphabet',
    }));
    return React.createElement(components.StoryMarketsSection, {
      active, publish, market: markets.find(row => row.symbol === chosen), onMarketChange: change,
      select: (row: StoryMarker | null) => selections.push(row), selected, onRetryQuote: () => retries++,
      story: { storySlug: 'story', markets }, refreshRevision,
    });
  }
  const render = (active: boolean, age = 0, selected: StoryMarker | null = null, reranked = false, refreshRevision = 0) =>
    React.createElement(Reader, { active, age, selected, reranked, refreshRevision });
  let view!: ReactTestRenderer;
  await act(async () => { view = create(render(false)); });
  assert.equal(candles.length, 0);
  await act(async () => { view.update(render(true)); });
  const toolbar = view.root.findByType('Toolbar' as never);
  assert.deepEqual(toolbar.props.timeframes.map((opt: { key: string }) => opt.key), ['5m', '1h', '4h', '1d']);
  assert.equal(toolbar.props.timeframeKey, '1h');
  assert.equal(requests[0], 'xyz:GOOGL/1h');
  assert.ok(view.root.findByProps({ children: 'Hyperliquid' }));
  assert.equal(view.root.findByType('Plot' as never).props.loading, true);
  assert.equal(view.root.findAllByType('State' as never).length, 0);
  const switchTo = (label: string) => act(async () => { view.root.findByType('Toolbar' as never).props.onTimeframeChange(label); });
  await act(async () => {
    view.root.find(node => !!node.props.onLayout).props.onLayout({ nativeEvent: { layout: { width: 320 } } });
    candles[0]!.resolve([candle(2), candle(1)]);
  });
  assert.ok(view.root.findByProps({ accessibilityLabel: 'Loading developments' }));
  await act(async () => previews[0]!([event]));
  assert.equal(view.root.findByType('Events' as never).props.partial, true);
  assert.equal(timeline.length, 0);
  await act(async () => { events[0]!.resolve([event]); });
  assert.equal(view.root.findByType('Events' as never).props.partial, false);
  assert.deepEqual(timeline, [event]);
  // A newly linked spot primary must not duplicate its topic events on a secondary perpetual.
  await act(async () => { view.update(render(true, 0, null, true)); });
  assert.equal(timeline.length, 0);
  await act(async () => { view.update(render(true)); });
  assert.deepEqual(timeline, [event]);
  await act(async () => toolbar.props.onModeChange('candles'));
  assert.equal(view.root.findByType('Plot' as never).props.mode, 'candles');
  assert.equal(candles.length, 1);
  assert.deepEqual(timeline, [event]);
  await switchTo('4h');
  assert.equal(timeline.length, 0);
  await act(async () => previews[0]!([event]));
  assert.equal(view.root.findAllByType('Events' as never).length, 0);
  await act(async () => { candles[1]!.resolve([candle(11), candle(7)]); });
  await act(async () => { events[1]!.reject(); });
  await act(async () => { view.root.findByProps({ title: 'Markers unavailable' }).props.onRetry(); });
  await act(async () => { events[2]!.resolve([]); });
  assert.ok(view.root.findByProps({ children: 'No developments in this range.' }));
  await switchTo('1h');
  assert.deepEqual(timeline, [event]);
  assert.equal(view.root.findByType('Plot' as never).props.loading, false);
  assert.equal(view.root.findByType('Events' as never).props.groups.length, 1);
  await act(async () => previews[3]!([]));
  assert.equal(view.root.findByType('Events' as never).props.partial, false);
  await act(async () => { candles[2]!.reject(); events[3]!.reject(); });
  assert.equal(view.root.findAllByType('State' as never).length, 0);
  assert.deepEqual(timeline, [event]);
  assert.ok(view.root.findByProps({ children: 'Price history refresh failed · Retry' }));
  assert.ok(view.root.findByProps({ children: 'Marker refresh failed · Retry' }));
  await switchTo('4h');
  await switchTo('1h');
  assert.ok(candles[3]!.signal.aborted && events[4]!.signal.aborted);
  await act(async () => { candles[3]!.resolve([candle(3), candle(1)]); events[4]!.resolve([]); });
  assert.deepEqual(timeline, [event]);
  await switchTo('4h');
  await act(async () => { events[6]!.reject(); });
  assert.ok(view.root.findByProps({ children: 'Marker refresh failed · Retry' }));
  assert.equal(view.root.findAllByProps({ children: 'No developments in this range.' }).length, 0);
  await act(async () => { view.update(render(true, hour)); });
  assert.equal(timeline.length, 0);
  assert.ok(view.root.findByProps({ children: 'Price unavailable' }));
  assert.equal(toolbar.props.price, '—');
  assert.equal(view.root.findByType('Plot' as never).props.loading, false);
  await switchTo('5m');
  assert.ok(candles[5]!.signal.aborted && events[6]!.signal.aborted);
  assert.equal(requests.at(-1), 'xyz:GOOGL/5m');
  await act(async () => { view.root.findByType('Tabs' as never).props.onChange('coin:bitcoin'); });
  assert.equal(selections.at(-1), null);
  assert.equal(requests.at(-1), 'coin:bitcoin/1h');
  assert.deepEqual(toolbar.props.timeframes.map((opt: { key: string }) => opt.key), ['1h', '4h', '1d']);
  assert.equal(view.root.findAllByProps({ accessibilityRole: 'link' }).length, 0);
  assert.ok(view.root.findByProps({ accessibilityLabel: 'Bitcoin · Spot price in US dollars' }));
  await switchTo('5m');
  assert.equal(toolbar.props.timeframeKey, '1h');
  assert.ok(candles[6]!.signal.aborted);
  await act(async () => { candles[7]!.resolve([candle(2), candle(1)]); });
  await act(async () => { events[7]!.resolve([event]); });
  await act(async () => { view.update(render(true, 300_001, event)); });
  assert.deepEqual(timeline, [event]);
  assert.equal(view.root.findByType('Plot' as never).props.selectedAt, 1);
  assert.equal(toolbar.props.price, '—');
  view.root.findByProps({ children: 'Retry price' }).parent!.props.onPress();
  assert.equal(retries, 1);
  await act(async () => { view.update(render(true, 0, event)); });
  assert.equal(toolbar.props.price, '$100.0');
  assert.ok(view.root.findByProps({ children: 'Powered by CoinGecko API' }));
  assert.match(JSON.stringify(view.toJSON()), /close .*101.0.*14 Dec · 11:00 UTC/);
  assert.equal(candles.length, 8);

  // At 12:01 the provider still has history through 11:00. Retain the linked
  // timeline until the new close arrives, then request the exact new window.
  t.mock.timers.tick(31 * 60_000);
  await act(async () => { tick(); });
  await act(async () => { candles[8]!.resolve([candle(2), candle(1)]); });
  assert.deepEqual(timeline, [event]);
  t.mock.timers.tick(60_000);
  await act(async () => { tick(); });
  assert.equal(candles.length, 10);
  await act(async () => { candles[9]!.resolve([candle(1), candle(0)]); });
  assert.equal(timeline.length, 0);
  assert.ok(events[7]!.signal.aborted);
  await act(async () => { events[8]!.resolve([event]); });
  assert.deepEqual(timeline, [event]);
  assert.equal(view.root.findByType('Plot' as never).props.selectedAt, 0);
  await act(async () => { tick(); });
  assert.equal(candles.length, 10);
  await act(async () => { view.update(render(true, 0, event, false, 1)); });
  assert.equal(timeline.length, 0);
  assert.equal(candles.length, 10);
  assert.equal(view.root.findByType('Plot' as never).props.loading, false);
  await act(async () => { events[9]!.resolve([]); });
  assert.equal(timeline.length, 0);
  assert.equal(view.root.findByType('Plot' as never).props.selectedAt, -1);
  await act(async () => { view.unmount(); });
});


test('reader chart uses the exact instrument cadence and supports inspection and evidence without a toolbar', async t => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  t.mock.timers.enable({ apis: ['Date'], now });
  const calls: string[] = [];
  const selected: string[] = [];
  const readerCharts: cache.ReaderCharts = { windows: new Map() };
  const pendingReads: { resolve: (data: MarketCandle[]) => void; reject: () => void; signal: AbortSignal }[] = [];
  const { StoryMarketsSection } = loadMarkets({
    react: React,
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: (x: unknown) => x } },
    '@/features/charts/market-chart-toolbar': { MarketChartToolbar: 'Toolbar' },
    '@/features/charts/story-market-plot': { StoryMarketPlot: 'Plot' },
    './StoryChartEvent': { ReportChartEvent: 'Reports' }, '../feed-design': { FEED_TOKENS: { colors: {} } },
    '../story-chart-cache': cache, '../story-markers': markers, '../feed-mosaic': mosaic,
    '../stories.api': {
      fetchStoryMarketCandles: async (symbol: string, { interval, signal }: { interval: string; signal: AbortSignal }) => {
        calls.push(symbol + ' ' + interval);
        if (calls.length > 2) return pending(pendingReads, signal);
        const step = interval === '15m' ? hour / 4 : hour;
        return [2, 1].map(n => ({ ...candle(n), timeMs: Math.floor(now / step) * step - n * step }));
      },
    },
    './feed-section-state': { FeedSectionState: 'State' },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: (tick: () => void, _: number, options: { runImmediately: boolean }) => {
      React.useEffect(() => { if (options.runImmediately) tick(); }, []);
    } },
  });
  const render = (spot: boolean, refreshRevision = 0) => {
    const symbol = spot ? 'coin:bitcoin' : 'BTC';
    const market = { symbol, displaySymbol: 'BTC', displayName: 'Bitcoin', rank: 1, price: 101, asOf: new Date(now).toISOString() };
    const instrument = { assetId: 'bitcoin-id', instrumentId: spot ? 'bitcoin' : 'BTC', provider: spot ? 'coingecko' : 'hyperliquid' };
    const step = spot ? hour : hour / 4;
    const eventAt = new Date(Math.floor(now / step) * step - step + 1000).toISOString();
    return React.createElement(StoryMarketsSection, {
      key: symbol, readerCharts, refreshRevision, readerMode: true, active: true, publish: () => {}, market, story: { storySlug: 'bitcoin', markets: [market] },
      reports: { entityId: 'entity', instrument, events: [{ id: 'report-a', itemId: 'report-a', eventAt, text: 'Headline' }],
        selectionRevision: 1, hasMore: false, open: async (id: string, at: string) => {
          assert.equal(at, eventAt);
          selected.push(id);
          return true;
        } },
    });
  };
  let view!: ReactTestRenderer;
  try {
    await act(async () => { view = create(render(false)); });
    const plot = () => view.root.findByType('Plot' as never).props;
    for (const spot of [false, true]) {
      if (spot) await act(async () => view.update(render(true)));
      await act(async () => view.root.find(node => !!node.props.onLayout).props.onLayout({ nativeEvent: { layout: { width: 350 } } }));
      assert.equal(view.root.findAllByType('Toolbar' as never).length, 0);
      assert.equal(plot().mode, 'line');
      assert.equal(plot().step, spot ? hour : hour / 4);
      const close = plot().candles[0].timeMs + plot().step;
      assert.equal(plot().formatTime(plot().candles[0].timeMs), markers.storyChartTime(close, 'time'));
      assert.equal(plot().candles.length, 2);
      assert.equal(plot().groups.length, 1);
      const touch = view.root.find(node => !!node.props.onTouchStart);
      await act(async () => touch.props.onTouchStart({ nativeEvent: { locationX: 20 } }));
      assert.equal(plot().selectedAt, 0);
      await act(async () => touch.props.onTouchEnd());
      assert.equal(plot().selectedAt, -1);
      await act(async () => plot().onGroupPress(0));
    }
    assert.deepEqual(calls, ['BTC 15m', 'coin:bitcoin 1h']);
    assert.deepEqual(selected, ['report-a', 'report-a']);
    await act(async () => view.update(render(false)));
    assert.equal(plot().candles.length, 2);
    assert.equal(plot().step, hour / 4);
    assert.equal(pendingReads.length, 1);
    await act(async () => view.update(render(false, 1)));
    assert.equal(pendingReads[0]!.signal.aborted, true);
    assert.equal(pendingReads.length, 2);
    const step = hour / 4;
    const full = Array.from({ length: 96 }, (_, i) => ({ ...candle(1), timeMs: Math.floor(now / step) * step - (96 - i) * step }));
    await act(async () => pendingReads[1]!.resolve(full));
    await act(async () => pendingReads[0]!.resolve(full.slice(-3)));
    assert.equal(plot().candles.length, 96);
    // A lagging but displayable spot window must not double-fetch on the immediate focus tick.
    t.mock.timers.tick(hour / 2);
    await act(async () => view.update(render(true, 1)));
    assert.equal(plot().candles.length, 2);
    assert.equal(pendingReads.length, 3);
    t.mock.timers.setTime(now);
    await act(async () => view.update(render(false, 1)));
    assert.equal(plot().candles.length, 96);
    assert.equal(pendingReads.length, 4, 'completed windows still check for corrections');
    assert.equal(pendingReads[2]!.signal.aborted, true);
  } finally { if (view) await act(async () => view.unmount()); }
});

test('only identical pending candle requests in one reader share a transport', async () => {
  const session: cache.ReaderCharts = { windows: new Map() };
  const reads: { resolve: (data: MarketCandle[]) => void; reject: () => void; signal: AbortSignal }[] = [];
  const read = (signal: AbortSignal) => pending(reads, signal);
  const first = cache.acquireCandles(session, 'key', read);
  first.release();
  const second = cache.acquireCandles(session, 'key', read);
  await Promise.resolve();
  assert.equal(first.result, second.result);
  assert.equal(second.signal.aborted, false);
  assert.equal(reads.length, 1);
  reads[0]!.resolve([]);
  await second.result;
  second.release();
  const replacement = cache.acquireCandles(session, 'key', read);
  assert.equal(reads.length, 2);
  replacement.release();
  await Promise.resolve();
  assert.equal(replacement.signal.aborted, true);
});
