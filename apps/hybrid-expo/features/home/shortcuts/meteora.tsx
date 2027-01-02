import type { MeteoraSdkClient } from '@myboon/shared/meteora';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import { TokenIcon } from '@/components/TokenIcon';
import { meteoraClient } from '@/features/meteora/meteora.client';
import { METEORA_RPC_URL, METEORA_RPC_WS_URL } from '@/features/meteora/meteora.config';
import { mintRef, useTokenIdentities } from '@/lib/token-identity';
import { tokens } from '@/theme';
import { BIN_RADIUS, loadPools, poolBars, type PoolShortcut } from './meteora-pools';
import type { ShortcutSection } from './types';

const colors = tokens.colors;
let sdk: MeteoraSdkClient | undefined;

export function useMeteoraShortcuts(requested: boolean, savedIds: readonly string[] = [],
  decorate = requested, showPins = requested): ShortcutSection {
  const active = requested && decorate;
  const pending = useRef(false);
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof loadPools>>>();
  const [attempt, setAttempt] = useState(0);
  const saved = savedIds.filter(id => id.startsWith('meteora:')).join(',');
  useEffect(() => {
    if (!requested) return;
    const controller = new AbortController();
    pending.current = true;
    setCatalog(previous => previous?.rows.length ? previous : undefined);
    loadPools(meteoraClient, saved.split(','), controller.signal, true).then(result => {
      if (!controller.signal.aborted) setCatalog(result);
    }).catch(() => {
      if (!controller.signal.aborted) setCatalog({ rows: [], defaults: [], comparison: undefined, completeSaved: undefined, error: 'Pools unavailable' });
    }).finally(() => {
      if (!controller.signal.aborted) pending.current = false;
    });
    return () => { controller.abort(); pending.current = false; };
  }, [requested, saved, attempt]);

  useEffect(() => {
    if (!requested || !showPins || !catalog?.completeSaved) return;
    const controller = new AbortController();
    void catalog.completeSaved(controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setCatalog(current => current === catalog ? { ...result, completeSaved: undefined } : current);
      }
    });
    return () => controller.abort();
  }, [requested, showPins, catalog]);

  const rows = catalog?.rows ?? [];
  const match = rows.find(row => row.pool.address === catalog?.comparison?.address);
  return {
    comparison: catalog?.comparison,
    pairIcons: match && [match.x.iconUrl ?? undefined, match.y.iconUrl ?? undefined],
    pickerValues: Object.fromEntries(rows.map(({ id, volume }) => [id, volume])),
    options: rows.map(({ id, label, pool }) => ({
      id,
      label: rows.some(row => row.id !== id && row.label === label)
        ? label + '  ' + pool.address.slice(0, 5) + '…' : label,
    })),
    defaults: catalog?.defaults ?? [],
    loading: requested && (!catalog || (showPins && !!catalog.completeSaved)),
    error: catalog?.error,
    retry: () => { if (!pending.current) setAttempt(n => n + 1); },
    render: ids => (
      <View style={styles.list}>
        {rows.filter(row => ids.includes(row.id)).map(row =>
          <PoolRow key={row.id} row={row} active={active} attempt={attempt} />,
        )}
      </View>
    ),
  };
}

type RowProps = { row: PoolShortcut; active: boolean; attempt: number };

function PoolRow({ row, active, attempt }: RowProps) {
  const { x, y, label, liquidity, volume, fee } = row;
  const router = useRouter();
  const identities = useTokenIdentities(active ? [mintRef(x.address), mintRef(y.address)] : []);
  const icon = (token: typeof x) => (
    <TokenIcon
      identity={identities.get(mintRef(token.address))} venueIconUrl={token.iconUrl}
      letter={token.symbol} size={32} reloadKey={attempt}
    />
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${label}. Liquidity ${liquidity}. 24 hour volume ${volume}. Base fee ${fee}.`}
      onPress={() => router.push(row.href)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.line}>
        <View style={styles.pair}>
          {icon(x)}
          <View style={styles.overlap}>{icon(y)}</View>
          <Text style={styles.label} numberOfLines={1} adjustsFontSizeToFit>{label}</Text>
        </View>
        <PoolDepth row={row} active={active} attempt={attempt} />
      </View>
      <View style={styles.line}>
        <Metric name="Liquidity" value={liquidity} />
        <Metric name="24h volume" value={volume} />
        <Metric name="Base fee" value={fee} />
      </View>
    </Pressable>
  );
}

function Metric({ name, value }: { name: string; value: string }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.caption}>{name}</Text>
      <Text style={styles.number} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
    </View>
  );
}

function PoolDepth({ row, active, attempt }: RowProps) {
  const address = row.pool.address;
  const [depth, setDepth] = useState<Awaited<ReturnType<MeteoraSdkClient['getBinsAroundActiveBin']>>>();
  useEffect(() => {
    if (!active) return;
    let current = true;
    // Only mounted pins load the DLMM SDK and read the active bin window.
    void (async () => {
      try {
        const { MeteoraSdkClient } = await import('@myboon/shared/meteora');
        if (!current) return;
        sdk ??= new MeteoraSdkClient({ rpcUrl: METEORA_RPC_URL, rpcWsUrl: METEORA_RPC_WS_URL });
        const result = await sdk.getBinsAroundActiveBin(address, BIN_RADIUS, BIN_RADIUS);
        if (current) setDepth(result);
      } catch {
        if (current) setDepth(undefined);
      }
    })();
    return () => { current = false; };
  }, [active, address, attempt]);
  const bars = depth && poolBars(row, depth);
  return (
    <View style={styles.depth}>
      {bars && (
        <Svg width="100%" height={44} viewBox={`0 0 ${bars.length * 5} 100`} preserveAspectRatio="none">
          {bars.map((height, i) => (
            <Rect key={i} x={i * 5} y={100 - height * 100} width={3.5} height={height * 100}
              fill={i === BIN_RADIUS ? colors.accent : i < BIN_RADIUS ? '#AA93FF' : '#69ACEB'} />
          ))}
        </Svg>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 12 },
  row: { paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.borderMuted, gap: 8 },
  pressed: { opacity: 0.72 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  pair: { flexDirection: 'row', alignItems: 'center', maxWidth: '60%' },
  overlap: { marginLeft: -10, marginRight: 6, borderRadius: 18, borderWidth: 2, borderColor: colors.backgroundDark },
  label: { flexShrink: 1, fontSize: 18, letterSpacing: -0.3, fontWeight: '600', color: colors.bone },
  depth: { height: 44, flex: 1, maxWidth: '45%' },
  metric: { gap: 2, flexShrink: 1 },
  caption: { fontSize: 12, lineHeight: 16, color: colors.textDim },
  number: {
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontVariant: ['tabular-nums'],
    fontSize: 14, lineHeight: 19, color: colors.bone, fontWeight: '700',
  },
});
