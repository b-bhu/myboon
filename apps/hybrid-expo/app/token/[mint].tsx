import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Svg, Polyline } from 'react-native-svg';
import { editorialIdentities, type TimelinePage, type TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketHistory } from '@myboon/shared/market-data';
import { TokenOverview } from '@/features/token-detail/TokenOverview';
import { closeRange, publicUpdates, validMint } from '@/features/token-detail/state';
import { ReadStatus, styles, TokenChecks, usePublicRead } from '@/features/token-detail/TokenChecks';
import { WalletPosition } from '@/features/wallet/app-view/WalletPosition';
import { useWallet } from '@/hooks/useWallet';
import { tokens } from '@/theme';

function History({ mint }: { mint: string }) {
  const [end] = useState(() => Math.floor(Date.now() / 3600000) * 3600000);
  const instrument = 'solana:token:' + mint;
  const query = new URLSearchParams({ instrument, interval: '1h', currency: 'USD',
    from: new Date(end - 86400000).toISOString(), to: new Date(end).toISOString() });
  const { data, status, retry } = usePublicRead<MarketHistory>('/market/history?' + query.toString());
  if (!data || data.instrument !== instrument || !Array.isArray(data.points)) return <ReadStatus label={status} retry={retry} />;
  const points = data.points.filter(p => p.close > 0 && Number.isFinite(p.close));
  if (points.length < 2) return <ReadStatus label="Insufficient history" retry={retry} />;
  const prices = points.map(p => p.close);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const coords = points.map(p => [300 - (end - Date.parse(p.time)) / 288000,
    max === min ? 38 : 72 - 68 * (p.close - min) / (max - min)].join(',')).join(' ');
  return <View style={styles.rows}>
    <Text style={styles.value}>Last 24 hours · USD</Text>
    <Svg width="100%" height={76} viewBox="0 0 300 76" preserveAspectRatio="none">
      <Polyline points={coords} fill="none" stroke={tokens.colors.primaryDim} strokeWidth={2} />
    </Svg>
    <Text style={styles.note}>{closeRange(min, max)} · {points.length}/24 hourly closes</Text>
    <Text style={styles.note}>{data.attribution} · {new Date(data.asOf).toLocaleString()}</Text>
    {data.coverage === 'partial' && <ReadStatus label="Partial coverage" retry={retry} />}
  </View>;
}

function Updates({ mint }: { mint: string }) {
  const router = useRouter();
  const identity = editorialIdentities.find(item => item.mint === mint);
  const { data, status, retry } = usePublicRead<TimelinePage | { items: TimelineUpdate[] }>(identity
    ? '/latest-updates/by-assets?asset=' + encodeURIComponent(identity.assetKey)
    : '/latest-updates/timeline?limit=30');
  const updates = data && ('items' in data ? data.items : data.updates);
  if (!Array.isArray(updates)) return <ReadStatus label={status} retry={retry} />;
  const rows = publicUpdates({ updates, nextCursor: null }, mint);
  return rows.length ? rows.map(row => <Pressable key={row.id} accessibilityRole="button"
    onPress={() => router.push({ pathname: '/story/[slug]', params: { slug: row.entitySlug } })}>
    <Text style={styles.link}>{row.headline}</Text>
    <Text style={styles.note}>{new Date(row.publishedAt).toLocaleString()} · Open story</Text>
  </Pressable>) : <Text style={styles.text}>No matches in recent updates.</Text>;
}

const sections = [['safety', 'Safety and concentration'], ['holders', 'Holders · 7 days'],
  ['pools', 'Pools · liquidity'], ['traders', 'Top traders · total buys']] as const;

export default function TokenDetail() {
  const { mint, assetKey } = useLocalSearchParams<{ mint: string; assetKey?: string }>();
  const router = useRouter();
  const wallet = useWallet();
  const [expanded, setExpanded] = useState<string>();
  return <SafeAreaView style={{ flex: 1, backgroundColor: tokens.colors.walletCore, paddingHorizontal: 18 }}>
    <Stack.Screen options={{ headerShown: false }} />
    <View style={styles.line}>
      <Pressable accessibilityRole="button" onPress={() => router.canGoBack() ? router.back() : router.replace('/')}>
        <Text style={styles.link}>‹ Back</Text>
      </Pressable>
      <Text style={styles.value}>Solana token</Text>
    </View>
    {!validMint(mint) ? <Text style={styles.text}>Invalid mint</Text> :
      <ScrollView key={mint} contentContainerStyle={{ gap: 12, paddingBottom: 40 }}>
        <TokenOverview mint={mint} />
        <History mint={mint} />
        <WalletPosition key={wallet.address + mint} solana={wallet.connected ? wallet.address : null} mint={mint} assetKey={assetKey} />
        <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/spot', params: { token: mint } })}>
          <Text style={styles.link}>View in Spot ›</Text>
        </Pressable>
        {sections.map(([part, label]) => <View key={part}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: expanded === part }}
            onPress={() => setExpanded(expanded === part ? undefined : part)}>
            <Text style={styles.link}>{label} {expanded === part ? '−' : '+'}</Text>
          </Pressable>
          {expanded === part && <TokenChecks mint={mint} part={part} />}
        </View>)}
        <Text style={styles.value}>MyBoon updates</Text>
        <Updates mint={mint} />
      </ScrollView>}
  </SafeAreaView>;
}
