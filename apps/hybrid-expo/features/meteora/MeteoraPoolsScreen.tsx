import type { MeteoraPoolSummary, MeteoraWindow } from '@myboon/shared/meteora';
import { METEORA_MAX_PAGE_SIZE, MeteoraClientError } from '@myboon/shared/meteora';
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
import { MeteoraTopFeesCarousel } from '@/features/meteora/components/MeteoraTopFeesCarousel';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import {
  meteoraCarouselPools,
  meteoraCarouselVisible,
  METEORA_CAROUSEL_SIZE,
  METEORA_CAROUSEL_SORT,
} from '@/features/meteora/meteora.carousel';
import {
  keepFavoritePools,
  METEORA_FAVORITES_LIMIT,
} from '@/features/meteora/meteora.favorites';
import { useMeteoraFavorites } from '@/features/meteora/useMeteoraFavorites';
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
import { MeteoraTiersSheet } from '@/features/meteora/components/MeteoraTiersSheet';
import {
  meteoraToRow,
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

/** The "Top fees · 24h" carousel is hidden for now; see `carouselVisible`. */
const SHOW_TOP_FEES_CAROUSEL = false;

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

  // #1094: the "Top fees · 24h" carousel — its own five-pool read, always
  // the 24h window, always cached with the list (the client's shared
  // cache; a pull-to-refresh clearCache reloads both).
  const [carouselPools, setCarouselPools] = useState<MeteoraPoolSummary[]>([]);
  const [carouselLoading, setCarouselLoading] = useState(true);
  const [carouselFailed, setCarouselFailed] = useState(false);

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
  const sortBy = meteoraWindowSort(poolWindow, activeSort);
  // #1093: on Favorites the list is the user's starred pools — one
  // getPool call per star, capped at the decided limit, failures dropped
  // silently — loaded by loadFavoritePools, not by the listPools request.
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
      setLoading(true);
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
        setPools(keepFavoritePools(loaded, favoritesRef.current));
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

  useFocusEffect(useCallback(() => {
    void loadFirstPage({ showLoading: false });
    return () => {
      requestId.current += 1;
      firstPagePendingRef.current = false;
      loadMoreRequestRef.current = null;
    };
  }, [loadFirstPage]));

  // #1094: the carousel's read — one extra listPools call: pageSize five,
  // the 24h-fees sort (`fee_24h:desc` — never follows the window dropdown,
  // #1091) and the current liquidity floor, the only filter it shares
  // (#1092; mock #pools-filters: the carousel follows the liquidity
  // filter, not the fee tiers or farm-only). The read waits on
  // meteoraCarouselVisible: hidden (another segment, an active search, a
  // failed load) it does not run, and it re-fires when the block shows
  // again — the client's shared cache keeps the return instant.
  const carouselRequestId = useRef(0);
  const carouselPoolsRef = useRef(carouselPools);
  carouselPoolsRef.current = carouselPools;
  const carouselFloor = filters.minTvlUsd === null ? undefined : String(filters.minTvlUsd);
  const loadCarousel = useCallback(async () => {
    const nextId = carouselRequestId.current + 1;
    carouselRequestId.current = nextId;
    // Skeletons only while the block has nothing to show yet (cold entry);
    // a refresh or a floor change swaps the cards in place, like the
    // list's showLoading:false refetches do.
    setCarouselLoading(carouselPoolsRef.current.length === 0);
    try {
      const result = await meteoraClient.listPools({
        page: 1,
        pageSize: METEORA_CAROUSEL_SIZE,
        sortBy: METEORA_CAROUSEL_SORT,
        minTvlUsd: carouselFloor,
      });
      if (carouselRequestId.current !== nextId) return;
      void resolveTokenIdentities(poolTokenRefs(result.data.items));
      setCarouselPools(result.data.items);
      setCarouselFailed(false);
    } catch {
      if (carouselRequestId.current !== nextId) return;
      // A failed read hides the block (meteora.carousel's failed input,
      // together with the list's own failures); the list's error surface
      // stays the screen's only failure UI. A segment round-trip or a
      // pull-to-refresh retries the read.
      setCarouselFailed(true);
    } finally {
      if (carouselRequestId.current === nextId) setCarouselLoading(false);
    }
  }, [carouselFloor]);
  // The loader rides a ref: the refresh's else-branch calls the latest one
  // without re-firing on every floor change (the effect below owns those).
  const carouselLoaderRef = useRef(loadCarousel);
  carouselLoaderRef.current = loadCarousel;

  const hasQuery = searchQuery.length > 0;
  // #1094: the carousel's show rule (meteora.carousel) — Earning only, no
  // active search, and both reads fine; the hidden space goes to the table.
  // Hidden for now (Bibhu, 10 Dec 2026: "just hide it for now", to see how
  // the table looks without it). Flip SHOW_TOP_FEES_CAROUSEL to bring it back;
  // while off it is not rendered and its read is not made.
  const carouselVisible = SHOW_TOP_FEES_CAROUSEL && meteoraCarouselVisible({
    segment,
    hasQuery,
    failed: errorMessage !== null || carouselFailed,
  });
  // The five: by 24h fees, highest first (meteoraCarouselPools).
  const carouselTop = useMemo(
    () => meteoraCarouselPools(carouselPools),
    [carouselPools],
  );

  useEffect(() => {
    if (!carouselVisible) return;
    void loadCarousel();
  }, [carouselVisible, loadCarousel]);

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
    () =>
      // #1093: inside Favorites the pools are sorted client-side by the
      // segment's current sort (feeds the column header; highest first).
      (favoriteMode ? sortFavoritePools(pools, activeSort, poolWindow) : pools).map((pool) =>
        meteoraToRow(pool, identities, {
          hasOtherTiers: hasOtherFeeTiers(pool, tierGroups),
          tierCount: tierGroups.get(poolTierKey(pool))?.length ?? 1,
          hasPosition: positionPools.has(pool.address),
          // The "Small" word only under "All sizes" (#1092): with a floor on,
          // small pools are not in the list to label.
          isSmallPool: filters.minTvlUsd === null && meteoraIsSmallPool(pool),
        }, poolWindow)),
    [favoriteMode, activeSort, poolWindow, pools, identities, tierGroups, positionPools, filters.minTvlUsd],
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    if (segmentRef.current === 'favorites') {
      await favoriteLoaderRef.current({ clearCache: true });
    } else {
      await loadFirstPage({ showLoading: false, clearCache: true });
      // #1094: the pull clears the client's whole cache, so the carousel's
      // five reload with the list — the spinner does not wait for it.
      carouselLoaderRef.current();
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

  // #1094: a carousel card opens that pool's detail, exactly like a
  // pool-row tap — the same route push, on the pool's address.
  const onPressPool = useCallback((pool: MeteoraPoolSummary) => {
    router.push({
      pathname: '/markets/meteora/[poolAddress]',
      params: { poolAddress: pool.address },
    });
  }, [router]);

  // #1124: the same-pair tiers sheet — the Pools side. The pool whose
  // pair the ▾ was tapped on rides here (its tokens address the pair);
  // null closes the sheet and marks nothing as "this pool": that mark is
  // the pool detail's alone.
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
      params: { poolAddress },
    });
  }, [router]);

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
    setActiveSort(key);
  }, []);

  // A segment seeds the sort it runs (#1090); a column tap can override it
  // inside the segment, and re-selecting the segment restores it. Favorites
  // seeds the fees sort (#1093) and re-sorts its own loaded pools.
  const onPressSegment = useCallback((id: MeteoraSegmentId) => {
    const changed = id !== segment;
    setSegment(id);
    if (changed) {
      const sort = meteoraSegmentSort(id);
      setActiveSort(sort);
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

      {favoriteMode && hydrated && favorites.length === 0 ? (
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
          // #1112: a segment change starts the table's slide over. Window
          // changes and reloads keep it — the table survives their skeleton.
          hScrollResetKey={segment}
          iconReloadKey={iconReloadKey}
          loading={loading}
          refreshing={refreshing}
          onRefresh={onRefresh}
          // #1094: the "Top fees · 24h" carousel, first in the scroll —
          // under the search row, above the column header, gone with a
          // scroll. Its five are the list's 24h-window-independent read;
          // the wallet's open positions drive the hint dot.
          header={carouselVisible ? (
            <MeteoraTopFeesCarousel
              pools={carouselTop}
              positionPools={positionPools}
              loading={carouselLoading}
              onPoolPress={onPressPool}
            />
          ) : undefined}
          error={errorMessage ? { message: errorMessage, onRetry: () => void loadFirstPage() } : undefined}
          empty={!errorMessage && !favoriteMode ? {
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

function numericValue(value: string | null | undefined): number {
  if (value == null) return Number.NEGATIVE_INFINITY;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

/** The number a pool sorts on: the column's value for the chosen window. */
function favoriteSortValue(
  pool: MeteoraPoolSummary,
  sort: MeteoraPoolSortKey,
  window: MeteoraWindow,
): number {
  if (sort === 'tvl') return numericValue(pool.tvlUsd);
  const metrics = pool.windows[window];
  if (sort === 'fees') return numericValue(metrics?.fees);
  if (sort === 'volume') return numericValue(metrics?.volume);
  return numericValue(metrics?.feeTvl);
}

/** Favorites' own client-side sort, highest first (#1093); no input mutation. */
function sortFavoritePools(
  pools: readonly MeteoraPoolSummary[],
  sort: MeteoraPoolSortKey,
  window: MeteoraWindow,
): MeteoraPoolSummary[] {
  return pools
    .slice()
    .sort((a, b) => favoriteSortValue(b, sort, window) - favoriteSortValue(a, sort, window));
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
