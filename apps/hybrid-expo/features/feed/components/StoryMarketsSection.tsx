import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MarketChartToolbar } from '@/features/charts/market-chart-toolbar';
import { StoryMarketPlot } from '@/features/charts/story-market-plot';
import type { MarketChartMode } from '@/features/charts/market-chart.types';
import { StoryChartEvent } from './StoryChartEvent';
import type { MarketCandle, StoryMarker } from '@myboon/shared/stories';
import type { StorySummary } from '../feed.types';
import { formatMarketPrice, formatSignedPercent, pickDetailMarket } from '../feed-mosaic';
import { fetchStoryMarketCandles, fetchMarkers } from '../stories.api';
import { FEED_TOKENS } from '../feed-design';
import { clusterMarkers, containingCandle, storyChartTime, storyRanges } from '../story-markers';
import { chartKey, closedWindow, currentChart, storeMarkers, storeWindow, type ChartCache } from '../story-chart-cache';
import { SegmentedTabs } from './ui/SegmentedTabs';
import { FeedSectionState } from './feed-section-state';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';

const c = FEED_TOKENS.colors;
function dollars(value: number) {
  return '$' + formatMarketPrice(value);
}

const noMarkers: StoryMarker[] = [];
const noCandles: MarketCandle[] = [];
export function StoryMarketsSection({ story, marketParam, selected, select, publish, openPost, active }: {
  story: StorySummary; marketParam?: string; selected: StoryMarker | null; select: (marker: StoryMarker | null) => void;
  publish: (markers: StoryMarker[]) => void; openPost: (id: string) => void; active: boolean;
}) {
  const [symbol, setSymbol] = useState(marketParam);
  const market = pickDetailMarket(story.markets, symbol) ?? story.markets[0]!;
  const [range, setRange] = useState(storyRanges[1]!);
  const step = range.hours * 3600000;
  const [cache, setCache] = useState<ChartCache>(() => new Map());
  const key = chartKey(story.storySlug, market.symbol, range);
  const [failedKey, fail] = useState<string | null>(null);
  const [failedWindow, failMarkers] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ key: string; items: StoryMarker[] } | null>(null);
  const [retry, reload] = useState(0);
  const [markerRetry, reloadMarkers] = useState(0);
  const [width, setWidth] = useState(0);
  const [, tick] = useState(0);
  const [mode, setMode] = useState<MarketChartMode>('line');
  useFocusedAppStateInterval(() => tick(n => n + 1), 60_000, { enabled: active, runImmediately: true });
  const now = Date.now();
  const hasPrice = market.price !== null && !!market.asOf && Math.abs(now - Date.parse(market.asOf)) <= 900000;
  const period = Math.floor(now / step);
  const chart = hasPrice ? currentChart(cache, key, now, step) : undefined;
  const candles = chart?.candles ?? noCandles;
  const markers = chart?.markers ?? noMarkers;
  const from = chart?.from, to = chart?.to;
  const windowKey = JSON.stringify([key, from, to]);
  const partial = !chart?.markers && active && preview?.key === windowKey && failedWindow !== windowKey;
  const visibleMarkers = partial ? preview.items : markers;

  useEffect(() => {
    if (!active) return;
    fail(null);
    if (!hasPrice) return;
    const controller = new AbortController();
    void fetchStoryMarketCandles(market.symbol, { signal: controller.signal, count: range.count + 1, interval: range.interval })
      .then(series => {
        if (controller.signal.aborted) return;
        const window = closedWindow(series, range, Date.now());
        setCache(previous => storeWindow(previous, key, window));
      }).catch(() => { if (!controller.signal.aborted) fail(key); });
    return () => controller.abort();
  }, [active, hasPrice, key, market.symbol, range, retry, period]);

  // Refresh warm windows in parallel. An advancing candle boundary cancels the old marker request.
  useEffect(() => {
    setPreview(null);
    if (!active || !from || !to) return;
    const controller = new AbortController();
    failMarkers(null);
    void fetchMarkers(story.storySlug, market.symbol, from, to, controller.signal, items => {
      if (!controller.signal.aborted) setPreview({ key: windowKey, items });
    }).then(items => {
      if (!controller.signal.aborted) setCache(previous => storeMarkers(previous, key, from, to, items));
    }).catch(() => { if (!controller.signal.aborted) failMarkers(windowKey); });
    return () => controller.abort();
  }, [active, from, to, markerRetry, market.symbol, story.storySlug, key, windowKey]);

  // Publish the same window to the timeline before paint, including cold and unpriced states.
  useLayoutEffect(() => { publish(markers); }, [markers, publish]);
  useLayoutEffect(() => () => publish(noMarkers), [publish]);
  useEffect(() => {
    if (!selected) return;
    const occurred = Date.parse(selected.occurredAt);
    // A partial current candle is never displayed. Align the left edge to the
    // last closed candle so tapping the oldest visible event keeps its interval.
    if (occurred >= (period - range.count) * step) return;
    const larger = storyRanges.find(value => {
      const duration = value.hours * 3600000;
      return duration > step && occurred >= (Math.floor(Date.now() / duration) - value.count) * duration;
    });
    if (larger) setRange(larger);
  }, [selected, range, step, period]);
  const groups = useMemo(() => clusterMarkers(visibleMarkers, candles, step, width), [visibleMarkers, candles, step, width]);
  const matches = (item: StoryMarker) => !!selected && (item.id === selected.id ||
    (!!selected.developmentId && selected.developmentId === item.developmentId));
  const group = groups.findIndex(g => g.items.some(matches));
  const event = groups[group]?.items.find(matches);
  const at = event ? containingCandle(candles, Date.parse(event.occurredAt), step) : -1;
  const change = market.change24hPct;
  const part = range.interval === '5m' ? 'time' : range.interval === '1d' ? 'date' : 'axis';
  const intervalChanged = (interval: string) => {
    const next = storyRanges.find(option => option.interval === interval);
    if (next && next !== range) { select(null); setRange(next); }
  };

  return <View style={styles.section}>
    {story.markets.length > 1 ? <View style={styles.tabs}>
      <SegmentedTabs value={market.symbol}
        options={story.markets.map(row => ({ key: row.symbol, label: row.displaySymbol }))}
        onChange={value => { if (value !== market.symbol) { select(null); setSymbol(value); } }} />
    </View> : null}
    <View style={styles.instrument}>
      <Text style={styles.title} numberOfLines={1}
        accessibilityLabel={market.displayName + ' · Hyperliquid perpetual in US dollars'}>
        {market.displaySymbol} · Perpetual
      </Text>
      {hasPrice && change !== null ? <Text style={[styles.move, { color: change > 0 ? c.up : change < 0 ? c.down : c.textDim }]}>
        {formatSignedPercent(change)} <Text style={styles.body}>24h</Text>
      </Text> : null}
    </View>
    {hasPrice ? <>
      <MarketChartToolbar price={dollars(market.price!)} timeframes={storyRanges} timeframeKey={range.interval}
        onTimeframeChange={intervalChanged} mode={mode} onModeChange={setMode} />
      <View style={styles.quote}>
        <Text style={styles.body}>Hyperliquid · {storyChartTime(Date.parse(market.asOf!), 'time')} UTC</Text>
        {at >= 0 ? <Text style={styles.close}>Close {dollars(candles[at]!.close)}</Text> : null}
      </View>
      <View style={styles.plot} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
        {!chart && failedKey === key
          ? <View style={styles.unavailable}>
              <Text style={styles.body}>{range.label} candles unavailable</Text>
              <Pressable accessibilityRole="button" onPress={() => reload(n => n + 1)}>
                <Text style={styles.link}>Try again</Text>
              </Pressable>
            </View>
          : <StoryMarketPlot width={width} candles={candles} mode={mode} step={step} loading={!chart}
              formatTime={ms => storyChartTime(ms, part)} formatPrice={dollars} selectedAt={at} selectedGroup={group}
              groups={groups.map(g => ({ at: g.at, count: g.items.length }))}
              onGroupPress={i => select(groups[i]?.items.at(-1) ?? null)} />}
      </View>
      <View style={styles.events}>
        {chart && failedKey === key ? <Pressable accessibilityRole="button" onPress={() => reload(n => n + 1)}>
          <Text style={styles.link}>Price history refresh failed · Retry</Text>
        </Pressable> : null}
        {chart?.markers && failedWindow === windowKey ? <Pressable accessibilityRole="button" onPress={() => reloadMarkers(n => n + 1)}>
          <Text style={styles.link}>Marker refresh failed · Retry</Text>
        </Pressable> : null}
        {chart && !chart.markers && (!partial || !groups.length || (selected && !event)) ? failedWindow === windowKey
          ? <FeedSectionState title="Markers unavailable" onRetry={() => reloadMarkers(n => n + 1)} />
          : <View accessible accessibilityLabel="Loading developments" accessibilityState={{ busy: true }} style={styles.pending} />
          : groups.length ? <StoryChartEvent groups={groups} partial={partial} selected={selected} select={select}
              openPost={openPost} formatDate={ms => storyChartTime(ms)} width={width - 24} />
          : chart && failedWindow !== windowKey ? <Text style={styles.body}>{selected
              ? 'This entry is outside the available market coverage.' : 'No developments in this range.'}</Text> : null}
      </View>
    </> : <Text style={[styles.tabs, styles.body]}>Price unavailable</Text>}
  </View>;
}

const styles = StyleSheet.create({
  section: { backgroundColor: c.ground, borderRadius: 12, overflow: 'hidden', borderColor: c.border, borderWidth: StyleSheet.hairlineWidth },
  tabs: { padding: 12 },
  instrument: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 10, paddingBottom: 6, gap: 6 },
  title: { color: c.text, fontSize: 14, fontWeight: '600', flex: 1 },
  move: { fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
  quote: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 8, gap: 4 },
  body: { color: c.textDim, fontSize: 12, lineHeight: 18, fontWeight: '400' },
  close: { color: c.accent, fontSize: 12, fontWeight: '600', lineHeight: 18 },
  plot: { minHeight: 232, justifyContent: 'center' },
  events: { minHeight: 46, justifyContent: 'center', paddingHorizontal: 12 },
  pending: { height: 10, width: '35%', backgroundColor: c.lift, borderRadius: 4 },
  unavailable: { alignItems: 'center', justifyContent: 'center' },
  link: { color: c.accent, fontWeight: '600', paddingVertical: 10 },
});
