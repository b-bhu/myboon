import { MarketCredit, MarketCreditGroup } from '@/components/MarketCredit';
import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Svg, Polyline } from 'react-native-svg';
import { TokenConnections } from '@/features/token-detail/TokenConnections';
import type { MarketHistory } from '@myboon/shared/market-data';
import { TokenOverview } from '@/features/token-detail/TokenOverview';
import { historyInstrument, observationTime, closeRange, HOUR, hourlyCloses, isTokenAddress } from '@/features/token-detail/state';
import { ReadStatus, styles, TokenChecks, usePublicRead } from '@/features/token-detail/TokenChecks';
import { WalletPosition } from '@/features/wallet/app-view/WalletPosition';
import { useWallet } from '@/hooks/useWallet';
import { tokens } from '@/theme';

function History({ mint }: { mint: string }) {
  const [end] = useState(() => Math.floor(Date.now() / HOUR) * HOUR);
  const instrument = historyInstrument(mint);
  const query = new URLSearchParams({ instrument, interval: '1h', currency: 'USD',
    from: new Date(end - 24 * HOUR).toISOString(), to: new Date(end).toISOString() });
  const { data, status, retry } = usePublicRead<MarketHistory>('/market/history?' + query.toString());
  const points = data && hourlyCloses(data, mint, end);
  if (!data || !points) return <ReadStatus label={status} retry={retry} />;
  if (!points.length) return <ReadStatus label="No hourly closes" retry={retry} />;
  if (points.length < 2) return <ReadStatus label="Insufficient history" retry={retry} />;
  const prices = points.map(p => p.close);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const coords = points.map(p => [300 - (end - Date.parse(p.time)) / (24 * HOUR / 300),
    max === min ? 38 : 72 - 68 * (p.close - min) / (max - min)].join(',')).join(' ');
  return <View style={styles.rows}>
    <Text style={styles.value}>Last 24 hours · USD</Text>
    {instrument.startsWith('solana:pool:') && <Text style={styles.note}>SOL/USDC · Orca</Text>}
    <Svg width="100%" height={76} viewBox="0 0 300 76" preserveAspectRatio="none">
      <Polyline points={coords} fill="none" stroke={tokens.colors.primaryDim} strokeWidth={2} />
    </Svg>
    <Text style={styles.note}>{closeRange(min, max)} · {points.length}/24 hourly closes</Text>
    <MarketCredit style={styles.note} sources={data.attribution} detail={observationTime(data.asOf)} />
    {(data.coverage === 'partial' || points.length < 24) && <ReadStatus label="Partial coverage" retry={retry} />}
  </View>;
}

const sections = [
  ['holders', 'Holder trend'],
  ['concentration', 'Ownership concentration'],
  ['traders', 'Top traders'],
  ['pools', 'Liquidity pools'],
  ['safety', 'Safety checks'],
] as const;

function DetailSection({ mint, section: [part, label] }: { mint: string; section: typeof sections[number] }) {
  const [expanded, setExpanded] = useState(false);
  return <View style={styles.section}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={styles.toggle}
      onPress={() => setExpanded(open => !open)}>
      <Text style={styles.value}>{label}</Text>
      <Text style={styles.link}>{expanded ? '−' : '+'}</Text>
    </Pressable>
    {expanded && <TokenChecks mint={mint} part={part} />}
  </View>;
}

export default function TokenDetail() {
  const { mint, assetKey } = useLocalSearchParams<{ mint: string; assetKey?: string }>();
  const router = useRouter();
  const wallet = useWallet();
  const activeAddress = wallet.connected ? wallet.address : null;
  return <SafeAreaView style={{ flex: 1, backgroundColor: tokens.colors.walletCore, paddingHorizontal: 18 }}>
    <Stack.Screen options={{ headerShown: false }} />
    <View style={styles.line}>
      <Pressable accessibilityRole="button" onPress={() => router.canGoBack() ? router.back() : router.replace('/')}>
        <Text style={styles.link}>‹ Back</Text>
      </Pressable>
      <Text style={styles.value}>Solana token</Text>
    </View>
    {!isTokenAddress(mint) ? <Text style={styles.text}>Invalid mint</Text> :
      <ScrollView key={mint} contentContainerStyle={{ gap: 12, paddingBottom: 40 }}>
        <MarketCreditGroup style={styles.note}>
          <TokenOverview mint={mint} />
          <View style={styles.panel}>
            <Text style={styles.value}>Price history</Text>
            <History mint={mint} />
          </View>
        </MarketCreditGroup>
        {!!activeAddress && <WalletPosition key={activeAddress} solana={activeAddress} mint={mint} assetKey={assetKey} />}
        <View style={styles.panel}>
          <MarketCreditGroup style={styles.note}>
            {sections.map(section => <DetailSection key={section[0]} mint={mint} section={section} />)}
          </MarketCreditGroup>
        </View>
        <TokenConnections mint={mint} />
      </ScrollView>}
  </SafeAreaView>;
}
