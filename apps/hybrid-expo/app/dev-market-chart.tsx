import { Redirect, Stack } from 'expo-router';
import { NavigationContext } from '@react-navigation/native';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Line, Path } from 'react-native-svg';

import {
  normalizeMarketCandles, normalizeMarketPoints, MarketChart, MarketChartPanel, MarketChartSplit,
  equivalentInterval, finishPage, requestPage, resolveInterval,
  type HistoryState, type IntervalIntent, type MarketCandle,
  type MarketChartViewport, type MarketChartStatus, type MarketDrawing, type MarketLevel, type MarketPoint, type MarketSeries,
  type MarketSnapshot, type MarketStudy,
} from '@/features/charts';
import { signOutChartUser, useMarketChartPreferences } from '@/features/charts/market-chart.preferences';
import { chartStorage } from '@/features/charts/market-chart.preference-native';
import { tokens } from '@/theme/tokens';

const { colors } = tokens;
const scenarios = {
  Ready: { kind: 'ready' },
  Loading: { kind: 'loading' },
  Refreshing: { kind: 'loading', accessibilityLabel: 'Refreshing snapshot' },
  Empty: { kind: 'empty', title: 'No trades yet' },
  Failed: { kind: 'error', title: 'History unavailable' },
  Retained: { kind: 'error', title: 'Refresh failed', description: 'Showing the previous snapshot.' },
} satisfies Record<string, MarketChartStatus>;
const markets = ['Price', 'Liquidity', 'Prediction'] as const;
type Market = typeof markets[number];
const intervals = [1, 5, 15, 30, 60].map(minutes => {
  const id = minutes === 60 ? '1h' : minutes + 'm';
  return { id, label: id, durationMs: minutes * 60000 };
});
const duration = (id: string) => intervals.find(i => i.id === id)!.durationMs;
const epoch = Date.UTC(2026, 0, 1, 11);
const level = (id: string, label: string, value: number, tone: MarketLevel['tone']): MarketLevel =>
  ({ id, label, value, accessibilityLabel: label, tone });
const range = [level('range-high', 'Upper', 154.50, 'positive'), level('range-low', 'Lower', 150.50, 'neutral')];
const noLevels: MarketLevel[] = [];
const even = [level('midpoint', 'Even', 0.5, 'neutral')];
const position = [level('open', 'Entry', 147.13, 'accent'), level('profit', 'TP', 147.14, 'positive'),
  level('stop', 'SL', 144, 'negative'), level('limit', 'Liquidation', 84, 'negative')];
const formatPrice = (value: number) => '$' + value.toFixed(2);
const probability = (value: number) => (100 * value).toFixed(1) + '%';
const formatVolume = (value: number) => value.toFixed(2);
const formatTime = (time: number) => new Date(time).toISOString().slice(11, 16);
const formatInspectionTime = (time: number) =>
  new Date(time).toLocaleString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) + ' ' + formatTime(time) + ' UTC';

// Each interval has its own deterministic observations, including a gap in older data.
// The fixture clock advances only when a live update is requested.
const identities = { Price: 'venue-01:instrument-42', Liquidity: 'venue-02:pool-71', Prediction: 'venue-03:event-18' };
function fixture(market: Market, marketKey: string, intervalId: string, latest = epoch, count = 500): MarketSnapshot {
  const step = duration(intervalId);
  const phase = (step === 300000 ? 0 : step / 90000) + (marketKey === 'venue-02:pool-72' ? 3 : 0);
  const times = Array.from({ length: count }, (_, index) => latest - (count - 1 - index) * step)
    .filter(t => t > epoch - 70 * step || t < epoch - 72 * step);
  const index = (time: number) => 499 + (time - epoch) / step + phase;
  const price = (i: number) => (market === 'Liquidity' ? 152.5 : 146) +
    Math.sin(i / 6) + Math.cos(i / 2) * 0.44 + Math.sin(i * 8) * 0.18;
  const series: MarketSeries = market === 'Prediction'
    ? { kind: 'points', data: times.map(timeMs => ({ timeMs, value: timeMs === epoch ? 1 : timeMs === epoch - step ? 0 : 0.52 + 0.08 * Math.sin(index(timeMs) / 7) +
      0.015 * Math.cos(index(timeMs) / 2) })) }
    : { kind: 'candles', data: times.map(timeMs => {
      const i = index(timeMs);
      const open = price(i);
      const close = price(i + 1);
      return { timeMs, open, close, high: Math.max(open, close) + 0.08 + Math.abs(i % 7) * 0.018,
        low: Math.min(open, close) - 0.045 - Math.abs(i % 4) * 0.04,
        volume: i % 13 === 0 ? null : i % 17 === 0 ? 0 : 12 + Math.abs((i * 37) % 60) + Math.abs(close - open) * 100 };
    }) };
  return { marketKey, intervalId, seriesKey: marketKey + ':' + intervalId,
    series: series.kind === 'points' ? { kind: 'points', data: normalizeMarketPoints(series.data).points }
      : { kind: 'candles', data: normalizeMarketCandles(series.data).candles } };
}

function combine(a: MarketSeries, b: MarketSeries): MarketSeries {
  if (a.kind === 'points' && b.kind === 'points') return { kind: 'points', data: [...a.data, ...b.data] };
  if (a.kind === 'candles' && b.kind === 'candles') return { kind: 'candles', data: [...a.data, ...b.data] };
  throw Error('Mixed chart fixtures');
}
function correct(series: MarketSeries): MarketSeries {
  if (series.kind === 'points') {
    const last = series.data[series.data.length - 1];
    return { kind: 'points', data: [...series.data.slice(0, -1), { ...last, value: (last.value + 0.01) % 1 }] };
  }
  const last = series.data[series.data.length - 1];
  const close = last.close + 0.05;
  return { kind: 'candles', data: [...series.data.slice(0, -1), { ...last, close, high: Math.max(last.high, close) }] };
}
type Snapshot = MarketSnapshot & { transition?: IntervalIntent };
type Failure = 'Wrong series' | 'Fail' | 'Refuse' | 'Missing anchor';

function useFixture(market: Market, marketKey: string, preferred: string | undefined,
  hydratingVenue: boolean, accept: (id: string) => void) {
  const navigation = useContext(NavigationContext);
  const [source, setSource] = useState<Snapshot>(() => fixture(market, marketKey, '5m'));
  // Quote ticks are independent of accepted history, including interval and page replies.
  const [quote, setQuote] = useState(market === 'Price' ? 147.12 : market === 'Liquidity' ? 152.25 : 0.54);
  const snapshots = useRef(new Map<string, MarketSnapshot>([[source.intervalId, source]]));
  const [ceiling, setCeiling] = useState('5m');
  const [slow, setSlow] = useState(false);
  const [running, run] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const [pending, setPending] = useState<IntervalIntent>();
  const [failed, setFailed] = useState<{ intent: IntervalIntent; reason: string; restoring: boolean }>();
  const [history, setHistory] = useState<HistoryState>({});
  const historyRef = useRef<HistoryState>({});
  const resetDuringRead = useRef(false);
  const lastPreference = useRef<string | undefined>(undefined);
  const restoration = useRef<IntervalIntent | undefined>(undefined);
  const pendingRef = useRef<IntervalIntent | undefined>(undefined);
  const sourceRef = useRef(source);
  const sequence = useRef(0);
  const [requests, setRequests] = useState({ intervals: 0, pages: 0 });
  const canRun = useRef(false);
  const [visible, setVisible] = useState(false);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const pageTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const intervalTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = source.series.data[source.series.data.length - 1];

  function enqueue(action: () => void) {
    const timer = setTimeout(() => {
      if (timers.current.delete(timer) && canRun.current) action();
    }, slow ? 5000 : 450);
    timers.current.add(timer);
    return timer;
  }
  function publish(next: Snapshot) {
    const { seriesKey, intervalId, series, marketKey } = next;
    snapshots.current.set(intervalId, { seriesKey, intervalId, series, marketKey });
    sourceRef.current = next;
    setSource(next);
  }
  function page(next: HistoryState) {
    historyRef.current = next;
    setHistory(next);
  }
  function cancel(requestId?: string) {
    if (requestId !== undefined && pendingRef.current?.requestId !== requestId) return;
    if (intervalTimer.current !== undefined) {
      clearTimeout(intervalTimer.current);
      timers.current.delete(intervalTimer.current);
      intervalTimer.current = undefined;
    }
    restoration.current = undefined;
    pendingRef.current = undefined;
    setPending(undefined);
    setFailed(undefined);
  }
  function stopTimers() {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current.clear();
    pageTimer.current = intervalTimer.current = undefined;
  }
  function invalidate() {
    resetDuringRead.current = hydratingVenue;
    lastPreference.current = preferred;
    stopTimers();
    cancel();
    page({});
  }
  function suspend() {
    stopTimers();
    run(false);
    cancel();
    if (historyRef.current.pending) page({ failed: historyRef.current.pending });
  }
  useLayoutEffect(() => {
    let focused = navigation?.isFocused() ?? true;
    let foreground = !AppState.currentState || AppState.currentState === 'active';
    function sync() {
      canRun.current = focused && foreground;
      setVisible(canRun.current);
      if (!canRun.current) suspend();
    }
    sync();
    const blur = navigation?.addListener('blur', () => { focused = false; sync(); });
    const focus = navigation?.addListener('focus', () => { focused = true; sync(); });
    const sub = AppState.addEventListener('change', state => { foreground = state === 'active'; sync(); });
    return () => {
      canRun.current = false;
      blur?.();
      focus?.();
      sub.remove();
      stopTimers();
    };
  }, [navigation]);

  // A transition belongs only to the render accepting the reply.
  useLayoutEffect(() => {
    if (!source.transition) return;
    const { transition, ...accepted } = source;
    sourceRef.current = accepted;
    setSource(accepted);
  }, [source]);

  function change(intent: IntervalIntent, restoring = false) {
    const from = sourceRef.current;
    if (!canRun.current || intent.marketKey !== from.marketKey || intent.seriesKey !== from.seriesKey ||
      !intervals.some(i => i.id === intent.targetId) ||
      (!restoration.current && equivalentInterval(pendingRef.current, intent))) return;
    if (restoration.current || pendingRef.current?.reason === 'pinch') cancel();
    restoration.current = restoring ? intent : undefined;
    const expected = marketKey + ':' + intent.targetId;
    setRequests(r => ({ ...r, intervals: r.intervals + 1 }));
    pendingRef.current = intent;
    setPending(intent);
    setFailed(undefined);
    setFailure(undefined);
    intervalTimer.current = enqueue(() => {
      const current = sourceRef.current;
      if (pendingRef.current !== intent) return;
      const now = current.series.data[current.series.data.length - 1].timeMs;
      const saved = snapshots.current.get(intent.targetId);
      const covers = saved && saved.series.data[0].timeMs <= intent.focalTimeMs &&
        saved.series.data[saved.series.data.length - 1].timeMs === now;
      const count = Math.max(500, Math.min(1500, Math.ceil((now - intent.focalTimeMs) / duration(intent.targetId)) + 34));
      const next = failure === 'Missing anchor' ? fixture(market, marketKey, intent.targetId, intent.focalTimeMs - 1)
        : covers ? saved : fixture(market, marketKey, intent.targetId, now, count);
      const result = resolveInterval(current, pendingRef.current, {
        ...next, seriesKey: failure === 'Wrong series' ? 'unrelated' : next.seriesKey, requestId: intent.requestId,
      }, expected);
      if (result === 'stale' && pendingRef.current !== intent) return;
      cancel();
      if (failure || typeof result === 'string') {
        setFailed({ intent, restoring, reason: failure === 'Fail' ? 'Interval failed' :
          failure === 'Refuse' ? 'Interval refused' : result === 'stale' ? 'Unexpected series' : 'Time unavailable' });
        return;
      }
      if (intent.reason !== 'pinch') setCeiling(result.intervalId);
      if (pageTimer.current !== undefined) {
        clearTimeout(pageTimer.current);
        timers.current.delete(pageTimer.current);
        pageTimer.current = undefined;
      }
      page({});
      publish(result);
      if (!restoring && intent.reason === 'select') accept(result.intervalId);
    });
  }
  // A new preference supersedes automatic work. Local selections and chart
  // resets retain ownership of their pending replies.
  useLayoutEffect(() => {
    // Reset also cancels restoration that has not yet issued an interval request.
    // Consume the read even if it returned no interval, so later choices still apply.
    const skipRestore = resetDuringRead.current && !hydratingVenue;
    if (!hydratingVenue) resetDuringRead.current = false;
    // Leave an unseen preference for resume, unless reset already superseded it.
    if (!visible && !skipRestore) return;
    const changed = preferred !== lastPreference.current;
    lastPreference.current = preferred;
    if (!changed || skipRestore) return;

    const active = pendingRef.current;
    if (active && (restoration.current === active || active.reason === 'pinch')) cancel(active.requestId);
    if (failed?.restoring || failed?.intent.reason === 'pinch') setFailed(undefined);
    if (!preferred || preferred === source.intervalId || pendingRef.current) return;
    change({ marketKey, seriesKey: source.seriesKey, requestId: 'restore-' + ++sequence.current,
      targetId: preferred, reason: 'select', focalTimeMs: latest.timeMs, relativeX: 1,
      atLiveEdge: true, visibleDurationMs: 34 * duration(preferred) }, true);
  }, [preferred, hydratingVenue, visible]);

  function load(retry = false) {
    if (!canRun.current || sourceRef.current.seriesKey !== source.seriesKey) return;
    const current = sourceRef.current;
    const cursor = current.series.data[0].timeMs;
    const task = { seriesKey: current.seriesKey, cursor, requestId: ++sequence.current };
    const next = requestPage(historyRef.current, task, retry);
    if (next === historyRef.current) return;
    setRequests(r => ({ ...r, pages: r.pages + 1 }));
    page(next);
    setFailure(undefined);
    pageTimer.current = enqueue(() => {
      pageTimer.current = undefined;
      const active = sourceRef.current;
      const step = duration(active.intervalId);
      const empty = cursor <= epoch - 1499 * step;
      const result = finishPage(historyRef.current, task, failure ? 'error' : empty ? 'empty' : 'success');
      if (result === historyRef.current || active.seriesKey !== task.seriesKey) return;
      page(result);
      if (!failure && !empty) {
        const older = fixture(market, marketKey, active.intervalId, cursor - step, 250);
        publish({ ...active, series: combine(older.series, active.series) });
      }
    });
  }
  function update(count: number) {
    const current = sourceRef.current;
    const step = duration(current.intervalId);
    const end = current.series.data[current.series.data.length - 1].timeMs;
    const series = count ? combine(current.series, fixture(market, marketKey, current.intervalId, end + step * count, count).series)
      : correct(current.series);
    setQuote(q => market === 'Prediction' ? (q + 0.01) % 1 : q + 0.02);
    publish({ ...current, series });
  }
  useEffect(() => {
    if (!running) return;
    let active = true;
    const timer = setInterval(() => { if (active && canRun.current) update(1); }, 500);
    return () => { active = false; clearInterval(timer); };
  }, [running]);

  return { source, quote, requests, invalidate, ceiling, slow, setSlow, running, run, failure, setFailure, pending, failed, history, latest,
    cancel, suspend, change, load, update, retry: () => {
      if (failed) change(Object.freeze({ ...failed.intent, requestId: 'retry-' + ++sequence.current }), failed.restoring);
    } };
}

export default function DevMarketChartRoute() {
  if (!__DEV__) return <Redirect href="/" />;
  return <Preview />;
}

function Readout({ selected, live, market, btc }: { btc: boolean; selected: MarketPoint | MarketCandle | null; live: number | null; market: Market }) {
  const { width, fontScale } = useWindowDimensions();
  const columns = Math.max(1, Math.min(5, Math.floor((width - 24) / (70 * fontScale))));
  const row = Math.ceil((tokens.fontSize.sm + tokens.fontSize.md) * 1.5 * fontScale) + 2 * tokens.spacing.xs;
  const format = market === 'Prediction' ? probability : formatPrice;
  const name = market === 'Price' ? btc ? 'BTC / USD' : 'SOL / USD' : market === 'Liquidity' ? 'SOL / USDC' : 'Yes probability';
  const fields = selected ? ('value' in selected ? [['Probability', format(selected.value)]] : [
    ['Open', format(selected.open)], ['High', format(selected.high)],
    ['Low', format(selected.low)], ['Close', format(selected.close)],
    ...(selected.volume == null ? [] : [['Volume', formatVolume(selected.volume)]]),
  ]) : [[name, live === null ? 'Unavailable' : format(live)]];
  return (
    <View testID="price-readout" style={{ backgroundColor: colors.walletCore, height: row * Math.ceil(5 / columns),
      flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start' }}>
      {fields.map(([label, value]) => (
        <View key={label} style={{ width: fields.length > 1 ? `${100 / columns}%` : '100%', height: row,
          flexDirection: fields.length === 1 && fontScale < 1.5 ? 'row' : 'column', justifyContent: 'space-between', gap: tokens.spacing.xs }}>
          <Text style={{ fontSize: tokens.fontSize.sm, color: colors.textDim }}>{label}</Text>
          <Text style={{ fontSize: tokens.fontSize.md, fontWeight: '600', color: live === null && !selected ? colors.textDim : colors.bone }}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

function Preview() {
  const [poolB, setPoolB] = useState(false);
  const [market, setMarket] = useState<Market>('Price');
  const [user, setUser] = useState('A');
  const [enabled, enable] = useState(false);
  const [session, renew] = useState(0);
  const [paired, pair] = useState(false);
  const [pacifica, switchVenue] = useState(false);
  const [btc, switchAsset] = useState(false);
  const [cleanup, setCleanup] = useState<'pending' | 'failed'>();
  const venue = market === 'Price' ? pacifica ? 'pacifica-test' : 'phoenix-test' : market === 'Liquidity' ? 'venue-02' : 'venue-03';
  const instrument = market === 'Price' ? (btc ? 'BTC' : 'SOL') + '-PERP:USD'
    : market === 'Liquidity' ? poolB ? 'pool-72' : 'pool-71' : 'event-18:yes';
  const marketKey = market === 'Price' && (btc || pacifica) ? venue + ':' + instrument :
    market === 'Liquidity' && poolB ? 'venue-02:pool-72' : identities[market];
  const host = { user, enabled, venue, instrument, market, marketKey };
  const identity = JSON.stringify([user, session, marketKey]);
  async function signOut(operation: () => Promise<void>) {
    setCleanup('pending');
    try {
      const pending = operation();
      enable(false);
      renew(n => n + 1);
      await pending;
      setCleanup(undefined);
    } catch {
      setCleanup('failed');
    }
  }
  return (
    <SafeAreaView style={styles.page}>
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView contentContainerStyle={styles.content} nestedScrollEnabled>
        <Text accessibilityRole="header" style={styles.heading}>Market chart · Simulated</Text>
        <View style={styles.controls}>{markets.map(name =>
          <Choice key={name} label={name} selected={name === market} press={() => setMarket(name)} />)}</View>
        {market === 'Liquidity' && <View style={styles.controls}>
          <Choice label="Pool A" selected={!poolB} press={() => setPoolB(false)} />
          <Choice label="Pool B" selected={poolB} press={() => setPoolB(true)} />
        </View>}
        <View style={styles.controls}>
          <Choice label="Save preferences" selected={enabled} disabled={!!cleanup} press={() => enable(!enabled)} />
          <Choice label={'Account ' + user} disabled={!!cleanup} press={() => setUser(user === 'A' ? 'B' : 'A')} />
          <Choice label="Two charts" selected={paired} press={() => pair(!paired)} />
          {market === 'Price' && <>
            <Choice label={pacifica ? 'Pacifica' : 'Phoenix'} press={() => switchVenue(!pacifica)} />
            <Choice label={btc ? 'BTC-PERP' : 'SOL-PERP'} press={() => switchAsset(!btc)} />
          </>}
        </View>
        {cleanup && <Text accessibilityLiveRegion="polite" style={styles.note}>
          {cleanup === 'pending' ? 'Removing saved charts' : 'Chart removal failed. Retry sign-out.'}
        </Text>}
        {cleanup === 'failed' && <Choice label="Retry sign-out" press={() => signOut(() => signOutChartUser(chartStorage, user))} />}
        <Demo key={identity} {...host} cleanup={cleanup} signOut={signOut} />
        {paired && <Demo key={'peer' + identity} {...host} />}
      </ScrollView>
    </SafeAreaView>
  );
}

const studyIds = ['volume', 'sma', 'ema', 'bollinger', 'vwap', 'supertrend', 'rsi', 'macd', 'stochRsi', 'atr'] as const;
const kinds = ['trendline', 'horizontal', 'vertical', 'ray', 'rectangle', 'fibonacci', 'measure'] as const;

function Demo({ market, marketKey, user, venue, instrument, enabled, signOut, cleanup }: {
  market: Market; marketKey: string; user: string; venue: string; instrument: string; enabled: boolean;
  signOut?: (operation: () => Promise<void>) => void; cleanup?: 'pending' | 'failed';
}) {
  const [bare, setBare] = useState(false);
  const [split, setSplit] = useState(true);
  const [positions, setPositions] = useState(false);
  const levels = market === 'Prediction' ? even : market === 'Liquidity' ? range : positions ? position : noLevels;
  const points = market === 'Prediction';
  const defaults = useMemo(() => ({ mode: 'candles' as const, auto: false, panelHeight: 136,
    studies: points ? [] : [{ id: 'volume', parameters: {} }] }), [points]);
  const capabilities = useMemo(() => ({ points, volume: !points, mode: !points, auto: true,
    levels, intervals, studies: studyIds, drawings: kinds }), [points, levels]);
  const preferences = useMarketChartPreferences({
    enabled, storage: chartStorage, user, venue, instrument, layout: bare ? 'bare' : 'panel', defaults, capabilities,
  });
  const { values, commit } = preferences;
  const { mode = 'candles', auto, visibility } = values;
  const feed = useFixture(market, marketKey, values.interval, preferences.status.venue === 'hydrating', preferences.commitInterval);
  const { source, latest } = feed;
  const [selected, select] = useState<MarketCandle | MarketPoint | null>(null);
  const [report, reportViewport] = useState<{ seriesKey: string; viewport: MarketChartViewport }>();
  const viewport = report?.seriesKey === source.seriesKey ? report.viewport : undefined;
  const [scenario, setScenario] = useState<keyof typeof scenarios>('Ready');
  const [quote, setQuote] = useState(true);
  const [historySignal, setHistorySignal] = useState(0);
  const [compact, setCompact] = useState(false);

  const [retries, setRetries] = useState(0);
  const [marker, setMarker] = useState<MarketDrawing>();
  const drawings = useMemo(() => marker ? [...values.drawings, marker] : values.drawings, [values.drawings, marker]);
  const [drawingChanges, countDrawingChange] = useState(0);
  const [draft, setDraft] = useState<MarketPoint | null>(null);
  const [sample, setSample] = useState<{ record: MarketStudy; index: number }>();
  const studies = useMemo(() => {
    const list = [...values.studies];
    if (sample) list.splice(sample.index, 0, sample.record);
    return list;
  }, [values.studies, sample]);
  const [tools, setTools] = useState(false);
  const { height = 780 } = useWindowDimensions();
  const retained = scenario === 'Ready' || scenario === 'Retained' || scenario === 'Refreshing';
  const format = market === 'Prediction' ? probability : formatPrice;
  const value = 'value' in latest ? latest.value : latest.close;
  const live = !quote || !retained ? null : feed.quote;
  const Chart = bare ? MarketChart : MarketChartPanel;
  const series = source.series;
  const data = series.kind === 'points'
    ? { mode: 'line' as const, series: retained ? series : { kind: 'points' as const, data: [] } }
    : { mode, series: retained ? series : { kind: 'candles' as const, data: [] } };
  const anchor = draft ?? marker?.anchors[0];
  const day = series.data.filter(s => s.timeMs >= latest.timeMs - 86400000);
  const low = Math.min(...day.map(s => 'value' in s ? s.value : s.low));
  const high = Math.max(...day.map(s => 'value' in s ? s.value : s.high));
  const historyMessage = feed.history.pending ? 'Loading history' : feed.history.failed ? 'History failed' :
    feed.history.exhausted ? 'Start of history' : series.data.length + ' loaded';
  const toolsEnabled = tools && retained;
  const toggleMarker = () => setMarker(anchor ? undefined : { id: 'demo', kind: 'marker',
    anchors: [{ timeMs: series.data[series.data.length - 6].timeMs, value }] });
  const reference = !!sample;
  const toggleReference = () => setSample(reference ? undefined :
    { index: studies.length, record: { id: 'reference', parameters: { value } } });
  const summary = (
    <ScrollView nestedScrollEnabled style={styles.stats} contentContainerStyle={{ padding: 12, gap: 8 }}>
      <Text style={styles.caption}>{retained ? '24h low ' + format(low) + '     High ' +
        format(high) : 'No statistics'}</Text>
      <Text accessibilityLiveRegion="polite" style={styles.note}>{feed.pending ? 'Loading ' + feed.pending.targetId :
        feed.failed?.reason ?? historyMessage}</Text>
      {toolsEnabled && <Text testID="chart-drawing-changes" style={styles.note}>{'Drawing changes ' + drawingChanges}</Text>}
      {feed.pending && <Choice label="Cancel request" press={() => feed.cancel()} />}
      {feed.failed && <Choice label="Retry interval" press={feed.retry} />}
      {feed.history.failed && <Choice label="Retry history" press={() => feed.load(true)} />}
      {!feed.pending && !feed.failed && !feed.history.failed &&
        <Text style={styles.note}>Hold to inspect. Pinch to zoom. Drag the divider to resize.</Text>}
    </ScrollView>
  );
  return <>
    <Readout btc={instrument.startsWith('BTC')} selected={retained ? selected : null} live={live} market={market} />
    <View style={{ marginHorizontal: compact ? 26 : 0 }}>
      <MarketChartSplit disabled={!split} panelHeight={values.panelHeight} onCommit={panelHeight => commit({ panelHeight })} height={compact ? 320 : Math.max(470, height - 250)} lower={summary}
        chart={space => <ScrollView nestedScrollEnabled contentContainerStyle={{ flexGrow: 1 }}>
          <Chart preset="v2" {...data}
          marketKey={source.marketKey} seriesKey={source.seriesKey} transition={source.transition}
          height={space} fitContainer
          liveQuote={live} formatPrice={format} formatTime={formatTime} formatInspectionTime={formatInspectionTime}
          formatVolume={formatVolume} onSelectionChange={s => select(s.candle)} onPointSelectionChange={select}
          accessibilityLabel={market === 'Price' ? instrument.startsWith('BTC') ? 'Simulated BTC price in dollars' : 'Simulated SOL price in dollars' :
            market === 'Liquidity' ? 'Simulated liquidity in USDC' : 'Simulated Yes probability'}
          status={scenarios[scenario]} onRetry={() => { setRetries(count => count + 1); setScenario('Ready'); }}
          intervals={intervals} activeIntervalId={source.intervalId} startingIntervalId="5m" ceilingIntervalId={feed.ceiling}
          autoIntervalIds={auto ? intervals.map(i => i.id) : undefined}
          pendingInterval={feed.pending ?? null} onResetRequests={feed.invalidate} onIntervalRequest={feed.change} onCancelInterval={feed.cancel}
          historySignal={historySignal} hasMoreHistory={!feed.history.exhausted && !feed.history.failed} isLoadingHistory={!!feed.history.pending}
          onLoadMoreHistory={feed.load} onViewportChange={viewport => reportViewport({ seriesKey: source.seriesKey, viewport })}
          levels={levels} levelsTitle={market === 'Liquidity' ? 'Liquidity range' : 'Reference levels'}
          levelVisibility={visibility} onLevelVisibilityChange={visibility => commit({ visibility })}
          onModeChange={series.kind === 'candles' ? mode => commit({ mode }) : undefined}
          allowedStudyIds={toolsEnabled ? studyIds : undefined}
          allowedDrawingKinds={toolsEnabled ? kinds : undefined}
          formatMeasureDelta={market === 'Prediction' ? delta => (delta < 0 ? '' : '+') + (delta * 100).toFixed(2) + ' pp' : undefined}
          drawings={drawings} studies={studies} onDrawingsChange={next => {
            countDrawingChange(count => count + 1);
            const injected = next.find(d => d.kind === 'marker');
            if (injected !== marker) setMarker(injected);
            const builtIn = next.filter(d => d.kind !== 'marker');
            if (JSON.stringify(builtIn) !== JSON.stringify(values.drawings)) commit({ drawings: builtIn });
          }} onStudiesChange={studies => commit({ studies })}
          actions={toolsEnabled ? [
            { id: 'drawing', label: 'Sample marker', icon: <Svg width={24} height={24}>
              <Path d="M22.5 12a10.5 10.5 0 1 1-21 0 10.5 10.5 0 1 1 21 0ZM12 4.5v2M13.5 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0ZM11.3 9.5 7 19m5.7-9.5L17 19M9 15q3 1.5 6 0"
                stroke={anchor ? colors.accent : colors.bone} fill="none" strokeWidth={1.5} />
            </Svg>, selected: !!anchor,
              onPress: toggleMarker },
            { id: 'studies', label: 'Sample reference', icon: <Text allowFontScaling={false} style={[styles.heading, reference && { color: colors.accent }]}>ƒ</Text>, selected: reference,
              onPress: toggleReference },
          ] : undefined}
          layer={toolsEnabled ? {
            render: (plot, state) => <>
              {state.studies?.filter(s => s.id === 'reference').map(study => <Line key={study.id} x1={0} x2={plot.geometry.plotRight}
                y1={plot.yForValue(Number(study.parameters.value))} y2={plot.yForValue(Number(study.parameters.value))}
                stroke={colors.bone} strokeWidth={2} />)}
              {anchor && <Circle cx={plot.xForTime(anchor.timeMs)} cy={plot.yForValue(anchor.value)} r={10}
                fill={colors.lift} stroke={colors.accent} strokeWidth={3} />}
            </>,
            hitTest: (plot, x, y) => anchor && Math.hypot(plot.xForTime(anchor.timeMs) - x,
              plot.yForValue(anchor.value) - y) <= 24 ? 'demo' : null,
            edit: (id, point, phase, state) => {
              if (phase === 'end') {
                state.onDrawingsChange?.((state.drawings ?? []).map(record => record.id !== id ? record : { id, kind: 'marker', anchors: [point] }));
                setDraft(null);
              } else setDraft(point);
            },
            cancel: () => setDraft(null),
          } : undefined}
        /></ScrollView>} />
    </View>
    <View style={styles.controls}>
      {retained && !feed.history.exhausted &&
        <Choice label="View history" press={() => { if (feed.history.failed) feed.load(true); else setHistorySignal(n => n + 1); }} />}
      <Choice label={quote ? 'Remove quote' : 'Show quote'} press={() => setQuote(!quote)} />
      <Choice label={compact ? 'Expand' : 'Shrink'} press={() => setCompact(!compact)} />
      <Choice label={bare ? 'Show panel' : 'Bare plot'} press={() => setBare(!bare)} />
      {market === 'Price' && <Choice label="Position levels" selected={positions} press={() => setPositions(!positions)} />}
      <Choice label="Sample tools" selected={tools} press={() => setTools(!tools)} />
      {bare && toolsEnabled && <>
        <Choice label="Sample marker" selected={!!anchor} press={toggleMarker} />
        <Choice label="Sample reference" selected={reference} press={toggleReference} />
      </>}
      {toolsEnabled && anchor && <Choice label="Move marker to latest" press={() => {
        setDraft(null);
        setMarker({ id: 'demo', kind: 'marker', anchors: [{ timeMs: latest.timeMs, value }] });
      }} />}
      <Choice label="Auto interval" selected={auto} press={() => commit({ auto: !auto })} />
      <Choice label="Adjustable split" selected={split} press={() => setSplit(!split)} />
      <Choice label="Slow replies" selected={feed.slow} press={() => feed.setSlow(!feed.slow)} />
      {(['Fail', 'Refuse', 'Missing anchor', 'Wrong series'] as const).map(name => <Choice key={name} label={name + ' next'}
        selected={feed.failure === name} press={() => feed.setFailure(feed.failure === name ? undefined : name)} />)}
      {retained && <>
        <Choice label="Correct" press={() => feed.update(0)} />
        <Choice label="Append" press={() => feed.update(1)} />
        <Choice label="Burst" press={() => feed.update(20)} />
        <Choice label={feed.running ? 'Pause live' : 'Run live'} press={() => feed.run(!feed.running)} />
      </>}
    </View>
    {retained && viewport?.startTimeMs != null && viewport.endTimeMs != null &&
      <Text testID="chart-viewport" accessibilityLiveRegion="none" style={styles.note}>
        {formatInspectionTime(viewport.startTimeMs) + ' – ' + formatInspectionTime(viewport.endTimeMs) +
          (viewport.atLiveEdge ? ' · Latest edge' : ' · History')}
      </Text>}
    {enabled && <View style={styles.status}>
      {(['user', 'venue', 'instrument'] as const).map(scope => {
        const state = preferences.status[scope];
        const busy = state === 'hydrating' || !!cleanup;
        return <View key={scope}>
          <Text accessibilityLiveRegion="polite" style={styles.note}>
            {scope + ' preferences · ' + (state === 'degraded' ? preferences.failures[scope] + ' failed. Retry available.' :
              state === 'unsupported' ? 'Newer version. Reset to replace.' : state)}
          </Text>
          <View style={styles.controls}>
            <Choice label={'Retry ' + scope} disabled={busy || state !== 'degraded'} busy={busy} press={() => preferences.retry(scope)} />
            <Choice label={'Reset ' + scope} disabled={busy} busy={busy} press={() => {
              if (scope === 'venue') feed.cancel();
              void preferences.reset(scope);
            }} />
          </View>
        </View>;
      })}
      {signOut && <Choice label="Sign out" disabled={!!cleanup} busy={!!cleanup} press={() => signOut(preferences.signOut)} />}
    </View>}
    <Text testID="chart-requests" style={styles.note}>{'Intervals ' + feed.requests.intervals + ' · Pages ' + feed.requests.pages}</Text>
    <Text style={styles.note}>{'Offline fixtures · Retry calls ' + retries}</Text>
    <View style={styles.controls}>
      {(Object.keys(scenarios) as (keyof typeof scenarios)[]).map(name => (
        <Choice key={name} label={name} selected={scenario === name} press={() => {
          if (name !== 'Ready' && name !== 'Retained' && name !== 'Refreshing') feed.suspend();
          setScenario(name);
        }} />
      ))}
    </View>
  </>;
}

function Choice({ label, selected, press, disabled, busy }: {
  label: string; selected?: boolean; press: () => void; disabled?: boolean; busy?: boolean;
}) {
  const [pressed, setPressed] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} accessibilityState={{ selected, disabled, busy }} onPress={press}
      onPressIn={() => setPressed(true)} onPressOut={() => setPressed(false)}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      style={[styles.choice, (selected || pressed) && styles.selected, focused && { borderColor: colors.accent, borderWidth: 2 }]}>
      <Text style={disabled ? styles.note : styles.caption}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.walletCore },
  content: { padding: 12, gap: 10 },
  heading: { color: colors.bone, fontSize: 20, fontWeight: '600' },
  note: { color: colors.textDim },
  caption: { color: colors.bone },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  choice: { minHeight: 48, minWidth: 48, flexGrow: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.backgroundDark,
    paddingHorizontal: 12, borderRadius: 10 },
  selected: { backgroundColor: colors.lift, borderWidth: 1, borderColor: colors.borderMuted },
  status: { backgroundColor: colors.ground, padding: 12, gap: 8 },
  stats: { borderRadius: 12, borderWidth: 1, borderColor: colors.borderMuted, backgroundColor: colors.ground },
});
