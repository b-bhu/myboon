import { SampledRange } from '@/features/meteora/components/MeteoraContext';
/**
 * Wallet app view — Meteora Positions tab body (issue #1156, design
 * docs/design/meteora.mock.html frame `Your Meteora > with positions`,
 * commit 6f2fb95c: pool group headers `.grow`, position rows `.prw` with
 * the range bar `.rbar` and why line, Manage and ＋ actions, Browse pools).
 *
 * Positions come from `useMeteoraPositions` (#901) and are grouped by
 * `poolAddress` in list order (groupPositionsByPool, ./meteora-positions-view):
 * one header row per pool — name bold, dim "{fee tier} · {n} pos · now
 * {price}" line, the owning summary pool's valueUsd/fees on the right —
 * then its position rows: range prices, In/Out of range tag, 24h yield
 * (or "no fees"), the bar with the current-price marker inside the
 * min − ½(max−min)…max + ½(max−min) window, and the out-of-range why line.
 * Fee tier, price and token symbols arrive through useMeteoraPoolsMeta
 * (one getPool per distinct pool; while a pool's answer is loading or has
 * failed the line is only "{n} pos", with no marker and no why line — no
 * retry control). Manage opens the existing MeteoraManageSheet (#903,
 * props unchanged); "+" opens the position's pool in add mode
 * (`positionAddress` query); "Browse pools" is the gold-outline end.
 * Gone from #902: the legend, the "Add liquidity ↗" row, the "Not in
 * Wallet" tag, the bin tag, the per-card P&L and the "Unclaimed fees"
 * line.
 *
 * States: loading with no list yet → three skeleton cards (#859); failed
 * first load → the note and the hook's Retry (#865 adds the shared banner);
 * a failed refresh keeps the held list (#901's trust rule), a failed
 * reload-keep dims through AppView (#942), and the after-Manage reload is
 * `onChanged` (#1017). The empty list (#1157, design frame
 * `Your Meteora > empty`): the left-aligned "No positions yet" message
 * with the gold-outline Browse pools button, and the Earning now
 * nine-pool list (./MeteoraEarningNow) under it — the shared
 * AppEmptyState stays for the other app views.
 */

import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { NO_DATA } from '@/lib/format';
import { semantic, tokens } from '@/theme';
import { AppSkeletonCards } from './AppSkeletonCards';
import { MeteoraEarningNow } from './MeteoraEarningNow';
import { MeteoraManageSheet } from './MeteoraManageSheet';
import { usd } from './meteora-top';
import {
  groupPositionsByPool,
  poolMetaLine,
  rangeBarGeometry,
  rangeCurrentPrice,
  rangeLabel,
  rangeWhyLine,
  rangeYieldText,
  type MeteoraPoolMeta,
  type MeteoraPositionsGroup,
} from './meteora-positions-view';
import { useMeteoraPoolsMeta } from './useMeteoraPoolsMeta';
import type { WalletMeteoraPool, WalletMeteoraPosition } from '@myboon/shared/wallet-summary';

/** Where "Browse pools" goes — the pool list (#1156). */
const METEORA_BROWSE_HREF = '/markets/meteora';

export const MeteoraPositionsTab = memo(function MeteoraPositionsTab({
  positions,
  loading,
  error,
  retry,
  onChanged,
  pools,
}: {
  /** Open positions from the last good load; null before it (#901). */
  positions: WalletMeteoraPosition[] | null;
  /** True while a load or retry runs. */
  loading: boolean;
  /** Error text of the failed request; null when the list is usable. */
  error: string | null;
  /** One new request for the same address (the error branch's Retry). */
  retry: () => void;
  /** One reload of positions and summary after the Manage sheet reports a confirmed change (#1017); the summary reload keeps the existing stale handling on failure. */
  onChanged: () => void;
  /** Pools behind the rows, from the summary call AppView makes. */
  pools: WalletMeteoraPool[];
}) {
  const router = useRouter();
  const [managed, setManaged] = useState<WalletMeteoraPosition | null>(null);

  const groups = useMemo(
    () => (positions === null ? [] : groupPositionsByPool(positions)),
    [positions],
  );
  const metas = useMeteoraPoolsMeta(groups.map((group) => group.poolAddress));

  // Loading with none held: three skeleton cards (#859). Nothing to fetch
  // at all (no Solana address — the hook made no call): no card and no row.
  if (positions === null && loading) return <AppSkeletonCards />;
  if (positions === null && error === null) return null;

  // Failed before any good load: the note and the hook's retry. A refresh
  // failing after a good list keeps that list on screen (#901's trust rule),
  // so this branch only fires with positions still null.
  if (positions === null) {
    return (
      <View style={styles.errorWrap}>
        <Text style={styles.errorText}>{'Nothing to show until Meteora loads.'}</Text>
        <Pressable
          onPress={retry}
          accessibilityRole="button"
          accessibilityLabel="Retry Meteora positions"
          hitSlop={8}
          style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
        >
          <Text style={styles.retryLabel}>{'Retry →'}</Text>
        </Pressable>
      </View>
    );
  }

  // Empty list (#1157, mock frame `Your Meteora > empty`): the left-aligned
  // message with the gold-outline Browse pools button, then the Earning now
  // list — which draws nothing while loading, when failed, or empty.
  // Keep Manage's result mounted until the user dismisses it, even when
  // confirmation removes the last open row immediately.
  if (positions.length === 0 && managed === null) {
    return (
      <View>
        <View style={styles.emptyBlock}>
          <Text style={styles.emptyTitle}>{'No positions yet'}</Text>
          <Text style={styles.emptyLine}>{'Pick a pool that is earning and open a position.'}</Text>
          <Pressable
            onPress={() => router.push(METEORA_BROWSE_HREF)}
            accessibilityRole="button"
            accessibilityLabel="Browse pools"
            style={({ pressed }) => [styles.emptyButton, pressed && styles.pressed]}
          >
            <Text style={styles.emptyButtonText}>{'Browse pools'}</Text>
          </Pressable>
        </View>
        <MeteoraEarningNow />
      </View>
    );
  }

  return (
    <View>
      {groups.map((group) => {
        const meta = metas.get(group.poolAddress) ?? null;
        return (
          <View key={group.poolAddress}>
            <MeteoraPoolGroupHeader group={group} meta={meta} pool={poolWithName(pools, group.poolName)} />
            {group.positions.map((position, index) => (
              <MeteoraPositionRow
                key={`${index}:${position.address}`}
                position={position}
                meta={meta}
                onManage={() => setManaged(position)}
                onAdd={() =>
                  router.push({
                    pathname: '/markets/meteora/[poolAddress]',
                    params: { poolAddress: group.poolAddress, positionAddress: position.address },
                  })
                }
              />
            ))}
          </View>
        );
      })}

      {/* Mock: the lone primary — gold outline, full width, opens the list. */}
      <View style={styles.browseWrap}>
        <Pressable
          onPress={() => router.push(METEORA_BROWSE_HREF)}
          accessibilityRole="button"
          accessibilityLabel="Browse pools"
          style={({ pressed }) => [styles.browse, pressed && styles.pressed]}
        >
          <Text style={styles.browseText}>{'Browse pools'}</Text>
        </Pressable>
      </View>

      {managed === null ? null : (
        <MeteoraManageSheet
          position={managed}
          valueUsd={poolWithName(pools, managed.poolName)?.valueUsd ?? null}
          onClose={() => setManaged(null)}
          onChanged={onChanged}
        />
      )}
    </View>
  );
});

/** The summary pool behind a group's value and fees cell: matched by
 * `name` to the positions' `poolName` (Nov 25 decision: two positions in
 * one pool show the same numbers); null when the summary holds no such
 * pool and its figures read unknown (NO_DATA glyph). */
function poolWithName(pools: WalletMeteoraPool[], poolName: string): WalletMeteoraPool | null {
  return pools.find((pool) => pool.name === poolName) ?? null;
}

/** Design `.grow` (40 tall, hairline top): name bold, dim mono meta line
 * "{fee tier} · {n} pos · now {price}", the pool's value (mono bold, usd())
 * right with "fees {unclaimed}" under it; unknown values show NO_DATA. */
function MeteoraPoolGroupHeader({
  group,
  meta,
  pool,
}: {
  group: MeteoraPositionsGroup;
  meta: MeteoraPoolMeta | null;
  pool: WalletMeteoraPool | null;
}) {
  const value = pool?.valueUsd ?? null;
  const fees = pool?.unclaimedFeesUsd ?? null;
  return (
    <View style={styles.header}>
      <Text numberOfLines={1} style={styles.headerName}>{group.poolName}</Text>
      <Text numberOfLines={1} style={styles.headerMeta}>
        {poolMetaLine(meta, group.positions.length)}
      </Text>
      <View style={styles.headerValues}>
        <Text numberOfLines={1} style={styles.headerValue}>
          {value === null ? NO_DATA : usd(value)}
        </Text>
        <Text numberOfLines={1} style={styles.headerFees}>
          {`fees ${fees === null ? NO_DATA : usd(fees)}`}
        </Text>
      </View>
    </View>
  );
}

/** Design `.prw` (min 60 tall, hairline top): the range line — "{min}–{max}"
 * mono, the In/Out of range tag when Meteora gives the flag, the "{n}% /
 * 24h" yield right ("no fees" when out of range) — then the range bar with
 * the current-price marker and, for an out-of-range position with a known
 * price, the why line. Manage opens the position's Manage sheet; "+" opens
 * the pool in add mode. */
function MeteoraPositionRow({
  position,
  meta,
  onManage,
  onAdd,
}: {
  position: WalletMeteoraPosition;
  meta: MeteoraPoolMeta | null;
  onManage: () => void;
  onAdd: () => void;
}) {
  const price = meta === null ? null : rangeCurrentPrice(meta.currentPrice);
  const geometry = rangeBarGeometry(position.minPrice, position.maxPrice, price);
  const why = rangeWhyLine(position, price, meta?.tokenXSymbol ?? null, meta?.tokenYSymbol ?? null);
  const yieldLine = rangeYieldText(position);

  return (
    <View style={styles.row}>
      <View style={styles.lead}>
        <View style={styles.line}>
          <Text numberOfLines={1} style={styles.rangeText}>
            {rangeLabel(position.minPrice, position.maxPrice)}
          </Text>
          {position.outOfRange === null ? null : (
            <Text style={[styles.tag, position.outOfRange ? styles.tagBad : styles.tagOk]}>
              {position.outOfRange ? 'Out of range' : 'In range'}
            </Text>
          )}
          <Text style={styles.yield}>{yieldLine ?? ''}</Text>
        </View>
        {/* Mock `.rbar` + `.mk`: the marker overhangs the 6px track, so the
            16px wrap is the positioning context and the marker pins there. */}
        <View style={styles.barWrap}>
          <View style={styles.barTrack}>
            {geometry === null ? null : (
              <View
                style={[
                  styles.barFill,
                  { left: `${geometry.fillLeft}%`, width: `${geometry.fillWidth}%` },
                ]}
              />
            )}
          </View>
          {geometry?.markerLeft == null ? null : (
            <View style={[styles.barMark, { left: `${geometry.markerLeft}%` }]} />
          )}
        </View>
        {meta?.base && meta.quote && (
          <SampledRange pair={{ pool: position.poolAddress, base: meta.base, quote: meta.quote }}
            min={Number(position.minPrice)} max={Number(position.maxPrice)} />
        )}
        {why === null ? null : (
          <Text numberOfLines={2} style={styles.why}>{why}</Text>
        )}
      </View>
      <View style={styles.actions}>
        <Pressable
          onPress={onManage}
          accessibilityRole="button"
          accessibilityLabel="Manage position"
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <Text style={styles.actionText}>{'Manage'}</Text>
        </Pressable>
        <Pressable
          onPress={onAdd}
          accessibilityRole="button"
          accessibilityLabel="Add liquidity"
          style={({ pressed }) => [styles.action, styles.actionAdd, pressed && styles.pressed]}
        >
          <Text style={styles.actionText}>{'+'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Design `.grow`: 40 tall, hairline top, 6-4 breathing room; name bold
  // 15, meta faint mono 11, values right.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: tokens.colors.borderMuted,
  },
  headerName: {
    flexShrink: 1,
    color: semantic.text.primary,
    fontSize: 15,
    fontWeight: '700',
  },
  headerMeta: {
    flexShrink: 1,
    flexGrow: 1,
    color: semantic.text.faint,
    fontFamily: 'monospace',
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  headerValues: { alignItems: 'flex-end', gap: 1, flexShrink: 0 },
  // Design `.val`: mono 700 15 right; the fees line small under it.
  headerValue: {
    color: semantic.text.primary,
    fontFamily: 'monospace',
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  headerFees: {
    color: semantic.text.faint,
    fontFamily: 'monospace',
    fontSize: 11,
    letterSpacing: 0.6,
    fontVariant: ['tabular-nums'],
  },
  // Design `.prw`: min 60 tall, hairline top; the position block left, the
  // two hairline actions right.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 60,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: tokens.colors.borderMuted,
  },
  lead: { flex: 1, minWidth: 0 },
  // Design `.l1`: mono 600 12, gap 8, 20 tall; the yield pinned right.
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 20 },
  rangeText: {
    flexShrink: 1,
    color: semantic.text.primary,
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  // Design `.tag` with the `.ok`/`.bad` tone — the only colour on the row.
  tag: {
    color: semantic.text.dim,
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
  tagOk: { color: semantic.sentiment.positive, borderColor: semantic.sentiment.positive },
  tagBad: { color: semantic.sentiment.negative, borderColor: semantic.sentiment.negative },
  // Design `.y`: the far-right words, faint mono 11.
  yield: {
    marginLeft: 'auto',
    color: semantic.text.faint,
    fontFamily: 'monospace',
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  barWrap: {
    height: 16,
    justifyContent: 'center',
    marginTop: 8,
    marginBottom: 4,
  },
  barTrack: {
    height: 6,
    borderRadius: 4,
    backgroundColor: semantic.background.lift,
    overflow: 'hidden',
  },
  // Design `.f`: the min→max stretch, dim on the lift track, rounded ends.
  barFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderRadius: 4,
    backgroundColor: semantic.text.dim,
  },
  // Design `.mk`: the 2×16 price marker, bone, overhanging the track.
  barMark: {
    position: 'absolute',
    top: 0,
    width: 2,
    height: 16,
    borderRadius: 1,
    backgroundColor: tokens.colors.bone,
  },
  // Design `.prw .why`: dim, default sans 11, one or two short lines.
  why: {
    color: semantic.text.dim,
    fontSize: 11,
    lineHeight: 14,
    marginTop: 2,
  },
  actions: { flexDirection: 'row', gap: 4, flexShrink: 0 },
  // Design `.btn.s.ghost`: 40 tall, hairline, bone 600 14. "+" is square.
  action: {
    height: 40,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: tokens.colors.borderMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionAdd: { width: 40, paddingHorizontal: 0 },
  actionText: { color: semantic.text.primary, fontSize: 14, fontWeight: '600' },
  // Design: the one primary — gold outline, full width, 56 wrap.
  browseWrap: {
    marginTop: 4,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: tokens.colors.borderMuted,
  },
  browse: {
    width: '100%',
    height: 40,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: tokens.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  browseText: { color: tokens.colors.accent, fontSize: 14, fontWeight: '600' },
  // Mock `.empty` (#1157, frame Your Meteora > empty): 16 top, 12 sides,
  // 8 bottom; title 18 with the line 14 dim 2 under it, 12 before button.
  emptyBlock: { paddingTop: 16, paddingHorizontal: 12, paddingBottom: 8 },
  emptyTitle: {
    color: semantic.text.primary,
    fontSize: 18,
    fontWeight: '600',
    marginBottom: 2,
  },
  emptyLine: {
    color: semantic.text.dim,
    fontSize: 14,
    marginBottom: 12,
  },
  // Mock `.btn`: full width, 48 tall, gold outline, gold 600 15.
  emptyButton: {
    width: '100%',
    height: 48,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: tokens.colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyButtonText: { color: tokens.colors.accent, fontSize: 15, fontWeight: '600' },
  // The failed note.
  errorWrap: { alignItems: 'center', gap: 8, paddingVertical: 24 },
  errorText: { color: semantic.text.dim, fontSize: 12, textAlign: 'center' },
  retry: { paddingVertical: 2 },
  retryLabel: { color: tokens.colors.primaryDim, fontSize: 12, fontWeight: '600' },
  pressed: { opacity: 0.82 },
});
