/**
 * Pool detail — the "Your positions here" block (issue #1098; frame
 * `Pool detail > top` in docs/design/meteora.mock.html, commit acc49182,
 * the `.sech` header and the two `.lrow` rows).
 *
 * Under the chart (the MarketScreen `positionsBody` slot), one 60 px row per
 * open position the wallet holds in this pool: the range in prices, the
 * "In range" / "Out of range" word, the position's P&L only when it is
 * available, and a Manage action. Data comes from the existing
 * `meteoraClient.getPositions` read for a pool and wallet; Manage opens the
 * existing `MeteoraManageSheet` (#903) unchanged. Manage's after-action
 * reload re-runs this read, so a confirmed close removes its row.
 *
 * Hidden, with no empty box and no effect on the rest of the screen, when
 * the wallet is not connected, the read fails, or the pool holds none of
 * the wallet's positions. The P&L cell sits where the mock drew the
 * position value: Meteora reports value per pool, not per position (the
 * 8 Dec 2026 decision), so no value is shown and no per-position number
 * is invented.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { meteoraClient } from '@/features/meteora/meteora.client';
import { meteoraPositionSync, positionRefreshDelays } from '@/features/meteora/meteora.position-sync';
import { MeteoraManageSheet } from '@/features/wallet/app-view/MeteoraManageSheet';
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
        const result = await meteoraClient.getPositions(pool.address, wallet, {
          status: 'open', page: 1, pageSize: 20, refresh: true,
        });
        if (cancelled) return;
        const { visible, pending } = meteoraPositionSync.reconcile(wallet, pool.address, result.data.items);
        setPositions(visible);
        const delay = positionRefreshDelays[attempt];
        if (pending && delay !== undefined) timer = setTimeout(() => void load(attempt + 1), delay);
      } catch {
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
    () => (positions === null ? [] : meteoraPoolPositionRows(positions)),
    [positions],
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

  useEffect(() => {
    const first = rows[0];
    if (!first || !walletAddress || !onShortcut) return;
    onShortcut({ pool: pool.address, wallet: walletAddress, open: () => handleManage(first) });
    return () => onShortcut(undefined);
  }, [rows, walletAddress, pool.address, handleManage, onShortcut]);

  if (rows.length === 0 && managed === null) return null;

  return (
    <>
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
              <Text numberOfLines={1} style={styles.range}>
                {row.rangePrice}
              </Text>
              {row.rangeWord === null ? null : (
                <Text
                  numberOfLines={1}
                  style={[styles.tag, row.rangeWord === 'In range' ? styles.tagOk : styles.tagBad]}
                >
                  {row.rangeWord}
                </Text>
              )}
              {/* Mock ".b" cell: the mock drew the position value here; the
                  8 Dec decision puts the P&L in its place, only when known. */}
              <Text
                style={[styles.pnl, row.pnlTone === 'up' && styles.pnlUp, row.pnlTone === 'down' && styles.pnlDown]}
              >
                {row.pnl ?? ''}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Manage position at ${row.rangePrice}`}
                hitSlop={8}
                onPress={() => handleManage(row)}
                style={({ pressed }) => [styles.manage, pressed && styles.pressed]}
              >
                <Text style={styles.manageText}>{'Manage'}</Text>
              </Pressable>
            </View>
          ))}
        </View>
      )}
      {managed === null ? null : (
        <MeteoraManageSheet
          position={managed}
          // Per-position value is not in Meteora's data: the sheet's
          // value-dependent lines show the no-data glyph instead.
          valueUsd={null}
          onClose={() => setManaged(null)}
          onChanged={reloadAfterAction}
        />
      )}
    </>
  );
});

const styles = StyleSheet.create({
  // Mock ".sech": mono 600 11 faint uppercase, 32 tall.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 32,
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
    height: 60,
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
