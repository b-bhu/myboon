import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { MeteoraPoolSummary, MeteoraWindow } from '@myboon/shared/meteora';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { TokenPairIcon } from '@/components/TokenIcon';
import { DiscoveryBottomSheet } from '@/features/discovery/DiscoveryBottomSheet';
import { meteoraClient } from '../meteora.client';
import { METEORA_LIQUIDITY_CHOICES } from '../meteora.filters';
import { compareTiers, finishComparison, poolTierKey, type ComparisonRead } from '../meteora.pool-tiers';
import { METEORA_COLORS as colors, METEORA_TINTS } from '../meteora.theme';
import { useMeteoraFavorites } from '../useMeteoraFavorites';
import { useTokenIdentities } from '@/lib/token-identity';
import { mintRef } from '@/lib/token-identity.core';

export interface MeteoraTiersSheetProps {
  visible: boolean;
  onClose: () => void;
  pair: MeteoraPoolSummary | null;
  window: MeteoraWindow;
  floor?: number | null;
  onFloorChange?: (floor: number | null) => void;
  currentPoolAddress?: string | null;
  positionPools?: ReadonlySet<string>;
  onOpenPool: (poolAddress: string) => void;
}

export function MeteoraTiersSheet({
  visible, onClose, pair, currentPoolAddress, positionPools, onOpenPool, floor, onFloorChange,
}: MeteoraTiersSheetProps) {
  const { height } = useWindowDimensions();
  const { isFavorite, toggleFavorite } = useMeteoraFavorites();
  const [localFloor, setLocalFloor] = useState<number | null>(null);
  const minimum = floor === undefined ? localFloor : floor;
  const choose = onFloorChange ?? setLocalFloor;
  const [expanded, setExpanded] = useState(false);
  const [read, setRead] = useState<ComparisonRead>();
  const cached = useRef<ComparisonRead | undefined>(undefined);
  const [retry, setRetry] = useState(0);
  const key = pair ? poolTierKey(pair) : '';
  const identities = useTokenIdentities(pair ? [mintRef(pair.tokenX.address), mintRef(pair.tokenY.address)] : []);
  const icon = (token: MeteoraPoolSummary['tokenX'], tint: string) => ({
    identity: identities.get(mintRef(token.address)) ?? null,
    venueIconUrl: token.iconUrl, letter: token.symbol[0] || '?', tint,
  });

  useEffect(() => {
    if (!visible || !pair) return;
    const request: ComparisonRead = { key, pools: cached.current?.key === key ? cached.current.pools : undefined };
    setRead(request);
    let active = true;
    void meteoraClient.listPoolsForPair({
      tokenX: pair.tokenX, tokenY: pair.tokenY, window: '24h',
    }).then(
      result => {
        if (!active) return;
        cached.current = { key, pools: result.data };
        setRead(current => finishComparison(current, request, result));
      },
      () => { if (active) setRead(current => finishComparison(current, request)); },
    );
    return () => { active = false; };
  }, [visible, key, pair, retry]);

  if (!pair || !visible) return null;
  const state = read?.key === key ? read : undefined;
  const data = state?.pools && compareTiers(pair, state.pools, minimum);
  const saved = isFavorite(pair.address);
  const label = pair.tokenX.symbol + '/' + pair.tokenY.symbol;

  return (
    <DiscoveryBottomSheet visible={visible} onClose={onClose} title="Compare pools"
      titleStyle={styles.title} titleRowStyle={styles.row}
      closeButton={<Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} hitSlop={10}>
        <MaterialIcons name="close" size={22} color={colors.text} />
      </Pressable>}
      statusBarTranslucent padBottomToSafeArea rootStyle={styles.root}
      backdropStyle={styles.backdrop} sheetStyle={styles.sheet} grabberStyle={styles.grabber}>
      <ScrollView style={{ maxHeight: height * 0.77 }} contentContainerStyle={styles.body}>
        <View style={styles.row}>
          <TokenPairIcon x={icon(pair.tokenX, colors.tokenX)} y={icon(pair.tokenY, colors.tokenY)} />
          <Text style={[styles.title, styles.grow]} numberOfLines={1}>{label}</Text>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: saved }} hitSlop={10}
            accessibilityLabel={`${saved ? 'Unsave' : 'Save'} ${label} pool ${pair.address}`}
            onPress={() => toggleFavorite(pair.address)}>
            <MaterialIcons name={saved ? 'star' : 'star-border'} size={23} color={saved ? colors.accent : colors.textDim} />
          </Pressable>
        </View>
        <View style={styles.row}>
          <Text style={styles.dim}>Minimum liquidity</Text>
          {data && <Text style={styles.dim}>{data.rows.length} of {data.loaded} pools</Text>}
        </View>
        <View style={styles.row}>
          {METEORA_LIQUIDITY_CHOICES.map(choice => (
            <Pressable key={choice.label} accessibilityRole="button"
              accessibilityState={{ selected: choice.floor === minimum }} onPress={() => choose(choice.floor)}
              style={[styles.choice, minimum === choice.floor && styles.selected]}>
              <Text style={styles.bold}>{choice.label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={styles.dim}>Sorted by liquidity. Fees / TVL compares pool fees over the last 24h with current liquidity. Individual returns vary.</Text>
        {data && <Text style={styles.dim}>{data.capped ? 'Pool limit reached. More pools may exist.' : 'Only loaded pools are shown. Search results may be incomplete.'}</Text>}
        {state?.failed || state?.stale ? (
          <View style={styles.row}>
            <Text style={styles.dim}>{data ? 'Stale data' : 'Could not load pools'}</Text>
            <Pressable accessibilityRole="button" onPress={() => { meteoraClient.clearCache(); setRetry(n => n + 1); }}>
              <Text style={styles.action}>Retry</Text>
            </Pressable>
          </View>
        ) : !data ? [1, 2, 3].map(i => <View key={i} style={styles.skeleton} />) : null}
        {data?.rows.map(row => {
          const current = row.address === currentPoolAddress;
          return (
            <Pressable key={row.address} accessibilityRole="button" disabled={current}
              onPress={() => onOpenPool(row.address)} style={({ pressed }) => [styles.card, (pressed || current) && styles.selected]}>
              <View style={styles.row}>
                <Text style={styles.bold}>{row.label}{positionPools?.has(row.address) ? ' •' : ''}</Text>
                <Text style={styles.dim}>{row.address.slice(0, 4)}…{row.address.slice(-4)} ↗</Text>
              </View>
              <View style={styles.row}>
                {[['TVL', row.tvl], ['Fees / TVL', row.ratio], ['Volume · 24h', row.volume]].map(([name, value]) =>
                  <View key={name}><Text style={styles.dim}>{name}</Text><Text style={styles.bold}>{value}</Text></View>)}
              </View>
              <View style={styles.row}>
                <Text style={styles.dim}>{row.fees} fees · 24h</Text>
                <Text style={styles.action}>{current ? 'This pool' : 'View pool →'}</Text>
              </View>
              {row.thin && <Text style={styles.warning}>Thin liquidity. Even a few cents of fees can make this ratio look high.</Text>}
            </Pressable>
          );
        })}
        {data && !data.rows.length && (minimum !== null && data.loaded > 0 ?
          <Pressable accessibilityRole="button" onPress={() => choose(null)}>
            <Text style={styles.action}>No pools at this size. Show all sizes</Text>
          </Pressable> : <Text style={styles.dim}>No matching pools loaded.</Text>)}
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={() => setExpanded(v => !v)}>
          <Text style={styles.bold}>{expanded ? '▾' : '▸'} What does bin step mean?</Text>
        </Pressable>
        {expanded && <Text style={styles.dim}>It sets the price gap between neighboring bins. A step of 4 means 0.04% per bin. Smaller steps give finer control over a narrower range.</Text>}
      </ScrollView>
    </DiscoveryBottomSheet>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: METEORA_TINTS.backdrop },
  sheet: { backgroundColor: colors.screen, padding: 16, borderTopLeftRadius: 18, borderTopRightRadius: 18 },
  grabber: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.border, alignSelf: 'center', marginBottom: 12 },
  body: { gap: 12, paddingVertical: 16 },
  title: { fontSize: 18, fontWeight: '700', color: colors.text },
  grow: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  card: { gap: 14, padding: 14, backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border },
  choice: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 9, backgroundColor: colors.surface },
  selected: { backgroundColor: METEORA_TINTS.selected },
  dim: { color: colors.textDim, fontSize: 12, lineHeight: 18 },
  bold: { color: colors.text, fontSize: 14, fontWeight: '600' },
  action: { color: colors.accent, fontSize: 13, fontWeight: '600', paddingVertical: 4 },
  warning: { color: colors.warning, padding: 10, backgroundColor: METEORA_TINTS.warning, borderRadius: 8, fontSize: 12 },
  skeleton: { height: 120, backgroundColor: colors.surfaceRaised, borderRadius: 14 },
});
