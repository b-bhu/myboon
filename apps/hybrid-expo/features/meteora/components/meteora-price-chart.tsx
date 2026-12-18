import type {
  MeteoraDataApiClient,
  MeteoraOhlcvSeries,
  MeteoraTimeframe,
} from '@myboon/shared/meteora';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { METEORA_COLORS } from '../meteora.theme';

import {
  MarketChartPanel,
  type MarketChartMode,
  type MarketChartStatus,
} from '@/features/charts';
import { adaptMeteoraCandles } from '@/features/meteora/meteora.chart-adapter';
import { loadMeteoraChartData } from '@/features/meteora/meteora.chart-data';
import { meteoraClient } from '@/features/meteora/meteora.client';

const CHART_HEIGHT = 260;
const TIMEFRAMES: { key: MeteoraTimeframe; label: string; interval: MeteoraTimeframe; intervalSeconds: number }[] = [
  { key: '5m', label: '5m', interval: '5m', intervalSeconds: 300 },
  { key: '1h', label: '1h', interval: '1h', intervalSeconds: 3600 },
  { key: '4h', label: '4h', interval: '4h', intervalSeconds: 14400 },
];

export interface MeteoraPriceChartProps {
  poolAddress: string;
  currentPrice: string | null;
  quoteLabel: string;
  inverted?: boolean;
  client?: Pick<MeteoraDataApiClient, 'getOhlcv'>;
  defaultMode?: MarketChartMode;
  height?: number;
}

/**
 * The pool detail's chart: the shared chart panel (price left; interval
 * dropdown and candles/line switch right) fed with the pool's Meteora candles.
 * The panel is dumb; this component loads the candles and owns the choices.
 */
export function MeteoraPriceChart({
  poolAddress,
  currentPrice,
  quoteLabel,
  inverted = false,
  client = meteoraClient,
  defaultMode = 'candles',
  height = CHART_HEIGHT,
}: MeteoraPriceChartProps) {
  const [timeframe, setTimeframe] = useState(TIMEFRAMES[1]);
  const [mode, setMode] = useState<MarketChartMode>(defaultMode);
  const [series, setSeries] = useState<MeteoraOhlcvSeries | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [staleAt, setStaleAt] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setStaleAt(null);
    setErrorMessage(null);
    void loadMeteoraChartData(client, poolAddress, timeframe).then((result) => {
      if (cancelled) return;
      setSeries(result.data);
      const { state, servedAt, ageMs } = result.freshness;
      if (state === 'stale') setStaleAt(new Date(Date.parse(servedAt) - ageMs).toLocaleString());
    }).catch((error: unknown) => {
      if (cancelled) return;
      setSeries(null);
      setErrorMessage(error instanceof Error ? error.message : 'Price chart unavailable.');
      console.warn('[MeteoraPriceChart] OHLCV request failed', {
        poolAddress,
        timeframe: timeframe.interval,
        message: error instanceof Error ? error.message : String(error),
      });
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [client, poolAddress, timeframe, retryNonce]);

  const candles = useMemo(
    () => adaptMeteoraCandles(series?.candles ?? [], inverted).candles,
    [inverted, series],
  );
  const status: MarketChartStatus = loading
    ? { kind: 'loading', accessibilityLabel: 'Loading Meteora price history' }
    : errorMessage
      ? { kind: 'error', title: 'Chart unavailable', description: errorMessage }
      : candles.length === 0
        ? { kind: 'empty', title: 'No price history available' }
        : { kind: 'ready' };
  const poolPrice = Number(currentPrice);
  const displayPoolPrice = inverted ? 1 / poolPrice : poolPrice;

  return (
    <>
    {staleAt && <Pressable accessibilityRole="button" onPress={() => setRetryNonce(n => n + 1)}>
      <Text style={{ color: METEORA_COLORS.warning }}>Stale · {staleAt} · Retry</Text>
    </Pressable>}
    <MarketChartPanel
      price={formatPrice(displayPoolPrice)}
      timeframes={TIMEFRAMES}
      timeframeKey={timeframe.key}
      onTimeframeChange={(key) => setTimeframe(TIMEFRAMES.find((option) => option.key === key) ?? TIMEFRAMES[1])}
      mode={mode}
      onModeChange={setMode}
      seriesKey={`meteora:${poolAddress}:${timeframe.interval}:${inverted ? 'inverted' : 'direct'}`}
      candles={candles}
      status={status}
      layers={{ volume: true, currentPrice: true, annotations: false }}
      height={height}
      initialVisibleCandles={48}
      formatPrice={formatPrice}
      formatAxisPrice={formatAxisPrice}
      formatTime={(timeMs) => new Date(timeMs).toLocaleString('en-US', {
        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
      })}
      formatVolume={(value) => value.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 })}
      accessibilityLabel={`${quoteLabel} Meteora price chart`}
      onRetry={() => setRetryNonce((value) => value + 1)}
    />
    </>
  );
}

function formatPrice(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1000) return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (value >= 1) return value.toFixed(4);
  if (value >= 0.001) return value.toFixed(6);
  return value.toExponential(3);
}

function formatAxisPrice(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1000) return value.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });
  if (value >= 1) return value.toFixed(2);
  return value.toPrecision(3);
}
