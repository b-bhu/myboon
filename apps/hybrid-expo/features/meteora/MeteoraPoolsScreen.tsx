import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { MeteoraPoolSummary } from '@myboon/shared/meteora';
import { METEORA_MAX_PAGE_SIZE } from '@myboon/shared/meteora';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppProfileButton } from '@/components/AppProfileButton';
import { DiscoverySearchField } from '@/features/discovery/DiscoverySearchField';
import { MeteoraPoolList } from '@/features/meteora/components/MeteoraPoolList';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import {
  meteoraToRow,
  type MeteoraPoolRow,
  type MeteoraPoolSortKey,
} from '@/features/meteora/meteora.rows';
import { hasOtherFeeTiers, poolTierGroups } from '@/features/meteora/meteora.pool-tiers';
import { meteoraClient } from '@/features/meteora/meteora.client';
import { resolveTokenIdentities, useTokenIdentities } from '@/lib/token-identity';
import { mintRef } from '@/lib/token-identity.core';
import { useWallet } from '@/hooks/useWallet';
import { tokens } from '@/theme/tokens';

const METEORA = METEORA_COLORS;

const PAGE_SIZE = 30;
const SEARCH_DELAY_MS = 300;

/** Server-side sort for each column; highest first. `fee_tvl_ratio_24h` accepted by the Data API (7 Dec 2026). */
const SORT_API_VALUES: Record<MeteoraPoolSortKey, string> = {
  fees: 'fee_24h:desc',
  feeTvl: 'fee_tvl_ratio_24h:desc',
  volume: 'volume_24h:desc',
  tvl: 'tvl:desc',
};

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
  const [activeSort, setActiveSort] = useState<MeteoraPoolSortKey>('volume');
  // Pool addresses the connected wallet has an open position in (the hint dot).
  const [positionPools, setPositionPools] = useState<Set<string>>(() => new Set());

  const sortBy = SORT_API_VALUES[activeSort];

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
    if (clearCache) meteoraClient.clearCache();

    try {
      const poolResult = await meteoraClient.listPools({
        page: 1,
        pageSize: PAGE_SIZE,
        query: searchQuery || undefined,
        sortBy,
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
  }, [searchQuery, sortBy]);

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

  // The wallet's open pools, for the orange hint dot. An unreadable
  // positions call shows no dots and raises no error — the list is the
  // pool directory, not a position report.
  const wallet = useWallet();
  const walletAddress = wallet.connected ? wallet.address : null;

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
    })),
    [pools, identities, tierGroups, positionPools],
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadFirstPage({ showLoading: false, clearCache: true });
    setRefreshing(false);
  }, [loadFirstPage]);

  const loadMore = useCallback(async () => {
    if (!hasNext || loading || loadingMore || errorMessage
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
    searchQuery,
    sortBy,
  ]);

  const onPressRow = useCallback((row: MeteoraPoolRow) => {
    router.push({
      pathname: '/markets/meteora/[poolAddress]',
      params: { poolAddress: row.key },
    });
  }, [router]);

  // Column titles are the only sorter; the SortSheet is gone (#1089).
  const onPressColumn = useCallback((key: MeteoraPoolSortKey) => {
    setActiveSort(key);
  }, []);

  const openProfile = useCallback(() => {
    router.push('/markets/meteora/profile');
  }, [router]);

  const resetDiscovery = useCallback(() => {
    setSearchText('');
  }, []);

  const hasQuery = searchQuery.length > 0;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <View style={styles.headerTitleRow}>
          <Pressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            hitSlop={8}
            style={styles.headerBack}
          >
            <MaterialIcons name="arrow-back" size={19} color={METEORA.text} />
          </Pressable>
          <Text style={styles.headerTitle}>Pools</Text>
        </View>
        <AppProfileButton
          onPress={openProfile}
          connected={wallet.connected}
          label="Open Meteora profile"
          hint="View your Meteora positions, orders, and history"
        />
      </View>

      <PoolsToolbar
        searchText={searchText}
        onSearchTextChange={setSearchText}
      />

      <MeteoraPoolList
        rows={rows}
        activeSort={activeSort}
        onSortChange={onPressColumn}
        iconReloadKey={iconReloadKey}
        loading={loading}
        refreshing={refreshing}
        onRefresh={onRefresh}
        error={errorMessage ? { message: errorMessage, onRetry: () => void loadFirstPage() } : undefined}
        empty={!errorMessage ? { searching: hasQuery, onReset: resetDiscovery } : undefined}
        footer={loadingMore ? (
          <View style={styles.loadingMore}>
            <ActivityIndicator size="small" color={METEORA.primary} />
          </View>
        ) : undefined}
        onEndReached={() => void loadMore()}
        onPressRow={onPressRow}
        displayName="Meteora"
      />
    </View>
  );
}

function poolTokenRefs(pools: readonly MeteoraPoolSummary[]): string[] {
  return Array.from(new Set(pools.flatMap((pool) => [mintRef(pool.tokenX.address), mintRef(pool.tokenY.address)])));
}

function PoolsToolbar({
  searchText,
  onSearchTextChange,
}: {
  searchText: string;
  onSearchTextChange: (value: string) => void;
}) {
  return (
    <View style={styles.toolbar}>
      <View style={styles.searchBar}>
        <DiscoverySearchField
          value={searchText}
          onChangeText={onSearchTextChange}
          placeholder="Search pools or tokens"
          placeholderTextColor={METEORA.textFaint}
          autoCapitalize="characters"
          autoCorrect={false}
          style={styles.searchInput}
          accessibilityLabel="Search Meteora pools"
          icon={{ size: 18, color: METEORA.textDim }}
          clear={{
            onPress: () => onSearchTextChange(''),
            icon: { name: 'close', size: 17, color: METEORA.textDim },
            accessibilityLabel: 'Clear pool search',
          }}
        />
      </View>
    </View>
  );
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
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  header: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  headerBack: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 15,
    backgroundColor: METEORA.surfaceRaised,
  },
  headerTitle: {
    color: METEORA.text,
    fontSize: 19,
    lineHeight: 23,
    fontWeight: '800',
  },
  toolbar: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
  },
  searchBar: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderRadius: tokens.radius.md,
    borderWidth: 1,
    borderColor: METEORA.border,
    backgroundColor: METEORA.surface,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    color: METEORA.text,
    fontSize: 14,
    paddingVertical: 0,
  },
  loadingMore: {
    paddingVertical: 22,
  },
});
