import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { EarnListing, EarnResult, EarnVenue } from '@myboon/shared/earn';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { semantic, tokens } from '@/theme';
import { SampledRange } from '../meteora/components/MeteoraContext';

const names = { orca: 'Orca Whirlpools', raydium: 'Raydium CLMM', kamino: 'Kamino lending' };
const fmt = (value: number) => value.toLocaleString('en-US', { maximumSignificantDigits: 6 });
const money = (value: number) => '$' + fmt(value);

export function EarnScreen({ venue }: { venue: EarnVenue }) {
  const router = useRouter();
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<EarnResult | null>();
  const [target, select] = useState<EarnListing>();
  const path = '/' + venue + (venue === 'kamino' ? '/reserves' : '/pools');
  useEffect(() => {
    let active = true;
    setResult(undefined);
    void fetchWithTimeout(resolveApiBaseUrl() + path).then(async res => {
      if (!res.ok) throw Error();
      const data = await res.json() as EarnResult;
      if (!Array.isArray(data.items) || data.items.some(item => item.venue !== venue)) throw Error();
      if (active) setResult(data);
    }).catch(() => { if (active) setResult(null); });
    return () => { active = false; };
  }, [path, venue, attempt]);
  return <SafeAreaView style={styles.page}>
    <Stack.Screen options={{ headerShown: false }} />
    <View style={styles.line}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={12}
        onPress={() => router.canGoBack() ? router.back() : router.replace('/')}>
        <MaterialIcons name="arrow-back" size={24} color={semantic.text.primary} />
      </Pressable>
      <Text style={styles.heading}>{names[venue]}</Text>
      <Pressable accessibilityRole="button" disabled={result === undefined} onPress={() => { select(undefined); retry(n => n + 1); }}>
        <Text style={styles.action}>{result === null ? 'Retry' : 'Refresh'}</Text>
      </Pressable>
    </View>
    <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={styles.body}>Read only · Signing and position management are unavailable. Use the venue directly to manage existing funds.</Text>
      {result === undefined ? <Text style={styles.body}>Loading…</Text>
        : result === null ? <Text style={styles.body}>Could not load this venue.</Text>
        : <>
          <Text style={styles.body}>{result.stale ? 'Stale · ' : ''}Fetched {new Date(result.fetchedAt).toLocaleString()}</Text>
          {!result.items.length && <Text style={styles.body}>No supported listings found.</Text>}
          {result.items.map(item => <View key={item.address} style={styles.row}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: target === item }}
              onPress={() => select(target === item ? undefined : item)}>
              <View style={styles.line}>
                <Text style={styles.name}>{item.asset.symbol}{item.venue !== 'kamino' && ' / ' + item.quote.symbol}</Text>
                <Text style={styles.action}>{item.venue === 'kamino'
                  ? fmt(item.supplyApy * 100) + '% supply APY' : fmt(item.feeRate * 100) + '% fee'}</Text>
                <MaterialIcons name={target === item ? 'expand-less' : 'expand-more'} size={20} color={semantic.text.dim} />
              </View>
              <Text style={styles.body}>{item.venue === 'kamino'
                ? 'Primary market · ' + fmt(Number(item.totalSupply)) + ' supplied'
                : money(item.liquidityUsd) + ' TVL · ' + money(item.volume24hUsd) + ' volume (24h)'}</Text>
            </Pressable>
            {target === item && <>
              <Text selectable style={styles.body}>{item.venue === 'kamino' ? 'Reserve' : 'Pool'} · {item.address}</Text>
              <Text selectable style={styles.body}>{item.asset.symbol} · {item.asset.address}</Text>
              {item.venue === 'kamino' ? <>
                <Text selectable style={styles.body}>Market · {item.market}</Text>
                <Text style={styles.body}>{fmt(Number(item.totalBorrow))} {item.asset.symbol} borrowed. Rates vary with utilization. Withdrawals depend on available liquidity and account restrictions. Caps, fees and redeemable balances are unavailable.</Text>
              </> : <>
                <Text selectable style={styles.body}>{item.quote.symbol} · {item.quote.address}</Text>
                <Text selectable style={styles.body}>Configuration · {item.config}</Text>
                <Text style={styles.body}>1 {item.asset.symbol} = {fmt(item.price)} {item.quote.symbol} · Tick spacing {item.tickSpacing}</Text>
                <TickPreview pool={item} />
              </>}
            </>}
          </View>)}
        </>}
    </ScrollView>
  </SafeAreaView>;
}

function TickPreview({ pool }: { pool: Extract<EarnListing, { venue: 'orca' | 'raydium' }> }) {
  const [width, setWidth] = useState(10);
  const scale = 10 ** (pool.asset.decimals - pool.quote.decimals);
  const tick = (price: number) => Math.log(price / scale) / Math.log(1.0001) / pool.tickSpacing;
  const lower = Math.floor(tick(pool.price * (1 - width / 100))) * pool.tickSpacing;
  const upper = Math.ceil(tick(pool.price * (1 + width / 100))) * pool.tickSpacing;
  if (lower < -443636 || upper > 443636 || lower >= upper) return <Text style={styles.body}>Range unavailable</Text>;
  const min = scale * 1.0001 ** lower;
  const max = scale * 1.0001 ** upper;
  return <View>
    <Text style={styles.body}>Indicative range · {fmt(min)} – {fmt(max)} {pool.quote.symbol}</Text>
    <View style={styles.line}>
      {[5, 10, 20].map(n => <Pressable key={n} accessibilityRole="button" accessibilityState={{ selected: n === width }} onPress={() => setWidth(n)}>
        <Text style={n === width ? styles.action : styles.body}>±{n}%</Text>
      </Pressable>)}
      <Text style={styles.body}>Ticks {lower} to {upper}</Text>
    </View>
    <SampledRange pair={{ pool: pool.address, base: pool.asset.address, quote: pool.quote.address }} min={min} max={max} />
  </View>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: tokens.colors.walletCore, paddingHorizontal: 18 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, flexWrap: 'wrap' },
  heading: { color: semantic.text.primary, fontSize: 21, fontWeight: '700', flex: 1 },
  name: { color: semantic.text.primary, fontSize: 17, fontWeight: '600', flex: 1 },
  body: { color: semantic.text.dim, fontSize: 14, lineHeight: 20, marginVertical: 5 },
  action: { color: tokens.colors.primaryDim, fontWeight: '600', paddingVertical: 10 },
  row: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: semantic.text.dim },
});
