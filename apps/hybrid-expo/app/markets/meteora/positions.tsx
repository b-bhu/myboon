import { MeteoraBack } from '@/features/meteora/components/MeteoraBack';
import { usePositionsRecovery } from '@/features/meteora/use-positions-recovery';
import { useEffect, useRef, useState } from 'react';
import { MeteoraManageSheet } from '@/features/wallet/app-view/MeteoraManageSheet';
import { meteoraPositionSync } from '@/features/meteora/meteora.position-sync';
import { positionFocus } from '@/features/meteora/meteora.position-focus';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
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
  // The handoff belongs to this visit. Reconnecting resets the position data,
  // but must not replay a dismissed Manage request.
  const opened = useRef(false);
  return <Positions key={address} walletAddress={address} opened={opened} />;
}

function Positions({ walletAddress, opened }: { walletAddress: string | null; opened: { current: boolean } }) {
  const router = useRouter();
  const { positionAddress, poolAddress, action, confirmed } = useLocalSearchParams<{
    positionAddress?: string; poolAddress?: string; action?: string; confirmed?: string;
  }>();
  const { positions, loading, retry, error, hasMore, updating, delayed } = useMeteoraPositions(walletAddress, true);
  const [selected, setSelected] = useState<string | null>();
  const [manage, setManage] = useState<{ position: WalletMeteoraPosition; option: 'close' | 'add' }>();
  const recovery = usePositionsRecovery(walletAddress, !!manage);
  const { rows, target, missing } = positionFocus(positions ?? [], poolAddress, positionAddress);
  const [closedTarget, setClosedTarget] = useState(() =>
    !!walletAddress && meteoraPositionSync.wasClosed(walletAddress, poolAddress, positionAddress));
  useEffect(() => {
    const refreshTarget = () => setClosedTarget(
      !!walletAddress && meteoraPositionSync.wasClosed(walletAddress, poolAddress, positionAddress));
    refreshTarget();
    return meteoraPositionSync.subscribe(change => {
      if (change.wallet === walletAddress && (positionAddress === undefined || positionAddress === change.address)
        && (poolAddress === undefined || poolAddress === change.pool)) refreshTarget();
    });
  }, [walletAddress, poolAddress, positionAddress]);
  const showMissing = missing && !closedTarget && selected === undefined && !updating;
  // A confirmed receipt leads the list while syncing. Keep that position
  // expanded when the portfolio returns in its usual balance order.
  const syncingTarget = target?.syncing ? target.address : undefined;
  useEffect(() => {
    if (syncingTarget && !positionAddress) setSelected(previous =>
      previous === undefined ? syncingTarget : previous);
  }, [syncingTarget, positionAddress]);
  const expanded = selected === undefined ? target?.address : selected;
  useEffect(() => {
    if (recovery.blocked || opened.current || !target || target.syncing || !positionAddress || !walletAddress || loading || error || hasMore) return;
    if (action !== 'manage' && action !== 'add') return;
    opened.current = true;
    setManage({ position: target, option: action === 'add' ? 'add' : 'close' });
  }, [target, positionAddress, walletAddress, action, loading, error, hasMore, recovery.blocked, opened]);
  const current = manage && rows.find(row => !row.syncing && row.address === manage.position.address &&
    row.poolAddress === manage.position.poolAddress && row.lowerBinId === manage.position.lowerBinId &&
    row.upperBinId === manage.position.upperBinId);
  const back = () => router.canGoBack() ? router.back() : router.replace('/markets/meteora');
  const liquidity = portfolioTotal(rows, 'balances');
  const fees = portfolioTotal(rows, 'unclaimedFees');
  const incomplete = !!error || hasMore;
  return <SafeAreaView style={styles.screen}>
    <View style={styles.header}>
      <MeteoraBack onPress={back} />
      <Text style={[styles.title, { flex: 1 }]}>Your positions</Text>
      {!!positions && !hasMore && !loading && !error && <Text style={styles.note}>{rows.length} open</Text>}
    </View>
    {recovery.notice}
    {(incomplete || delayed) && <Pressable accessibilityRole="button" onPress={retry}>
      <Text style={styles.retry}>{delayed ? 'Position update delayed. Refresh' : 'Positions may be incomplete. Retry'}</Text>
    </Pressable>}
    {!incomplete && !delayed && updating && <Text accessibilityLiveRegion="polite" style={styles.note}>Updating position…</Text>}
    {!incomplete && positions && showMissing && <Pressable accessibilityRole="button" onPress={retry}>
      <Text style={styles.retry}>{confirmed === '1' ? 'New position is syncing. Refresh' : 'Position unavailable. Refresh'}</Text>
    </Pressable>}
    <FlatList data={rows} keyExtractor={item => item.address} onRefresh={walletAddress ? retry : undefined}
      refreshing={loading} extraData={expanded}
      ListHeaderComponent={rows.length && !hasMore && !updating && (liquidity != null || fees != null) ? <View style={styles.totals}>
        {liquidity != null && <View><Text style={styles.note}>Total liquidity</Text><Text style={styles.title}>{dollars(liquidity)}</Text></View>}
        {fees != null && <View><Text style={styles.note}>Unclaimed fees</Text><Text style={styles.title}>{dollars(fees)}</Text></View>}
      </View> : null}
      ListEmptyComponent={((positions && showMissing) || updating) ? null : <Text style={styles.retry}>{!walletAddress ? 'Connect a Solana wallet to view positions.' :
        loading ? 'Loading positions…' : incomplete ? 'Positions unavailable' : 'No open positions'}</Text>}
      renderItem={({ item }) => <PositionCard position={item} walletAddress={walletAddress!} onRefresh={retry}
        stale={recovery.blocked || loading || incomplete} expanded={item.address === expanded}
        onManage={option => { opened.current = true; setManage({ position: item, option }); }}
        toggle={() => setSelected(item.address === expanded ? null : item.address)} />}
    />
    {!rows.length && !updating && !loading && !incomplete && <Pressable accessibilityRole="button" style={styles.button}
      onPress={() => router.navigate('/markets/meteora')}>
      <Text style={{ fontWeight: '700', color: tokens.colors.ground }}>Browse pools</Text>
    </Pressable>}
    {manage && walletAddress && <MeteoraManageSheet position={current ?? manage.position} walletAddress={walletAddress}
      initialOption={manage.option} onClose={() => setManage(undefined)} onChanged={retry}
      stale={loading || incomplete || !current} />}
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
