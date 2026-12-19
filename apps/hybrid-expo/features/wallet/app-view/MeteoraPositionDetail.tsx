import { MeteoraBack } from '@/features/meteora/components/MeteoraBack';
import { useEffect, useState } from 'react';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import { getAllPoolPositions, needsPositionDetails } from '@/features/meteora/meteora.all-positions';
import { meteoraPositionSync, positionRefreshDelays } from '@/features/meteora/meteora.position-sync';
import { meteoraPoolRangePriceLabel, meteoraPoolPositionToWallet } from '@/features/meteora/meteora.pool-positions';
import { useWallet } from '@/hooks/useWallet';
import { semantic, tokens } from '@/theme';
import { MeteoraManageSheet } from './MeteoraManageSheet';
import { positionFacts, rangeBarGeometry, rangeLabel, selectPosition, shortPosition, type PositionTarget } from './meteora-positions-view';
import { usd } from './meteora-top';
import { useMeteoraPool } from './useMeteoraPool';

export const dollars = (value: number | null | undefined) => value == null ? '—' : usd(value);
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
        const result = await getAllPoolPositions(poolAddress, walletAddress);
        if (cancelled) return;
        const { visible } = meteoraPositionSync.reconcile(walletAddress, poolAddress, result.data.items);
        setRows(visible.filter(item => !item.isClosed).map(item => meteoraPoolPositionToWallet(item, poolAddress, poolName)));
        setFailed(result.freshness.state === 'stale');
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
          <Pressable onPress={refresh} accessibilityRole="button"><Text style={styles.link}>{failed ? 'Retry' : 'Refresh'}</Text></Pressable>
        </ScrollView>}
    </SafeAreaView>
  </Modal>;
}

type DetailProps = {
  onAddLiquidity?: (address: string) => void;
  walletAddress: string;
  position: WalletMeteoraPosition;
  stale: boolean;
  onRefresh: () => void;
  onBack: () => void;
};

export function MeteoraPositionDetail(props: DetailProps) {
  return <ScrollView contentContainerStyle={styles.body}>
    <MeteoraBack onPress={props.onBack} />
    <PositionCard {...props} expanded />
  </ScrollView>;
}

export function PositionCard({ walletAddress, position, stale, onRefresh, onBack, onAddLiquidity, expanded, toggle }:
  DetailProps & { expanded: boolean; toggle?: () => void }) {
  const router = useRouter();
  const [manage, setManage] = useState(false);
  const { pool, error, freshness, retry } = useMeteoraPool(position.poolAddress);
  const { status, bins, price, lower, upper } = positionFacts(position);
  const incomplete = needsPositionDetails(position);
  // USD coverage is informational. Signing still requires a fresh, address-bound SDK review.
  const locked = status === 'Unknown' || stale || !!error || !pool || pool.address !== position.poolAddress
    || !pool.approvedByMeteora || freshness?.state === 'stale';
  const geometry = rangeBarGeometry(position.minPrice, position.maxPrice, price);
  const add = () => {
    if (locked) return;
    setManage(false);
    if (!toggle) onBack();
    if (onAddLiquidity) { onAddLiquidity(position.address); return; }
    router.push({ pathname: '/markets/meteora/[poolAddress]', params: {
      poolAddress: position.poolAddress, positionAddress: position.address,
    } });
  };
  return <View style={styles.card}>
    <Pressable disabled={!toggle} accessibilityRole={toggle ? 'button' : undefined}
      accessibilityState={{ expanded }} onPress={toggle} style={{ gap: 14 }}>
      <View style={styles.line}>
        {pool && <View style={{ flexDirection: 'row', paddingLeft: 6 }}>
          {[pool.tokenX, pool.tokenY].map(token => token.iconUrl && <Image key={token.address}
            source={{ uri: token.iconUrl }} style={{ width: 25, height: 25, borderRadius: 13, marginLeft: -6 }} />)}
        </View>}
        <View style={styles.flex}>
          <Text style={styles.title}>{pool?.pair ?? position.poolName}</Text>
          <Text style={styles.note}>{pool ? pool.baseFeePct + '% · Bin ' + pool.binStep + ' · ' : ''}{shortPosition(position.address)}</Text>
        </View>
        {status !== 'Unknown' && <Text style={[styles.status, status === 'In range' ? styles.good : styles.bad]}>{status}</Text>}
        {!!toggle && <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={21} color={semantic.text.dim} />}
      </View>
      <View style={styles.line}>
        <View style={{ flex: 2 }}><Text style={styles.note}>Range</Text>
          <Text style={styles.amount}>{rangeLabel(position.minPrice, position.maxPrice)}</Text></View>
        {position.balances?.totalUsd != null && <View style={styles.flex}><Text style={styles.note}>Liquidity</Text><Text style={styles.amount}>{dollars(position.balances?.totalUsd)}</Text></View>}
        {position.unclaimedFees?.totalUsd != null && <View style={styles.flex}><Text style={styles.note}>Fees</Text><Text style={styles.amount}>{dollars(position.unclaimedFees?.totalUsd)}</Text></View>}
      </View>
    </Pressable>
    {expanded && <>
      {(incomplete || locked) && <Pressable accessibilityRole="button" onPress={() => { retry(); onRefresh(); }}>
        <Text style={styles.link}>{incomplete ? 'Position details unavailable. Retry' : stale || error ? 'Data may be stale. Retry' :
          pool ? 'This pool is unavailable for changes. Retry' : 'Checking pool…'}</Text>
      </Pressable>}
      <View style={styles.line}>
        <Text style={styles.note}>{bins ?? '—'} bins</Text>
        {price != null && <Text style={styles.amount}>{meteoraPoolRangePriceLabel(String(price))} {pool ? pool.tokenY.symbol + ' per ' + pool.tokenX.symbol : ''} now</Text>}
      </View>
      <View style={styles.track}>
        {geometry && <View style={[styles.fill, { left: `${geometry.fillLeft}%`, width: `${geometry.fillWidth}%` }]} />}
        {geometry?.markerLeft != null && <View style={[styles.marker, { left: `${geometry.markerLeft}%` }]} />}
      </View>
      {lower != null && upper != null && <View style={styles.line}>
        <Text style={styles.note}>{distance(lower)} to lower</Text>
        <Text style={styles.note}>{distance(upper)} to upper</Text>
      </View>}
      {position.balances?.x.amount != null && position.balances.y.amount != null && <View style={styles.slab}>
        <Text style={styles.note}>YOUR TOKENS</Text>
        {(['x', 'y'] as const).map(side => {
          const leg = position.balances?.[side];
          const token = side === 'x' ? pool?.tokenX : pool?.tokenY;
          return <View key={side} style={styles.line}>
            <Text style={[styles.amount, styles.flex]}>{leg?.amount ?? '—'} {token?.symbol ?? side.toUpperCase()}</Text>
            {leg?.usd != null && <Text style={styles.note}>{dollars(leg.usd)}</Text>}
          </View>;
        })}
      </View>}
    <View style={[styles.line, styles.footer, locked && styles.dim]}>
      <Pressable disabled={locked} accessibilityRole="button" onPress={add} style={styles.button}><Text style={styles.link}>Add funds</Text></Pressable>
      <Pressable disabled={locked} accessibilityRole="button" onPress={() => setManage(true)} style={[styles.button, styles.primary]}><Text style={styles.dark}>Manage position</Text></Pressable>
    </View>
    {manage && <MeteoraManageSheet position={position} walletAddress={walletAddress} stale={stale} onAdd={add}
      onClose={() => setManage(false)} onChanged={onRefresh} />}
    </>}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: tokens.colors.ground },
  body: { padding: 16, gap: 16 },
  flex: { flex: 1 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  title: { fontSize: 17, fontWeight: '700', color: semantic.text.primary },
  big: { fontSize: 32, fontWeight: '700', color: semantic.text.primary, fontVariant: ['tabular-nums'] },
  note: { color: semantic.text.dim, fontSize: 13, lineHeight: 19 },
  amount: { color: semantic.text.primary, fontWeight: '600', fontSize: 14, fontVariant: ['tabular-nums'] },
  link: { color: tokens.colors.accent, fontWeight: '600', paddingVertical: 10, fontSize: 14 },
  status: { color: semantic.text.dim, borderWidth: 1, borderColor: tokens.colors.borderMuted, padding: 6, borderRadius: 8 },
  good: { color: semantic.sentiment.positive },
  bad: { color: semantic.sentiment.negative },
  track: { backgroundColor: tokens.colors.lift, height: 9, borderRadius: 5 },
  fill: { position: 'absolute', height: 9, backgroundColor: tokens.colors.accent, borderRadius: 5 },
  marker: { position: 'absolute', height: 21, width: 3, top: -6, backgroundColor: tokens.colors.bone },
  slab: { backgroundColor: tokens.colors.lift, borderRadius: 16, padding: 16, gap: 14 },
  card: { gap: 16, paddingVertical: 18, borderTopWidth: 1, borderColor: tokens.colors.borderMuted },
  footer: { gap: 10 },
  button: { flex: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center', minHeight: 50, borderWidth: 1, borderColor: tokens.colors.accent },
  primary: { backgroundColor: tokens.colors.accent },
  dark: { color: tokens.colors.ground, fontWeight: '700', fontSize: 14 },
  dim: { opacity: 0.5 },
});