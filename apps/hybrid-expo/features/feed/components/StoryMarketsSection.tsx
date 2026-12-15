import { MarketCredit } from '@/components/MarketCredit';
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { MarketChartToolbar } from '@/features/charts/market-chart-toolbar';
import { StoryMarketPlot } from '@/features/charts/story-market-plot';
import type { MarketChartMode } from '@/features/charts/market-chart.types';
import { StoryChartEvent } from './StoryChartEvent';
import type { MarketCandle, StoryMarket, StoryMarker } from '@myboon/shared/stories';
import type { StorySummary } from '../feed.types';
import { formatMarketPrice, formatSignedPercent } from '../feed-mosaic';
import { fetchStoryMarketCandles, fetchMarkers } from '../stories.api';
import { FEED_TOKENS } from '../feed-design';
import { clusterMarkers, containingCandle, rangeForEvent, selectedMarker, spotRanges, storyChartTime, storyRanges } from '../story-markers';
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
export function StoryMarketsSection({ story, market, onMarketChange, refreshRevision = 0, selected, select, publish, openPost, active, onRetryQuote }: {
  story: StorySummary; market: StoryMarket; onMarketChange: (symbol: string) => void; refreshRevision?: number;
  selected: StoryMarker | null; select: (marker: StoryMarker | null) => void;
  publish: (markers: StoryMarker[]) => void; openPost: (id: string) => void; active: boolean;
  onRetryQuote?: (spot: boolean, current?: () => boolean) => void;
}) {
  const spot = market.symbol.startsWith('coin:');
  const ranges = spot ? spotRanges : storyRanges;
  const [interval, setIntervalKey] = useState('1h');
  const range = ranges.find(option => option.interval === interval) ?? spotRanges[0]!;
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
  const now = Date.now();
  const hasPrice = market.price !== null && !!market.asOf && Math.abs(now - Date.parse(market.asOf)) <= (spot ? 300_000 : 900_000);
  const period = Math.floor(now / step);
  const chart = currentChart(cache, key, now, step, spot);
  const candles = chart?.candles ?? noCandles;
  // A primary perpetual can become secondary when the Story also has a spot
  // asset. Only explicit publications belong on that secondary chart.
  const secondaryPerp = !spot && market.rank > 1;
  const complete = chart?.markerRevision === refreshRevision ? chart.markers : undefined;
  const markers = useMemo(() => secondaryPerp && complete
    ? complete.filter(item => !!item.updateId) : complete ?? noMarkers, [secondaryPerp, complete]);
  const from = chart?.from, to = chart?.to;
  useFocusedAppStateInterval(current => {
    tick(n => n + 1);
    if (spot && (!market.asOf || Date.now() - Date.parse(market.asOf) >= 120_000)) onRetryQuote?.(true, current);
    // Keep the prior closed window visible while the provider publishes the last bar.
    if (spot && to && Date.parse(to) < period * step) reload(n => n + 1);
  }, 60_000, { enabled: active, runImmediately: true });
  const windowKey = JSON.stringify([key, from, to, refreshRevision]);
  const partial = !complete && active && preview?.key === windowKey && failedWindow !== windowKey;
  const visibleMarkers = partial ? (secondaryPerp ? preview.items.filter(item => !!item.updateId) : preview.items) : markers;

  useEffect(() => {
    if (!active) return;
    fail(null);
    const controller = new AbortController();
    void fetchStoryMarketCandles(market.symbol, { signal: controller.signal, count: range.count + 1, interval: range.interval })
      .then(series => {
        if (controller.signal.aborted) return;
        const window = closedWindow(series, range, Date.now(), spot);
        setCache(previous => storeWindow(previous, key, window));
      }).catch(() => { if (!controller.signal.aborted) fail(key); });
    return () => controller.abort();
  }, [active, key, market.symbol, range, retry, period, spot]);

  // Refresh warm windows in parallel. An advancing candle boundary cancels the old marker request.
  useEffect(() => {
    setPreview(null);
    if (!active || !from || !to) return;
    const controller = new AbortController();
    failMarkers(null);
    void fetchMarkers(story.storySlug, market.symbol, from, to, controller.signal, items => {
      if (!controller.signal.aborted) setPreview({ key: windowKey, items });
    }).then(items => {
      if (!controller.signal.aborted) setCache(previous => storeMarkers(previous, key, from, to, items, refreshRevision));
    }).catch(() => { if (!controller.signal.aborted) failMarkers(windowKey); });
    return () => controller.abort();
  }, [active, from, to, markerRetry, market.symbol, story.storySlug, key, windowKey, refreshRevision]);

  // Publish the same window to the timeline before paint, including cold and unpriced states.
  useLayoutEffect(() => { publish(markers); }, [markers, publish]);
  useLayoutEffect(() => () => publish(noMarkers), [publish]);
  const groups = useMemo(() => clusterMarkers(visibleMarkers, candles, step, width), [visibleMarkers, candles, step, width]);
  const { group, event } = selectedMarker(groups, selected);
  useEffect(() => {
    if (!selected || event) return;
    const next = rangeForEvent(ranges, range, Date.parse(selected.occurredAt), Date.now());
    if (next !== range) setIntervalKey(next.interval);
  }, [selected, event, ranges, range, period]);
  const at = event ? containingCandle(candles, Date.parse(event.occurredAt), step) : -1;
  const change = market.change24hPct;
  const part = range.interval === '5m' ? 'time' : range.interval === '1d' ? 'date' : 'axis';
  const intervalChanged = (interval: string) => {
    const next = ranges.find(option => option.interval === interval);
    if (next && next !== range) { select(null); setIntervalKey(next.interval); }
  };

  return <View style={styles.section}>
    {story.markets.length > 1 ? <View style={styles.tabs}>
      <SegmentedTabs value={market.symbol}
        options={story.markets.map(row => ({ key: row.symbol, label: row.displaySymbol }))}
        onChange={value => { if (value !== market.symbol) { select(null); setIntervalKey(range.interval); onMarketChange(value); } }} />
    </View> : null}
    <View style={styles.instrument}>
      <Text style={styles.title} numberOfLines={1}
        accessibilityLabel={market.displayName + (spot ? ' · Spot price in US dollars' : ' · Hyperliquid perpetual in US dollars')}>
        {market.displaySymbol} · {spot ? 'Spot' : 'Perpetual'} · USD
      </Text>
      {hasPrice && change !== null ? <Text style={[styles.move, { color: change > 0 ? c.up : change < 0 ? c.down : c.textDim }]}>
        {formatSignedPercent(change)} <Text style={styles.body}>24h</Text>
      </Text> : null}
    </View>
    <MarketChartToolbar price={hasPrice ? dollars(market.price!) : '—'} timeframes={ranges} timeframeKey={range.interval}
      onTimeframeChange={intervalChanged} mode={mode} onModeChange={setMode} />
    <View style={styles.quote}>
      {hasPrice ? <Text style={styles.body}>Current · {storyChartTime(Date.parse(market.asOf!), 'time')} UTC</Text>
        : <Text style={styles.body}>Price unavailable</Text>}
      {!hasPrice && onRetryQuote ? <Pressable accessibilityRole="button" onPress={() => onRetryQuote(spot)} hitSlop={8}>
        <Text style={styles.retry}>Retry price</Text>
      </Pressable> : null}
      {(hasPrice || chart) && <MarketCredit style={styles.body} sources={spot ? 'coingecko' : 'Hyperliquid'} />}
    </View>
    {at >= 0 ? <Text style={styles.close}>{range.label} close {dollars(candles[at]!.close)} · {storyChartTime(candles[at]!.timeMs + step)}</Text> : null}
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
      {complete && failedWindow === windowKey ? <Pressable accessibilityRole="button" onPress={() => reloadMarkers(n => n + 1)}>
        <Text style={styles.link}>Marker refresh failed · Retry</Text>
      </Pressable> : null}
      {chart && !complete && (!partial || !groups.length || (selected && !event)) ? failedWindow === windowKey
        ? <FeedSectionState title="Markers unavailable" onRetry={() => reloadMarkers(n => n + 1)} />
        : <View accessible accessibilityLabel="Loading developments" accessibilityState={{ busy: true }} style={styles.pending} />
        : groups.length || (chart && selected) ? <StoryChartEvent groups={groups} partial={partial} selected={selected} select={select}
            openPost={openPost} formatDate={ms => storyChartTime(ms)} width={width - 24} />
        : chart && failedWindow !== windowKey ? <Text style={styles.body}>No developments in this range.</Text> : null}
    </View>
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
  retry: { color: c.accent, fontSize: 12, fontWeight: '600', lineHeight: 18 },
  close: { paddingHorizontal: 12, color: c.accent, fontSize: 12, fontWeight: '600', lineHeight: 18 },
  plot: { minHeight: 232, justifyContent: 'center' },
  events: { minHeight: 46, justifyContent: 'center', paddingHorizontal: 12 },
  pending: { height: 10, width: '35%', backgroundColor: c.lift, borderRadius: 4 },
  unavailable: { alignItems: 'center', justifyContent: 'center' },
  link: { color: c.accent, fontWeight: '600', paddingVertical: 10 },
});
