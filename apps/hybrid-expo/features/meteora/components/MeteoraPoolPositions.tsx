import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getAllPoolPositions } from '@/features/meteora/meteora.all-positions';
import { meteoraPositionSync, positionRefreshDelays } from '@/features/meteora/meteora.position-sync';
import { MeteoraPositionRoute } from '@/features/wallet/app-view/MeteoraPositionDetail';
import { positionFacts, rangeLabel, shortPosition } from '@/features/wallet/app-view/meteora-positions-view';
import { usd } from '@/features/wallet/app-view/meteora-top';
import { semantic, tokens } from '@/theme';
import type { MeteoraPoolDetail, MeteoraPosition } from '@myboon/shared/meteora';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
import {
  meteoraPoolPositionRows,
  meteoraPoolPositionToWallet,
  type MeteoraPoolPositionRow,
} from '@/features/meteora/meteora.pool-positions';

export const MeteoraPoolPositions = memo(function MeteoraPoolPositions({
  pool,
  walletAddress,
  refreshNonce = 0,
  onShortcut,
}: {
  onShortcut?: (target: { pool: string; wallet: string; open: () => void } | undefined) => void;
  pool: MeteoraPoolDetail;
  refreshNonce?: number;
  /** The wallet's Solana address; null (not connected) hides the block. */
  walletAddress: string | null;
}) {
  const [positions, setPositions] = useState<MeteoraPosition[] | null>(null);
  const [managed, setManaged] = useState<WalletMeteoraPosition | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  // The pool+wallet the held sheet belongs to: an identity change drops the
  // sheet (a stale position must not manage under a different wallet), while
  // the after-action reload below runs for the same identity and keeps it.
  const identityRef = useRef<string | null>(null);

  // One positions read for this pool and wallet (#1098), through the
  // existing data-client call. A failed read keeps the list null: the block
  // hides and nothing else on the screen changes. A pool/wallet change
  // resets before the next read replaces it.
  useEffect(() => {
    let cancelled = false;
    const identityKey = `${pool.address}:${walletAddress ?? ''}`;
    const identityChanged = identityRef.current !== identityKey;
    identityRef.current = identityKey;
    if (identityChanged) {
      setManaged(null);
      setPositions(null);
    }
    if (!pool.address || !walletAddress) return undefined;
    const wallet = walletAddress;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Apply a confirmed close before waiting for the indexer, even when
    // the subsequent read fails. Keep the result sheet mounted.
    setPositions(current => current && meteoraPositionSync.reconcile(wallet, pool.address, current).visible);
    async function load(attempt: number) {
      try {
        const result = await getAllPoolPositions(pool.address, wallet);
        if (cancelled) return;
        const { visible, pending } = meteoraPositionSync.reconcile(wallet, pool.address, result.data.items);
        setFailed(result.freshness.state === 'stale');
        setPositions(visible.filter(item => !item.isClosed));
        const delay = positionRefreshDelays[attempt];
        if (pending && delay !== undefined) timer = setTimeout(() => void load(attempt + 1), delay);
      } catch {
        if (!cancelled) setFailed(true);
        // Keep the last good rows when a provider is unavailable.
        if (!cancelled && attempt === 0) timer = setTimeout(() => void load(1), positionRefreshDelays[0]);
      }
    }
    void load(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pool.address, walletAddress, refreshKey, refreshNonce]);

  const rows = useMemo(
    () => (positions === null ? [] : meteoraPoolPositionRows(positions).map((row, index): MeteoraPoolPositionRow => {
      const position = meteoraPoolPositionToWallet(positions[index], pool.address, pool.pair);
      const { status } = positionFacts(position);
      return {
        ...row,
        rangeWord: status === 'In range' || status === 'Out of range' ? status : null,
        rangePrice: rangeLabel(position.minPrice, position.maxPrice),
      };
    })),
    [positions, pool.address, pool.pair],
  );

  const handleManage = useCallback(
    (row: MeteoraPoolPositionRow) => {
      const source = positions?.find((position) => position.address === row.address);
      if (!source) return;
      setManaged(meteoraPoolPositionToWallet(source, pool.address, pool.pair));
    },
    [positions, pool.address, pool.pair],
  );

  // After a confirmed Manage action the positions read runs again: a
  // claimed-and-closed position drops out of the rows when it lands.
  const reloadAfterAction = useCallback(() => setRefreshKey((key) => key + 1), []);

  const [picker, setPicker] = useState(false);
  useEffect(() => {
    const first = rows[0];
    if (!first || !walletAddress || !onShortcut) return;
    const open = rows.length === 1 ? () => handleManage(first) : () => setPicker(true);
    onShortcut({ pool: pool.address, wallet: walletAddress, open });
    return () => onShortcut(undefined);
  }, [rows, walletAddress, pool.address, handleManage, onShortcut]);

  if (!failed && rows.length === 0 && managed === null && !picker) return null;

  return (
    <>
      {picker && walletAddress && <MeteoraPositionRoute target={{
        walletAddress, poolAddress: pool.address, poolName: pool.pair,
      }} onBack={() => setPicker(false)} stale={failed} onChanged={reloadAfterAction} />}
      {failed && <Pressable onPress={reloadAfterAction} accessibilityRole="button"><Text style={styles.manageText}>Positions unavailable · Retry</Text></Pressable>}
      {rows.length === 1 && onShortcut ? (
        <Pressable accessibilityRole="button" onPress={() => handleManage(rows[0])} style={styles.header}>
          <Text style={styles.manageText}>View your open position →</Text>
        </Pressable>
      ) : rows.length === 0 ? null : (
        <View>
          {/* Mock ".sech": the 32px label with the open-position count. */}
          <View style={styles.header}>
            <Text style={styles.headerLabel}>Your positions here</Text>
            <Text style={styles.headerLabel}>{String(rows.length)}</Text>
          </View>
          {rows.map((row, index) => (
            <View
              key={row.address.length > 0 ? row.address : `row-${index}`}
              style={[styles.row, index === 0 && styles.rowFirst]}
            >
              <Text style={styles.range}>
                {shortPosition(row.address)} · {row.rangePrice}
              </Text>
              {row.rangeWord === null ? null : (
                <Text
                  numberOfLines={1}
                  style={[styles.tag, row.rangeWord === 'In range' ? styles.tagOk : styles.tagBad]}
                >
                  {row.rangeWord}
                </Text>
              )}
              <Text style={styles.pnl}>
                {positions?.[index]?.balances?.totalUsd == null ? '—' : usd(positions[index].balances.totalUsd)}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`View position at ${row.rangePrice}`}
                hitSlop={8}
                onPress={() => handleManage(row)}
                style={({ pressed }) => [styles.manage, pressed && styles.pressed]}
              >
                <Text style={styles.manageText}>{'View'}</Text>
              </Pressable>
            </View>
          ))}
        </View>
      )}
      {managed && walletAddress && <MeteoraPositionRoute target={{
        walletAddress, poolAddress: managed.poolAddress, poolName: managed.poolName, address: managed.address,
      }} onBack={() => setManaged(null)} stale={failed} onChanged={reloadAfterAction} />}
    </>
  );
});

const styles = StyleSheet.create({
  // Mock ".sech": mono 600 11 faint uppercase, 32 tall.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  headerLabel: {
    color: semantic.text.faint,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  // Mock ".lrow" at the issue's 60 px contract; hairline between rows.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 60,
    borderTopWidth: 1,
    borderTopColor: tokens.colors.borderMuted,
  },
  // The first row carries no edge — the header label is its divider.
  rowFirst: { borderTopWidth: 0 },
  // Mock ".lrow .a": mono 600 13, the range in prices.
  range: {
    flex: 1,
    color: semantic.text.primary,
    fontFamily: 'monospace',
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  // Mock ".tag": mono 600 11, hairline box; ok/bad colour in the tone styles.
  tag: {
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 16,
    borderWidth: 1,
    borderRadius: 4,
    paddingVertical: 1,
    paddingHorizontal: 4,
    overflow: 'hidden',
    flexShrink: 0,
  },
  tagOk: {
    color: semantic.sentiment.positive,
    borderColor: semantic.sentiment.positive,
  },
  tagBad: {
    color: semantic.sentiment.negative,
    borderColor: semantic.sentiment.negative,
  },
  // Mock ".lrow .b": mono 12 dim; green/red on P&L, the two places the
  // design allows it (range word and P&L).
  pnl: {
    color: semantic.text.dim,
    fontFamily: 'monospace',
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
    minWidth: 52,
  },
  pnlUp: { color: semantic.sentiment.positive },
  pnlDown: { color: semantic.sentiment.negative },
  // The Manage action: the frame's trailing `›`, named by the issue. Neutral
  // dim mono — the orange hint is reserved for the profile icon and the
  // user's chart band, never a button or border.
  manage: { paddingHorizontal: 2, flexShrink: 0 },
  manageText: {
    color: semantic.text.dim,
    fontFamily: 'monospace',
    fontSize: 12,
  },
  pressed: { opacity: 0.82 },
});
