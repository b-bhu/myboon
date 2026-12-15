import { MarketCreditGroup } from '@/components/MarketCredit';
import { SampledRange } from './MeteoraContext';
/**
 * Meteora's own pool list — the sliding pool table (#1112): the pool column
 * pinned on the left (the star, the pair icons, the pair name and its marks,
 * the fee/bin-step second line) while eight value columns slide right to
 * left under a pinned header row. Deliberately NOT the shared `MarketList`:
 * that shell is capped at three cells for every app and stays untouched for
 * Polymarket, Phoenix and Pacifica, while Meteora's ledger is a table of its
 * own. Metrics come from the mock's sliding frames
 * (docs/design/meteora.mock.html, #pools-list-sliding): a 164 dp pinned
 * column, 78 dp value columns, 52 dp rows, a 36 dp header row and the
 * right-edge fade that dies at the last column.
 *
 * How the two panes are built. ONE horizontal ScrollView holds every body
 * row (the real interactive lead, then the eight value cells), so a single
 * `Animated.Value` for its x-offset drives BOTH the body slide and the
 * sticky header's value titles (`translateX: -x`) — the header and the rows
 * slide off the same number and cannot drift. The pinned column is an
 * opaque overlay that mirrors the lead visuals; the real lead underneath
 * slides beneath it. The mirror is pointer-events `none` for taps except
 * the star slot (which must answer taps at its fixed screen position at
 * every offset), so a tap on the pinned name still opens the pool, a drag
 * from the pool column still slides the table, and the drawn star always
 * toggles — never opens the pool. The whole overlay is
 * accessibility-hidden: the row's real button and star (inside the sliding
 * content) stay the single a11y nodes, exactly as in #1089/#1093.
 *
 * #1093: the row's star — a 16px MaterialIcons star, hairline when off and
 * gold when on — toggles only; the row tap still opens the pool. #1094:
 * the scroll is a vertical ScrollView so the screen's "Top fees · 24h"
 * carousel can sit ABOVE the header row and scroll away with the list
 * (stickyHeaderIndices) while the header stays pinned; pagination keeps the
 * 0.4-viewport threshold through onScroll. #1092: the liquidity-floor and
 * state cards are unchanged and span the full width.
 *
 * One intended difference from the mock frames: the windowed headers read
 * the CHOSEN window here (the frames draw 24h); the default window is 24h
 * (#1091). The display-only headers carry their mock sub-labels (Price
 * 'now', Base fee 'fixed', Dyn. fee 'now', APY '24h').
 *
 * Ownership boundary mirrors MarketList: this component NEVER fetches,
 * debounces, paginates or resolves identities. It renders `rows` and calls
 * the callbacks it is given. Loading, the failed load and the empty states
 * are props from the screen. Loading draws skeleton rows in BOTH panes and
 * keeps the horizontal scroller mounted, so the slide survives window
 * changes and reloads; a segment change (hScrollResetKey) starts it over.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import {
  Animated,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
} from 'react-native';

import { TokenPairIcon } from '@/components/TokenIcon';
import { DiscoveryStateCard } from '@/features/discovery/DiscoveryStateCard';
import {
  isMeteoraSortableColumn,
  METEORA_COLUMNS,
  METEORA_TABLE_COLUMN_WIDTH,
  METEORA_TABLE_PINNED_WIDTH,
  METEORA_TABLE_ROW_HEIGHT,
} from '@/features/meteora/meteora.rows';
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
  /** Rendered last (below the table) — the pagination spinner on the screen. */
  footer?: ReactNode;
  onEndReached?: () => void;
  onPressRow: (row: MeteoraPoolRow) => void;
  /**
   * #1124: the ▾ mark's tap — opens the same-pair tiers sheet for the
   * row's pair from the row's pool. Given, the ▾ becomes a real tap
   * target in BOTH panes: the pinned cover mirrors the lead and covers
   * the real row's ▾ pixels, so the mirror needs its own target, exactly
   * like the star slot ("the star, ... and the ▾ same-pair mark are
   * pinned on the left"). Absent, the ▾ stays the #1089 look: a plain
   * mark, no target. A tap elsewhere on the row (and on the pinned name)
   * still opens the pool; a star tap still toggles only.
   */
  onOpenTiers?: (row: MeteoraPoolRow) => void;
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
   * #1112: changes whenever the horizontal slide must start over (the
   * segment id). Window changes and reloads intentionally keep the slide:
   * the table stays mounted through their skeleton rows.
   */
  hScrollResetKey?: string | number;
  /**
   * #1094: the "Top fees · 24h" carousel, first in the scroll content so it
   * sits right after the search row, ABOVE the header row, and scrolls
   * away with the list — the header stays (it is a sticky child of the
   * scroll: without a sticky variant, a FlatList cannot carry the block
   * above its header, so the rows render through a ScrollView). The screen
   * passes the node only when meteora.carousel's rules let it show;
   * `undefined` collapses the block and the space goes to the table.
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

/** The mock's sliding-table metrics (#1112). */
const HEADER_HEIGHT = 36;
const FADE_WIDTH = 28;
/** Header + rows slide off one content width: pin + eight value columns. */
const TABLE_CONTENT_WIDTH =
  METEORA_TABLE_PINNED_WIDTH + METEORA_TABLE_COLUMN_WIDTH * METEORA_COLUMNS.length;

/** Screen-color rgba stops for the right-edge fade (meteora.theme only ships hex). */
function translucentScreen(hex: string, opacity: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${value >> 16}, ${(value >> 8) & 255}, ${value & 255}, ${opacity})`;
}
const FADE_STOPS = [0.3, 0.55, 0.8, 1].map((opacity) =>
  translucentScreen(METEORA_COLORS.screen, opacity),
);

const SKELETON_VALUE_WIDTH = 46;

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
  onOpenTiers,
  favoriteKeys,
  onToggleFavorite,
  displayName,
  hScrollResetKey,
  header,
}: MeteoraPoolListProps) {
  const styles = useMemo(() => makeStyles(METEORA_LIST_THEME), []);

  const visibleRows = loading ? [] : rows;
  // "Could not load": the last good rows stay, dimmed, with a Retry strip.
  const hasErrorStrip = !loading && !!error && visibleRows.length > 0;
  // Loading keeps the table mounted with skeleton rows in both panes — the
  // horizontal slide and its header stay aligned across window changes and
  // reloads. The state cards show only when there is no table to show.
  const showTable = loading || visibleRows.length > 0;

  // The one horizontal slide: its x-offset drives the body scroller AND the
  // sticky header's value titles, so they cannot drift.
  const scrollX = useRef(new Animated.Value(0)).current;
  const hScrollRef = useRef<ScrollView | null>(null);
  const hXRef = useRef(0);
  const tableWidthRef = useRef(0);

  // "A faint fade on the right edge shows while more columns exist and
  // disappears at the end" (#1112): on while x sits short of the max offset.
  const [fadeOn, setFadeOn] = useState(true);
  const fadeOpacity = useRef(new Animated.Value(fadeOn ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(fadeOpacity, {
      toValue: fadeOn ? 1 : 0,
      duration: 150,
      useNativeDriver: true,
    }).start();
  }, [fadeOn, fadeOpacity]);

  const applyFade = useCallback((x: number, viewportWidth: number) => {
    if (viewportWidth <= 0) return;
    const maxOffset = Math.max(0, TABLE_CONTENT_WIDTH - viewportWidth);
    setFadeOn(x < maxOffset - 1);
  }, []);

  const handleHScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      hXRef.current = event.nativeEvent.contentOffset.x;
      // The fade's viewport is the scroller's visible width — the content
      // width here would make maxOffset 0 and kill the fade for the session.
      applyFade(hXRef.current, event.nativeEvent.layoutMeasurement.width);
    },
    [applyFade],
  );

  const onHScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { x: scrollX } } }], {
        useNativeDriver: true,
        listener: handleHScroll,
      }),
    [scrollX, handleHScroll],
  );

  const headerShift = useMemo(() => Animated.multiply(scrollX, -1), [scrollX]);

  // Width changes only affect the fade view (the slide offset rides in the
  // scroller); height changes (paginated rows) must NOT reset the slide.
  const handleTableLayout = useCallback(
    (event: LayoutChangeEvent) => {
      tableWidthRef.current = event.nativeEvent.layout.width;
      applyFade(hXRef.current, tableWidthRef.current);
    },
    [applyFade],
  );

  // A fresh (re)mount — including after the empty state cards — starts from
  // the first columns and realigns the header translations with it.
  const attachHScroll = useCallback(
    (node: ScrollView | null) => {
      hScrollRef.current = node;
      if (!node) return;
      hXRef.current = 0;
      scrollX.setValue(0);
      applyFade(0, tableWidthRef.current);
    },
    [scrollX, applyFade],
  );

  // A segment change starts the slide over; nothing else does.
  const prevResetKeyRef = useRef(hScrollResetKey);
  useEffect(() => {
    if (prevResetKeyRef.current === hScrollResetKey) return;
    prevResetKeyRef.current = hScrollResetKey;
    hXRef.current = 0;
    scrollX.setValue(0);
    hScrollRef.current?.scrollTo({ x: 0, y: 0, animated: false });
    applyFade(0, tableWidthRef.current);
  }, [hScrollResetKey, scrollX, applyFade]);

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

  // #1094: the carousel rides the scroll as `header`; the table's header row
  // is a sticky child (child 1 with a carousel above it, 0 without). The
  // error strip and the empty states render after the header and stay in
  // place — the strip slides away under the pinned header row.
  const stickyHeaderIndices = useMemo(() => [header ? 1 : 0], [header]);

  const listStateComponent = showTable ? undefined : error ? (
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
            !showTable && styles.listContentEmpty,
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

          {/* Sticky table header (#1112, the mock's .shead): the POOL cell
              stays left while the value titles slide off the body's x. */}
          {/* ScrollView's sticky wrapper takes the sticky child's own style
              for itself and re-styles the child as `flex: 1`, so a row
              layout on the sticky child itself is lost (the POOL cell and
              the titles stacked in a column). The sticky child is therefore
              a plain wrapper, and the row lives one level down. */}
          <View collapsable={false}>
          <View style={styles.tableHeader}>
            <View style={styles.tableHeadPin}>
              <Text style={styles.th} numberOfLines={1}>
                Pool
              </Text>
            </View>
            <View style={styles.tableHeadSlide}>
              <Animated.View style={[styles.tableHeadSlideRow, { transform: [{ translateX: headerShift }] }]}>
                {METEORA_COLUMNS.map((column) =>
                  isMeteoraSortableColumn(column) ? (
                    <Pressable
                      key={column.key}
                      onPress={() => onSortChange(column.key)}
                      accessibilityRole="button"
                      accessibilityLabel={`Sort pools by ${column.label}${column.windowed ? ` (${window})` : ''}`}
                      accessibilityState={{ selected: column.key === activeSort }}
                      style={({ pressed }) => [styles.tableHeadCell, pressed && styles.columnPressed]}
                    >
                      <Text
                        style={[styles.th, column.key === activeSort && styles.thActive]}
                        numberOfLines={1}
                      >
                        {column.label}
                      </Text>
                      <Text style={styles.thWindow} numberOfLines={1}>
                        {column.windowed ? window : column.sub ?? 'now'}
                      </Text>
                    </Pressable>
                  ) : (
                    <View key={column.key} style={styles.tableHeadCell}>
                      <Text style={styles.th} numberOfLines={1}>
                        {column.label}
                      </Text>
                      <Text style={styles.thWindow} numberOfLines={1}>
                        {column.windowed ? window : column.sub ?? 'now'}
                      </Text>
                    </View>
                  ),
                )}
              </Animated.View>
            </View>
            <Animated.View style={[styles.edgeFade, { opacity: fadeOpacity }]} pointerEvents="none">
              {FADE_STOPS.map((stop, index) => (
                <View key={index} style={[styles.edgeFadeStop, { backgroundColor: stop }]} />
              ))}
            </Animated.View>
          </View>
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

          {showTable ? (
            <MarketCreditGroup style={{ color: METEORA_COLORS.textDim, fontSize: 12 }} detail="24h changes">
            <View style={styles.tableBody} onLayout={handleTableLayout}>
              {/* ONE horizontal scroller for every body row — the header
                  titles above slide off its x and cannot drift from it. */}
              <Animated.ScrollView
                ref={attachHScroll}
                horizontal
                showsHorizontalScrollIndicator={false}
                scrollEventThrottle={16}
                onScroll={onHScroll}
              >
                <View style={styles.tableContent}>
                  {loading
                    ? SKELETON_ROWS.map((item) => <SkeletonBodyRow key={item} styles={styles} />)
                    : visibleRows.map((row) => (
                        <PoolBodyRow
                          key={row.key}
                          row={row}
                          styles={styles}
                          onPress={onPressRow}
                          iconReloadKey={iconReloadKey}
                          favorite={favoriteKeys?.has(row.key) ?? false}
                          onToggleFavorite={onToggleFavorite}
                          onOpenTiers={onOpenTiers}
                          dimmed={hasErrorStrip}
                        />
                      ))}
                </View>
              </Animated.ScrollView>

              {/* The pinned pool column (#1112, the mock's .pin): an opaque
                  cover the sliding values pass beneath. It mirrors the lead
                  visuals (taps fall through to the real row beneath via
                  box-none) and owns only the star slot, which must answer at
                  its fixed position at every slid offset. */}
              <View
                style={styles.pinColumn}
                pointerEvents="box-none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                {loading
                  ? SKELETON_ROWS.map((item) => <SkeletonPinRow key={item} styles={styles} />)
                  : visibleRows.map((row) => (
                      <PoolPinRow
                        key={row.key}
                        row={row}
                        styles={styles}
                        favorite={favoriteKeys?.has(row.key) ?? false}
                        onToggleFavorite={onToggleFavorite}
                        onOpenPool={onPressRow}
                        onOpenTiers={onOpenTiers}
                      />
                    ))}
              </View>

              {/* The right-edge fade spans the sliding rows. */}
              <Animated.View style={[styles.edgeFade, styles.edgeFadeInBody, { opacity: fadeOpacity }]} pointerEvents="none">
                {FADE_STOPS.map((stop, index) => (
                  <View key={index} style={[styles.edgeFadeStop, { backgroundColor: stop }]} />
                ))}
              </Animated.View>
            </View>
            </MarketCreditGroup>
          ) : null}

          {footer as React.ReactElement | undefined}

          {listStateComponent}
        </ScrollView>
      </View>
    </View>
  );
}

/**
 * The body row inside the sliding content: the real interactive lead (the
 * row's only a11y node, hidden under the pinned cover) followed by the eight
 * value cells. One Pressable per row: the values open the pool like the
 * pinned name does.
 */
const PoolBodyRow = memo(function PoolBodyRow({
  row,
  styles,
  onPress,
  iconReloadKey,
  favorite,
  onToggleFavorite,
  onOpenTiers,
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
  /** #1124: the ▾ tap — opens the pair's tiers sheet (undefined: no target). */
  onOpenTiers?: (row: MeteoraPoolRow) => void;
  /**
   * "Could not load" with last-good rows (#pools-could-not-load): the row
   * is dimmed individually — the header row and the strip stay bright.
   */
  dimmed?: boolean;
}) {
  return (
    <Pressable
      onPress={() => onPress(row)}
      accessibilityRole="button"
      accessibilityLabel={row.a11yLabel}
      style={({ pressed }) => [styles.bodyRow, pressed && styles.rowPressed, dimmed && styles.dimmed]}
    >
      {/* The lead area is exactly the pinned column's 164 dp — the value
          cells start where the pinned cover ends, at every slid offset. */}
      <View style={styles.leadArea}>
        {onToggleFavorite ? (
          // #pools-list-sliding: the favourite star leads every row. It lives
          // under the pinned cover, so the cover's own star slot answers the
          // visible taps; this one stays the row's accessible star.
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

        <PoolLeadCopy row={row} styles={styles} iconReloadKey={iconReloadKey} onOpenTiers={onOpenTiers} />
      </View>

      {row.cells.map((cell, index) => index === 4 && row.pair ? (
        <View key={index}>
          <Text style={styles.cell} numberOfLines={1}>{cell.text}</Text>
          <SampledRange key={row.key} pair={row.pair} compact />
        </View>
      ) : (
        <Text
          key={index}
          style={[styles.cell, cell.tone === 'dim' && styles.cellDim]}
          numberOfLines={1}
        >
          {cell.text}
        </Text>
      ))}
    </Pressable>
  );
});

/**
 * The lead copy both panes draw — one composition, so the mirror never
 * drifts. #1124: when `onOpenTiers` is given and the row carries the ▾
 * mark, the mark becomes a real tap target that opens the pair's tiers
 * sheet; the target inside the pinned cover's mirror (below) answers the
 * visible taps, this one inside the sliding row stays the accessible node.
 */
function PoolLeadCopy({
  row,
  styles,
  iconReloadKey,
  onOpenTiers,
}: {
  row: MeteoraPoolRow;
  styles: Styles;
  iconReloadKey?: string | number;
  onOpenTiers?: (row: MeteoraPoolRow) => void;
}) {
  return (
    <>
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
          {/* The pair reads "ANT/USDC" in the pinned column (the a11y label
              and every other screen keep "ANT / USDC"). */}
          <Text style={styles.title} numberOfLines={1}>
            {row.title.replace(' / ', '/')}
          </Text>
          {row.hasPosition ? <View style={styles.positionDot} /> : null}
          {row.isNew ? <Text style={styles.wordTag}>New</Text> : null}
          {row.isSmall ? <Text style={styles.wordTag}>Small</Text> : null}
          <View style={styles.lineSpacer} />
          {/* Cell A (mock: Pools > cell A): the tiers tag sits at the right
              end of the NAME line, only on a pair with other fee tiers —
              layers glyph and how many tiers; it opens the tiers sheet. */}
          {row.hasOtherTiers ? (
            onOpenTiers ? (
              <Pressable
                onPress={() => onOpenTiers(row)}
                accessibilityRole="button"
                accessibilityLabel={`${row.tierCount} fee tiers of this pair`}
                hitSlop={8}
                style={({ pressed }) => [styles.tiersTag, pressed && styles.tiersMarkPressed]}
              >
                <MaterialIcons name="layers" size={11} color={METEORA_COLORS.textDim} />
                <Text style={styles.tiersTagCount}>{row.tierCount}</Text>
              </Pressable>
            ) : (
              <View style={styles.tiersTag} accessibilityLabel={`${row.tierCount} fee tiers of this pair`}>
                <MaterialIcons name="layers" size={11} color={METEORA_COLORS.textDim} />
                <Text style={styles.tiersTagCount}>{row.tierCount}</Text>
              </View>
            )
          ) : null}
        </View>
        {/* Line 2: always the fee tier and the bin step (the same on every
            row), then the Farm word when the pool has one. */}
        <View style={styles.markLine}>
          <Text style={styles.feeBinText} numberOfLines={1}>
            {row.feeText} · {row.binText}
          </Text>
          {row.hasFarm ? <Text style={styles.farmWord}>Farm</Text> : null}
        </View>
      </View>
    </>
  );
}

/**
 * The pinned cover's mirror of one row: the same lead composition, static,
 * plus the star slot that answers taps at the fixed screen position (the
 * real star slides away underneath once the table is slid). The cover is
 * a11y-hidden as a whole; the row's real star above stays the single node.
 *
 * #1124: when the row carries the ▾ mark (and the screen owns the tiers
 * sheet), the mirror's own copy becomes the visible tap target — the
 * opaque cover would otherwise swallow the real row's ▾. Its ▾ opens the
 * pair's tiers sheet; a tap on the name/space around it opens the pool,
 * exactly what the pre-#1124 fall-through did (the cover stayed silent
 * and let the row beneath answer). With no ▾ the copy keeps pointing
 * nowhere, so every pinned tap still falls through to the row.
 */
const PoolPinRow = memo(function PoolPinRow({
  row,
  styles,
  favorite,
  onToggleFavorite,
  onOpenPool,
  onOpenTiers,
}: {
  row: MeteoraPoolRow;
  styles: Styles;
  favorite?: boolean;
  onToggleFavorite?: (poolAddress: string) => void;
  /** #1124: what the pinned name/space tap does — the row's own open. */
  onOpenPool: (row: MeteoraPoolRow) => void;
  /** #1124: the ▾ tap — opens the pair's tiers sheet (undefined: no target). */
  onOpenTiers?: (row: MeteoraPoolRow) => void;
}) {
  const tiersInteractive = !!onOpenTiers && row.hasOtherTiers;
  return (
    <View style={styles.pinRow} pointerEvents="box-none">
      {onToggleFavorite ? (
        <Pressable
          onPress={() => onToggleFavorite(row.key)}
          accessibilityLabel={favorite ? `Remove ${row.title} from favourites` : `Add ${row.title} to favourites`}
          hitSlop={6}
          style={styles.favSlot}
        >
          <MaterialIcons
            name={favorite ? 'star' : 'star-border'}
            size={16}
            color={favorite ? METEORA_COLORS.accent : METEORA_COLORS.textFaint}
          />
        </Pressable>
      ) : (
        <View style={styles.favSlotSlot} />
      )}
      {tiersInteractive ? (
        <Pressable
          onPress={() => onOpenPool(row)}
          style={({ pressed }) => [styles.pinRowCopy, pressed && styles.pinCopyPressed]}
        >
          <PoolLeadCopy row={row} styles={styles} onOpenTiers={onOpenTiers} />
        </Pressable>
      ) : (
        <View style={styles.pinRowCopy} pointerEvents="none">
          <PoolLeadCopy row={row} styles={styles} />
        </View>
      )}
    </View>
  );
});

/**
 * Loading skeleton, sliding pane: a value-bar row — the lead side is drawn
 * by the cover's skeleton (skeletonPinRow), so the scroller only needs the
 * spacer and the eight bar cells.
 */
function SkeletonBodyRow({ styles }: { styles: Styles }) {
  return (
    <View style={styles.skeletonBodyRow}>
      <View style={styles.leadArea} />
      {METEORA_COLUMNS.map((column) => (
        <View key={column.key} style={styles.skeletonCell}>
          <View style={styles.skeletonValue} />
        </View>
      ))}
    </View>
  );
}

/** Loading skeleton, pinned cover: the star, pair and copy stand-ins. */
function SkeletonPinRow({ styles }: { styles: Styles }) {
  return (
    <View style={styles.pinRow} pointerEvents="none">
      <View style={styles.favSlot}>
        <View style={styles.skeletonStar} />
      </View>
      <View style={styles.pinRowCopy}>
        <View style={styles.skeletonToken} />
        <View style={styles.titleColumn}>
          <View style={styles.skeletonTitle} />
          <View style={styles.skeletonMeta} />
        </View>
      </View>
    </View>
  );
}

function makeStyles(theme: MarketListTheme) {
  return StyleSheet.create({
    container: {
      flex: 1,
    },
    listWrap: {
      flex: 1,
    },
    // The "could not load" dim (#pools-could-not-load), per row now that
    // the header row is a sticky child of the scroll and stays bright.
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

    // Sticky table header (#1112 .shead): POOL pinned left, value titles
    // sliding with their columns, the fade over the right edge.
    tableHeader: {
      flexDirection: 'row',
      alignItems: 'stretch',
      height: HEADER_HEIGHT,
      borderBottomWidth: 1,
      borderBottomColor: theme.rowDivider,
      backgroundColor: theme.screen,
    },
    tableHeadPin: {
      width: METEORA_TABLE_PINNED_WIDTH,
      justifyContent: 'center',
      paddingLeft: tokens.spacing.md,
      borderRightWidth: 1,
      borderRightColor: theme.rowDivider,
      backgroundColor: theme.screen,
    },
    tableHeadSlide: {
      flex: 1,
      overflow: 'hidden',
    },
    tableHeadSlideRow: {
      flexDirection: 'row',
    },
    tableHeadCell: {
      width: METEORA_TABLE_COLUMN_WIDTH,
      justifyContent: 'center',
      alignItems: 'flex-end',
      paddingRight: 6,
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

    // The table body (#1112): one horizontal scroller, the pinned cover over
    // its lead, the fade over the right edge.
    tableBody: {
      position: 'relative',
    },
    tableContent: {
      width: TABLE_CONTENT_WIDTH,
    },
    // A body row: exactly 52 dp tall so the cover's mirror rows never drift.
    bodyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      height: METEORA_TABLE_ROW_HEIGHT,
      borderBottomWidth: 1,
      borderBottomColor: theme.rowDivider,
    },
    rowPressed: {
      backgroundColor: theme.rowPressed,
    },
    // The sliding copy's lead zone: exactly the pinned column's 164 dp, so
    // the value cells start where the pinned cover's right border sits.
    leadArea: {
      width: METEORA_TABLE_PINNED_WIDTH,
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: tokens.spacing.md,
      overflow: 'hidden',
    },
    // The pinned pool column: opaque, above the sliding values, its right
    // border the pin/value divider the mock draws on .pin.
    pinColumn: {
      position: 'absolute',
      left: 0,
      top: 0,
      bottom: 0,
      width: METEORA_TABLE_PINNED_WIDTH,
      backgroundColor: theme.screen,
      borderRightWidth: 1,
      borderRightColor: theme.rowDivider,
      zIndex: 1,
    },
    // One mirrored row: the star slot (interactive) then the lead copy
    // (static), matching the sliding lead's composition exactly.
    pinRow: {
      flexDirection: 'row',
      alignItems: 'center',
      height: METEORA_TABLE_ROW_HEIGHT,
      paddingLeft: tokens.spacing.md,
      borderBottomWidth: 1,
      borderBottomColor: theme.rowDivider,
    },
    pinRowCopy: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      overflow: 'hidden',
    },
    edgeFade: {
      position: 'absolute',
      right: 0,
      top: 0,
      bottom: 0,
      width: FADE_WIDTH,
      flexDirection: 'row',
      zIndex: 2,
    },
    edgeFadeStop: {
      flex: 1,
    },
    edgeFadeInBody: {
      zIndex: 2,
    },
    // #pools-list-sliding: the favourite star's slot — the mock's .st column
    // (full row height, the star centred, pulled in from the cover's edge).
    favSlot: {
      height: METEORA_TABLE_ROW_HEIGHT,
      width: 30,
      marginLeft: -8,
      marginRight: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // Cover stand-in when there is no star to own (no onToggleFavorite).
    favSlotSlot: {
      height: METEORA_TABLE_ROW_HEIGHT,
      width: 30,
      marginLeft: -8,
      marginRight: 0,
    },
    favPressed: {
      opacity: 0.5,
    },
    leadSlot: {
      marginRight: 6,
    },
    titleColumn: {
      flex: 1,
      minWidth: 0,
      gap: 1,
      paddingRight: 2,
    },
    titleLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },
    title: {
      fontSize: 14,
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
    // Line 2 under the name: fee tier · bin step, then the Farm word.
    markLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 18,
    },
    lineSpacer: {
      flex: 1,
    },
    feeBinText: {
      fontFamily: 'monospace',
      fontSize: tokens.fontSize.xs,
      color: theme.textFaint,
      flexShrink: 1,
    },
    // Cell A's tiers tag: a small outlined tag at the right end of the name
    // line — layers glyph and the tier count.
    tiersTag: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: tokens.radius.xs,
      paddingHorizontal: 4,
      height: 17,
    },
    tiersTagCount: {
      fontFamily: 'monospace',
      fontSize: tokens.fontSize.xs,
      fontWeight: '600',
      color: theme.textDim,
    },
    farmWord: {
      fontFamily: 'monospace',
      fontSize: tokens.fontSize.xs,
      color: theme.textFaint,
    },
    // #1134: #1124's tap-target slot carried its own `marginTop: 2` on top
    // of the mark's, doubling the push — the ▾ sat 2 dp lower than the
    // pre-#1124 mark. The slot is gone; the mark keeps its own alignment.
    // The tiers-tap pressed state stays (the second is the pinned copy's).
    tiersMarkPressed: {
      opacity: 0.5,
    },
    pinCopyPressed: {
      backgroundColor: theme.rowPressed,
    },
    subtitle: {
      fontFamily: 'monospace',
      fontSize: tokens.fontSize.xs + 1,
      color: theme.textFaint,
      lineHeight: 16,
    },
    // Value cells: 78 dp wide, right-aligned mono numbers, 10 in from the
    // column edge like the mock's .v.
    cell: {
      width: METEORA_TABLE_COLUMN_WIDTH,
      fontFamily: 'monospace',
      fontSize: tokens.fontSize.sm,
      fontWeight: '700',
      textAlign: 'right',
      color: theme.text,
      paddingRight: 6,
    },
    cellDim: {
      fontWeight: '600',
      color: theme.textDim,
    },

    // Skeleton: rows in BOTH panes (the cover's lead stand-ins and the
    // sliding bars), nothing jumps when data arrives.
    skeletonBodyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      height: METEORA_TABLE_ROW_HEIGHT,
      borderBottomWidth: 1,
      borderBottomColor: theme.rowDivider,
    },
    skeletonCell: {
      width: METEORA_TABLE_COLUMN_WIDTH,
      flexDirection: 'row',
      justifyContent: 'flex-end',
      alignItems: 'center',
      paddingRight: 6,
    },
    // The star slot's stand-in, so rows don't shift when data arrives.
    skeletonStar: {
      width: 16,
      height: 16,
      borderRadius: 3,
      backgroundColor: theme.surfaceLift,
    },
    skeletonToken: {
      width: 38,
      height: 30,
      borderRadius: 15,
      backgroundColor: theme.surfaceLift,
      marginRight: tokens.spacing.sm,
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
