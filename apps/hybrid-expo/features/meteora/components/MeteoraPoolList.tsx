/**
 * Meteora's own pool list — the dense two-line pool row with four number
 * columns and the tappable sort header (#1089). Deliberately NOT the shared
 * `MarketList`: that shell is capped at three columns for every app and
 * stays untouched for Polymarket, Phoenix and Pacifica, while Meteora's
 * ledger needs four columns, a two-line row and a sort header. Ported from
 * MarketList: the state cards, the RefreshControl, the pagination footer
 * and the skeleton mechanics; the row and header are drawn from the mock's
 * pool ledger (docs/design/meteora.mock.html, #pools-list, 52px rows, the
 * first-two number columns emphasized).
 *
 * #1093: every row leads with the mock's favourite star — a 16px SVG in the
 * mock, a 16px MaterialIcons star here, hairline when off and gold when on,
 * inside a 52px-tall tap slot before the token icons. The star tap only
 * toggles; tapping the row itself still opens the pool. The star is
 * Meteora-only: the prop stays optional and no other app passes it.
 *
 * #1094: the scroll is a ScrollView (not a FlatList) so the screen's
 * "Top fees · 24h" carousel can sit ABOVE the column header and scroll away
 * with the list while the header stays pinned (stickyHeaderIndices — the
 * FlatList variant has no sticky support). Pagination keeps the same
 * 0.4-viewport threshold through onScroll; the row, column header, state
 * cards, RefreshControl, footer and skeleton markup are untouched.
 *
 * One intended difference from the mock frames: the headers read "24h"
 * here (the frames draw the 2h window); the default window is 24h (#1091
 * adds the other windows).
 *
 * Ownership boundary mirrors MarketList: this component NEVER fetches,
 * debounces, paginates or resolves identities. It renders `rows` and calls
 * the callbacks it is given. Loading, the failed load and the empty states
 * are props from the screen.
 */

import { memo, useCallback, useMemo, useRef, type ReactNode } from 'react';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

import { TokenPairIcon } from '@/components/TokenIcon';
import { DiscoveryStateCard } from '@/features/discovery/DiscoveryStateCard';
import { METEORA_COLUMNS } from '@/features/meteora/meteora.rows';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import { tokens } from '@/theme/tokens';

import type { MeteoraPoolRow, MeteoraPoolSortKey } from '@/features/meteora/meteora.rows';
import type { MeteoraWindow } from '@myboon/shared/meteora';
import type { MarketListTheme } from '@/features/markets/venue.contract';

export interface MeteoraPoolListError {
  message: string;
  onRetry: () => void;
}

export interface MeteoraPoolListEmpty {
  searching: boolean;
  onReset?: () => void;
  /**
   * #1092: pools hidden only by the liquidity floor, from an empty search
   * ("N smaller pools match, hidden by the liquidity filter" + the one-tap
   * fix). Set when the count is known and above zero; the note-row then
   * replaces the plain empty card.
   */
  hiddenByFloor?: { count: number; onShowAllSizes: () => void };
  /** The live search text, for the note-row's title ("No pools match "xyz""). */
  searchQuery?: string;
}

export interface MeteoraPoolListProps {
  rows: MeteoraPoolRow[];
  /** Which column the list is sorted by — that header title is marked. */
  activeSort: MeteoraPoolSortKey;
  onSortChange: (key: MeteoraPoolSortKey) => void;
  /**
   * The chosen reading window (#1091): the windowed column headers
   * ("Fees 1h" and so on) name it; TVL stays "now".
   */
  window: MeteoraWindow;
  loading: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  error?: MeteoraPoolListError;
  empty?: MeteoraPoolListEmpty;
  iconReloadKey?: string | number;
  footer?: ReactNode;
  onEndReached?: () => void;
  onPressRow: (row: MeteoraPoolRow) => void;
  /**
   * #1093: the starred pool addresses. When given, every row leads with
   * the mock's favourite star and `onToggleFavorite` flips it. Tapping the
   * star must never open the pool; the row tap stays with `onPressRow`.
   */
  favoriteKeys?: ReadonlySet<string>;
  onToggleFavorite?: (poolAddress: string) => void;
  /** Venue label for the state cards, as in MarketList. */
  displayName: string;
  /**
   * #1094: the "Top fees · 24h" carousel, first in the scroll content so it
   * sits right after the search row, ABOVE the column header, and scrolls
   * away with the list — the column header stays (it is a sticky child of
   * the scroll: without a sticky variant, a FlatList cannot carry the
   * block above its header, so the rows render through a ScrollView; the
   * row and header markup are untouched by that swap). The screen passes
   * the node only when meteora.carousel's rules let it show; `undefined`
   * collapses the block and the space goes to the table.
   */
  header?: ReactNode;
}

const SKELETON_ROWS = Array.from({ length: 10 }, (_, index) => index);

const METEORA_LIST_THEME: MarketListTheme = {
  screen: METEORA_COLORS.screen,
  surface: METEORA_COLORS.surface,
  surfaceLift: METEORA_COLORS.surfaceLift,
  border: METEORA_COLORS.border,
  rowDivider: METEORA_COLORS.border,
  rowPressed: METEORA_COLORS.surfaceLift,
  text: METEORA_COLORS.text,
  textDim: METEORA_COLORS.textDim,
  textFaint: METEORA_COLORS.textFaint,
  accent: METEORA_COLORS.primary,
  pos: METEORA_COLORS.positive,
  neg: METEORA_COLORS.negative,
};

export function MeteoraPoolList({
  rows,
  activeSort,
  onSortChange,
  window,
  loading,
  refreshing,
  onRefresh,
  error,
  empty,
  iconReloadKey,
  footer,
  onEndReached,
  onPressRow,
  favoriteKeys,
  onToggleFavorite,
  displayName,
  header,
}: MeteoraPoolListProps) {
  const styles = useMemo(() => makeStyles(METEORA_LIST_THEME), []);

  const visibleRows = loading ? [] : rows;
  // "Could not load": the last good rows stay, dimmed, with a Retry strip.
  const hasErrorStrip = !loading && !!error && visibleRows.length > 0;

  // #1094: the carousel rides the scroll as `header`; the column header is
  // a sticky child (child 1 with a header above it, 0 without). The error
  // strip and the empty states render after the header and stay in place —
  // the strip slides away under the pinned header when the rows continue.
  const stickyHeaderIndices = useMemo(() => [header ? 1 : 0], [header]);

  // Pagination without a FlatList: the same 0.4-viewport threshold,
  // re-armed whenever the scroll pulls back outside it. The screen's load
  // guards (loading/loadingMore/in-flight) stay the re-entry backstop.
  const endReachedRef = useRef(false);
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentSize, contentOffset, layoutMeasurement } = event.nativeEvent;
      const distanceToEnd = contentSize.height - contentOffset.y - layoutMeasurement.height;
      const threshold = layoutMeasurement.height * 0.4;
      if (distanceToEnd < threshold) {
        if (!endReachedRef.current && contentSize.height > layoutMeasurement.height) {
          endReachedRef.current = true;
          onEndReached?.();
        }
      } else {
        endReachedRef.current = false;
      }
    },
    [onEndReached],
  );

  const listEmptyComponent = loading ? (
    <PoolListSkeleton styles={styles} />
  ) : error ? (
    <DiscoveryStateCard
      containerStyle={styles.stateCard}
      icon={{ name: 'cloud-off', size: 23, color: METEORA_LIST_THEME.neg, wrapStyle: styles.stateIcon }}
      title={`${displayName} unavailable`}
      titleStyle={styles.stateTitle}
      message={error.message}
      messageStyle={styles.stateText}
      retry={{
        onPress: error.onRetry,
        label: 'Try again',
        accessibilityLabel: `Try loading ${displayName} again`,
      }}
      retryButtonStyle={styles.stateButton}
      retryTextStyle={styles.stateButtonText}
    />
  ) : empty && empty.hiddenByFloor ? (
    // #1092 (#pools-empty-search): the searched pools are all hidden by the
    // liquidity floor — one neutral note-row with the one-tap fix, no colour.
    <View style={styles.hiddenRow}>
      <View style={styles.hiddenRowText}>
        <Text style={styles.hiddenRowTitle} numberOfLines={1}>
          {empty.searching && empty.searchQuery
            ? `No pools match "${empty.searchQuery}"`
            : 'No pools match'}
        </Text>
        <Text style={styles.hiddenRowMessage} numberOfLines={2}>
          {`${empty.hiddenByFloor.count} smaller pools match, hidden by the liquidity filter`}
        </Text>
      </View>
      <Pressable
        onPress={empty.hiddenByFloor.onShowAllSizes}
        accessibilityRole="button"
        accessibilityLabel="Show pools of all sizes"
        style={({ pressed }) => [styles.hiddenRowButton, pressed && styles.hiddenRowButtonPressed]}
      >
        <Text style={styles.hiddenRowButtonText}>Show all sizes</Text>
      </Pressable>
    </View>
  ) : empty ? (
    <DiscoveryStateCard
      containerStyle={styles.stateCard}
      icon={{ name: 'search-off', size: 23, color: METEORA_LIST_THEME.accent, wrapStyle: styles.stateIcon }}
      title={empty.searching ? 'No matching markets' : 'No markets available'}
      titleStyle={styles.stateTitle}
      message={empty.searching ? 'Try another search term.' : 'This venue has not returned any markets.'}
      messageStyle={styles.stateText}
      retry={
        empty.searching && empty.onReset
          ? { onPress: empty.onReset, label: 'Reset search', accessibilityLabel: 'Reset market search' }
          : undefined
      }
      retryButtonStyle={styles.stateButton}
      retryTextStyle={styles.stateButtonText}
    />
  ) : null;

  return (
    <View style={styles.container}>
      <View style={styles.listWrap}>
        <ScrollView
          style={styles.list}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.listContent,
            visibleRows.length === 0 && styles.listContentEmpty,
          ]}
          stickyHeaderIndices={stickyHeaderIndices}
          scrollEventThrottle={16}
          onScroll={handleScroll}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={METEORA_LIST_THEME.accent}
              colors={[METEORA_LIST_THEME.accent]}
            />
          }
        >
          {header}

          <View style={styles.columnHeader}>
            <Text style={[styles.th, styles.thLead]} numberOfLines={1}>
              Pool
            </Text>
            {METEORA_COLUMNS.map((column) => (
              <Pressable
                key={column.key}
                onPress={() => onSortChange(column.key)}
                accessibilityRole="button"
                accessibilityLabel={`Sort pools by ${column.label}${column.windowed ? ` (${window})` : ''}`}
                accessibilityState={{ selected: column.key === activeSort }}
                style={({ pressed }) => [styles.columnSlot, { width: column.width }, pressed && styles.columnPressed]}
              >
                <Text
                  style={[styles.th, column.key === activeSort && styles.thActive]}
                  numberOfLines={1}
                >
                  {column.label}
                </Text>
                <Text style={styles.thWindow}>{column.windowed ? window : 'now'}</Text>
              </Pressable>
            ))}
          </View>

          {hasErrorStrip && error ? (
            <View style={styles.errorStrip}>
              <View style={styles.errorStripText}>
                <Text style={styles.errorStripTitle} numberOfLines={1}>
                  Could not load pools
                </Text>
                <Text style={styles.errorStripMessage} numberOfLines={1}>
                  {error.message}
                </Text>
              </View>
              <Pressable
                onPress={error.onRetry}
                accessibilityRole="button"
                accessibilityLabel={`Try loading ${displayName} again`}
                style={({ pressed }) => [styles.retryButton, pressed && styles.retryPressed]}
              >
                <Text style={styles.retryText}>Retry</Text>
              </Pressable>
            </View>
          ) : null}

          {visibleRows.map((row) => (
            <PoolRow
              key={row.key}
              row={row}
              styles={styles}
              onPress={onPressRow}
              iconReloadKey={iconReloadKey}
              favorite={favoriteKeys?.has(row.key) ?? false}
              onToggleFavorite={onToggleFavorite}
              dimmed={hasErrorStrip}
            />
          ))}

          {footer as React.ReactElement | undefined}

          {listEmptyComponent ?? undefined}
        </ScrollView>
      </View>
    </View>
  );
}

const PoolRow = memo(function PoolRow({
  row,
  styles,
  onPress,
  iconReloadKey,
  favorite,
  onToggleFavorite,
  dimmed,
}: {
  row: MeteoraPoolRow;
  styles: Styles;
  onPress: (row: MeteoraPoolRow) => void;
  iconReloadKey?: string | number;
  /** #1093: whether the pool is starred — drives the star's look. */
  favorite?: boolean;
  /** #1093: the star's toggle — the star tap must never open the pool. */
  onToggleFavorite?: (poolAddress: string) => void;
  /**
   * "Could not load" with last-good rows (#pools-could-not-load): the row
   * is dimmed individually — the column header and the strip stay bright.
   */
  dimmed?: boolean;
}) {
  return (
    <Pressable
      onPress={() => onPress(row)}
      accessibilityRole="button"
      accessibilityLabel={row.a11yLabel}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed, dimmed && styles.dimmed]}
    >
      {onToggleFavorite ? (
        // #pools-list: the favourite star leads every row — hairline when
        // off, gold when on (the action colour), in a full-height tap slot.
        // It is its own pressable, so its tap toggles only and never opens
        // the pool; the row tap stays with the row.
        <Pressable
          onPress={() => onToggleFavorite(row.key)}
          accessibilityRole="button"
          accessibilityLabel={favorite ? `Remove ${row.title} from favourites` : `Add ${row.title} to favourites`}
          accessibilityState={{ selected: !!favorite }}
          hitSlop={6}
          style={({ pressed }) => [styles.favSlot, pressed && styles.favPressed]}
        >
          <MaterialIcons
            name={favorite ? 'star' : 'star-border'}
            size={16}
            color={favorite ? METEORA_COLORS.accent : METEORA_COLORS.textFaint}
          />
        </Pressable>
      ) : null}

      <View style={styles.leadSlot}>
        <TokenPairIcon
          reloadKey={iconReloadKey}
          x={{
            // identity first — for a Meteora pool leg this is the ONLY icon
            // source, since their API carries no icon field of its own.
            identity: row.lead.x.identityIconUrl ? { iconUrl: row.lead.x.identityIconUrl } : null,
            venueIconUrl: row.lead.x.venueIconUrl,
            letter: row.lead.x.letter,
            tint: row.lead.x.tint,
          }}
          y={{
            identity: row.lead.y.identityIconUrl ? { iconUrl: row.lead.y.identityIconUrl } : null,
            venueIconUrl: row.lead.y.venueIconUrl,
            letter: row.lead.y.letter,
            tint: row.lead.y.tint,
          }}
        />
      </View>

      <View style={styles.titleColumn}>
        <View style={styles.titleLine}>
          <Text style={styles.title} numberOfLines={1}>
            {row.title}
          </Text>
          {row.hasPosition ? <View style={styles.positionDot} /> : null}
          {row.isNew ? <Text style={styles.wordTag}>New</Text> : null}
          {row.isSmall ? <Text style={styles.wordTag}>Small</Text> : null}
          {row.hasOtherTiers ? (
            <Text style={styles.tiersMark} accessibilityLabel="Other fee tiers of this pair">
              ▾
            </Text>
          ) : null}
        </View>
        <Text style={styles.subtitle} numberOfLines={1}>
          {row.subtitle}
        </Text>
      </View>

      {row.cells.map((cell, index) => (
        <Text
          key={index}
          style={[styles.cell, { width: cell.width }, cell.tone === 'dim' && styles.cellDim]}
          numberOfLines={1}
        >
          {cell.text}
        </Text>
      ))}
    </Pressable>
  );
});

function PoolListSkeleton({ styles }: { styles: Styles }) {
  return (
    <View style={styles.skeletonStack}>
      {SKELETON_ROWS.map((item) => (
        <View key={item} style={styles.skeletonRow}>
          <View style={styles.skeletonStar} />
          <View style={styles.skeletonToken} />
          <View style={styles.skeletonCopy}>
            <View style={styles.skeletonTitle} />
            <View style={styles.skeletonMeta} />
          </View>
          <View style={styles.skeletonValue} />
          <View style={styles.skeletonValue} />
          <View style={styles.skeletonValue} />
          <View style={styles.skeletonValue} />
        </View>
      ))}
    </View>
  );
}

const SKELETON_VALUE_WIDTH = 46;

function makeStyles(theme: MarketListTheme) {
  return StyleSheet.create({
    container: {
      flex: 1,
    },
    listWrap: {
      flex: 1,
    },
    // The "could not load" dim (#pools-could-not-load), per row now that
    // the column header is a sticky child of the scroll and stays bright.
    dimmed: {
      opacity: 0.55,
    },
    list: {
      flex: 1,
    },
    listContent: {
      paddingTop: 0,
    },
    listContentEmpty: {
      flexGrow: 1,
    },

    // Column header
    columnHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: tokens.spacing.lg,
      paddingVertical: tokens.spacing.sm - 2,
      borderBottomWidth: 1,
      borderBottomColor: theme.border,
      backgroundColor: theme.screen,
    },
    th: {
      fontFamily: 'monospace',
      fontSize: tokens.fontSize.xs,
      fontWeight: '700',
      letterSpacing: 1,
      textTransform: 'uppercase',
      color: theme.textDim,
      lineHeight: 14,
    },
    thWindow: {
      fontFamily: 'monospace',
      fontSize: tokens.fontSize.xs,
      color: theme.textFaint,
      lineHeight: 13,
      marginTop: 1,
    },
    thLead: {
      flex: 1,
      color: theme.textDim,
    },
    columnSlot: {
      alignItems: 'flex-end',
    },
    columnPressed: {
      opacity: 0.72,
    },
    thActive: {
      color: theme.accent,
      textDecorationLine: 'underline',
    },

    // Error strip (#pools-could-not-load): one neutral row, Retry on the right
    errorStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: 48,
      borderBottomWidth: 1,
      borderBottomColor: theme.rowDivider,
      backgroundColor: METEORA_COLORS.surfaceRaised,
      paddingHorizontal: tokens.spacing.lg,
      paddingVertical: tokens.spacing.xs,
    },
    errorStripText: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    errorStripTitle: {
      color: theme.text,
      fontSize: 14,
      lineHeight: 19,
      fontWeight: '700',
    },
    errorStripMessage: {
      color: theme.textDim,
      fontSize: tokens.fontSize.xs + 2,
      lineHeight: 15,
    },
    retryButton: {
      minHeight: 40,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: tokens.radius.md,
      borderWidth: 1,
      borderColor: theme.accent,
      paddingHorizontal: tokens.spacing.lg,
    },
    retryPressed: {
      opacity: 0.72,
    },
    retryText: {
      color: theme.accent,
      fontSize: tokens.fontSize.sm,
      fontWeight: '700',
    },

    // Row (~52px tall ledger row; at phone height that keeps 10+ rows visible)
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 52,
      paddingHorizontal: tokens.spacing.lg,
      paddingVertical: tokens.spacing.sm,
      borderBottomWidth: 1,
      borderBottomColor: theme.rowDivider,
    },
    rowPressed: {
      backgroundColor: theme.rowPressed,
    },
    // #pools-list: the favourite star's slot, first in the row — the mock's
    // .st column (full row height, the star centred, the row's left padding
    // pulled in so the star sits at the ledger's edge).
    favSlot: {
      height: 52,
      width: 32,
      marginLeft: -8,
      marginRight: 2,
      alignItems: 'center',
      justifyContent: 'center',
    },
    favPressed: {
      opacity: 0.5,
    },
    leadSlot: {
      marginRight: tokens.spacing.sm,
    },
    titleColumn: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    titleLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },
    title: {
      fontSize: 15,
      fontWeight: '600',
      color: theme.text,
      flexShrink: 1,
    },
    positionDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: METEORA_COLORS.hint,
    },
    // The "New" word (#pools-list) and, #1092, the "Small" word under All
    // sizes: the same small outlined word, one place for both.
    wordTag: {
      fontFamily: 'monospace',
      fontSize: tokens.fontSize.xs,
      fontWeight: '700',
      color: theme.text,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: tokens.radius.xs,
      paddingHorizontal: 4,
      overflow: 'hidden',
    },
    tiersMark: {
      fontSize: tokens.fontSize.md,
      fontWeight: '400',
      color: theme.textDim,
      marginTop: 2,
    },
    subtitle: {
      fontFamily: 'monospace',
      fontSize: tokens.fontSize.xs + 1,
      color: theme.textFaint,
      lineHeight: 16,
    },
    cell: {
      fontFamily: 'monospace',
      fontSize: tokens.fontSize.sm,
      fontWeight: '700',
      textAlign: 'right',
      color: theme.text,
    },
    cellDim: {
      fontWeight: '600',
      color: theme.textDim,
    },

    // Skeleton: the two-line row grid, nothing jumps when data arrives
    skeletonStack: {
      gap: 1,
    },
    skeletonRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 52,
      paddingHorizontal: tokens.spacing.lg,
      paddingVertical: tokens.spacing.sm,
      borderBottomWidth: 1,
      borderBottomColor: theme.rowDivider,
    },
    // The star slot's stand-in, so rows don't shift when data arrives.
    skeletonStar: {
      width: 16,
      height: 16,
      borderRadius: 3,
      backgroundColor: theme.surfaceLift,
      marginRight: 18,
    },
    skeletonToken: {
      width: 38,
      height: 30,
      borderRadius: 15,
      backgroundColor: theme.surfaceLift,
      marginRight: tokens.spacing.sm,
    },
    skeletonCopy: {
      flex: 1,
      gap: 7,
    },
    skeletonTitle: {
      width: '62%',
      height: 11,
      borderRadius: 4,
      backgroundColor: theme.surfaceLift,
    },
    skeletonMeta: {
      width: '38%',
      height: 9,
      borderRadius: 4,
      backgroundColor: theme.surfaceLift,
    },
    skeletonValue: {
      width: SKELETON_VALUE_WIDTH,
      height: 12,
      marginLeft: 4,
      borderRadius: 4,
      backgroundColor: theme.surfaceLift,
    },

    // Note-row for pools hidden by the floor (#pools-empty-search): card
    // bg, title + dim small on the left, the small outline button on the
    // right — the mock's .note-row + .btn.s (gold outline, 40px).
    hiddenRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: 48,
      paddingVertical: tokens.spacing.xs,
      paddingHorizontal: tokens.spacing.lg,
      borderBottomWidth: 1,
      borderBottomColor: theme.rowDivider,
      backgroundColor: METEORA_COLORS.surfaceRaised,
    },
    hiddenRowText: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    hiddenRowTitle: {
      color: theme.text,
      fontSize: 14,
      lineHeight: 19,
      fontWeight: '700',
    },
    hiddenRowMessage: {
      color: theme.textDim,
      fontSize: tokens.fontSize.xs + 2,
      lineHeight: 15,
    },
    hiddenRowButton: {
      minHeight: 40,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: tokens.radius.md,
      borderWidth: 1,
      borderColor: theme.accent,
      paddingHorizontal: tokens.spacing.lg,
    },
    hiddenRowButtonPressed: {
      opacity: 0.72,
    },
    hiddenRowButtonText: {
      color: theme.accent,
      fontSize: tokens.fontSize.sm,
      fontWeight: '700',
    },

    // State cards (error / empty) — ported from MarketList
    stateCard: {
      flex: 1,
      minHeight: 260,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 28,
    },
    stateIcon: {
      width: 48,
      height: 48,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 24,
      backgroundColor: theme.surface,
      marginBottom: 14,
    },
    stateTitle: {
      color: theme.text,
      fontSize: 18,
      lineHeight: 22,
      fontWeight: '800',
      textAlign: 'center',
    },
    stateText: {
      maxWidth: 280,
      color: theme.textDim,
      fontSize: 13,
      lineHeight: 19,
      textAlign: 'center',
      marginTop: 7,
    },
    stateButton: {
      minHeight: 40,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 20,
      backgroundColor: theme.accent,
      paddingHorizontal: 18,
      marginTop: 16,
    },
    stateButtonText: {
      color: theme.screen,
      fontSize: 12,
      fontWeight: '800',
    },
  });
}

type Styles = ReturnType<typeof makeStyles>;
