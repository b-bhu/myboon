import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { PortfolioPosition } from '@/features/meteora/meteora.position-sync';
import type { MeteoraPoolDetail } from '@myboon/shared/meteora';
import { needsPositionDetails } from '@/features/meteora/meteora.all-positions';
import { PairIcons, PositionTokenIcon } from '@/features/meteora/components/position-icons';
import { meteoraPhaseTwoAdapter } from '@/features/meteora/meteora.form-execution';
import { positionChart, type PositionBin } from '@/features/meteora/meteora.position-chart';
import { meteoraPoolRangePriceLabel } from '@/features/meteora/meteora.pool-positions';
import { semantic, tokens } from '@/theme';
import { positionFacts, rangeLabel, shortPosition } from './meteora-positions-view';
import { usd } from './meteora-top';
import { useMeteoraPool } from './useMeteoraPool';

export function dollars(value?: number | null) {
  if (value == null || !Number.isFinite(value)) return '—';
  if (value > 0 && value < 0.01) return value < 0.000001 ? '<$0.000001' : '$' + Number(value.toFixed(6));
  return usd(value);
}

type CardProps = {
  walletAddress: string;
  position: PortfolioPosition;
  stale: boolean;
  expanded: boolean;
  onRefresh: () => void;
  toggle: () => void;
  onManage: (action: 'add' | 'close') => void;
};

function PositionChart({ position, walletAddress, pool }: Pick<CardProps, 'walletAddress' | 'position'> & { pool: MeteoraPoolDetail }) {
  const { address, poolAddress, lowerBinId, upperBinId, activeBinId, activePrice, balances, unclaimedFees } = position;
  const [bins, setBins] = useState<PositionBin[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const read = meteoraPhaseTwoAdapter.getPositionBins;
  useEffect(() => {
    if (!read) return;
    let live = true;
    setBins(null);
    void read({ address, walletAddress, poolAddress, lowerBinId, upperBinId }).then(data => {
      if (live) setBins(data);
    }).catch(() => { if (live) setBins([]); });
    return () => { live = false; };
  }, [read, address, walletAddress, poolAddress, lowerBinId, upperBinId, attempt,
    balances?.x.amount, balances?.y.amount, unclaimedFees?.x.amount, unclaimedFees?.y.amount]);
  const chart = useMemo(() => bins && activePrice && activeBinId != null
    ? positionChart(bins, lowerBinId, upperBinId, activeBinId, pool.tokenX.decimals, pool.tokenY.decimals, activePrice)
    : null, [bins, activePrice, activeBinId, lowerBinId, upperBinId, pool]);
  if (!read || !activePrice) return null;
  if (!chart) return bins === null ? <View style={styles.loading} accessibilityLabel="Loading position distribution" /> :
    <Pressable accessibilityRole="button" onPress={() => setAttempt(n => n + 1)}>
      <Text style={styles.link}>Retry liquidity chart</Text>
    </Pressable>;
  if (chart.empty) return <Text style={styles.note}>No liquidity in this position.</Text>;
  const marker = chart.marker;
  const label = meteoraPoolRangePriceLabel(String(activePrice));
  return <View accessible accessibilityLabel={`Position liquidity above, pool liquidity below. Current price ${label}`}>
    <View style={styles.plot}>
      <View style={[styles.price, { left: `${Math.max(8, Math.min(marker ?? (chart.current < 0 ? 0 : 100), 92))}%` }]}>
        <Text numberOfLines={1} adjustsFontSizeToFit style={styles.gold}>
          {marker == null && chart.current < 0 ? '← ' : ''}{label}{marker == null && chart.current > 0 ? ' →' : ''}
        </Text>
      </View>
      <View style={styles.columns}>
        {chart.bars.map(({ own, pool: depth }, i) => <View key={i} style={styles.bin}>
          <View style={{ height: 48, justifyContent: 'flex-end' }}>
            <View style={{ height: own ? Math.max(1, 48 * own) : 0,
              backgroundColor: i === chart.current ? tokens.colors.accent : i < chart.current ? '#AEDFEA' : '#269DBC' }} />
          </View>
          <View style={{ height: depth ? Math.max(1, 22 * depth) : 0, backgroundColor: '#568496' }} />
        </View>)}
      </View>
      {marker != null && <View style={[styles.marker, { left: `${marker}%` }]} />}
    </View>
  </View>;
}

export function PositionCard({ walletAddress, position, stale, onRefresh, onManage, expanded, toggle }: CardProps) {
  const { pool, error, freshness, retry, loading } = useMeteoraPool(position.poolAddress);
  const { status, bins, price } = positionFacts(position);
  const incomplete = needsPositionDetails(position);
  const syncing = position.syncing;
  const locked = !!syncing || status === 'Unknown' || stale || !!error || !pool || pool.address !== position.poolAddress
    || !pool.approvedByMeteora || freshness?.state === 'stale';
  return <View style={styles.card}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={toggle} style={{ gap: 14 }}>
      <View style={styles.line}>
        {pool && <PairIcons pool={pool} size={30} />}
        <View style={styles.flex}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={styles.title}>{pool?.pair ?? position.poolName}</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit style={styles.note}>{pool ? pool.baseFeePct + '% · Bin ' + pool.binStep + ' · ' : ''}{shortPosition(position.address)}</Text>
        </View>
        {syncing && <Text style={styles.link}>Syncing</Text>}
        {status !== 'Unknown' && <Text style={[styles.status, status === 'In range' ? styles.good : styles.bad]}>{status}</Text>}
        <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={19} color={semantic.text.dim} />
      </View>
      <View style={styles.line}>
        <View style={{ flex: 1.6 }}><Text style={styles.note}>Range</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit style={styles.amount}>{rangeLabel(position.minPrice, position.maxPrice)}</Text></View>
        {position.balances?.totalUsd != null && <View style={styles.flex}><Text style={styles.note}>Liquidity</Text><Text style={styles.amount}>{dollars(position.balances.totalUsd)}</Text></View>}
        {position.unclaimedFees?.totalUsd != null && <View style={styles.right}><Text style={styles.note}>Fees</Text><Text style={styles.amount}>{dollars(position.unclaimedFees.totalUsd)}</Text></View>}
      </View>
    </Pressable>
    {expanded && <>
      {syncing && <View style={{ gap: 4 }}>
        <Text style={styles.amount}>{{
          opened: 'Position opened', add: 'Funds added', remove: 'Liquidity removed', claim: 'Fees claimed',
        }[syncing.action]} · Confirmed on Solana</Text>
        {pool && syncing.reviewed && <Text style={styles.note}>
          Reviewed {syncing.action === 'remove' ? 'withdrawal' : 'deposit'} · {syncing.reviewed.x} {pool.tokenX.symbol} + {syncing.reviewed.y} {pool.tokenY.symbol}
        </Text>}
        <Text style={styles.note}>Waiting for updated balances.</Text>
      </View>}
      {!syncing && (incomplete || locked) && !loading && <Pressable accessibilityRole="button" onPress={() => { retry(); onRefresh(); }}>
        <Text style={styles.link}>{incomplete ? 'Refresh position details' : stale || error ? 'Refresh position' : 'Check pool availability'}</Text>
      </Pressable>}
      {pool && bins && price != null ? <>
        <View style={styles.line}>
          <Text style={styles.note}>{bins} bins</Text>
          <Text style={styles.note}>{!meteoraPhaseTwoAdapter.getPositionBins ? meteoraPoolRangePriceLabel(String(price)) + ' ' : ''}{pool.tokenY.symbol} per {pool.tokenX.symbol}</Text>
        </View>
        <PositionChart walletAddress={walletAddress} position={position} pool={pool} />
      </> : null}
      {pool && position.balances?.x.amount != null && position.balances.y.amount != null && <View style={{ gap: 10 }}>
        {(['x', 'y'] as const).map(side => {
          const leg = position.balances![side];
          const token = side === 'x' ? pool.tokenX : pool.tokenY;
          return <View key={side} style={styles.line}>
            <PositionTokenIcon token={token} size={24} />
            <Text selectable style={[styles.amount, styles.flex]}>{leg.amount} {token.symbol}</Text>
            {leg.usd != null && <Text style={styles.note}>{dollars(leg.usd)}</Text>}
          </View>;
        })}
      </View>}
      <View style={[styles.line, locked && { opacity: 0.5 }]}>
        <Pressable disabled={locked} accessibilityRole="button" onPress={() => onManage('add')} style={styles.button}><Text style={styles.link}>Add funds</Text></Pressable>
        <Pressable disabled={locked} accessibilityRole="button" onPress={() => onManage('close')} style={[styles.button, styles.primary]}><Text style={styles.dark}>Manage position</Text></Pressable>
      </View>
    </>}
  </View>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  right: { flex: 1, alignItems: 'flex-end' },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { fontSize: 18, fontWeight: '700', color: semantic.text.primary },
  note: { color: semantic.text.dim, fontSize: 13, lineHeight: 19 },
  amount: { color: semantic.text.primary, fontWeight: '600', fontSize: 14, fontVariant: ['tabular-nums'] },
  link: { color: tokens.colors.accent, fontWeight: '600', paddingVertical: 10, fontSize: 14 },
  status: { fontSize: 13, fontWeight: '600' },
  good: { color: semantic.sentiment.positive },
  bad: { color: semantic.sentiment.negative },
  loading: { height: 94, borderRadius: 6, backgroundColor: tokens.colors.lift },
  plot: { position: 'relative', height: 94, marginHorizontal: 6 },
  price: { position: 'absolute', top: -3, width: 94, marginLeft: -47, alignItems: 'center' },
  gold: { color: tokens.colors.accent, fontSize: 12, fontVariant: ['tabular-nums'] },
  columns: { height: 94, flexDirection: 'row', gap: 1, alignItems: 'flex-end' },
  bin: { flex: 1, height: 78, justifyContent: 'space-between' },
  marker: { position: 'absolute', top: 13, bottom: 0, width: 1, backgroundColor: tokens.colors.accent },
  card: { gap: 14, paddingVertical: 18, borderTopWidth: StyleSheet.hairlineWidth, borderColor: tokens.colors.borderMuted },
  button: { flex: 1, borderRadius: 9, alignItems: 'center', justifyContent: 'center', minHeight: 50, borderWidth: 1, borderColor: tokens.colors.accent },
  primary: { backgroundColor: tokens.colors.accent, flex: 1.25 },
  dark: { color: tokens.colors.ground, fontWeight: '700', fontSize: 14 },
});
