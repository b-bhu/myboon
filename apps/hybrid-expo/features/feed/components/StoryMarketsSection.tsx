import { MarketCredit } from '@/components/MarketCredit';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { MarketChartToolbar } from '@/features/charts/market-chart-toolbar';
import { StoryMarketPlot } from '@/features/charts/story-market-plot';
import type { MarketChartMode } from '@/features/charts/market-chart.types';
import { ReportChartEvent, StoryChartEvent } from './StoryChartEvent';
import type { MarketCandle, StoryMarket, StoryMarker } from '@myboon/shared/stories';
import type { StorySummary } from '../feed.types';
import { formatMarketPrice, formatSignedPercent } from '../feed-mosaic';
import { fetchStoryMarketCandles, fetchMarkers } from '../stories.api';
import { FEED_TOKENS } from '../feed-design';
import { clusterMarkers, containingCandle, firstLaterClose, rangeForEvent, reportMarker, reportMarkers, reportTime,
  selectedMarker, spotRanges, storyChartTime, storyRanges, type ReportChart } from '../story-markers';
import { acquireCandles, type ReaderCharts, chartKey, closedWindow, currentChart, matchingInstrument, storeMarkers, storeWindow, type ChartCache } from '../story-chart-cache';
import { SegmentedTabs } from './ui/SegmentedTabs';
import { FeedSectionState } from './feed-section-state';
import { FeedSheet } from './ui/FeedSheet';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';

const c = FEED_TOKENS.colors;
function dollars(value: number) {
  return '$' + formatMarketPrice(value);
}

const noMarkers: StoryMarker[] = [];
const noCandles: MarketCandle[] = [];
const quarterHour = { interval: '15m', label: '15m', key: '15m', hours: 0.25, count: 96 };
const readerRanges = [quarterHour, ...storyRanges];

function CandleClock({ closeAt }: { closeAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.ceil((closeAt - now) / 1000);
  if (seconds <= 0) return null;
  const time = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  return <Text style={styles.clock} accessibilityLabel={'Candle closes in ' + time}>{time}</Text>;
}

export function StoryMarketsSection({ readerCharts, readerMode, story, market, onMarketChange, refreshRevision = 0, selected, select, publish, openPost, active, onRetryQuote, reports }: {
  readerCharts?: ReaderCharts; readerMode?: boolean; story: StorySummary; market: StoryMarket; onMarketChange: (symbol: string) => void; refreshRevision?: number;
  selected: StoryMarker | null; select: (marker: StoryMarker | null) => void;
  publish: (markers: StoryMarker[]) => void; openPost: (id: string) => void; active: boolean;
  onRetryQuote?: (spot: boolean, current?: () => boolean) => void;
  reports?: ReportChart;
}) {
  const spot = market.symbol.startsWith('coin:');
  const ranges = spot ? spotRanges : readerMode ? readerRanges : storyRanges;
  const [interval, setIntervalKey] = useState(readerMode && !spot ? '15m' : '1h');
  const range = ranges.find(option => option.interval === interval) ?? spotRanges[0]!;
  const step = range.hours * 3600000;
  const [cache, setCache] = useState<ChartCache>(() => readerCharts?.windows ?? new Map());
  const compatible = matchingInstrument(market.symbol, reports?.instrument);
  const key = chartKey(story.storySlug, market.symbol, range, reports);
  const [failedKey, fail] = useState<string | null>(null);
  const [failedWindow, failMarkers] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ key: string; items: StoryMarker[] } | null>(null);
  const [retry, reload] = useState(0);
  const [markerRetry, reloadMarkers] = useState(0);
  const [width, setWidth] = useState(0);
  const [inspected, inspect] = useState(-1);
  const [, tick] = useState(0);
  const [mode, setMode] = useState<MarketChartMode>('line');
  const now = Date.now();
  const hasPrice = market.price !== null && !!market.asOf && Math.abs(now - Date.parse(market.asOf)) <= (spot ? 300_000 : 900_000);
  const period = Math.floor(now / step);
  const chart = currentChart(cache, key, now, step, spot);
  const candles = chart?.candles ?? noCandles;
  // A primary perpetual can become secondary when the Story also has a spot
  // asset. Only explicit publications belong on that secondary chart.
  const secondaryPerp = !reports && !spot && market.rank > 1;
  const requestMarkers = !reports || (!!reports.entityId && reports.hasMore);
  const complete = chart?.markerRevision === refreshRevision ? chart.markers : undefined;
  const markers = useMemo(() => secondaryPerp && complete
    ? complete.filter(item => !!item.updateId) : complete ?? noMarkers, [secondaryPerp, complete]);
  const from = chart?.from, to = chart?.to;
  const attempted = useRef<string | null>(null);
  const requestId = JSON.stringify([key, period, readerCharts ? refreshRevision : 0]);
  useFocusedAppStateInterval(current => {
    tick(n => n + 1);
    if (spot && (!market.asOf || Date.now() - Date.parse(market.asOf) >= 120_000)) onRetryQuote?.(true, current);
    // Keep the prior closed window visible while the provider publishes the last bar.
    if (spot && to && Date.parse(to) < period * step &&
        (!readerCharts || (attempted.current === requestId && !readerCharts.pending))) reload(n => n + 1);
  }, 60_000, { enabled: active && compatible, runImmediately: true });
  const windowKey = JSON.stringify([key, from, to, refreshRevision]);
  const partial = !complete && active && preview?.key === windowKey && failedWindow !== windowKey;
  const visibleMarkers = partial ? (secondaryPerp ? preview.items.filter(item => !!item.updateId) : preview.items) : markers;

  useEffect(() => {
    if (!active || !compatible) return;
    fail(null);
    const read = (signal: AbortSignal) => fetchStoryMarketCandles(market.symbol, {
      signal, count: range.count + 1, interval: range.interval,
    });
    // Neither transport guarantees finality at close. A warm window can
    // render immediately, but only an identical pending read can skip I/O.
    const controller = new AbortController();
    attempted.current = requestId;
    const job = readerCharts && acquireCandles(readerCharts, JSON.stringify([requestId, retry]), read);
    let current = true;
    void (job?.result ?? read(controller.signal))
      .then(series => {
        if (!current || job?.signal.aborted) return;
        if (readerCharts && Math.floor(Date.now() / step) !== period) { tick(n => n + 1); return; }
        const window = closedWindow(series, range, Date.now(), spot);
        if (readerCharts) readerCharts.windows = storeWindow(readerCharts.windows, key, window);
        setCache(previous => storeWindow(previous, key, window));
      }).catch(() => { if (current && !job?.signal.aborted) fail(key); });
    return () => {
      current = false;
      attempted.current = null;
      if (job) job.release();
      else controller.abort();
    };
  }, [active, compatible, key, market.symbol, range, retry, period, spot, step, readerCharts, requestId]);

  // Refresh warm windows in parallel. An advancing candle boundary cancels the old marker request.
  useEffect(() => {
    setPreview(null);
    if (!active || !compatible || !requestMarkers || !from || !to) return;
    const controller = new AbortController();
    failMarkers(null);
    void fetchMarkers(story.storySlug, market.symbol, from, to, controller.signal, items => {
      if (!controller.signal.aborted) setPreview({ key: windowKey, items });
    }).then(items => {
      if (!controller.signal.aborted) setCache(previous => storeMarkers(previous, key, from, to, items, refreshRevision));
    }).catch(() => { if (!controller.signal.aborted) failMarkers(windowKey); });
    return () => controller.abort();
  }, [active, compatible, requestMarkers, from, to, markerRetry, market.symbol, story.storySlug, key, windowKey, refreshRevision]);

  // Publish the same window to the timeline before paint, including cold and unpriced states.
  const legacyMarkers = reports ? noMarkers : markers;
  useLayoutEffect(() => { publish(legacyMarkers); }, [legacyMarkers, publish]);
  useLayoutEffect(() => () => publish(noMarkers), [publish]);
  const reportEvents = reports?.events;
  const detachedId = reports?.detachedId;
  const selectedReport = reportMarker(reports?.selected);
  const selectedItemId = selectedReport?.developmentId;
  const groups = useMemo(() => clusterMarkers(reportEvents
    ? reportMarkers(reportEvents, requestMarkers ? visibleMarkers : noMarkers, detachedId) : visibleMarkers,
    candles, step, width, selectedItemId),
    [reportEvents, requestMarkers, detachedId, visibleMarkers, candles, step, width, selectedItemId]);
  const { group, event } = selectedMarker(groups, reports ? selectedReport : selected);
  useEffect(() => {
    if (reportEvents || !selected || event) return;
    const next = rangeForEvent(ranges, range, Date.parse(selected.occurredAt), Date.now());
    if (next !== range) setIntervalKey(next.interval);
  }, [reportEvents, selected, event, ranges, range, period]);
  const at = event ? containingCandle(candles, Date.parse(event.occurredAt), step) : -1;
  const observation = selectedReport && firstLaterClose(candles, Date.parse(selectedReport.occurredAt), step);
  const [chooser, setChooser] = useState<string>();
  const choices = groups.find(candidate => candidate.items[0]?.id === chooser)?.items ?? noMarkers;
  const opening = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [failedItem, setFailedItem] = useState<StoryMarker>();
  useLayoutEffect(() => {
    setChooser(undefined);
    setPending(false);
    setFailedItem(undefined);
    return () => { opening.current?.abort(); opening.current = null; };
  }, [active, windowKey, selectedReport?.id, reports?.selectionRevision]);
  const choose = async (item: StoryMarker) => {
    if (!active || !reports || !item.developmentId || opening.current) return;
    const controller = new AbortController();
    opening.current = controller;
    setChooser(undefined);
    setFailedItem(undefined);
    setPending(true);
    try {
      const opened = await reports.open(item.developmentId, item.occurredAt, controller.signal);
      if (!opened && !controller.signal.aborted) setFailedItem(item);
    } catch {
      if (!controller.signal.aborted) setFailedItem(item);
    } finally {
      if (opening.current === controller) {
        opening.current = null;
        setPending(false);
      }
    }
  };
  const pressGroup = (index: number) => {
    const items = groups[index]?.items;
    if (!reports) return select(items?.at(-1) ?? null);
    if (!items?.length || pending) return;
    setFailedItem(undefined);
    if (items.length > 1) setChooser(items[0]!.id);
    else void choose(items[0]!);
  };
  const change = market.change24hPct;
  const part = range.interval === '5m' ? 'time' : range.interval === '1d' ? 'date' : 'axis';
  const intervalChanged = (interval: string) => {
    const next = ranges.find(option => option.interval === interval);
    if (next && next !== range) { if (!reports) select(null); setIntervalKey(next.interval); }
  };

  if (readerMode && compatible) {
    const readPoint = (e: GestureResponderEvent) => {
      if (width <= 36 || !candles.length) return;
      const t = Math.max(0, Math.min(1, (e.nativeEvent.locationX - 18) / (width - 36)));
      inspect(Math.round(t * (candles.length - 1)));
    };
    const close = candles[inspected];
    const caption = close ? dollars(close.close) + ' at ' + storyChartTime(close.timeMs + step, 'time') + ' UTC' : null;
    const historyError = failedKey === key;
    const markerError = requestMarkers && failedWindow === windowKey;
    return <View style={styles.plot} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      {chart || !historyError ? <StoryMarketPlot width={width} candles={candles} mode="line" step={step} loading={!chart}
        formatTime={ms => storyChartTime(ms + step, 'time')} formatPrice={dollars} selectedAt={inspected} selectedGroup={group}
        groups={groups.map(g => ({ at: g.at, count: g.items.length, accessibilityLabel: g.items.length > 1
          ? 'Choose from ' + g.items.length + ' updates' : 'Open update at ' + reportTime(Date.parse(g.items[0]!.occurredAt)) }))}
        onGroupPress={pressGroup} /> : null}
      {chart ? <>
        <View style={styles.inspect} onTouchStart={readPoint} onTouchMove={readPoint}
          onTouchEnd={() => inspect(-1)} onTouchCancel={() => inspect(-1)} />
        <View pointerEvents="none" style={styles.caption}>
          {caption ? <Text style={styles.clock}>{caption}</Text>
            : !spot && active && hasPrice && !historyError && Date.parse(chart.to) === period * step
              ? <CandleClock key={period} closeAt={(period + 1) * step} /> : null}
        </View>
        <View pointerEvents="none" style={styles.credit}>
          <MarketCredit style={styles.body} sources={spot ? 'coingecko' : 'Hyperliquid'} />
        </View>
      </> : null}
      {historyError || markerError || failedItem || pending ? <View style={styles.notice}>
        {pending ? <FeedSectionState title="Loading update" loading />
          : failedItem ? <FeedSectionState title="This update is unavailable" onRetry={() => void choose(failedItem)} />
          : <FeedSectionState title={historyError ? 'Price history unavailable' : 'Older updates unavailable'}
              onRetry={() => historyError ? reload(n => n + 1) : reloadMarkers(n => n + 1)} />}
      </View> : null}
      {choices.length > 0 ? <FeedSheet visible onClose={() => setChooser(undefined)}>
        <ReportChartEvent choices={choices} selected={selectedReport} missing={!event} choose={choose}
          dismiss={() => setChooser(undefined)} />
      </FeedSheet> : null}
    </View>;
  }
  if (!compatible) return <FeedSectionState title="Price unavailable" />;
  return <View style={styles.section}>
    {!reports?.instrument && story.markets.length > 1 ? <View style={styles.tabs}>
      <SegmentedTabs value={market.symbol}
        options={story.markets.map(row => ({ key: row.symbol, label: row.displaySymbol }))}
        onChange={value => { if (value !== market.symbol) { if (!reports) select(null); setIntervalKey(range.interval); onMarketChange(value); } }} />
    </View> : null}
    <View style={styles.instrument}>
      <Text style={styles.title} numberOfLines={1}
        accessibilityLabel={market.displayName + (spot ? ' · Spot price in US dollars' : ' · Hyperliquid perpetual in US dollars')}>
        {reports ? [market.displaySymbol, spot ? 'Spot' : 'Perpetual', 'USD'].join(' ') :
          market.displaySymbol + (spot ? ' · Spot · USD' : ' · Perpetual · USD')}
      </Text>
      {hasPrice && change !== null ? <Text style={[styles.move, { color: change > 0 ? c.up : change < 0 ? c.down : c.textDim }]}>
        {formatSignedPercent(change)} <Text style={styles.body}>24h</Text>
      </Text> : null}
    </View>
    <MarketChartToolbar price={hasPrice ? dollars(market.price!) : '—'} timeframes={ranges} timeframeKey={range.interval}
      onTimeframeChange={intervalChanged} mode={mode} onModeChange={setMode} />
    <View style={styles.quote}>
      {hasPrice ? <Text style={styles.body}>{reports ? 'Current at ' : 'Current · '}{storyChartTime(Date.parse(market.asOf!), 'time')} UTC</Text>
        : <Text style={styles.body}>Price unavailable</Text>}
      {!hasPrice && onRetryQuote ? <Pressable accessibilityRole="button" onPress={() => onRetryQuote(spot)} hitSlop={8}>
        <Text style={styles.retry}>Retry price</Text>
      </Pressable> : null}
      {(hasPrice || chart) && <MarketCredit style={styles.body} sources={spot ? 'coingecko' : 'Hyperliquid'} />}
    </View>
    {!reports && at >= 0 ? <Text style={styles.close}>{range.label} close {dollars(candles[at]!.close)} · {storyChartTime(candles[at]!.timeMs + step)}</Text> : null}
    <View style={styles.plot} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      {!chart && failedKey === key
        ? <View style={styles.unavailable}>
            <Text style={styles.body}>{reports ? 'Price unavailable' : range.label + ' candles unavailable'}</Text>
            <Pressable accessibilityRole="button" onPress={() => reload(n => n + 1)}>
              <Text style={styles.link}>Try again</Text>
            </Pressable>
          </View>
        : <StoryMarketPlot width={width} candles={candles} mode={mode} step={step} loading={!chart}
            formatTime={ms => storyChartTime(ms, part)} formatPrice={dollars} selectedAt={reports ? -1 : at} selectedGroup={group}
            groups={groups.map(g => ({ at: g.at, count: g.items.length,
              accessibilityLabel: !reports ? undefined : g.items.length > 1 ? 'Choose from ' + g.items.length + ' updates' :
                'Open update at ' + reportTime(Date.parse(g.items[0]!.occurredAt)) }))}
            onGroupPress={pressGroup} />}
    </View>
    <View style={styles.events}>
      {chart && failedKey === key ? <Pressable accessibilityRole="button" onPress={() => reload(n => n + 1)}>
        <Text style={styles.link}>{reports ? 'Price unavailable. Retry' : 'Price history refresh failed · Retry'}</Text>
      </Pressable> : null}
      {requestMarkers && (complete || reports) && failedWindow === windowKey ? <Pressable accessibilityRole="button" onPress={() => reloadMarkers(n => n + 1)}>
        <Text style={styles.link}>{reports ? 'Older updates unavailable. Retry' : 'Marker refresh failed · Retry'}</Text>
      </Pressable> : null}
      {reports ? <>
        {pending ? <FeedSectionState title="Loading update" loading /> : null}
        {failedItem ? <FeedSectionState title="This update is unavailable" onRetry={() => void choose(failedItem)} /> : null}
        {chart ? <ReportChartEvent choices={choices} selected={selectedReport} missing={!event}
          observed={observation ? { observedAt: observation.observedAt, price: dollars(observation.price) } : undefined}
          choose={choose} dismiss={() => setChooser(undefined)} /> : null}
        {chart && requestMarkers && !complete && failedWindow !== windowKey
          ? <Text style={styles.body}>Loading older updates…</Text>
          : chart && !groups.length && !selectedReport ? <Text style={styles.body}>No updates in this range.</Text> : null}
      </> : chart && !complete && (!partial || !groups.length || (selected && !event)) ? failedWindow === windowKey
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
  inspect: { position: 'absolute', top: 0, right: 0, left: 0, height: 164 },
  caption: { position: 'absolute', right: 16, top: 4, backgroundColor: c.ground, paddingHorizontal: 4 },
  credit: { position: 'absolute', left: 12, top: 4 },
  clock: { color: c.textDim, fontVariant: ['tabular-nums'], fontSize: 12 },
  notice: { position: 'absolute', top: 30, left: 12, right: 12, backgroundColor: c.ground },
  plot: { minHeight: 232, justifyContent: 'center' },
  events: { minHeight: 46, justifyContent: 'center', paddingHorizontal: 12 },
  pending: { height: 10, width: '35%', backgroundColor: c.lift, borderRadius: 4 },
  unavailable: { alignItems: 'center', justifyContent: 'center' },
  link: { color: c.accent, fontWeight: '600', paddingVertical: 10 },
});
