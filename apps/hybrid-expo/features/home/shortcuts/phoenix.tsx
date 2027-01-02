import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Polygon, Polyline, Stop } from 'react-native-svg';

import { TokenIcon } from '@/components/TokenIcon';
import { fetchPhoenixCandles, fetchPhoenixMarkets, type PhoenixMarket } from '@/features/perps/phoenix.api';
import { adaptPhoenixCandles } from '@/features/perps/phoenix.chart-adapter';
import { formatPercent, NO_DATA } from '@/lib/format';
import { tokens } from '@/theme';
import type { ShortcutSection } from './types';

const options = ['SOL-PERP', 'BTC-PERP', 'ETH-PERP'].map(label => ({ id: `phoenix:${label}`, label }));
const defaults = options.map(option => option.id);
const colors = tokens.colors;
const candleCount = 48;

export function usePhoenixShortcuts(active: boolean, decorate = active): ShortcutSection {
  const [markets, setMarkets] = useState<PhoenixMarket[]>();
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(false);
  const retry = () => {
    if (!pending.current) setAttempt(n => n + 1);
  };

  useEffect(() => {
    if (!active) return;
    let current = true;
    pending.current = true;
    // Keep populated rows on screen while refreshing after a return from detail.
    setMarkets(previous => previous?.length ? previous : undefined);
    fetchPhoenixMarkets().then(list => {
      if (!current) return;
      setMarkets(list.filter(market =>
        options.some(option => option.label === market.symbol)
        && market.status !== 'closed' && market.status !== 'tombstoned',
      ));
    }).catch(() => {
      if (current) setMarkets([]);
    }).finally(() => {
      if (current) pending.current = false;
    });
    return () => { current = false; pending.current = false; };
  }, [active, attempt]);

  return {
    pickerIcons: Object.fromEntries((markets ?? []).map(market => ['phoenix:' + market.symbol, market.iconPath ?? undefined])),
    options,
    defaults,
    loading: active && !markets,
    error: markets?.length === 0 ? 'Phoenix markets unavailable' : undefined,
    retry,
    render: ids => markets?.length ? <View style={styles.tiles}>{options.filter(option => ids.includes(option.id)).map(option => {
      const market = markets.find(item => item.symbol === option.label);
      return (
        <PerpRow key={option.id} active={active && decorate} symbol={option.label} market={market} retry={retry} />
      );
    })}</View> : null,
  };
}

function PerpRow({ active, symbol, market, retry }: {
  active: boolean;
  symbol: string;
  market?: PhoenixMarket;
  retry: () => void;
}) {
  const router = useRouter();
  const unavailable = !market || market.dataFreshness === 'unavailable' || market.dataFreshness === 'stale';
  const mark = unavailable ? null : market.markPrice;
  const price = mark != null && Number.isFinite(mark) && mark > 0
    ? `$${mark.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
    : NO_DATA;
  const move = unavailable ? null : market.change24h;
  const change = formatPercent(move);
  const color = move == null || !Number.isFinite(move) ? colors.textDim : move < 0 ? colors.vermillion : colors.viridian;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={market
        ? `Open ${symbol}. Mark price ${price}. 24 hour change ${change}.`
        : `${symbol} unavailable. Retry Phoenix markets.`}
      onPress={market ? () => router.push({ pathname: '/markets/phoenix/[symbol]', params: { symbol } }) : retry}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.identity}>
        <TokenIcon venueIconUrl={market?.iconPath} letter={symbol[0]} size={20} />
        <Text style={styles.label} adjustsFontSizeToFit numberOfLines={1}>{symbol}</Text>
      </View>
      <View style={styles.quote}>
        {market ? (
          <>
            <Text style={styles.price} adjustsFontSizeToFit numberOfLines={1}>{price}</Text>
            <Text style={[styles.change, { color: color === colors.vermillion ? '#F37190' : color }]}>{change}</Text>
          </>
        ) : <Text style={styles.retry}>Retry</Text>}
      </View>
      <View style={styles.chart}>
        {!unavailable && <Sparkline active={active} symbol={symbol} color={color} />}
      </View>
    </Pressable>
  );
}

// Chart history is optional and fetched only for visible pins, never the whole venue.
function Sparkline({ active, symbol, color }: { active: boolean; symbol: string; color: string }) {
  const [points, setPoints] = useState('');
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    fetchPhoenixCandles(symbol, '30m', candleCount, { signal }).then(rows => {
      if (signal.aborted) return;
      const { candles } = adaptPhoenixCandles(rows);
      const closes = candles.slice(-candleCount).map(candle => candle.close).filter(close => close > 0);
      const low = Math.min(...closes);
      const range = Math.max(...closes) - low;
      setPoints(closes.length < 2 ? '' : closes.map((close, i) => {
        const x = 100 * i / (closes.length - 1);
        const y = range ? 29 - 25 * (close - low) / range : 16.5;
        return `${x.toFixed(2)},${y.toFixed(2)}`;
      }).join(' '));
    }).catch(() => {
      if (!signal.aborted) setPoints('');
    });
    return () => controller.abort();
  }, [active, symbol]);

  if (!points) return null;
  const gradient = `phoenix-${symbol}`;
  return (
    <Svg width="100%" height={32} viewBox="0 0 100 34" preserveAspectRatio="none" accessible={false}>
      <Defs>
        <LinearGradient id={gradient} x1="0%" x2="0%" y1="0%" y2="100%">
          <Stop offset="0" stopColor={color} stopOpacity={0.26} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Polygon points={`0,34 ${points} 100,34`} fill={`url(#${gradient})`} />
      <Polyline points={points} fill="none" stroke={color} strokeWidth={1.7} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', gap: 12, paddingVertical: 6 },
  row: { flex: 1, minHeight: 112, alignItems: 'center', gap: 6 },
  pressed: { opacity: 0.72 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  label: { flexShrink: 1, fontSize: 13, fontWeight: '600', color: colors.bone },
  chart: { width: '100%' },
  quote: { width: '100%', alignItems: 'center', gap: 3 },
  price: { fontWeight: '700', fontVariant: ['tabular-nums'], fontSize: 18, color: colors.bone },
  change: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  retry: { fontSize: 12, color: colors.accent },
});
