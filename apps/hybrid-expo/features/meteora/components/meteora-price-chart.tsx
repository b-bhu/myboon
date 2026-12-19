import type {
  MeteoraDataApiClient,
  MeteoraOhlcvSeries, MeteoraResult,
  MeteoraTimeframe,
} from '@myboon/shared/meteora';
import { useEffect, useMemo, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { METEORA_COLORS } from '../meteora.theme';

import {
  MarketChartPanel,
  type MarketChartMode,
  type MarketChartStatus,
} from '@/features/charts';
import { adaptMeteoraCandles } from '@/features/meteora/meteora.chart-adapter';
import { loadMeteoraChartData } from '@/features/meteora/meteora.chart-data';
import { meteoraClient } from '@/features/meteora/meteora.client';

import { HOUR_MS, poolPriceDay, quotePrice } from '../meteora.price-day';
import { METEORA_SCREEN_MARGIN } from '../meteora.layout';

const CHART_HEIGHT = 246;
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
  stale?: boolean;
  refreshKey?: number;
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
  stale = false,
  refreshKey = 0,
}: MeteoraPriceChartProps) {
  const [timeframe, setTimeframe] = useState(TIMEFRAMES[1]);
  const [mode, setMode] = useState<MarketChartMode>(defaultMode);
  const [retryNonce, setRetryNonce] = useState(0);
  const [hour, setHour] = useState(currentHour);
  useEffect(() => {
    const timer = setTimeout(() => setHour(currentHour()), Math.max(1, hour + HOUR_MS - Date.now() + 1));
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') setHour(currentHour());
    });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, [hour]);

  // Keep the hourly result across interval switches. It also feeds the default chart.
  const revision = `${hour}:${refreshKey}:${retryNonce}`;
  const hourly = useSeries(client, poolAddress, TIMEFRAMES[1], revision);
  const other = useSeries(client, poolAddress, timeframe.interval === '1h' ? undefined : timeframe, revision);
  const read = timeframe.interval === '1h' ? hourly : other;
  const series = read?.result?.data;
  const loading = !read;
  const errorMessage = read?.error;
  const staleInfo = [read, hourly].find(item => item?.result?.freshness.state === 'stale')?.result?.freshness;
  const staleAt = staleInfo ? new Date(Date.parse(staleInfo.servedAt) - staleInfo.ageMs).toLocaleString() : null;
  const retry = () => setRetryNonce(n => n + 1);
  const daily = useMemo(() => poolPriceDay(
    hourly?.result?.data, stale || hourly?.result?.freshness.state === 'stale' ? null : Number(currentPrice),
    inverted, hour,
  ), [hourly, currentPrice, stale, inverted, hour]);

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
  const change = daily?.change;
  const changeLabel = change == null ? null : change.toLocaleString('en-US', {
    signDisplay: 'always', maximumFractionDigits: 2, minimumFractionDigits: 2,
  }) + '%';
  const marker = daily?.marker;
  const quote = quotePrice(displayPoolPrice, quoteLabel);

  return (
    <>
    {staleAt && <Pressable accessibilityRole="button" onPress={retry}>
      <Text style={{ color: METEORA_COLORS.warning }}>Stale · {staleAt} · Retry</Text>
    </Pressable>}
    <MarketChartPanel
      price={(
        <View style={styles.priceLine}>
          <Text style={styles.price} selectable numberOfLines={1} adjustsFontSizeToFit
            accessibilityLabel={`Price ${quote} ${quoteLabel}`}>{quote}</Text>
          {change != null && <Text style={[styles.change, {
            color: change < 0 ? METEORA_COLORS.negative : METEORA_COLORS.positive,
          }]}>{changeLabel} · ≈24h</Text>}
        </View>
      )}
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
      onRetry={retry}
    />
    {daily && <View style={styles.range}>
      <View style={styles.row}>
        <Text style={styles.label}>≈24h low</Text>
        <Text style={styles.label}>≈24h high</Text>
      </View>
      <View style={styles.row}>
        <Text style={styles.limit}>{quotePrice(daily.low, quoteLabel)}</Text>
        <View style={styles.track}>
          {marker != null && <>
            <View style={[styles.fill, { width: `${100 * marker}%` }]} />
            <View style={[styles.marker, { left: `${100 * marker}%` }]} />
          </>}
        </View>
        <Text style={styles.limit}>{quotePrice(daily.high, quoteLabel)}</Text>
      </View>
    </View>}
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

function currentHour() {
  return Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
}

function useSeries(client: Pick<MeteoraDataApiClient, 'getOhlcv'>, pool: string,
  timeframe: typeof TIMEFRAMES[number] | undefined, revision: string) {
  const key = `${pool}:${timeframe?.key}:${revision}`;
  const [read, setRead] = useState<{
    key: string; result?: MeteoraResult<MeteoraOhlcvSeries>; error?: string;
  }>();
  useEffect(() => {
    if (!timeframe) return;
    let cancelled = false;
    void loadMeteoraChartData(client, pool, timeframe).then(result => {
      if (!cancelled) setRead({ key, result });
    }, error => {
      if (!cancelled) setRead({ key, error: error instanceof Error ? error.message : 'Price chart unavailable.' });
    });
    return () => { cancelled = true; };
  }, [key, client, pool, timeframe]);
  return read?.key === key ? read : undefined;
}

const styles = StyleSheet.create({
  priceLine: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8 },
  price: { color: METEORA_COLORS.text, fontWeight: '700', fontSize: 24, letterSpacing: -0.65, fontVariant: ['tabular-nums'] },
  change: { fontSize: 12, fontWeight: '600', color: METEORA_COLORS.textDim },
  range: { marginHorizontal: METEORA_SCREEN_MARGIN, paddingTop: 10, paddingBottom: 4, gap: 3 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  label: { color: METEORA_COLORS.textDim, fontSize: 11 },
  limit: { fontSize: 13, fontFamily: 'monospace', fontWeight: '600', color: METEORA_COLORS.text },
  track: { flex: 1, height: 4, borderRadius: 5, backgroundColor: METEORA_COLORS.border },
  fill: { height: 4, borderRadius: 5, backgroundColor: METEORA_COLORS.textDim },
  marker: { position: 'absolute', top: -4.5, marginLeft: -6.5, width: 13, height: 13,
    borderRadius: 7, backgroundColor: METEORA_COLORS.accent, borderWidth: 2, borderColor: METEORA_COLORS.screen },
});
