import type { MeteoraPoolSummary, MeteoraWindow } from '@myboon/shared/meteora';
import { METEORA_MAX_PAGE_SIZE } from '@myboon/shared/meteora';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DiscoveryStateCard } from '@/features/discovery/DiscoveryStateCard';
import { MeteoraPoolsHeader } from '@/features/meteora/components/MeteoraPoolsHeader';
import { MeteoraPoolList } from '@/features/meteora/components/MeteoraPoolList';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import {
  meteoraSegmentSort,
  METEORA_DEFAULT_SEGMENT,
  METEORA_FAVORITES_EMPTY_MESSAGE,
  METEORA_FAVORITES_EMPTY_TITLE,
  type MeteoraSegmentId,
} from '@/features/meteora/meteora.segments';
import {
  meteoraFilterCount,
  meteoraFilterQueryOptions,
  meteoraDefaultFilters,
  meteoraIsSmallPool,
  meteoraPoolsFeeTiers,
  type MeteoraFilters,
} from '@/features/meteora/meteora.filters';
import { MeteoraFilterSheet } from '@/features/meteora/components/MeteoraFilterSheet';
import {
  meteoraToRow,
  type MeteoraPoolRow,
  type MeteoraPoolSortKey,
} from '@/features/meteora/meteora.rows';
import { hasOtherFeeTiers, poolTierGroups } from '@/features/meteora/meteora.pool-tiers';
import { meteoraClient } from '@/features/meteora/meteora.client';
import {
  meteoraWindowSort,
  METEORA_DEFAULT_WINDOW,
} from '@/features/meteora/meteora.window';
import { resolveTokenIdentities, useTokenIdentities } from '@/lib/token-identity';
import { mintRef } from '@/lib/token-identity.core';
import { useMeteoraPositionCount } from '@/features/meteora/useMeteoraPositionCount';
import { useWallet } from '@/hooks/useWallet';

const METEORA = METEORA_COLORS;

const PAGE_SIZE = 30;
const SEARCH_DELAY_MS = 300;

export function MeteoraPoolsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const requestId = useRef(0);
  const firstPagePendingRef = useRef(false);
  const loadMoreRequestRef = useRef<number | null>(null);

  const [pools, setPools] = useState<MeteoraPoolSummary[]>([]);
  const [iconReloadKey, setIconReloadKey] = useState(0);
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  // Tapping a column title sorts the list by that number, highest first.
  // The segments (#1090) seed the sort: Earning is the default and sorts by
  // fee/TVL; a column tap overrides it inside the segment.
  const [activeSort, setActiveSort] = useState<MeteoraPoolSortKey>('feeTvl');
  // #1090: Earning / Top fees sort the list; Favorites is the starred pools
  // (#1093) — before that issue it shows its empty state and loads nothing.
  const [segment, setSegment] = useState<MeteoraSegmentId>(METEORA_DEFAULT_SEGMENT);
  // #1091: the reading window behind the three windowed numbers, the column
  // headers and the sort keys. Default 24h (decided 8 Dec 2026); remembered
  // in memory while the app stays open and never stored.
  const [poolWindow, setPoolWindow] = useState<MeteoraWindow>(METEORA_DEFAULT_WINDOW);
  // #1092: the applied filters — the $100k liquidity floor, every fee tier,
  // every pool at the default. Remembered in memory while the app stays open
  // (a plain useState seed, the same contract as the window) and reset on a
  // cold start; the default floor applies to every segment.
  const [filters, setFilters] = useState<MeteoraFilters>(meteoraDefaultFilters);
  // The filter sheet (#1092): open state, the draft the sheet reports for
  // the matching-pools count, and that count (null → "Show pools").
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [sheetDraft, setSheetDraft] = useState<MeteoraFilters>(meteoraDefaultFilters);
  const [sheetCount, setSheetCount] = useState<number | null>(null);
  // Pools a searched list leaves hidden by the floor (#pools-empty-search):
  // set from the API's count, cleared as soon as the state leaves the
  // empty-search-with-a-floor case.
  const [hiddenByFloorCount, setHiddenByFloorCount] = useState<number | null>(null);
  // Pool addresses the connected wallet has an open position in (the hint dot).
  const [positionPools, setPositionPools] = useState<Set<string>>(() => new Set());

  // The sort is always the active column's server key for the chosen window
  // (meteora.window.ts); TVL sorts window-independently.
  const sortBy = meteoraWindowSort(poolWindow, activeSort);
  // #1090: on Favorites the list is the user's starred pools (#1093); until
  // that issue the segment shows its empty state and asks the client for
  // nothing.
  const favoriteMode = segment === 'favorites';

  useEffect(() => {
    const timeout = setTimeout(() => setSearchQuery(searchText.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timeout);
  }, [searchText]);

  const loadFirstPage = useCallback(async ({
    showLoading = true,
    clearCache = false,
  }: {
    showLoading?: boolean;
    clearCache?: boolean;
  } = {}) => {
    const nextRequestId = requestId.current + 1;
    requestId.current = nextRequestId;
    firstPagePendingRef.current = true;
    loadMoreRequestRef.current = null;
    setLoadingMore(false);
    if (showLoading) setLoading(true);
    setErrorMessage(null);

    // Favorites before #1093: no starred pools to load, show its empty state.
    if (favoriteMode) {
      firstPagePendingRef.current = false;
      setLoading(false);
      setPools([]);
      setPage(1);
      setHasNext(false);
      return;
    }

    if (clearCache) meteoraClient.clearCache();
    try {
      const poolResult = await meteoraClient.listPools({
        page: 1,
        pageSize: PAGE_SIZE,
        query: searchQuery || undefined,
        sortBy,
        window: poolWindow,
        // #1092: the liquidity floor, fee tiers and farm-only ride on the
        // request; at the default the floor alone is on (tvl>=100000).
        ...meteoraFilterQueryOptions(filters),
      });

      if (requestId.current !== nextRequestId) return;
      void resolveTokenIdentities(poolTokenRefs(poolResult.data.items), { force: clearCache });
      setPools(poolResult.data.items);
      setIconReloadKey((key) => key + 1);
      setPage(1);
      setHasNext(poolResult.data.hasNext);
    } catch (error) {
      if (requestId.current !== nextRequestId) return;
      setErrorMessage(error instanceof Error ? error.message : 'Meteora pools are unavailable');
    } finally {
      if (requestId.current === nextRequestId) {
        firstPagePendingRef.current = false;
        setLoading(false);
      }
    }
  }, [filters, favoriteMode, poolWindow, searchQuery, sortBy]);

  useFocusEffect(useCallback(() => {
    void loadFirstPage({ showLoading: false });
    return () => {
      requestId.current += 1;
      firstPagePendingRef.current = false;
      loadMoreRequestRef.current = null;
    };
  }, [loadFirstPage]));

  const identityRefs = useMemo(() => {
    return poolTokenRefs(pools);
  }, [pools]);
  const identities = useTokenIdentities(identityRefs);

  const tierGroups = useMemo(() => poolTierGroups(pools), [pools]);

  // #1092: the fee tiers the sheet offers — the tiers present among the
  // loaded pools, plus any applied tier so a chosen chip can be unticked
  // even when a search no longer carries its pools.
  const sheetTiers = useMemo(() => {
    const union = new Set([...meteoraPoolsFeeTiers(pools), ...filters.feeTiers]);
    return [...union].sort((a, b) => Number(a) - Number(b));
  }, [pools, filters.feeTiers]);

  // The wallet's open pools, for the orange hint dot. An unreadable
  // positions call shows no dots and raises no error — the list is the
  // pool directory, not a position report.
  const wallet = useWallet();
  const walletAddress = wallet.connected ? wallet.address : null;

  // The header badge's count (#1090): the wallet's open Meteora positions,
  // read from the wallet's existing Meteora positions summary (#867) — no
  // new API. A null or unreadable count shows no badge on the icon.
  const positionCount = useMeteoraPositionCount(walletAddress);

  useEffect(() => {
    if (!walletAddress) {
      setPositionPools(new Set());
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const result = await meteoraClient.getOpenPortfolio(walletAddress, {
          pageSize: METEORA_MAX_PAGE_SIZE.portfolio,
        });
        if (cancelled) return;
        setPositionPools(new Set(
          result.data.pools
            .map((pool) => pool.poolAddress)
            .filter((address): address is string => address.length > 0),
        ));
      } catch {
        if (!cancelled) setPositionPools(new Set());
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [walletAddress]);

  const rows: MeteoraPoolRow[] = useMemo(
    () => pools.map((pool) => meteoraToRow(pool, identities, {
      hasOtherTiers: hasOtherFeeTiers(pool, tierGroups),
      hasPosition: positionPools.has(pool.address),
      // The "Small" word only under "All sizes" (#1092): with a floor on,
      // small pools are not in the list to label.
      isSmallPool: filters.minTvlUsd === null && meteoraIsSmallPool(pool),
    }, poolWindow)),
    [poolWindow, pools, identities, tierGroups, positionPools, filters.minTvlUsd],
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadFirstPage({ showLoading: false, clearCache: true });
    setRefreshing(false);
  }, [loadFirstPage]);

  const loadMore = useCallback(async () => {
    if (!hasNext || favoriteMode || loading || loadingMore || errorMessage
      || firstPagePendingRef.current || loadMoreRequestRef.current !== null) return;
    const id = requestId.current;
    loadMoreRequestRef.current = id;
    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      const result = await meteoraClient.listPools({
        page: nextPage,
        pageSize: PAGE_SIZE,
        query: searchQuery || undefined,
        sortBy,
        window: poolWindow,
        ...meteoraFilterQueryOptions(filters),
      });
      if (requestId.current !== id) return;
      void resolveTokenIdentities(poolTokenRefs(result.data.items));
      setPools((current) => mergePools(current, result.data.items));
      setPage(nextPage);
      setHasNext(result.data.hasNext);
    } catch {
      if (requestId.current === id) setHasNext(false);
    } finally {
      if (loadMoreRequestRef.current === id) {
        loadMoreRequestRef.current = null;
        setLoadingMore(false);
      }
    }
  }, [
    errorMessage,
    hasNext,
    loading,
    loadingMore,
    page,
    poolWindow,
    searchQuery,
    sortBy,
    favoriteMode,
    filters,
  ]);

  const onPressRow = useCallback((row: MeteoraPoolRow) => {
    router.push({
      pathname: '/markets/meteora/[poolAddress]',
      params: { poolAddress: row.key },
    });
  }, [router]);

  // Column titles are the only in-list sorter; the SortSheet is gone (#1089).
  const onPressColumn = useCallback((key: MeteoraPoolSortKey) => {
    setActiveSort(key);
  }, []);

  // A segment seeds the sort it runs (#1090); a column tap can override it
  // inside the segment, and re-selecting the segment restores it. Favorites
  // has no sort of its own until #1093.
  const onPressSegment = useCallback((id: MeteoraSegmentId) => {
    const changed = id !== segment;
    setSegment(id);
    if (changed) {
      const sort = meteoraSegmentSort(id);
      if (sort) setActiveSort(sort);
    }
  }, [segment]);

  // #1091: choosing a window from the dropdown changes the three windowed
  // numbers on every row, the column headers and the sort keys. With a
  // windowed column sorted, `sortBy` changes and the focus effect reloads
  // the list on the window's server key; TVL is window-independent, so the
  // rows remap to the new window's numbers in place.
  const onWindowChoose = useCallback((next: MeteoraWindow) => {
    setPoolWindow(next);
  }, []);

  // The profile icon opens the Wallet's Meteora view the same way the app's
  // `openApp=meteora` flow does (#866): Home picks the param up and the
  // Wallet selects the app view. The old /markets/meteora/profile route is
  // not part of this flow any more (retired with the Wallet view rebuild).
  const openWalletMeteora = useCallback(() => {
    router.navigate({ pathname: '/', params: { openApp: 'meteora' } });
  }, [router]);

  // #1092: the filter sheet — the badge count from the applied state, the
  // draft reported for the matching count, and the apply commit. Every
  // apply (including a Reset from inside the sheet) is a plain state set;
  // the focus effect reloads the list on the new request options per
  // segment.
  const filterBadgeCount = meteoraFilterCount(filters);

  const onFilterDraftChange = useCallback((draft: MeteoraFilters) => {
    setSheetDraft(draft);
  }, []);

  const onFiltersApply = useCallback((next: MeteoraFilters) => {
    // Reset also lands here and keeps the sheet open; the sheet's Show
    // button is the only thing that closes it.
    setFilters(next);
  }, []);

  // "Show all sizes" from the hidden-pools note (#pools-empty-search): the
  // floor turns off and the list reloads with the pools it was hiding.
  const onShowAllSizes = useCallback(() => {
    setFilters((current) => ({ ...current, minTvlUsd: null }));
  }, []);

  // The sheet's "Show N pools": one pageSize=1 request for the draft's
  // filter set (the API's total). A failed count shows "Show pools" and no
  // badge change — the list itself is never blocked by it.
  useEffect(() => {
    if (!filterSheetOpen || favoriteMode) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = await meteoraClient.listPools({
          page: 1,
          pageSize: 1,
          query: searchQuery || undefined,
          sortBy,
          window: poolWindow,
          ...meteoraFilterQueryOptions(sheetDraft),
        });
        if (!cancelled) setSheetCount(result.data.total ?? null);
      } catch {
        if (!cancelled) setSheetCount(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [filterSheetOpen, favoriteMode, poolWindow, searchQuery, sheetDraft, sortBy]);

  const resetDiscovery = useCallback(() => {
    setSearchText('');
  }, []);

  // The empty-search note's count (#1092): when the searched list is empty
  // with a floor on, ask the API how many pools the search still matches
  // without the floor — matches of the same fee-tier and farm filters, so
  // the note is true to its words ("hidden by the liquidity filter").
  const hiddenNoteQuery = !favoriteMode && !loading && errorMessage === null
    && searchQuery.length > 0 && pools.length === 0 && filters.minTvlUsd !== null;
  useEffect(() => {
    if (!hiddenNoteQuery) {
      setHiddenByFloorCount(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const result = await meteoraClient.listPools({
          page: 1,
          pageSize: 1,
          query: searchQuery,
          sortBy,
          window: poolWindow,
          ...meteoraFilterQueryOptions({ ...filters, minTvlUsd: null }),
        });
        if (cancelled) return;
        const total = result.data.total ?? 0;
        setHiddenByFloorCount(total > 0 ? total : null);
      } catch {
        if (!cancelled) setHiddenByFloorCount(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [filters, hiddenNoteQuery, poolWindow, searchQuery, sortBy]);

  const hasQuery = searchQuery.length > 0;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <MeteoraPoolsHeader
        onBack={() => router.back()}
        connected={wallet.connected}
        positionCount={positionCount}
        onOpenProfile={openWalletMeteora}
        segment={segment}
        onSegmentPress={onPressSegment}
        window={poolWindow}
        onWindowChoose={onWindowChoose}
        searchText={searchText}
        onSearchTextChange={setSearchText}
        filterCount={filterBadgeCount}
        onFilterPress={() => setFilterSheetOpen(true)}
      />

      {favoriteMode ? (
        <View style={styles.favoritesState}>
          <DiscoveryStateCard
            containerStyle={styles.favoritesCard}
            icon={{ name: 'star-outline', size: 23, color: METEORA_COLORS.textDim, wrapStyle: styles.favoritesIcon }}
            title={METEORA_FAVORITES_EMPTY_TITLE}
            titleStyle={styles.favoritesTitle}
            message={METEORA_FAVORITES_EMPTY_MESSAGE}
            messageStyle={styles.favoritesMessage}
          />
        </View>
      ) : (
        <MeteoraPoolList
          rows={rows}
          activeSort={activeSort}
          onSortChange={onPressColumn}
          window={poolWindow}
          iconReloadKey={iconReloadKey}
          loading={loading}
          refreshing={refreshing}
          onRefresh={onRefresh}
          error={errorMessage ? { message: errorMessage, onRetry: () => void loadFirstPage() } : undefined}
          empty={!errorMessage ? {
            searching: hasQuery,
            onReset: resetDiscovery,
            searchQuery,
            hiddenByFloor:
              hiddenByFloorCount !== null && filters.minTvlUsd !== null && hasQuery && pools.length === 0
                ? { count: hiddenByFloorCount, onShowAllSizes: onShowAllSizes }
                : undefined,
          } : undefined}
          footer={loadingMore ? (
            <View style={styles.loadingMore}>
              <ActivityIndicator size="small" color={METEORA.primary} />
            </View>
          ) : undefined}
          onEndReached={() => void loadMore()}
          onPressRow={onPressRow}
          displayName="Meteora"
        />
      )}

      <MeteoraFilterSheet
        visible={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        filters={filters}
        tiers={sheetTiers}
        matchingCount={sheetCount}
        onDraftChange={onFilterDraftChange}
        onApply={onFiltersApply}
      />
    </View>
  );
}

function poolTokenRefs(pools: readonly MeteoraPoolSummary[]): string[] {
  return Array.from(new Set(pools.flatMap((pool) => [mintRef(pool.tokenX.address), mintRef(pool.tokenY.address)])));
}

function mergePools(
  current: MeteoraPoolSummary[],
  incoming: MeteoraPoolSummary[],
): MeteoraPoolSummary[] {
  const addresses = new Set(current.map((pool) => pool.address));
  return [...current, ...incoming.filter((pool) => !addresses.has(pool.address))];
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: METEORA.screen,
  },
  // Favorites before #1093: the same state-card look the pool list's
  // error/empty states use (DiscoveryStateCard, centered on the screen).
  favoritesState: {
    flex: 1,
  },
  favoritesCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
  },
  favoritesIcon: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    backgroundColor: METEORA.surface,
    marginBottom: 14,
  },
  favoritesTitle: {
    color: METEORA.text,
    fontSize: 18,
    lineHeight: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
  favoritesMessage: {
    maxWidth: 280,
    color: METEORA.textDim,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 7,
  },
  loadingMore: {
    paddingVertical: 22,
  },
});
