import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { formatUsdCompact } from '@/lib/format';
import { tokens } from '@/theme';
import { loadPredictions, type Prediction } from './polymarket-markets';
import type { ShortcutSection } from './types';

const colors = tokens.colors;
const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

export function usePolymarketShortcuts(active: boolean, savedIds: readonly string[] = []): ShortcutSection {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadPredictions>>>();
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt(n => n + 1);
  const savedKey = savedIds.filter(id => id.startsWith('polymarket:')).join(',');

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const { signal } = controller;
    setData(previous => previous?.markets.length ? previous : undefined);
    loadPredictions(savedKey.split(','), signal).then(result => {
      if (!signal.aborted) setData(result);
    }).catch(() => {
      if (!signal.aborted) setData({ markets: [], error: 'Markets unavailable' });
    });
    return () => controller.abort();
  }, [active, savedKey, attempt]);

  useEffect(() => {
    if (!active || !data?.markets.length) return;
    const nextExpiry = Math.min(...data.markets.map(market => market.end));
    const timer = setTimeout(retry, Math.max(0, Math.min(nextExpiry - Date.now(), 5 * 60_000)));
    return () => clearTimeout(timer);
  }, [active, data]);

  const markets = data?.markets.filter(market => market.end > Date.now()) ?? [];
  return {
    options: markets.map(({ id, label }) => ({ id, label })),
    defaults: markets.length ? [markets[0].id] : [],
    loading: active && !markets.length && !data?.error,
    error: data?.error,
    retry,
    render: ids => markets.filter(market => ids.includes(market.id)).map((market, index) =>
      <PredictionRow key={market.id} market={market} divider={index > 0} />,
    ),
  };
}

// Two paths draw the fifty two-point ticks without fifty separate native views.
const ticks = Array.from({ length: 50 }, (_, i) => {
  const angle = (i - 24.5) * 5.1 * Math.PI / 180;
  const x = Math.sin(angle);
  const y = -Math.cos(angle);
  return 'M' + (54 + 52 * x) + ' ' + (54 + 52 * y) + 'l' + (-10 * x) + ' ' + (-10 * y);
});

function Gauge({ percent, chance, compact }: { percent: number; chance: string; compact: boolean }) {
  const split = Math.ceil(percent / 2);
  return (
    <View style={[styles.gauge, compact && styles.compactGauge]}>
      <Svg width="100%" height="100%" viewBox="0 0 108 88" accessible={false}>
        {split > 0 && <Path d={ticks.slice(0, split).join('')} stroke={colors.viridian} strokeWidth={3} />}
        {split < 50 && <Path d={ticks.slice(split).join('')} stroke={colors.vermillion} strokeWidth={3} />}
      </Svg>
      <View style={[styles.value, compact && styles.compactValue]}>
        <Text style={[styles.percent, compact && styles.compactPercent]} numberOfLines={1} adjustsFontSizeToFit>
          {chance}%
        </Text>
        <Text style={styles.yes}>Yes</Text>
      </View>
    </View>
  );
}

function PredictionRow({ market, divider }: { market: Prediction; divider: boolean }) {
  const router = useRouter();
  const compact = useWindowDimensions().width <= 355;
  const percent = Math.round(market.yes * 100);
  const chance = percent === 0 ? '<1' : percent === 100 ? '>99' : String(percent);
  const volume = market.volume24h > 0
    ? formatUsdCompact(market.volume24h) + ' 24h volume'
    : formatUsdCompact(market.volume) + ' total volume';
  // These are known binary market slugs. Date suffixes can otherwise be
  // mistaken for fixtures by the sport auto-detection used in mixed feeds.
  const open = () => router.push({ pathname: '/markets/polymarket/market/[slug]', params: { slug: market.slug } });
  return (
    <View style={divider && styles.divider}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={'Open ' + market.label + ' Yes ' + chance + '%. ' + volume + '.'}
        onPress={open}
        style={({ pressed }) => [styles.question, pressed && styles.pressed]}
      >
        <View style={styles.copy}>
          <Text style={[styles.title, compact && styles.compactTitle]}>{market.label}</Text>
          <Text style={styles.volume}>{volume}</Text>
        </View>
        <Gauge percent={percent} chance={chance} compact={compact} />
      </Pressable>
      <View style={styles.split}>
        {(['Yes', 'No'] as const).map(side => {
          const yes = side === 'Yes';
          const price = Math.round((yes ? market.yes : market.no) * 10_000) / 100;
          const tone = yes ? styles.up : styles.down;
          return (
            <Pressable
              key={side}
              accessibilityRole="button"
              accessibilityLabel={'Open ' + market.label + ' ' + side + ' at ' + price + ' cents.'}
              onPress={open}
              style={({ pressed }) => [
                styles.outcome, yes ? styles.buyYes : styles.buyNo, compact && styles.compactOutcome,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.side, tone]}>{side}</Text>
              <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.price, tone]}>{price}¢</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  divider: { marginTop: 10, borderTopWidth: 1, borderTopColor: colors.borderMuted, paddingTop: 8 },
  pressed: { opacity: 0.72 },
  question: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4, paddingBottom: 8 },
  copy: { flex: 1, gap: 8 },
  title: { fontSize: 20, fontWeight: '600', lineHeight: 24, letterSpacing: -0.4, color: colors.bone },
  compactTitle: { fontSize: 18, lineHeight: 22 },
  volume: { fontSize: 12, color: colors.textDim },
  gauge: { width: 108, height: 88 },
  compactGauge: { width: 88, height: 76 },
  value: { position: 'absolute', top: 26, left: 0, right: 0, alignItems: 'center', gap: 4 },
  compactValue: { top: 24 },
  percent: { fontFamily: mono, fontSize: 28, fontWeight: '700', lineHeight: 31, letterSpacing: -1.4, color: colors.bone },
  compactPercent: { fontSize: 20, lineHeight: 22 },
  yes: { fontSize: 12, fontWeight: '600', color: colors.viridian },
  split: { flexDirection: 'row', gap: 8 },
  outcome: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    minHeight: 44, paddingHorizontal: 16, gap: 8, borderRadius: 6, borderWidth: 1,
  },
  compactOutcome: { paddingHorizontal: 12 },
  buyYes: { backgroundColor: '#033339', borderColor: '#067166' },
  buyNo: { backgroundColor: '#1D2937', borderColor: '#604B60' },
  side: { fontSize: 15, fontWeight: '600' },
  price: { flexShrink: 1, fontFamily: mono, fontSize: 15, fontWeight: '700' },
  up: { color: colors.viridian },
  down: { color: '#F37190' },
});
