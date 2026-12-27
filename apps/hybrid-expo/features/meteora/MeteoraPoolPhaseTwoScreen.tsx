import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type {
  MeteoraFreshness,
  MeteoraPoolDetail,
  MeteoraResult,
  MeteoraWindow,
} from '@myboon/shared/meteora';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { PoolCharts } from './components/pool-charts';
import { PoolComposition } from './components/pool-composition';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, View, Text } from 'react-native';
import { InlineNotice } from './components/MeteoraExecutionControls';
import { useCreatePositionSheet } from './use-create-position-sheet';
import type { MeteoraPhaseTwoAdapter } from './meteora.form';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import { useMeteoraFavorites } from '@/features/meteora/useMeteoraFavorites';
import { MeteoraPoolPositions } from '@/features/meteora/components/MeteoraPoolPositions';
import { MeteoraPriceChart } from '@/features/meteora/components/meteora-price-chart';
import { useMeteoraSheet } from './use-meteora-sheet';
import { styles } from './meteora.pool-screen.styles';
import { MeteoraBack } from './components/MeteoraBack';
import { meteoraClient } from '@/features/meteora/meteora.client';
import { meteoraPhaseTwoAdapter } from '@/features/meteora/meteora.form-execution';
import { mintRef, resolveTokenIdentities, tokenIconUrl, useTokenIdentities } from '@/lib/token-identity';
import { useWallet } from '@/hooks/useWallet';
import { useMeteoraPositions } from '@/features/wallet/app-view/useMeteoraPositions';
import { ConnectionSheet } from '@/features/wallet/components/ConnectionSheet';
import { useConnectionSheet } from '@/features/wallet/components/useConnectionSheet';
import { MarketScreen } from '@/features/markets/MarketScreen';
import { AppProfileButton } from '@/components/AppProfileButton';
import { MeteoraPoolNumbers } from '@/features/meteora/components/MeteoraPoolNumbers';
import { MeteoraPoolSkeleton } from '@/features/meteora/components/MeteoraPoolSkeleton';
import { MeteoraLoadErrorStrip } from '@/features/meteora/components/MeteoraLoadErrorStrip';
import {
  getMeteoraPoolDataAgeText,
  getMeteoraPoolDetailState,
  getMeteoraPoolFailureKind,
  type MeteoraPoolFailureKind,
} from '@/features/meteora/meteora.pool-state';
import { updatedCaption } from '@/features/meteora/meteora.bar-line';
import { MeteoraTiersSheet } from '@/features/meteora/components/MeteoraTiersSheet';
import { METEORA_DEFAULT_WINDOW, METEORA_WINDOWS } from '@/features/meteora/meteora.window';
import { formatFee } from '@/lib/format';
import type { MarketDetailViewModel } from '@/features/markets/detail-view-model';

/** Narrow dev-fixture boundary; normal routes always use the connected wallet hook. */
export type MeteoraScreenWalletOverride = ReturnType<typeof useWallet>;

export function MeteoraPoolPhaseTwoScreen({
  poolAddress,
  adapter = meteoraPhaseTwoAdapter,
  client = meteoraClient,
  walletOverride,
  liquidityRefreshSignal,
}: {
  poolAddress: string;
  adapter?: MeteoraPhaseTwoAdapter;
  client?: {
    clearCache(): void;
    getPool(address: string): Promise<MeteoraResult<MeteoraPoolDetail>>;
  };
  /** Dev fixture boundary. Production routes never pass this value. */
  walletOverride?: MeteoraScreenWalletOverride;
  /** Dev fixture boundary to exercise a lower-histogram SDK-state refresh. */
  liquidityRefreshSignal?: number;
}) {
  const router = useRouter();
  const { editing, setOpen } = useMeteoraSheet();
  const connectedWallet = useWallet();
  const wallet = walletOverride ?? connectedWallet;
  const walletReady = wallet.connected && !!wallet.address;
  const connectSheet = useConnectionSheet('solana');
  const requestId = useRef(0);
  const [pool, setPool] = useState<MeteoraPoolDetail | null>(null);
  const [iconReloadKey, setIconReloadKey] = useState(0);
  // #1095: the pool detail reading window behind the three windowed
  // numbers — the same control and default as Pools (#1091).
  const params = useLocalSearchParams<{ window?: MeteoraWindow }>();
  const poolWindow = METEORA_WINDOWS.find(value => value === params.window) ?? METEORA_DEFAULT_WINDOW;
  // #1095 header: the favourite star renders here; #1093 stores the
  // star on the shared device-local favourites store, so the Pools list,
  // its Favorites segment and this header show the same stars at once.
  const { isFavorite: isFavoritePool, toggleFavorite: toggleFavoritePool } =
    useMeteoraFavorites();
  const favouriteStarred = pool ? isFavoritePool(pool.address) : false;

  // Meteora's API carries no icon field, so identity is the only icon source
  // for a pool's tokens here — same as on the pools list. Non-blocking: the
  // screen renders with letter circles and swaps in icons when they land.
  const poolIdentityRefs = useMemo(
    () => (pool ? [mintRef(pool.tokenX.address), mintRef(pool.tokenY.address)] : []),
    [pool?.tokenX.address, pool?.tokenY.address],
  );
  const poolIdentities = useTokenIdentities(poolIdentityRefs);
  const tokenXIconUrl = pool
    ? tokenIconUrl(poolIdentities.get(mintRef(pool.tokenX.address))?.iconUrl) ?? pool.tokenX.iconUrl
    : null;
  const tokenYIconUrl = pool
    ? tokenIconUrl(poolIdentities.get(mintRef(pool.tokenY.address))?.iconUrl) ?? pool.tokenY.iconUrl
    : null;
  const [freshness, setFreshness] = useState<MeteoraFreshness | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // #1126: which failure the latest pool read ended with (null while nothing
  // has failed), whether a Retry is running, and when the pool data on
  // screen was fetched (the could-not-load strip's age text counts from it).
  // The raw failure reason never reaches the screen — it is only logged.
  const [loadFailureKind, setLoadFailureKind] = useState<MeteoraPoolFailureKind | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [poolDataAt, setPoolDataAt] = useState<{ address: string; fetchedAtMs: number } | null>(null);
  const [clock, setClock] = useState(Date.now());
  const [tiersSheetOpen, setTiersSheetOpen] = useState(false);
  const loadPool = useCallback(async ({ clearCache = false }: { clearCache?: boolean } = {}) => {
    const id = requestId.current + 1;
    requestId.current = id;
    if (clearCache) client.clearCache();
    try {
      const result = await client.getPool(poolAddress);
      if (requestId.current !== id) return;
      void resolveTokenIdentities([
        mintRef(result.data.tokenX.address), mintRef(result.data.tokenY.address),
      ], { force: clearCache });
      setPool(result.data);
      // #1126: a failed read's state clears only when a read succeeds — the
      // strip and the Retry busy state stay up while a retry is running.
      setLoadFailureKind(null);
      setIconReloadKey((key) => key + 1);
      setFreshness(result.freshness);
      setPoolDataAt({
        address: poolAddress,
        fetchedAtMs: Date.now() - result.freshness.ageMs,
      });
    } catch (error) {
      if (requestId.current !== id) return;
      // #1126: the could-not-load states never show the raw reason; it only
      // reaches the log.
      console.warn('[meteora][pool-load-failed]', error);
      setLoadFailureKind(getMeteoraPoolFailureKind(error));
    } finally {
      if (requestId.current === id) setLoading(false);
    }
  }, [client, poolAddress]);

  useFocusEffect(useCallback(() => {
    void loadPool();
    return () => { requestId.current += 1; };
  }, [loadPool]));

  // #1124: the wallet's open pools for the sheet's orange dot — the
  // positions summary the Pools header badge and wallet app view already
  // read (#867), no new API. An unreadable read shows no dots.
  const walletAddressOrNull = walletReady && wallet.address ? wallet.address : null;
  const { positions: walletMeteoraPositions, hasMore, error } = useMeteoraPositions(walletAddressOrNull);
  const tiersPositionPools = useMemo(() => {
    const open = new Set<string>();
    for (const position of walletMeteoraPositions ?? []) {
      if (position.poolAddress.length > 0) open.add(position.poolAddress);
    }
    return open;
  }, [walletMeteoraPositions]);

  // A tier row's tap opens that pool's detail; the open pool's own row
  // stays put ("this pool"). #1134: the sheet's Modal would cover the
  // pushed screen, so the sheet closes first — close, then push. The
  // early return stays ahead of that: "this pool"'s tap still does
  // nothing (and its row is disabled).
  const onOpenTierPool = useCallback((tierAddress: string) => {
    if (!pool || tierAddress === pool.address) return;
    setTiersSheetOpen(false);
    router.push({
      pathname: '/markets/meteora/[poolAddress]',
      params: { poolAddress: tierAddress, window: poolWindow },
    });
  }, [pool, router, poolWindow]);
  // Only visible age labels need a ticking clock. The review only changes
  // once, at expiry. Rendering the entire chart every second stalls swipes.
  const needsClock = refreshing || retrying || !!loadFailureKind;
  useEffect(() => {
    if (!needsClock) return;
    setClock(Date.now());
    const interval = setInterval(() => setClock(Date.now()), 1_000);
    return () => clearInterval(interval);
  }, [needsClock]);
  // #1126: Retry reloads the pool through the same cache-clearing read pull
  // to refresh uses; the strip and the centered message show their busy
  // state while it runs, and the failure state stays up until it succeeds.
  const onRetry = useCallback(async () => {
    if (retrying) return;
    setRetrying(true);
    await loadPool({ clearCache: true });
    setRetrying(false);
  }, [loadPool, retrying]);

  // #1126: which pool-detail state the screen shows, and how old the data on
  // screen is (the clock ticks every second, so the strip's age text counts
  // up on its own).
  const poolDetailState = getMeteoraPoolDetailState({
    hasPoolData: !!pool,
    failureKind: loadFailureKind,
  });
  const loadAgeText =
    poolDataAt && pool?.address === poolDataAt.address
      ? getMeteoraPoolDataAgeText(clock, poolDataAt.fetchedAtMs)
      : '0s ago';
  const dimmedUnderStrip = poolDetailState === 'could-not-load-with-data';

  const pair = pool ? `${pool.tokenX.symbol} / ${pool.tokenY.symbol}` : 'Pool';
  const refreshPool = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadPool({ clearCache: true });
    } finally {
      setRefreshing(false);
    }
  }, [loadPool]);
  const {
    chartCurrentPrice, stalePool, walletBalanceNonce, actionSheet, onSheetDismiss,
    onRefresh, executionBusy, editorNotice,
  } = useCreatePositionSheet({
    adapter, pool, freshness, editing, loading, refreshing, retrying, refreshPool,
    loadFailed: !!loadFailureKind, wallet, tokenXIconUrl, tokenYIconUrl, iconReloadKey,
    liquidityRefreshSignal, connectWallet: () => connectSheet.open('solana'),
  });
  const quoteLabel = pool ? `${pool.tokenY.symbol}/${pool.tokenX.symbol}` : '';

  const chartBody = (
    <View style={[styles.fullWidthChart, dimmedUnderStrip ? styles.dimmedBlock : null]}>
      {poolDetailState === 'loading-first-time' ? (
        <MeteoraPoolSkeleton />
      ) : pool && pool.address === poolAddress ? (
        <>
          <MeteoraPoolNumbers pool={pool} window={poolWindow} loading={!pool} />
          <PoolCharts key={`charts:${pool.address}`} pool={pool} adapter={adapter} inverted={false}
            refreshKey={walletBalanceNonce}>
            <MeteoraPriceChart
              poolAddress={pool.address}
              currentPrice={chartCurrentPrice}
              quoteLabel={quoteLabel}
              inverted={false}
              stale={!!stalePool}
              refreshKey={walletBalanceNonce}
              height={246}
            />
          </PoolCharts>
          <View style={styles.screenSideMargin}>
            {walletAddressOrNull && <MeteoraPoolPositions
              key={pool.address + ':' + walletAddressOrNull}
              pool={pool} walletAddress={walletAddressOrNull}
              refreshNonce={walletBalanceNonce}
            />}
            <PoolComposition pool={pool} iconX={tokenXIconUrl} iconY={tokenYIconUrl} reloadKey={walletBalanceNonce} />
          </View>
        </>
      ) : null}
    </View>
  );

  // #1126: the failure states — the 48 dp strip over dimmed earlier data, the
  // centered could-not-load message without earlier data, and the
  // not-available notice. The raw load error never renders.
  const notice = dimmedUnderStrip ? (
    <MeteoraLoadErrorStrip ageText={loadAgeText} retrying={retrying} onRetry={() => void onRetry()} />
  ) : poolDetailState === 'could-not-load-no-data' ? (
    <View style={[styles.screenSideMargin, styles.loadErrorCenter]}>
      <Text style={styles.loadErrorCenterTitle}>Could not load this pool</Text>
      <Text style={styles.loadErrorCenterText}>Check your connection and try again.</Text>
      <Pressable
        style={styles.loadErrorRetryButton}
        onPress={() => void onRetry()}
        disabled={retrying}
        accessibilityRole="button"
        accessibilityLabel="Retry"
        accessibilityState={{ busy: retrying }}
      >
        {retrying ? (
          <ActivityIndicator size="small" color={METEORA_COLORS.accent} />
        ) : (
          <Text style={styles.loadErrorRetryText}>Retry</Text>
        )}
      </Pressable>
    </View>
  ) : poolDetailState === 'not-available' ? (
    <View style={styles.noticeCard}>
      <Text style={styles.noticeTitle}>This pool is not available</Text>
    </View>
  ) : (
    // #1110: the on-screen notices sit inside the same side margin as the
    // rest of the screen's blocks.
    <View style={styles.screenSideMargin}>
      {stalePool ? (
        <InlineNotice
          tone="warning"
          title="Pool data needs a refresh"
          message="Refresh this pool before creating a position."
        />
      ) : null}
      {editorNotice}
    </View>
  );

  const positionCount = hasMore || error ? undefined : walletMeteoraPositions?.length;
  const profileLabel = positionCount ? `Your positions, ${positionCount} open` : 'Your positions';
  const openPositions = useCallback(() => {
    router.push('/markets/meteora/positions');
  }, [router]);

  const poolHeaderActions = (
    <View style={styles.headerActions}>
      <Pressable
        onPress={() => toggleFavoritePool(pool?.address ?? '')}
        accessibilityRole="button"
        accessibilityLabel="Favourite"
        accessibilityState={{ selected: favouriteStarred }}
        hitSlop={8}
        style={({ pressed }) => [styles.favoriteButton, pressed && styles.headerPressed]}
      >
        <MaterialIcons
          name={favouriteStarred ? 'star' : 'star-border'}
          // #1093: gold when on, hairline when off.
          size={20}
          color={favouriteStarred ? METEORA_COLORS.accent : METEORA_COLORS.textFaint}
        />
      </Pressable>
      <View style={styles.headerProfile}>
        <AppProfileButton
          onPress={openPositions}
          connected={walletReady}
          label={profileLabel}
          hint="Opens your Meteora positions"
        />
        {positionCount != null && positionCount > 0 ? (
          <View pointerEvents="none" style={styles.headerProfileBadge}>
            <Text style={styles.headerProfileBadgeText} numberOfLines={1}>
              {positionCount}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );

  const actionBarFootnote = (refreshing || retrying)
    && poolDetailState !== 'loading-first-time'
    && poolDetailState !== 'could-not-load-no-data'
    ? updatedCaption(freshness, clock) ?? undefined
    : undefined;

  const vm: MarketDetailViewModel = {
    topBar: {
      marketName: pair,
      venueBadge: 'Meteora',
      backButton: <MeteoraBack onPress={() => router.back()} />,
      onBack: () => router.back(),
      subtitle: pool ? `${formatFee(pool.baseFeePct)} · bin ${pool.binStep}` : undefined,
      titleAccessory: pool ? (
        <Pressable
          onPress={() => setTiersSheetOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Compare fee tiers"
          hitSlop={8}
          style={({ pressed }) => [styles.tiersTag, pressed && styles.headerPressed]}
        >
          <MaterialIcons name="layers" size={16} color={METEORA_COLORS.textDim} />
        </Pressable>
      ) : undefined,
      actions: poolHeaderActions,
    },
    // No price row: the chart's own toolbar carries the price.
    range: {
      ranges: [] as string[],
      activeRange: '',
      onSelectRange: () => {},
      newsVisible: false as boolean,
    },
    notice,
    chartBody,
    positionsBody: null,
    newsStories: [] as readonly never[],
    positionsTitle: 'Your positions',
    positionRows: [] as readonly never[],
    actionBar:
    poolDetailState === 'loading-first-time'
      ? {
          transparent: true,
          connected: true as const,
          buttons: [
            {
              label: 'Create position',
              variant: 'outline' as const,
              disabled: true,
            },
          ],
        }
      : !walletReady
        ? {
            transparent: true,
            connected: false as const,
            connectReason: 'Connect your Solana wallet to create Meteora positions',
            onConnect: () => connectSheet.open('solana'),
            buttons: [
              // #1125: this bar is the app's gold-outline button, not 'primary'.
              { label: 'Create position', variant: 'outline' as const },
            ],
          }
        : {
            transparent: true,
            connected: true as const,
            buttons: [
              {
                label: 'Create position',
                variant: 'outline' as const,
                // #1126: the bar stays disabled until the pool is loaded —
                // also during the could-not-load and not-available states.
                disabled: executionBusy || poolDetailState !== 'loaded',
              },
            ],
            footnote: actionBarFootnote,
          },
    actionSheet,
  };

  return (
    <View style={styles.screen}>
      <MarketScreen
        vm={vm}
        onSheetVisibilityChange={setOpen}
        onSheetDismiss={onSheetDismiss}
        refreshing={refreshing}
        onRefresh={() => void onRefresh()}
        refreshEnabled={!executionBusy}
      />

      {/* #1124: the same-pair tiers sheet — the pool detail side, opened
          from the other-tiers row under the positions block. The open pool
          gets "this pool" and its tap does nothing; the other rows open
          their pool's detail. */}
      <MeteoraTiersSheet
        visible={tiersSheetOpen && !!pool}
        onClose={() => setTiersSheetOpen(false)}
        pair={pool}
        window={poolWindow}
        currentPoolAddress={pool?.address ?? null}
        positionPools={tiersPositionPools}
        onOpenPool={onOpenTierPool}
      />

      <ConnectionSheet
        visible={connectSheet.visible}
        chain={connectSheet.chain}
        onClose={connectSheet.close}
      />
    </View>
  );
}
