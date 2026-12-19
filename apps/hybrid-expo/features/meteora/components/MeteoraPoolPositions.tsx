import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getAllPoolPositions } from '@/features/meteora/meteora.all-positions';
import { meteoraPositionSync, positionRefreshDelays, type PortfolioPosition } from '@/features/meteora/meteora.position-sync';
import { useRouter } from 'expo-router';
import { positionFacts, rangeLabel, shortPosition } from '@/features/wallet/app-view/meteora-positions-view';
import { usd } from '@/features/wallet/app-view/meteora-top';
import { semantic, tokens } from '@/theme';
import type { MeteoraPoolDetail } from '@myboon/shared/meteora';
import {
  meteoraPoolPositionToWallet,
} from '@/features/meteora/meteora.pool-positions';

export const MeteoraPoolPositions = memo(function MeteoraPoolPositions({
  pool,
  walletAddress,
  refreshNonce = 0,
}: {
  pool: MeteoraPoolDetail;
  refreshNonce?: number;
  /** The wallet's Solana address; null (not connected) hides the block. */
  walletAddress: string | null;
}) {
  const [positions, setPositions] = useState<PortfolioPosition[] | null>(null);
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const identityRef = useRef<string | null>(null);

  const identityKey = `${pool.address}:${walletAddress ?? ''}`;
  // One positions read for this pool and wallet (#1098), through the
  // existing data-client call. A failed read keeps the list null: the block
  // hides and nothing else on the screen changes. A pool/wallet change
  // resets before the next read replaces it.
  useEffect(() => {
    let cancelled = false;
    const identityChanged = identityRef.current !== identityKey;
    identityRef.current = identityKey;
    if (identityChanged) {
      setPositions(null);
      setFailed(false);
    }
    if (!pool.address || !walletAddress) return undefined;
    const wallet = walletAddress;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load(attempt: number) {
      try {
        const result = await getAllPoolPositions(pool.address, wallet, controller.signal);
        if (cancelled) return;
        const items = result.data.items.filter(item => !item.isClosed)
          .map(item => meteoraPoolPositionToWallet(item, pool.address, pool.pair));
        const { visible, pending } = meteoraPositionSync.portfolio(wallet, pool.address, items, true);
        setFailed(result.freshness.state === 'stale' || (pending && attempt >= positionRefreshDelays.length));
        setPositions(visible);
        const delay = positionRefreshDelays[attempt];
        if (pending && delay !== undefined) timer = setTimeout(() => void load(attempt + 1), delay);
      } catch {
        if (!cancelled) setFailed(true);
        // Keep the last good rows when a provider is unavailable.
        const delay = positionRefreshDelays[attempt];
        if (!cancelled && delay !== undefined && (attempt === 0 || meteoraPositionSync.hasRecentChange(wallet))) {
          timer = setTimeout(() => void load(attempt + 1), delay);
        }
      }
    }
    void load(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [identityKey, pool.address, pool.pair, walletAddress, refreshKey, refreshNonce]);

  const held = identityRef.current === identityKey ? positions : null;
  const rows = walletAddress
    ? meteoraPositionSync.portfolio(walletAddress, pool.address, held ?? []).visible.map(position => {
      const { status } = positionFacts(position);
      return {
        ...position,
        rangeWord: status === 'Unknown' ? null : status,
        rangePrice: rangeLabel(position.minPrice, position.maxPrice),
      };
    }) : [];

  const openPositions = useCallback((positionAddress?: string) => {
    router.push({ pathname: '/markets/meteora/positions', params: {
      poolAddress: pool.address, ...(positionAddress ? { positionAddress } : {}),
    } });
  }, [pool.address, router]);
  const reloadAfterAction = () => setRefreshKey(key => key + 1);

  if (!failed && !rows.length) return null;
  return (
    <>
      {failed && <Pressable onPress={reloadAfterAction} accessibilityRole="button"><Text style={styles.manageText}>Positions unavailable · Retry</Text></Pressable>}
      {rows.length === 0 ? null : (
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
                {row.syncing ? 'Syncing' : row.balances?.totalUsd == null ? '—' : usd(row.balances.totalUsd)}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`View position at ${row.rangePrice}`}
                hitSlop={8}
                onPress={() => openPositions(row.address)}
                style={({ pressed }) => [styles.manage, pressed && styles.pressed]}
              >
                <Text style={styles.manageText}>{'View'}</Text>
              </Pressable>
            </View>
          ))}
        </View>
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
