import { MeteoraBack } from '@/features/meteora/components/MeteoraBack';
import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useWallet } from '@/hooks/useWallet';
import { semantic, tokens } from '@/theme';
import { dollars, PositionCard } from '@/features/wallet/app-view/MeteoraPositionDetail';
import { useMeteoraPositions } from '@/features/wallet/app-view/useMeteoraPositions';
import { portfolioTotal } from '@/features/wallet/app-view/meteora-positions-view';

export default function PositionsRoute() {
  const wallet = useWallet();
  const address = wallet.connected ? wallet.address : null;
  return <Positions key={address} walletAddress={address} />;
}

function Positions({ walletAddress }: { walletAddress: string | null }) {
  const router = useRouter();
  const { positionAddress } = useLocalSearchParams<{ positionAddress?: string }>();
  const { positions, loading, retry, error, hasMore } = useMeteoraPositions(walletAddress, true);
  const [selected, setSelected] = useState<string | null | undefined>(positionAddress);
  const rows = positions ?? [];
  const expanded = selected === null ? null : rows.find(row => row.address === selected)?.address ?? rows[0]?.address;
  const back = () => router.canGoBack() ? router.back() : router.replace('/markets/meteora');
  const liquidity = portfolioTotal(rows, 'balances');
  const fees = portfolioTotal(rows, 'unclaimedFees');
  const incomplete = !!error || hasMore;
  return <SafeAreaView style={styles.screen}>
    <View style={styles.header}>
      <MeteoraBack onPress={back} />
      <Text style={[styles.title, { flex: 1 }]}>Your positions</Text>
      {!!positions && !hasMore && <Text style={styles.note}>{rows.length} open</Text>}
    </View>
    {incomplete && <Pressable accessibilityRole="button" onPress={retry}>
      <Text style={styles.retry}>Positions may be incomplete. Retry</Text>
    </Pressable>}
    <FlatList data={rows} keyExtractor={item => item.address} onRefresh={walletAddress ? retry : undefined}
      refreshing={loading} extraData={expanded}
      ListHeaderComponent={rows.length && !hasMore && (liquidity != null || fees != null) ? <View style={styles.totals}>
        {liquidity != null && <View><Text style={styles.note}>Total liquidity</Text><Text style={styles.title}>{dollars(liquidity)}</Text></View>}
        {fees != null && <View><Text style={styles.note}>Unclaimed fees</Text><Text style={styles.title}>{dollars(fees)}</Text></View>}
      </View> : null}
      ListEmptyComponent={<Text style={styles.retry}>{!walletAddress ? 'Connect a Solana wallet to view positions.' :
        loading ? 'Loading positions…' : incomplete ? 'Positions unavailable' : 'No open positions'}</Text>}
      renderItem={({ item }) => <PositionCard position={item} walletAddress={walletAddress!} onRefresh={retry}
        stale={loading || incomplete} onBack={back} expanded={item.address === expanded}
        toggle={() => setSelected(item.address === expanded ? null : item.address)} />}
    />
    {!rows.length && !loading && !incomplete && <Pressable accessibilityRole="button" style={styles.button}
      onPress={() => router.navigate('/markets/meteora')}>
      <Text style={{ fontWeight: '700', color: tokens.colors.ground }}>Browse pools</Text>
    </Pressable>}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: tokens.colors.ground, paddingHorizontal: 16 },
  header: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4, gap: 12 },
  totals: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 20, flexWrap: 'wrap', gap: 12 },
  title: { fontSize: 22, fontWeight: '700', color: semantic.text.primary },
  note: { fontSize: 13, color: semantic.text.dim, marginBottom: 4 },
  retry: { color: tokens.colors.accent, textAlign: 'center', paddingVertical: 16 },
  button: { backgroundColor: tokens.colors.accent, borderRadius: 14, padding: 16, alignItems: 'center', marginBottom: 12 },
});
