import type { MeteoraPoolSummary, MeteoraWindow } from '@myboon/shared/meteora';
import { METEORA_MAX_PAGE_SIZE, MeteoraClientError } from '@myboon/shared/meteora';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable, StyleSheet, Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DiscoveryStateCard } from '@/features/discovery/DiscoveryStateCard';
import { MeteoraPoolsHeader } from '@/features/meteora/components/MeteoraPoolsHeader';
import { MeteoraPoolList } from '@/features/meteora/components/MeteoraPoolList';
import { walletBalanceClient } from '@/features/wallet/wallet.balance-client';
import { readPositiveMints } from './meteora.wallet-balances';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import {
  keepFavoritePools,
  METEORA_FAVORITES_LIMIT,
} from '@/features/meteora/meteora.favorites';
import { useMeteoraFavorites } from '@/features/meteora/useMeteoraFavorites';
import {
  matchesDiscovery, normalizePoolSearch,
  METEORA_DEFAULT_SEGMENT,
  METEORA_FAVORITES_EMPTY_MESSAGE,
  METEORA_FAVORITES_EMPTY_TITLE,
  type MeteoraSegmentId,
} from '@/features/meteora/meteora.segments';
import {
  meteoraFilterCount, METEORA_LIQUIDITY_CHOICES,
  meteoraFilterQueryOptions,
  meteoraDefaultFilters,
  meteoraIsSmallPool,
  meteoraPoolsFeeTiers,
  type MeteoraFilters,
} from '@/features/meteora/meteora.filters';
import { MeteoraFilterSheet } from '@/features/meteora/components/MeteoraFilterSheet';
import { MeteoraTiersSheet } from '@/features/meteora/components/MeteoraTiersSheet';
import {
  meteoraToRow, sortDiscoveryPools,
  type MeteoraPoolRow,
  type MeteoraPoolSortKey,
} from '@/features/meteora/meteora.rows';
import { hasOtherFeeTiers, poolTierGroups, poolTierKey } from '@/features/meteora/meteora.pool-tiers';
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
  const [activeSort, setActiveSort] = useState<MeteoraPoolSortKey>('tvl');
  const [ascending, setAscending] = useState(false);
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

  // #1093: the favourite pools — one device-local store shared with the
  // pool detail header, so a star flips in both places at once.
  const { favorites, hydrated, isFavorite, toggleFavorite, removeFavorite } =
    useMeteoraFavorites();
  // The starred addresses as a set, for the list's row stars.
  const favoriteKeys = useMemo(() => new Set(favorites), [favorites]);
  // Guards the Favorites segment's own loads against superseded ones.
  const favoritesLoadIdRef = useRef(0);
  // The store list at completion time: a favorite-star load that outlives a
  // toggle (unstarred from the detail header mid-flight) must not hand the
  // unstarred pool's row back to the segment.
  const favoritesRef = useRef(favorites);
  favoritesRef.current = favorites;
  // The segment at completion time: a load that outlives a segment switch
  // must not hand its rows to the segment that followed it.
  const segmentRef = useRef(segment);
  segmentRef.current = segment;

  // The sort is always the active column's server key for the chosen window
  // (meteora.window.ts); TVL sorts window-independently.
  const sortBy = meteoraWindowSort(poolWindow, activeSort).replace(':desc', ascending ? ':asc' : ':desc');
  // #1093: on Favorites the list is the user's starred pools — one
  // getPool call per star, capped at the decided limit, failures dropped
  // silently — loaded by loadFavoritePools, not by the listPools request.
  const favoriteMode = segment === 'favorites';

  useEffect(() => {
    const timeout = setTimeout(() => setSearchQuery(normalizePoolSearch(searchText)), SEARCH_DELAY_MS);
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

    // On Favorites the listPools request does not run: the starred pools
    // load through loadFavoritePools (below), which owns `pools` while the
    // segment is on. Refocus re-registrations inside the segment leave its
    // loaded rows in place.
    if (favoriteMode) {
      firstPagePendingRef.current = false;
      setLoading(false);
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
      if (poolResult.freshness.state === 'stale') setErrorMessage('Refresh failed. Retry to update.');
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

  // #1093: the Favorites segment's load — one getPool call per star (the
  // single-pool route of the Data API, verified live; the pools endpoint's
  // `query` is a fuzzy substring search, not an address filter), capped at
  // the decided limit. A pool that no longer exists or can no longer be
  // opened (404, unapproved, bad address) is pruned from the store
  // silently; any other failure (network, rate limit, 5xx) only leaves the
  // pool out of the list this round. No error UI ever shows — the list
  // shows the rest.
  const loadFavoritePools = useCallback(
    async ({ clearCache = false }: { clearCache?: boolean } = {}) => {
      const id = favoritesLoadIdRef.current + 1;
      favoritesLoadIdRef.current = id;
      setLoading(!clearCache);
      setErrorMessage(null);
      if (clearCache) meteoraClient.clearCache();
      const addresses = favorites.slice(0, METEORA_FAVORITES_LIMIT);
      try {
        const results = await Promise.allSettled(
          addresses.map((address) => meteoraClient.getPool(address)),
        );
        if (favoritesLoadIdRef.current !== id || segmentRef.current !== 'favorites') return;
        const loaded: MeteoraPoolSummary[] = [];
        const dead: string[] = [];
        for (let index = 0; index < addresses.length; index += 1) {
          const result = results[index];
          if (result.status === 'fulfilled') {
            loaded.push(result.value.data);
          } else if (droppedFavoriteError(result.reason)) {
            dead.push(addresses[index]);
          }
        }
        if (dead.length > 0) for (const address of dead) removeFavorite(address);
        void resolveTokenIdentities(poolTokenRefs(loaded));
        // #1093: the store list can have moved while the getPool calls were
        // out (a header unstar mid-flight) — the segment renders the store's
        // stars, never the load's snapshot.
        const failed = addresses.filter((address, index) =>
          results[index].status === 'rejected' && !dead.includes(address));
        if (failed.length || results.some(r => r.status === 'fulfilled' && r.value.freshness.state === 'stale')) {
          setErrorMessage('Some saved pools could not be updated.');
        }
        setPools(current => keepFavoritePools([...loaded, ...current.filter(p => failed.includes(p.address))], favoritesRef.current));
        setIconReloadKey((key) => key + 1);
        setPage(1);
        setHasNext(false);
      } finally {
        if (favoritesLoadIdRef.current === id && segmentRef.current === 'favorites') {
          setLoading(false);
        }
      }
    },
    [favorites, removeFavorite],
  );
  // The loader rides a ref: the focus effect and the hydration completion
  // below must call the latest one without re-firing on every list change.
  const favoriteLoaderRef = useRef(loadFavoritePools);
  favoriteLoaderRef.current = loadFavoritePools;

  // Entering the Favorites segment (or a stored list finishing its read
  // while the segment is on) loads the starred pools fresh.
  useEffect(() => {
    if (!favoriteMode || !hydrated) return;
    void favoriteLoaderRef.current();
  }, [favoriteMode, hydrated]);

  // #1093, send-back: the store notifies every subscriber, so while the
  // Favorites segment stays mounted it also observes it live — a star
  // flipped from elsewhere (the pool detail header) drops its row at once,
  // no pull-to-refresh, no segment round-trip; the row star's unstar drops
  // the same way. Nothing drops on the other segments: there the list is
  // the API's pools and the stars only ride the rows (favoriteKeys).
  useEffect(() => {
    if (!favoriteMode || !hydrated) return;
    setPools((current) => keepFavoritePools(current, favorites));
  }, [favoriteMode, favorites, hydrated]);

  // Keep the loaded pages mounted while a pool detail route is on top.
  useEffect(() => {
    if (favoriteMode) return;
    setPools([]);
    void loadFirstPage();
    return () => {
      requestId.current += 1;
      firstPagePendingRef.current = false;
      loadMoreRequestRef.current = null;
    };
  }, [favoriteMode, loadFirstPage]);

  const hasQuery = searchQuery.length > 0;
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
  const ownedMode = segment === 'owned';
  const [balanceAttempt, setBalanceAttempt] = useState(0);
  const [balances, setBalances] = useState<{ wallet: string; mints: Set<string> | null }>();
  const owned = balances?.wallet === walletAddress ? balances?.mints : undefined;
  useEffect(() => {
    setBalances(undefined);
    if (!ownedMode || !walletAddress) return;
    let active = true;
    void readPositiveMints(walletBalanceClient, walletAddress).then(
      mints => { if (active) setBalances({ wallet: walletAddress, mints }); },
      () => { if (active) setBalances({ wallet: walletAddress, mints: null }); },
    );
    return () => { active = false; };
  }, [ownedMode, walletAddress, balanceAttempt]);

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
    () =>
      sortDiscoveryPools(pools.filter(pool =>
        matchesDiscovery(pool, segment, favoriteKeys, owned ?? undefined, filters, searchQuery)),
        activeSort, poolWindow, ascending).map((pool) =>
        meteoraToRow(pool, identities, {
          hasOtherTiers: hasOtherFeeTiers(pool, tierGroups),
          tierCount: tierGroups.get(poolTierKey(pool))?.length ?? 1,
          hasPosition: positionPools.has(pool.address),
          // The "Small" word only under "All sizes" (#1092): with a floor on,
          // small pools are not in the list to label.
          isSmallPool: filters.minTvlUsd === null && meteoraIsSmallPool(pool),
        }, poolWindow)),
    [segment, favoriteKeys, owned, filters, searchQuery, ascending, activeSort, poolWindow, pools, identities, tierGroups, positionPools],
  );

  const onRefresh = useCallback(async () => {
    if (segmentRef.current === 'owned') setBalanceAttempt(n => n + 1);
    setRefreshing(true);
    if (segmentRef.current === 'favorites') {
      await favoriteLoaderRef.current({ clearCache: true });
    } else {
      await loadFirstPage({ showLoading: false, clearCache: true });
    }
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
      if (result.freshness.state === 'stale') setErrorMessage('Could not refresh more pools.');
      setPage(nextPage);
      setHasNext(result.data.hasNext);
    } catch {
      if (requestId.current === id) setErrorMessage('Could not load more pools.');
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

  // A page may have too few matches to scroll, particularly for My tokens.
  const sparse = !favoriteMode && hasNext && rows.length < 12 && !errorMessage &&
    (!ownedMode || (owned?.size ?? 0) >= 2);
  const scanning = sparse && page < 3;
  const manualPage = sparse && !scanning;
  useEffect(() => {
    if (scanning) void loadMore();
  }, [scanning, loadMore]);

  const onPressRow = useCallback((row: MeteoraPoolRow) => {
    router.push({
      pathname: '/markets/meteora/[poolAddress]',
      params: { poolAddress: row.key, window: poolWindow },
    });
  }, [router, poolWindow]);

  const [tiersPool, setTiersPool] = useState<MeteoraPoolSummary | null>(null);
  const poolsByAddress = useMemo(
    () => new Map(pools.map((poolItem) => [poolItem.address, poolItem])),
    [pools],
  );
  const onOpenTiers = useCallback((row: MeteoraPoolRow) => {
    setTiersPool(poolsByAddress.get(row.key) ?? null);
  }, [poolsByAddress]);
  const onCloseTiers = useCallback(() => setTiersPool(null), []);
  // A tier row's tap opens that pool's detail — the same route push a
  // pool row (and a carousel card) does, on the tapped pool's address.
  // #1134: the sheet's Modal would cover the pushed screen, so the sheet
  // closes first — close, then push (the repo's own sheet pattern).
  const onPressPoolAddress = useCallback((poolAddress: string) => {
    setTiersPool(null);
    router.push({
      pathname: '/markets/meteora/[poolAddress]',
      params: { poolAddress, window: poolWindow },
    });
  }, [router, poolWindow]);

  // #1093: a star tap toggles only — the pool must never open. Inside the
  // Favorites segment an unstar removes the row at once (no reload); on the
  // other segments the star just flips and the list stays.
  const onToggleRowFavorite = useCallback((poolAddress: string) => {
    const wasFavorite = isFavorite(poolAddress);
    toggleFavorite(poolAddress);
    if (favoriteMode && wasFavorite) {
      setPools((current) => current.filter((pool) => pool.address !== poolAddress));
    }
  }, [favoriteMode, isFavorite, toggleFavorite]);

  // Column titles are the only in-list sorter; the SortSheet is gone (#1089).
  const onPressColumn = useCallback((key: MeteoraPoolSortKey) => {
    setAscending(current => key === activeSort ? !current : false);
    setActiveSort(key);
  }, [activeSort]);

  const onPressSegment = useCallback((id: MeteoraSegmentId) => {
    if (id !== segment && (id === 'favorites' || favoriteMode)) {
      setLoading(true);
      setHasNext(false);
      setErrorMessage(null);
    }
    setSegment(id);
  }, [segment, favoriteMode]);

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
    setSearchQuery('');
    setFilters({ ...meteoraDefaultFilters(), minTvlUsd: null });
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

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 8 }}>
        <Text style={{ color: METEORA.textDim, fontSize: 12 }}>
          {filters.minTvlUsd === null ? 'All sizes' :
            METEORA_LIQUIDITY_CHOICES.find(c => c.floor === filters.minTvlUsd)?.label + ' liquidity'}
        </Text>
        <Text style={{ color: METEORA.textDim, fontSize: 12 }}>More columns →</Text>
      </View>
      {ownedMode && (!walletAddress || owned === null) ? (
        <DiscoveryStateCard
          containerStyle={styles.favoritesCard}
          titleStyle={styles.favoritesTitle}
          messageStyle={styles.favoritesMessage}
          title={walletAddress ? 'Could not load balances' : 'Connect your wallet'}
          message={walletAddress ? 'Retry to check your tokens.' : 'See pools where you hold both tokens.'}
          retryTextStyle={{ color: METEORA.primary, padding: 16 }}
          retry={walletAddress ? { label: 'Retry', onPress: () => setBalanceAttempt(n => n + 1) }
            : { label: 'Open wallet', onPress: openWalletMeteora }}
        />
      ) : favoriteMode && hydrated && favorites.length === 0 ? (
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
          ascending={ascending}
          activeSort={activeSort}
          onSortChange={onPressColumn}
          window={poolWindow}
          // #1112: a segment change starts the table's slide over. Window
          // changes and reloads keep it — the table survives their skeleton.
          hScrollResetKey={segment}
          iconReloadKey={iconReloadKey}
          loading={loading || (ownedMode && !owned) || (favoriteMode && !hydrated) || (!!scanning && !rows.length)}
          refreshing={refreshing}
          onRefresh={onRefresh}
          error={errorMessage ? { message: errorMessage, onRetry: () => void onRefresh() } : undefined}
          empty={!errorMessage && !manualPage ? {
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
          ) : manualPage ? (
            <Pressable accessibilityRole="button" onPress={() => void loadMore()} style={styles.loadingMore}>
              {!rows.length && <Text style={{ color: METEORA.textDim }}>No matches in loaded pools</Text>}
              <Text style={{ color: METEORA.primary, padding: 12 }}>Load more pools</Text>
            </Pressable>
          ) : undefined}
          onEndReached={sparse ? undefined : () => void loadMore()}
          onPressRow={onPressRow}
          // #1124: the ▾ tap opens the pair's tiers sheet for that row's
          // pair; a tap elsewhere on the row still opens the pool, a star
          // tap still toggles only.
          onOpenTiers={onOpenTiers}
          favoriteKeys={favoriteKeys}
          onToggleFavorite={onToggleRowFavorite}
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

      {/* #1124: the same-pair tiers sheet — opened from a Pools row's ▾,
          no "this pool" mark here (that is pool detail's). A tier row's
          tap opens that pool's detail. */}
      <MeteoraTiersSheet
        visible={tiersPool !== null}
        onClose={onCloseTiers}
        pair={tiersPool}
        floor={filters.minTvlUsd}
        onFloorChange={minTvlUsd => setFilters(current => ({ ...current, minTvlUsd }))}
        window={poolWindow}
        positionPools={positionPools}
        onOpenPool={onPressPoolAddress}
      />
    </View>
  );
}

function poolTokenRefs(pools: readonly MeteoraPoolSummary[]): string[] {
  return Array.from(new Set(pools.flatMap((pool) => [mintRef(pool.tokenX.address), mintRef(pool.tokenY.address)])));
}

/**
 * #1093: a failed getPool during the Favorites load drops the favourite
 * only when the pool is really gone — 404, an unapproved pool (the list
 * route never shows it either) or an address that has stopped being valid.
 * Anything else (network, rate limit, 5xx) is a round trip to retry, and
 * the star stays.
 */
function droppedFavoriteError(error: unknown): boolean {
  if (!(error instanceof MeteoraClientError)) return false;
  return error.status === 404 || error.code === 'POOL_NOT_APPROVED' || error.code === 'INVALID_ADDRESS';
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
  // Favorites' empty state (#1093): the same state-card look the pool
  // list's error/empty states use (DiscoveryStateCard, centered on the
  // screen). Shown once the stored list has been read and carries no stars.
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
