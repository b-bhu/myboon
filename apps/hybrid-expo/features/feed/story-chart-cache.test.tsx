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

test('range changes restore the last chart and timeline, ignore late requests and distinguish missing markers from empty', async t => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  t.mock.timers.enable({ apis: ['Date'], now });
  const candles: Parameters<typeof pending<MarketCandle[]>>[0] = [];
  const events: Parameters<typeof pending<StoryMarker[]>>[0] = [];
  const previews: ((items: StoryMarker[]) => void)[] = [];
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': { FlatList: 'List', View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: (x: unknown) => x } },
    '@/features/charts/market-chart-toolbar': { MarketChartToolbar: 'Toolbar' },
    '@/features/charts/story-market-plot': { StoryMarketPlot: 'Plot' },
    './StoryChartEvent': { StoryChartEvent: 'Events' },
    '../feed-design': { FEED_TOKENS: { colors: {} } },
    '../story-chart-cache': cache, '../story-markers': markers, '../feed-mosaic': mosaic,
    '../stories.api': {
      fetchStoryMarketCandles: (_symbol: string, options: { signal: AbortSignal }) => pending(candles, options.signal),
      fetchMarkers: (_slug: string, _symbol: string, _from: string, _to: string, signal: AbortSignal,
        preview: (items: StoryMarker[]) => void) => {
        previews.push(preview);
        return pending(events, signal);
      },
    },
    './ui/SegmentedTabs': { SegmentedTabs: 'Tabs' },
    './feed-section-state': { FeedSectionState: 'State' },
    '@/hooks/useFocusedAppStateInterval': { useFocusedAppStateInterval: () => {} },
  };
  const source = readFileSync(new URL('./components/StoryMarketsSection.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React,
  } }).outputText;
  const components = {} as { StoryMarketsSection: React.ComponentType<Record<string, unknown>> };
  runInNewContext(code, { React, Date, AbortController, exports: components, require: (name: string) => mocks[name] });
  let timeline: StoryMarker[] = [];
  const publish = (rows: StoryMarker[]) => { timeline = rows; };
  const render = (active: boolean, age = 0) => React.createElement(components.StoryMarketsSection, {
    active, publish, select: () => {}, selected: null,
    story: { storySlug: 'story', markets: [{ symbol: 'BTC', rank: 1, price: 100, change24hPct: 1, asOf: new Date(now - age).toISOString() }] },
  });
  let view!: ReactTestRenderer;
  await act(async () => { view = create(render(false)); });
  assert.equal(candles.length, 0);
  await act(async () => { view.update(render(true)); });
  const toolbar = view.root.findByType('Toolbar' as never);
  assert.deepEqual(toolbar.props.timeframes.map((opt: { key: string }) => opt.key), ['5m', '1h', '4h', '1d']);
  assert.equal(toolbar.props.timeframeKey, '1h');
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
  assert.ok(candles[5]!.signal.aborted && events[6]!.signal.aborted);
  await act(async () => { view.unmount(); });
});
