import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, useWindowDimensions, StyleSheet, Text, View } from 'react-native';
import { usePhoenixFeed, PhoenixReader } from './PhoenixFeed';
import { price } from './discovery/model';
import { IconRefresh, IconSparkles } from '@tabler/icons-react-native';
import {
  MarketChart,
  MarketChartToolbar,
  type MarketCandle,
  type MarketChartViewport,
  type MarketChartMode,
  type MarketChartSelection,
  type MarketChartStatus,
} from '@/features/charts';
import {
  adaptPhoenixCandles,
  mergePhoenixCandlePages,
  reconcilePhoenixCandleSnapshot,
  upsertPhoenixLiveCandle,
} from '@/features/perps/phoenix.chart-adapter';
import {
  DEFAULT_PHOENIX_CHART_TIMEFRAME_INDEX,
  formatPhoenixAxisPrice,
  PHOENIX_CHART_TIMEFRAMES,
} from '@/features/perps/phoenix.chart-config';
import { fetchPhoenixCandles, type PhoenixCandle } from '@/features/perps/phoenix.api';
import { normalizePhoenixLiveSymbol, type PhoenixLiveMarketStats } from '@/features/perps/phoenix.live';
import { usePhoenixLiveMarket } from '@/features/perps/use-phoenix-live-market';
import { marketChartTheme } from '@/features/charts/market-chart.theme';
import { tokens } from '@/theme';

/*
 * PhoenixPriceChart owns the venue-specific realtime and Latest Updates adapters.
 * MarketChart stays transport- and product-agnostic and only renders normalized
 * candles plus generic annotations supplied by this parent.
 */

const DEFAULT_CHART_HEIGHT = 320;
const EMPTY_MARKET_CANDLES: readonly MarketCandle[] = [];

interface PhoenixCandleHistoryState {
  readonly rawCandles: PhoenixCandle[];
  readonly hasMoreHistory: boolean;
}

interface PhoenixResyncReplay {
  readonly controller: AbortController;
  readonly liveUpdates: PhoenixCandle[];
}

export type ChartContext = {
  mode: MarketChartMode;
  timeframeIndex: number;
  view: MarketChartViewport;
  history: PhoenixCandle[];
};
interface PhoenixPriceChartProps {
  context?: React.RefObject<ChartContext | null>;
  trading?: Pick<import('../charts/market-chart.types').MarketChartProps, 'overlay' | 'includePrices'>;

  quote: ReactElement;
  symbol: string;
  height?: number;
  fx: boolean;
  onScrub: (price: number | null, time: number | null) => void;
  onLiveMarketStats: (stats: PhoenixLiveMarketStats) => void;
}
export function PhoenixPriceChart({
  quote,
  context,
  trading,
  symbol,
  height = DEFAULT_CHART_HEIGHT,
  fx,
  onScrub,
  onLiveMarketStats,
}: PhoenixPriceChartProps) {
  const { width } = useWindowDimensions();
  const [seed] = useState(() => (trading ? context?.current : null));
  const [timeframeIndex, setTimeframeIndex] = useState(
    seed?.timeframeIndex ?? DEFAULT_PHOENIX_CHART_TIMEFRAME_INDEX,
  );
  const [mode, setMode] = useState<MarketChartMode>(seed?.mode ?? 'candles');
  const [{ rawCandles, hasMoreHistory }, setCandleHistory] = useState<PhoenixCandleHistoryState>({
    rawCandles: [],
    hasMoreHistory: true,
  });
  const [resolvedSeriesKey, setResolvedSeriesKey] = useState<string | null>(null);
  const [status, setStatus] = useState<MarketChartStatus>({ kind: 'loading' });
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [reloadSignal, setReloadSignal] = useState(0);
  const scrubCallbackRef = useRef(onScrub);
  const liveMarketStatsCallbackRef = useRef(onLiveMarketStats);
  const historyLoadingRef = useRef(false);
  const historyControllerRef = useRef<AbortController | null>(null);
  const resyncControllerRef = useRef<AbortController | null>(null);
  const resyncReplayRef = useRef<PhoenixResyncReplay | null>(null);
  const liveConnectionRef = useRef({ seriesKey: '', sequence: 0 });
  scrubCallbackRef.current = onScrub;
  liveMarketStatsCallbackRef.current = onLiveMarketStats;

  const timeframe = PHOENIX_CHART_TIMEFRAMES[timeframeIndex];
  const seriesKey = `${symbol}:${timeframe.interval}:${timeframe.count}`;
  const live = usePhoenixLiveMarket(symbol, timeframe.interval);

  useEffect(() => {
    const controller = new AbortController();
    historyControllerRef.current?.abort();
    historyControllerRef.current = null;
    resyncControllerRef.current?.abort();
    resyncControllerRef.current = null;
    resyncReplayRef.current = null;
    historyLoadingRef.current = false;
    setResolvedSeriesKey(null);
    setStatus({ kind: 'loading', accessibilityLabel: `Loading ${symbol} chart` });
    setCandleHistory({ rawCandles: [], hasMoreHistory: true });
    setIsLoadingHistory(false);
    setHistoryError(false);
    scrubCallbackRef.current?.(null, null);

    fetchPhoenixCandles(symbol, timeframe.interval, timeframe.count, {
      signal: controller.signal,
    })
      .then((data) => {
        if (controller.signal.aborted) return;
        const normalizedResponse = adaptPhoenixCandles(data);
        setCandleHistory((current) => ({
          ...current,
          rawCandles: mergePhoenixCandlePages(
            seed?.timeframeIndex === timeframeIndex ? seed.history : [],
            mergePhoenixCandlePages(data, current.rawCandles),
          ),
        }));
        setResolvedSeriesKey(seriesKey);
        setStatus(
          normalizedResponse.candles.length > 0
            ? { kind: 'ready' }
            : {
                kind: 'empty',
                title: 'No candle history',
                description:
                  data.length > 0
                    ? 'Phoenix returned no usable candles for this range.'
                    : 'Phoenix returned no candles for this range.',
              },
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        setCandleHistory((current) => ({ ...current, rawCandles: [] }));
        setResolvedSeriesKey(seriesKey);
        setStatus({
          kind: 'error',
          title: 'Chart unavailable',
          description: error instanceof Error ? error.message : 'Phoenix candle history could not be loaded.',
          retryLabel: 'Retry',
        });
      });

    return () => {
      controller.abort();
      historyControllerRef.current?.abort();
      resyncControllerRef.current?.abort();
      resyncReplayRef.current = null;
    };
  }, [reloadSignal, seed, timeframeIndex, seriesKey, symbol, timeframe.count, timeframe.interval]);

  useEffect(() => {
    const update = live.candle;
    if (
      !update ||
      update.timeframe !== timeframe.interval ||
      update.symbol !== normalizePhoenixLiveSymbol(symbol)
    ) {
      return;
    }

    const resyncReplay = resyncReplayRef.current;
    if (resyncReplay && !resyncReplay.controller.signal.aborted) {
      resyncReplay.liveUpdates.push(update.candle);
    }
    setCandleHistory((current) => ({
      ...current,
      rawCandles: upsertPhoenixLiveCandle(current.rawCandles, update.candle),
    }));
  }, [live.candle, symbol, timeframe.interval]);

  useEffect(() => {
    if (!live.marketStats) return;
    liveMarketStatsCallbackRef.current?.(live.marketStats);
  }, [live.marketStats]);

  useEffect(() => {
    const previous = liveConnectionRef.current;
    if (previous.seriesKey !== seriesKey) {
      liveConnectionRef.current = {
        seriesKey,
        sequence: live.connectionSequence,
      };
      return;
    }
    if (live.connectionSequence < previous.sequence) {
      liveConnectionRef.current = {
        seriesKey,
        sequence: live.connectionSequence,
      };
      return;
    }
    if (live.connectionSequence <= previous.sequence) return;

    const shouldResync = previous.sequence > 0;
    liveConnectionRef.current = {
      seriesKey,
      sequence: live.connectionSequence,
    };
    if (!shouldResync || resolvedSeriesKey !== seriesKey) return;

    const controller = new AbortController();
    resyncControllerRef.current?.abort();
    resyncControllerRef.current = controller;
    resyncReplayRef.current = { controller, liveUpdates: [] };
    void fetchPhoenixCandles(symbol, timeframe.interval, timeframe.count, {
      signal: controller.signal,
    })
      .then((data) => {
        if (controller.signal.aborted) return;
        const liveUpdates =
          resyncReplayRef.current?.controller === controller ? [...resyncReplayRef.current.liveUpdates] : [];
        setCandleHistory((current) => ({
          ...current,
          rawCandles: reconcilePhoenixCandleSnapshot(current.rawCandles, data, liveUpdates),
        }));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        if (__DEV__) {
          console.warn('[PhoenixPriceChart] reconnect candle resync failed', error);
        }
      })
      .finally(() => {
        if (resyncControllerRef.current === controller) {
          resyncControllerRef.current = null;
        }
        if (resyncReplayRef.current?.controller === controller) {
          resyncReplayRef.current = null;
        }
      });

    return () => {
      controller.abort();
      if (resyncReplayRef.current?.controller === controller) {
        resyncReplayRef.current = null;
      }
    };
  }, [live.connectionSequence, resolvedSeriesKey, seriesKey, symbol, timeframe.count, timeframe.interval]);

  const adapted = useMemo(() => adaptPhoenixCandles(rawCandles), [rawCandles]);
  const candles = resolvedSeriesKey === seriesKey ? adapted.candles : EMPTY_MARKET_CANDLES;
  const duration = {
    '1m': 60000,
    '5m': 300000,
    '15m': 900000,
    '1h': 3600000,
    '4h': 14400000,
    '1d': 86400000,
  }[timeframe.label];
  const feed = usePhoenixFeed(symbol, duration, candles);
  const { setView } = feed;
  const reportView = useCallback(
    (view: MarketChartViewport) => {
      if (trading) return;
      if (context) context.current = { view, mode, timeframeIndex, history: rawCandles };
      setView({ duration, view });
    },
    [duration, setView, context, mode, timeframeIndex, trading, rawCandles],
  );

  useEffect(() => {
    if (!__DEV__ || (adapted.rejectedRows === 0 && adapted.duplicateTimes.length === 0)) {
      return;
    }
    console.warn('[PhoenixPriceChart] normalized malformed candle response', {
      rejectedRows: adapted.rejectedRows,
      duplicateTimes: adapted.duplicateTimes.length,
    });
  }, [adapted.duplicateTimes.length, adapted.rejectedRows]);

  const chartStatus = useMemo<MarketChartStatus>(
    () =>
      resolvedSeriesKey !== seriesKey
        ? { kind: 'loading', accessibilityLabel: `Loading ${symbol} chart` }
        : status.kind === 'ready' && candles.length === 0
          ? {
              kind: 'empty',
              title: 'No candle history',
              description: 'Phoenix returned no usable candles for this range.',
            }
          : status,
    [candles.length, resolvedSeriesKey, seriesKey, status, symbol],
  );

  const handleSelectionChange = useCallback((next: MarketChartSelection) => {
    scrubCallbackRef.current(next.candle?.close ?? null, next.candle?.timeMs ?? null);
  }, []);

  const loadMoreHistory = useCallback(() => {
    if (
      historyLoadingRef.current ||
      !hasMoreHistory ||
      rawCandles.length === 0 ||
      resolvedSeriesKey !== seriesKey
    ) {
      return;
    }

    const controller = new AbortController();
    const oldestCandle = rawCandles[0];
    historyControllerRef.current = controller;
    historyLoadingRef.current = true;
    setIsLoadingHistory(true);
    setHistoryError(false);

    void fetchPhoenixCandles(symbol, timeframe.interval, timeframe.count, {
      signal: controller.signal,
      endTime: oldestCandle.time - 1,
    })
      .then((olderCandles) => {
        if (controller.signal.aborted) return;
        setCandleHistory((current) => {
          const merged = mergePhoenixCandlePages(olderCandles, current.rawCandles);
          const addedCount = merged.length - current.rawCandles.length;
          return {
            rawCandles: merged,
            hasMoreHistory: addedCount > 0 && current.hasMoreHistory,
          };
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        setHistoryError(true);
        setCandleHistory((current) => ({ ...current, hasMoreHistory: false }));
      })
      .finally(() => {
        if (historyControllerRef.current !== controller) return;
        historyControllerRef.current = null;
        historyLoadingRef.current = false;
        setIsLoadingHistory(false);
      });
  }, [hasMoreHistory, rawCandles, resolvedSeriesKey, seriesKey, symbol, timeframe.count, timeframe.interval]);

  const handleHistoryRetry = useCallback(() => {
    setHistoryError(false);
    setCandleHistory((current) => ({ ...current, hasMoreHistory: true }));
  }, []);

  const handleRetry = useCallback(() => {
    setReloadSignal((value) => value + 1);
  }, []);

  return (
    <View style={styles.container}>
      <MarketChartToolbar
        compact
        price={quote}
        timeframes={PHOENIX_CHART_TIMEFRAMES.map((candidate, index) => ({
          key: String(index),
          label: candidate.label,
        }))}
        timeframeKey={String(timeframeIndex)}
        onTimeframeChange={(key) => setTimeframeIndex(Number(key))}
        mode={mode}
        onModeChange={setMode}
        extraControls={
          !trading && (
            <>
              {historyError ? (
                <Pressable
                  style={({ pressed }) => [styles.iconButton, pressed && styles.controlPressed]}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Retry loading older candles"
                  onPress={handleHistoryRetry}
                >
                  <IconRefresh
                    size={marketChartTheme.metrics.iconSize}
                    strokeWidth={2}
                    color={marketChartTheme.colors.secondaryText}
                  />
                </Pressable>
              ) : null}
              {feed.available && (
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel="Feed"
                  accessibilityState={{ checked: feed.shown }}
                  aria-checked={feed.shown}
                  hitSlop={{ top: 6, bottom: 6 }}
                  onPress={() => feed.toggle(!feed.shown)}
                  style={[styles.feedButton, feed.shown && styles.feedButtonSelected]}
                >
                  <IconSparkles
                    size={14}
                    color={feed.shown ? tokens.colors.accent : marketChartTheme.colors.secondaryText}
                  />
                  {width >= 370 && !historyError && (
                    <Text style={[styles.feedButtonLabel, feed.shown && styles.feedButtonLabelSelected]}>
                      Feed
                    </Text>
                  )}
                </Pressable>
              )}
            </>
          )
        }
      />

      <View style={[styles.chartWrap, { height }]}>
        <MarketChart
          {...trading}
          initialRange={seed?.view}
          seriesKey={seriesKey}
          candles={candles}
          mode={mode}
          status={chartStatus}
          layers={{
            volume: true,
            currentPrice: true,
            annotations: !trading && feed.shown,
          }}
          height={height}
          formatPrice={(v) => price(v, fx)}
          formatAxisPrice={fx ? (v) => price(v, true) : formatPhoenixAxisPrice}
          formatTime={(timeMs) => {
            const iso = new Date(timeMs).toISOString();
            return timeframe.label === '1d' || iso.slice(11, 16) === '00:00'
              ? iso.slice(5, 10)
              : iso.slice(11, 16);
          }}
          formatVolume={formatCompactVolume}
          accessibilityLabel={`${symbol} Phoenix price chart`}
          onSelectionChange={handleSelectionChange}
          onLoadMoreHistory={loadMoreHistory}
          hasMoreHistory={hasMoreHistory}
          isLoadingHistory={isLoadingHistory}
          onRetry={handleRetry}
          clearInspectionOnRelease
          onViewportChange={reportView}
          annotationStyle="candle"
          annotations={!trading && feed.shown ? feed.annotations : []}
          selectedAnnotationId={!trading && feed.shown ? feed.marker : null}
          onAnnotationSelectionChange={feed.tap}
        />
      </View>
      {!trading && feed.available && feed.shown && chartStatus.kind === 'ready' && (
        <PhoenixReader feed={feed} />
      )}
    </View>
  );
}

function formatCompactVolume(value: number): string {
  return new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(value);
}

function isAbortError(value: unknown): boolean {
  return value instanceof Error && value.name === 'AbortError';
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: marketChartTheme.colors.canvas,
  },
  feedButton: {
    minWidth: 34,
    paddingHorizontal: 8,
    height: marketChartTheme.metrics.controlHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderWidth: 1,
    borderColor: marketChartTheme.colors.border,
    borderRadius: marketChartTheme.metrics.controlRadius,
    backgroundColor: marketChartTheme.colors.control,
    borderCurve: 'continuous',
  },
  feedButtonSelected: {
    borderColor: 'rgba(255, 209, 102, 0.42)',
    backgroundColor: 'rgba(255, 209, 102, 0.09)',
  },
  feedButtonLabel: {
    color: marketChartTheme.colors.secondaryText,
    fontSize: 10,
    fontWeight: '700',
  },
  feedButtonLabelSelected: {
    color: marketChartTheme.colors.primaryText,
  },
  iconButton: {
    width: marketChartTheme.metrics.controlHeight,
    height: marketChartTheme.metrics.controlHeight,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: marketChartTheme.colors.border,
    borderRadius: marketChartTheme.metrics.controlRadius,
    backgroundColor: marketChartTheme.colors.control,
    borderCurve: 'continuous',
  },
  controlPressed: {
    opacity: 0.72,
  },
  chartWrap: {
    position: 'relative',
  },
});
