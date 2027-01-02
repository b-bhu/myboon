import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { formatUsdCompact } from '@/lib/format';
import { tokens } from '@/theme';
import { loadPredictions, type Prediction } from './polymarket-markets';
import type { ShortcutSection } from './types';

const colors = tokens.colors;
const mono = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

function cents(price: number) {
  return Math.round(price * 10_000) / 100;
}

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
    pickerValues: Object.fromEntries(markets.map(({ id, yes }) => [id, cents(yes) + '¢'])),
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
      </Pressable>
      <View style={styles.split}>
        {(['Yes', 'No'] as const).map(side => {
          const yes = side === 'Yes';
          const price = cents(yes ? market.yes : market.no);
          const tone = yes ? styles.up : styles.down;
          return (
            <Pressable
              key={side}
              accessibilityRole="button"
              accessibilityLabel={'Open ' + market.label + ' ' + side + ' at ' + price + ' cents.'}
              onPress={open}
              style={({ pressed }) => [
                styles.outcome, !yes && styles.buyNo,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.side, tone]}>{side}</Text>
              <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.price, tone]}>{price}¢</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.scale} accessible={false}>
        <View style={[styles.chance, { width: `${market.yes * 100}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  divider: { marginTop: 16 },
  pressed: { opacity: 0.72 },
  question: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4, paddingBottom: 8 },
  copy: { flex: 1, gap: 8 },
  title: { fontSize: 20, fontWeight: '600', lineHeight: 24, letterSpacing: -0.4, color: colors.bone },
  compactTitle: { fontSize: 18, lineHeight: 22 },
  volume: { fontSize: 12, color: colors.textDim },
  scale: { flexDirection: 'row', height: 6, backgroundColor: colors.vermillion, borderRadius: 3, overflow: 'hidden' },
  chance: { backgroundColor: colors.viridian, borderRadius: 3 },
  split: { flexDirection: 'row', gap: 8 },
  outcome: { flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 6 },
  buyNo: { justifyContent: 'flex-end' },
  side: { fontSize: 15, fontWeight: '600' },
  price: { flexShrink: 1, fontFamily: mono, fontSize: 15, fontWeight: '700' },
  up: { color: colors.viridian },
  down: { color: '#F37190' },
});
