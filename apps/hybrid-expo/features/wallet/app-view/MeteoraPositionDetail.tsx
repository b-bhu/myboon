import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import { meteoraClient } from '@/features/meteora/meteora.client';
import { meteoraPositionSync, positionRefreshDelays } from '@/features/meteora/meteora.position-sync';
import { meteoraPoolPositionToWallet } from '@/features/meteora/meteora.pool-positions';
import { useWallet } from '@/hooks/useWallet';
import { semantic, tokens } from '@/theme';
import { MeteoraPerformance, rememberPosition } from './MeteoraPerformance';
import { MeteoraManageSheet } from './MeteoraManageSheet';
import { MeteoraEdgeWarning } from './MeteoraEdgeWarning';
import { edgeKey } from './meteora-edge-warning';
import { positionFacts, rangeBarGeometry, rangeLabel, selectPosition, shortPosition, type PositionTarget } from './meteora-positions-view';
import { usd } from './meteora-top';
import { useMeteoraPool } from './useMeteoraPool';

const dollars = (value: number | null | undefined) => value == null ? '—' : usd(value);
const distance = (value: number | null) => value === null ? '—' :
  (value > 0 ? '+' : '') + value.toFixed(2) + '%';

export function MeteoraPositionRoute({ target, onBack, stale = false, onChanged, onAddLiquidity }: {
  target: PositionTarget;
  onAddLiquidity?: (address: string) => void;
  onBack: () => void;
  stale?: boolean;
  onChanged: () => void;
}) {
  const wallet = useWallet();
  const [address, setAddress] = useState(target.address);
  const [rows, setRows] = useState<WalletMeteoraPosition[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState(false);
  const [nonce, setNonce] = useState(0);
  const { walletAddress, poolAddress, poolName } = target;
  const connected = wallet.connected && wallet.address === walletAddress;
  const refresh = () => { setNonce(value => value + 1); onChanged(); };
  useEffect(() => {
    if (!connected) { onBack(); return; }
    return meteoraPositionSync.subscribe(change => {
      if (change.wallet === walletAddress && change.pool === poolAddress && change.state === 'closed') {
        setRows(previous => previous.filter(item => item.address !== change.address));
        if (address === change.address) onBack();
      }
    });
  }, [connected, walletAddress, poolAddress, address, onBack]);
  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setLoading(true);
    async function load(attempt: number) {
      try {
        const result = await meteoraClient.getPositions(poolAddress, walletAddress, {
          status: 'open', pageSize: 100, refresh: true,
        });
        if (cancelled) return;
        const { visible } = meteoraPositionSync.reconcile(walletAddress, poolAddress, result.data.items);
        setRows(visible.filter(item => !item.isClosed).map(item => meteoraPoolPositionToWallet(item, poolAddress, poolName)));
        setFailed(result.freshness.state === 'stale');
        setMore(result.data.hasNext);
        const delay = positionRefreshDelays[attempt];
        if (target.confirmed && !visible.some(item => item.address === address) && delay !== undefined) {
          timer = setTimeout(() => void load(attempt + 1), delay);
        }
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load(0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [connected, poolAddress, walletAddress, poolName, nonce, target.confirmed, address]);

  if (!connected) return null;
  const selection = selectPosition({ ...target, address }, wallet.address, rows);
  return <Modal visible animationType="slide" onRequestClose={onBack}>
    <SafeAreaView style={styles.screen}>
      {selection.state === 'selected' ?
        <MeteoraPositionDetail onAddLiquidity={onAddLiquidity} walletAddress={walletAddress} position={selection.position}
          stale={stale || failed || loading} onRefresh={refresh} onBack={onBack} /> :
        <ScrollView contentContainerStyle={styles.body}>
          <Pressable onPress={onBack} accessibilityRole="button"><Text style={styles.link}>‹ Back</Text></Pressable>
          <Text style={styles.title}>{poolName}</Text>
          <Text style={styles.note}>{loading ? 'Loading positions…' : failed ? 'Positions could not refresh.'
            : selection.state === 'indexing' ? 'Confirmed on-chain. Waiting for this position to be indexed.'
            : selection.state === 'picker' && selection.rows.length ? 'Select a position' : 'No matching open position.'}</Text>
          {address && <Text selectable style={styles.note}>{address}</Text>}
          {selection.state === 'picker' && selection.rows.map(row =>
            <Pressable key={row.address} onPress={() => setAddress(row.address)} accessibilityRole="button">
              <Text style={styles.link}>{shortPosition(row.address)} · {rangeLabel(row.minPrice, row.maxPrice)} ›</Text>
            </Pressable>)}
          {more && <Text style={styles.note}>Only the first page of positions is shown.</Text>}
          <Pressable onPress={refresh} accessibilityRole="button"><Text style={styles.link}>{failed ? 'Retry' : 'Refresh'}</Text></Pressable>
        </ScrollView>}
    </SafeAreaView>
  </Modal>;
}

export function MeteoraPositionDetail({ walletAddress, position, stale, onRefresh, onBack, onAddLiquidity }: {
  onAddLiquidity?: (address: string) => void;
  walletAddress: string;
  position: WalletMeteoraPosition;
  stale: boolean;
  onRefresh: () => void;
  onBack: () => void;
}) {
  const router = useRouter();
  const [performance, setPerformance] = useState(false);
  useEffect(() => {
    if (!stale) void rememberPosition({ wallet: walletAddress, pool: position.poolAddress, address: position.address, state: 'opened' });
  }, [walletAddress, position.poolAddress, position.address, stale]);
  const [manage, setManage] = useState(false);
  const [scenario, setScenario] = useState(false);
  const warningKey = edgeKey({ wallet: walletAddress, pool: position.poolAddress, address: position.address });
  const { pool, error, freshness, retry } = useMeteoraPool(position.poolAddress);
  const { status, bins, price, lower, upper } = positionFacts(position);
  const locked = stale || !!error || !pool || pool.address !== position.poolAddress
    || !pool.approvedByMeteora || freshness?.state === 'stale';
  const geometry = rangeBarGeometry(position.minPrice, position.maxPrice, price);
  const add = () => {
    if (locked) return;
    onBack();
    if (onAddLiquidity) { onAddLiquidity(position.address); return; }
    router.push({ pathname: '/markets/meteora/[poolAddress]', params: {
      poolAddress: position.poolAddress, positionAddress: position.address,
    } });
  };
  return <>
    <ScrollView contentContainerStyle={styles.body}>
      <View style={styles.line}>
        <Pressable accessibilityRole="button" onPress={onBack}><Text style={styles.link}>‹ Your positions</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={() => { retry(); onRefresh(); }}><Text style={styles.link}>Refresh</Text></Pressable>
      </View>
      <View style={styles.line}>
        <Text style={[styles.title, styles.flex]}>{pool?.pair ?? position.poolName}</Text>
        <Text style={[styles.status, status === 'In range' ? styles.good : status === 'Out of range' && styles.bad]}>{status}</Text>
      </View>
      <Text style={styles.note}>{pool?.baseFeePct ? pool.baseFeePct + '% · ' : ''}Pool {shortPosition(position.poolAddress)} · Position {shortPosition(position.address)}</Text>
      {locked && <Text style={styles.note}>{stale || error ? 'Data may be stale. Refresh to enable actions.' :
        pool ? 'This pool is unavailable for changes.' : 'Checking pool…'}</Text>}
      <View style={styles.line}>
        <View style={styles.flex}><Text style={styles.note}>Liquidity</Text><Text adjustsFontSizeToFit numberOfLines={1} style={styles.big}>{dollars(position.balances?.totalUsd)}</Text></View>
        <View><Text style={styles.note}>Unclaimed fees</Text><Text style={styles.title}>{dollars(position.unclaimedFees?.totalUsd)}</Text></View>
      </View>
      <View style={styles.line}>
        <Text style={styles.note}>{bins ?? '—'} bins</Text>
        <Text style={styles.amount}>{price ?? '—'} {pool?.tokenY.symbol} now</Text>
      </View>
      <View style={styles.track}>
        {geometry && <View style={[styles.fill, { left: `${geometry.fillLeft}%`, width: `${geometry.fillWidth}%` }]} />}
        {geometry?.markerLeft != null && <View style={[styles.marker, { left: `${geometry.markerLeft}%` }]} />}
      </View>
      <View style={styles.line}>
        <Text style={styles.note}>{position.minPrice ?? '—'} · {distance(lower)} to lower</Text>
        <Text style={styles.note}>{position.maxPrice ?? '—'} · {distance(upper)} to upper</Text>
      </View>
      <View style={styles.slab}>
        <Text style={styles.note}>YOUR TOKENS</Text>
        {(['x', 'y'] as const).map(side => {
          const leg = position.balances?.[side];
          const token = side === 'x' ? pool?.tokenX : pool?.tokenY;
          return <View key={side} style={styles.line}>
            <Text style={[styles.amount, styles.flex]}>{leg?.amount ?? '—'} {token?.symbol ?? side.toUpperCase()}</Text>
            <Text style={styles.note}>{dollars(leg?.usd)}</Text>
          </View>;
        })}
      </View>
      <MeteoraEdgeWarning key={warningKey} storageKey={warningKey} position={position}
        stale={locked} simulation={scenario} covered={manage} refresh={() => { retry(); onRefresh(); }} />
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: scenario }} onPress={() => setScenario(value => !value)}>
        <Text style={styles.link}>{scenario ? 'Hide price scenario ↑' : 'What if the price drops below range? ↓'}</Text>
      </Pressable>
      {scenario && <Text style={styles.note}>Below the lower edge, your liquidity would be entirely in {pool?.tokenX.symbol ?? 'token X'}. Trading fees would pause until the price returns to range. This example leaves your position unchanged.</Text>}
      <Pressable accessibilityRole="button" onPress={() => setPerformance(true)}>
        <Text style={styles.link}>Performance and activity ›</Text>
      </Pressable>
    </ScrollView>
    {performance && <MeteoraPerformance key={walletAddress + position.address}
      record={{ wallet: walletAddress, pool: position.poolAddress, address: position.address, state: 'opened' }}
      position={position} stale={stale} onBack={() => setPerformance(false)} />}
    <View style={[styles.line, styles.footer, locked && styles.dim]}>
      <Pressable disabled={locked} accessibilityRole="button" onPress={add} style={styles.button}><Text style={styles.link}>Add funds</Text></Pressable>
      <Pressable disabled={locked} accessibilityRole="button" onPress={() => setManage(true)} style={[styles.button, styles.primary]}><Text style={styles.dark}>Manage position</Text></Pressable>
    </View>
    {manage && <MeteoraManageSheet position={position} walletAddress={walletAddress} stale={stale} onAdd={add}
      onClose={() => setManage(false)} onChanged={onRefresh} />}
  </>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: tokens.colors.ground },
  body: { padding: 20, gap: 16 },
  flex: { flex: 1 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  title: { fontSize: 21, fontWeight: '700', color: semantic.text.primary },
  big: { fontSize: 32, fontWeight: '700', color: semantic.text.primary, fontVariant: ['tabular-nums'] },
  note: { color: semantic.text.dim, fontSize: 13, lineHeight: 19 },
  amount: { color: semantic.text.primary, fontWeight: '600', fontSize: 15, fontVariant: ['tabular-nums'] },
  link: { color: tokens.colors.accent, fontWeight: '600', paddingVertical: 10, fontSize: 14 },
  status: { color: semantic.text.dim, borderWidth: 1, borderColor: tokens.colors.borderMuted, padding: 6, borderRadius: 8 },
  good: { color: semantic.sentiment.positive },
  bad: { color: semantic.sentiment.negative },
  track: { backgroundColor: tokens.colors.lift, height: 9, borderRadius: 5 },
  fill: { position: 'absolute', height: 9, backgroundColor: tokens.colors.accent, borderRadius: 5 },
  marker: { position: 'absolute', height: 21, width: 3, top: -6, backgroundColor: tokens.colors.bone },
  slab: { backgroundColor: tokens.colors.lift, borderRadius: 16, padding: 16, gap: 14 },
  footer: { padding: 16 },
  button: { flex: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center', minHeight: 50, borderWidth: 1, borderColor: tokens.colors.accent },
  primary: { backgroundColor: tokens.colors.accent },
  dark: { color: tokens.colors.ground, fontWeight: '700', fontSize: 15 },
  dim: { opacity: 0.5 },
});
