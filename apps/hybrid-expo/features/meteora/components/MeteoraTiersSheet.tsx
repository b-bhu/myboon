/**
 * MeteoraTiersSheet — one pair's fee tiers in one bottom sheet (#1124),
 * drawn from the mock's frames `Pools > same pair` (#pools-same-pair) and
 * `Pool detail > other tiers` (#pool-detail-other-tiers,
 * docs/design/meteora.mock.html, commit 6c55825c):
 *
 * - title "<PAIR>" with the dim side note "N tiers · window <w>";
 * - a column head row: Tier, Fees (window), Fee/TVL (window), Vol
 *   (window), TVL (now);
 * - one row per pool of the same pair: the tier's fee % and bin step,
 *   the four numbers, the orange dot where the wallet has money and —
 *   pool detail only — "this pool" on the open pool, with the mock's
 *   selection fill;
 * - rows arrive in fee/TVL order (highest first) and are capped at 20,
 *   both decided in meteora.pool-tiers (tested there);
 * - a tap on a row opens that pool's detail; the open pool's row does
 *   nothing;
 * - while the pair read runs the sheet shows skeleton rows; on failure
 *   "Could not load tiers" with a Retry.
 *
 * The read is the shared `listPoolsForPair` (packages/shared), run here —
 * the sheet owns its loading, failure and retry states, and both entry
 * points (the Pools ▾ and the pool detail row) get the same states for
 * free. The shell is DiscoveryBottomSheet and, like #1108's filter sheet,
 * passes BOTH rootStyle and backdropStyle: the shell's stacked default
 * backdrop would push this sheet below the screen as a blank dimmed page.
 *
 * The two frames diverge on two small elements; both are carried, each on
 * the entry point whose frame draws it (the entries are the same
 * component, split by `currentPoolAddress`):
 * - #pool-detail-other-tiers marks the sorted Fee/TVL column head with
 *   the selection underline (`currentPoolAddress` set = detail); the
 *   rows always sort by fee/TVL (meteora.pool-tiers), the same mark the
 *   Pools list puts on its sorted column head.
 * - #pools-same-pair carries the row notes — "best fee/TVL" on the top
 *   (fee/TVL winner) row and "new" where the Data API tagged the pool
 *   (`isNewPool`); #pool-detail-other-tiers draws notes only for the
 *   open pool, so the detail entry keeps just "this pool".
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { DiscoveryBottomSheet } from '@/features/discovery/DiscoveryBottomSheet';
import {
  pairTiersRows,
  type MeteoraPairTierRow,
} from '@/features/meteora/meteora.pool-tiers';
import { meteoraClient } from '@/features/meteora/meteora.client';
import { METEORA_COLORS, METEORA_TINTS } from '@/features/meteora/meteora.theme';

import type { MeteoraPoolSummary, MeteoraWindow } from '@myboon/shared/meteora';

/** How many skeleton rows the loading sheet draws (the mock's ~six). */
const SKELETON_ROWS = [1, 2, 3, 4, 5, 6];

type TiersState =
  | { status: 'loading' }
  | { status: 'success'; pools: MeteoraPoolSummary[] }
  | { status: 'failed' };

export interface MeteoraTiersSheetProps {
  visible: boolean;
  onClose: () => void;
  /**
   * A pool of the pair whose tiers the sheet shows — the Pools row the ▾
   * was tapped on, or the open pool on pool detail (either token order is
   * the same pair; the label and the search follow this pool's tokens).
   */
  pair: MeteoraPoolSummary | null;
  /** The chosen reading window — the labels, the numbers and the read. */
  window: MeteoraWindow;
  /**
   * The open pool's address on pool detail: its row gets "this pool" with
   * the selection fill, and its tap does nothing. Absent (Pools): nothing
   * is marked and every row opens.
   */
  currentPoolAddress?: string | null;
  /** The wallet's open-pool addresses — the orange dot. */
  positionPools?: ReadonlySet<string>;
  /** A row tap opens that pool's detail. */
  onOpenPool: (poolAddress: string) => void;
}

export function MeteoraTiersSheet({
  visible,
  onClose,
  pair,
  window,
  currentPoolAddress = null,
  positionPools,
  onOpenPool,
}: MeteoraTiersSheetProps) {
  const { height } = useWindowDimensions();
  // The read's lifecycle: one request id per open/retry so a superseded
  // read never lands, skeleton rows while it runs, Retry on failure.
  const requestId = useRef(0);
  const [state, setState] = useState<TiersState>({ status: 'loading' });

  const loadPairPools = useCallback((pair: MeteoraPoolSummary, window: MeteoraWindow) => {
    const id = requestId.current + 1;
    requestId.current = id;
    setState({ status: 'loading' });
    void (async () => {
      try {
        const result = await meteoraClient.listPoolsForPair({
          tokenX: pair.tokenX,
          tokenY: pair.tokenY,
          window,
        });
        if (requestId.current !== id) return;
        setState({ status: 'success', pools: result.data });
      } catch {
        if (requestId.current !== id) return;
        setState({ status: 'failed' });
      }
    })();
  }, []);

  useEffect(() => {
    if (!visible || !pair) return;
    loadPairPools(pair, window);
    return () => {
      requestId.current += 1;
    };
  }, [visible, pair, window, loadPairPools]);

  const positionSet = positionPools ?? EMPTY_SET;
  const rows: MeteoraPairTierRow[] = useMemo(
    () =>
      state.status === 'success'
        ? pairTiersRows(state.pools, window, currentPoolAddress, positionSet)
        : [],
    [state, window, currentPoolAddress, positionSet],
  );

  const pairLabel = pair ? `${pair.tokenX.symbol} / ${pair.tokenY.symbol}` : '';
  const countNote =
    state.status === 'success' ? `${rows.length} tiers · ` : '';
  const pressRow = (row: MeteoraPairTierRow) => {
    if (row.isCurrent) return;
    onOpenPool(row.address);
  };
  // The two entry points draw their own frame's extras: pool detail marks
  // the sorted Fee/TVL head (#pool-detail-other-tiers) and Pools carries
  // the row notes (#pools-same-pair) — see the header.
  const isDetailEntry = currentPoolAddress != null;
  const noteFor = (row: MeteoraPairTierRow, index: number): string => {
    if (row.isCurrent) return 'this pool';
    if (isDetailEntry) return '';
    if (index === 0) return 'best fee/TVL';
    return row.isNew ? 'new' : '';
  };

  return (
    <DiscoveryBottomSheet
      visible={visible}
      onClose={onClose}
      title=""
      statusBarTranslucent
      padBottomToSafeArea
      rootStyle={styles.sheetRoot}
      backdropStyle={styles.sheetBackdrop}
      sheetStyle={styles.sheet}
      grabberStyle={styles.grabber}
    >
      {pair ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          style={{ maxHeight: Math.max(220, Math.min(312, height * 0.45)) }}
        >
          <View style={styles.head}>
            <Text style={styles.title} numberOfLines={1}>
              {pairLabel}
            </Text>
            <Text style={styles.titleNote} numberOfLines={1}>
              {countNote}window {window}
            </Text>
          </View>

          <View style={styles.columnHead}>
            <Text style={styles.columnHeadLead}>Tier</Text>
            <Text style={styles.columnHeadCell}>
              Fees <Text style={styles.columnHeadSub}>{window}</Text>
            </Text>
            <Text
              style={[
                styles.columnHeadCell,
                isDetailEntry && styles.columnHeadCellActive,
              ]}
            >
              Fee/TVL <Text style={styles.columnHeadSub}>{window}</Text>
            </Text>
            <Text style={styles.columnHeadCell}>
              Vol <Text style={styles.columnHeadSub}>{window}</Text>
            </Text>
            <Text style={styles.columnHeadCell}>
              TVL <Text style={styles.columnHeadSub}>now</Text>
            </Text>
          </View>

          {state.status === 'loading' ? (
            SKELETON_ROWS.map((item) => (
              <View key={item} style={[styles.row, styles.skeletonRow]}>
                <View style={styles.lead}>
                  <View style={styles.skeletonTier} />
                  <View style={styles.skeletonNote} />
                </View>
                <View style={styles.skeletonValue} />
                <View style={styles.skeletonValue} />
                <View style={styles.skeletonValue} />
                <View style={styles.skeletonValue} />
              </View>
            ))
          ) : state.status === 'failed' ? (
            <View style={styles.failedRow}>
              <View style={styles.failedText}>
                <Text style={styles.failedTitle}>Could not load tiers</Text>
                <Text style={styles.failedMessage}>Check your connection and try again.</Text>
              </View>
              <Pressable
                onPress={() => {
                  if (pair) loadPairPools(pair, window);
                }}
                accessibilityRole="button"
                accessibilityLabel="Retry loading the pair's tiers"
                style={({ pressed }) => [styles.retryButton, pressed && styles.pressed]}
              >
                <Text style={styles.retryText}>Retry</Text>
              </Pressable>
            </View>
          ) : (
            rows.map((row, index) => (
              <Pressable
                key={row.address}
                onPress={() => pressRow(row)}
                disabled={row.isCurrent}
                accessibilityRole="button"
                accessibilityLabel={[
                  `Open the ${row.tierLabel} ${pairLabel} tier.`,
                  `Fees ${row.fees}, fee/TVL ${row.feeTvl}, volume ${row.volume} in the last ${window}, ${row.tvl} total liquidity.`,
                  row.hasPosition ? 'You have an open position in this pool.' : null,
                  row.isCurrent ? 'This is the pool you are viewing.' : null,
                ]
                  .filter((part): part is string => part !== null)
                  .join(' ')}
                style={({ pressed }) => [
                  styles.row,
                  row.isCurrent && styles.rowCurrent,
                  pressed && styles.rowPressed,
                ]}
              >
                <View style={[styles.lead, row.isCurrent ? styles.leadCurrent : null]}>
                  <View style={styles.titleLine}>
                    {row.hasPosition ? <View style={styles.positionDot} /> : null}
                    <Text style={styles.tierLabel} numberOfLines={1}>
                      {row.tierLabel}
                    </Text>
                  </View>
                  <Text style={[styles.rowNote, row.isCurrent ? styles.rowNoteCurrent : null]} numberOfLines={1}>
                    {noteFor(row, index)}
                  </Text>
                </View>
                <Text style={styles.cell} numberOfLines={1}>
                  {row.fees}
                </Text>
                <Text style={styles.cell} numberOfLines={1}>
                  {row.feeTvl}
                </Text>
                <Text style={[styles.cell, styles.cellDim]} numberOfLines={1}>
                  {row.volume}
                </Text>
                <Text style={[styles.cell, styles.cellDim]} numberOfLines={1}>
                  {row.tvl}
                </Text>
              </Pressable>
            ))
          )}
        </ScrollView>
      ) : null}
    </DiscoveryBottomSheet>
  );
}

const EMPTY_SET: ReadonlySet<string> = new Set();

const styles = StyleSheet.create({
  // #1108: the backdrop is absolutely positioned behind the sheet and the
  // root anchors the content to the bottom — the shell's stacked default
  // backdrop would open this sheet as a blank dimmed page.
  sheetRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheetBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: METEORA_TINTS.backdrop,
  },

  // The mock's .sheet: 12px top corners over the screen, card surface.
  sheet: {
    backgroundColor: METEORA_COLORS.surface,
    borderTopLeftRadius: 12,
    borderTopRightRadius: 12,
    borderTopWidth: 1,
    borderTopColor: METEORA_COLORS.border,
    paddingLeft: 12,
    paddingRight: 12,
    paddingTop: 8,
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: 4,
    backgroundColor: METEORA_COLORS.border,
    alignSelf: 'center',
    marginBottom: 8,
  },

  scrollContent: {
    paddingBottom: 8,
  },
  head: {
    minHeight: 28,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  title: {
    color: METEORA_COLORS.text,
    fontSize: 17,
    fontWeight: '700',
    flexShrink: 1,
  },
  titleNote: {
    color: METEORA_COLORS.textDim,
    fontSize: 14,
    fontWeight: '400',
  },

  // The mock's .colh: the four column titles with their window sub-notes.
  // The value columns are 56 dp so four fit beside the tier label.
  columnHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    minHeight: 24,
    marginTop: 2,
    borderBottomWidth: 1,
    borderBottomColor: METEORA_COLORS.border,
  },
  columnHeadLead: {
    flex: 1,
    color: METEORA_COLORS.textDim,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  columnHeadCell: {
    width: 56,
    color: METEORA_COLORS.textDim,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '700',
    textAlign: 'right',
  },
  // The .on selection underline on #pool-detail-other-tiers' Fee/TVL head —
  // the sorted column, the list's own thActive mark.
  columnHeadCellActive: {
    color: METEORA_COLORS.accent,
    textDecorationLine: 'underline',
  },
  columnHeadSub: {
    color: METEORA_COLORS.textFaint,
    fontWeight: '400',
  },

  // One tier row (#pools-same-pair prow): the lead (dot, tier, note) and
  // four right-aligned mono numbers, 56 dp each. Vol and TVL dim, like the
  // pool list's own Vol/TVL cells.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    borderBottomWidth: 1,
    borderBottomColor: METEORA_COLORS.border,
    gap: 4,
  },
  rowCurrent: {
    backgroundColor: METEORA_TINTS.selected,
    borderBottomColor: 'transparent',
  },
  rowPressed: {
    backgroundColor: METEORA_COLORS.surfaceLift,
  },
  lead: {
    flex: 1,
    minWidth: 0,
    paddingRight: 6,
    gap: 1,
  },
  leadCurrent: {
    paddingLeft: 8,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  positionDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: METEORA_COLORS.hint,
  },
  tierLabel: {
    color: METEORA_COLORS.text,
    fontSize: 14,
    fontWeight: '600',
  },
  rowNote: {
    color: METEORA_COLORS.textFaint,
    fontSize: 11,
  },
  rowNoteCurrent: {
    color: METEORA_COLORS.text,
    fontWeight: '600',
  },
  cell: {
    width: 56,
    color: METEORA_COLORS.text,
    fontFamily: 'monospace',
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'right',
  },
  cellDim: {
    fontWeight: '600',
    color: METEORA_COLORS.textDim,
  },

  // Skeleton rows while the pair read runs.
  skeletonRow: {
    gap: 4,
  },
  skeletonTier: {
    width: '46%',
    height: 13,
    borderRadius: 4,
    backgroundColor: METEORA_COLORS.surfaceLift,
  },
  skeletonNote: {
    width: '28%',
    height: 9,
    borderRadius: 4,
    backgroundColor: METEORA_COLORS.surfaceLift,
  },
  skeletonValue: {
    width: 46,
    height: 12,
    borderRadius: 4,
    backgroundColor: METEORA_COLORS.surfaceLift,
  },

  // "Could not load tiers" + Retry: one neutral row, the list's strip look.
  failedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    borderBottomWidth: 1,
    borderBottomColor: METEORA_COLORS.border,
  },
  failedText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  failedTitle: {
    color: METEORA_COLORS.text,
    fontSize: 14,
    fontWeight: '700',
  },
  failedMessage: {
    color: METEORA_COLORS.textDim,
    fontSize: 13,
  },
  retryButton: {
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: METEORA_COLORS.accent,
    paddingHorizontal: 16,
  },
  retryText: {
    color: METEORA_COLORS.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.68,
  },
});
