import { useSafeAreaInsets } from 'react-native-safe-area-context';
/**
 * Meteora pool detail — composed onto the shared MarketScreen (#651).
 *
 * Pure refactor of the Phase Two screen: every hook, preview/recovery flow,
 * validation and execution path is the previous inline screen's code
 * unchanged. The position draft form (amount + price range + distribution)
 * moved from the scroll into the shared action sheet with its Review CTA;
 * pool/preview/operation statuses render as an on-screen notice stack, and
 * the pinned bar carries Create position / Refresh pool.
 */

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type {
  MeteoraFreshness,
  MeteoraPoolDetail,
  MeteoraPosition,
  MeteoraResult,
  MeteoraExecutionPoolState,
  MeteoraPoolBinLiquidity,
  MeteoraWindow,
} from '@myboon/shared/meteora';
import { METEORA_BETA_MAX_POSITION_BINS, resolveManualRangeForDisplay, snapRangeToPoolState } from '@myboon/shared/meteora';
import { meteoraPreparationErrorMessage } from '@myboon/shared/meteora';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { PoolCharts } from './components/pool-charts';
import { PoolComposition } from './components/pool-composition';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, useWindowDimensions,
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  AutoFillControl,
  FormLabelLine,
  FormSection,
  InlineNotice,
  PriceField,
  RangeVisualization,
  SegmentedControl,
  StrategyShapeTiles,
  TokenAmountField,
} from '@/features/meteora/components/MeteoraExecutionControls';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import {
  meteoraRefundableNativeSum,
} from '@/features/meteora/components/MeteoraCostBanner';
import { useMeteoraFavorites } from '@/features/meteora/useMeteoraFavorites';
import { MeteoraPoolPositions } from '@/features/meteora/components/MeteoraPoolPositions';
import type { PositionTarget } from '@/features/wallet/app-view/meteora-positions-view';
import { meteoraPositionSync } from '@/features/meteora/meteora.position-sync';
import { MeteoraPriceChart } from '@/features/meteora/components/meteora-price-chart';
import { MeteoraPositionReviewStep, MeteoraDepositCosts } from '@/features/meteora/components/MeteoraPositionReviewStep';
import { MeteoraCreateResult } from '@/features/meteora/components/MeteoraCreateResult';
import { MeteoraTransactionProgress } from './components/MeteoraTransactionProgress';
import { depositConsentKey, missingDepositCost, isMeteoraReviewCurrent, type MeteoraPositionReview } from '@/features/meteora/meteora.review';
import {
  createResultView,
  type MeteoraCreateResultKind,
  type MeteoraCreateResultRange,
} from '@/features/meteora/meteora.create-result';
import { rangeCurrentPrice } from '@/features/wallet/app-view/meteora-positions-view';
import { estimateAutoFillAmounts } from '@/features/meteora/meteora.auto-fill';
import {
  loadMeteoraAutoFillPreference,
  saveMeteoraAutoFillPreference,
} from '@/features/meteora/meteora.auto-fill-preference';
import { createMeteoraRecoveryCoordinator } from '@/features/meteora/meteora.recovery';
import { meteoraContextWallet, walletCanSend } from '@/features/meteora/meteora.wallet-send';
import { getMeteoraPreviewBlocker, getMeteoraPreviewCta } from '@/features/meteora/meteora.preview-cta';
import { isEmptyTokenAmount, validateMeteoraPositionDraft } from '@/features/meteora/meteora.position-validation';
import { useMeteoraSheet } from './use-meteora-sheet';
import { styles } from './meteora.pool-screen.styles';
import { MeteoraDepositFooter } from './components/MeteoraDepositFooter';
import { meteoraPoolPositionToWallet } from './meteora.pool-positions';
import { getAllPoolPositions } from './meteora.all-positions';
import { presetBounds, RANGE_PRESETS, type RangePreset, applyDefaultTokenRange, getPositionTokenMode, getRangeSide, getRangeTitleLabel } from '@/features/meteora/meteora.position-range';
import { createMeteoraPositionCostKey, getMeteoraPositionCostShape } from '@/features/meteora/meteora.position-cost';
import {
  getMeteoraLiquidityDistribution,
  getMeteoraOwnLiquidityPreview,
  getMeteoraPoolLiquidityDistribution,
  getMeteoraSdkLiquidityDistribution,
} from '@/features/meteora/meteora.liquidity-distribution';
import { rangeShiftPatch } from '@/features/meteora/meteora.range-drag';
import {
  amountFromBalance,
  autoFillPatch,
  canUseMeteoraBalanceShortcut,
  exceedsBalance,
  getMeteoraPoolLiquidityViewport,
  centeredBinViewport,
  getMeteoraPoolStateSnapshotKey,
  mergePositionDraftPatch,
  meteoraFloorPriceToBin,
  meteoraNativeShortfall,
  priceDeltaLabel,
  rangeBinDeltaPatch,
  rangePoolBinAdjustment,
  rangePoolBinShiftPatch,
  nextMeteoraChartBinViewport,
  rangeChartBinGeometry,
  reciprocalPrice,
  tokenAmountPatch,
  tokenQuoteLabel,
} from '@/features/meteora/meteora.position-form';
import { MeteoraBack } from './components/MeteoraBack';
import { meteoraClient } from '@/features/meteora/meteora.client';
import { meteoraPhaseTwoAdapter } from '@/features/meteora/meteora.form-execution';
import {
  EMPTY_LIMIT_DRAFT,
  EMPTY_POSITION_DRAFT,
  createCenteredRange,
  decimalToAtomic,
  formatPoolPrice,
  formatMeteoraRangePrice,
  normalizePoolPrice,
  isPositiveDecimal,
  previewSecondsRemaining,
  sanitizeDecimalInput,
  validateAmount,
  validateLimitPrice,
  type MeteoraExecutionTab,
  type MeteoraExecutionUpdate,
  type MeteoraLimitDraft,
  type MeteoraOperationState,
  type MeteoraPhaseTwoAdapter,
  type MeteoraPhaseTwoPreview,
  type MeteoraPositionDraft,
  type MeteoraPositionCostEstimate,
  type MeteoraPrepareContext,
} from '@/features/meteora/meteora.form';
import { meteoraPositionActionsAdapter } from '@/features/meteora/meteora.position-actions';
import { mintRef, resolveTokenIdentities, tokenIconUrl, useTokenIdentities } from '@/lib/token-identity';
import { useWallet } from '@/hooks/useWallet';
import { useMeteoraPositions } from '@/features/wallet/app-view/useMeteoraPositions';
import { ConnectionSheet } from '@/features/wallet/components/ConnectionSheet';
import { useConnectionSheet } from '@/features/wallet/components/useConnectionSheet';
import { walletBalanceClient } from '@/features/wallet/wallet.balance-client';
import { notifyWalletDataChanged, subscribeWalletDataChanged } from '@/features/wallet/wallet.refresh';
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

const PREVIEW_DEBOUNCE_MS = 240;
/** The cost reserve (rents and network fee) is always priced in native SOL. */
const METEORA_NATIVE_SYMBOL = 'SOL';

/** Narrow dev-fixture boundary; normal routes always use the connected wallet hook. */
export type MeteoraScreenWalletOverride = ReturnType<typeof useWallet>;

/**
 * #1163: the Create position sheet's result after handleExecute ends — the
 * view stays in the sheet (MeteoraCreateResult) instead of the old notices.
 * Set once from the execution's final state (confirmed reads success, a
 * thrown error reads error); the running action carries no result.
 */
type MeteoraPoolResult = { target?: PositionTarget; kind: MeteoraCreateResultKind; message: string; address?: string };

export function MeteoraPoolPhaseTwoScreen({
  poolAddress,
  positionAddress,
  adapter = meteoraPhaseTwoAdapter,
  client = meteoraClient,
  walletOverride,
  liquidityRefreshSignal,
}: {
  poolAddress: string;
  /**
   * When present, the screen opens directly in "add to existing position"
   * mode (beta action-sheet Add liquidity flow): goal, distribution, and
   * range selection are skipped since they're already fixed by the position,
   * and only the amount step is shown.
   */
  positionAddress?: string;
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
  const { visible, editing, setOpen } = useMeteoraSheet();
  const connectedWallet = useWallet();
  const wallet = walletOverride ?? connectedWallet;
  const walletReady = wallet.connected && !!wallet.address;
  const connectSheet = useConnectionSheet('solana');
  const requestId = useRef(0);
  const walletRef = useRef(wallet);
  const executionRunningRef = useRef(false);
  const recoveryCoordinatorRef = useRef<ReturnType<typeof createMeteoraRecoveryCoordinator> | null>(null);
  if (!recoveryCoordinatorRef.current) recoveryCoordinatorRef.current = createMeteoraRecoveryCoordinator();
  const recoveryCoordinator = recoveryCoordinatorRef.current;
  const defaultRangePoolRef = useRef<string | null>(null);
  const defaultRangeBoundsRef = useRef<{
    minPrice: string;
    maxPrice: string;
    xOnlyMaxPrice?: string;
    yOnlyMinPrice?: string;
  } | null>(null);
  const defaultRangePriceRef = useRef<string | null>(null);
  const rangeUserEditedRef = useRef(false);
  walletRef.current = wallet;

  const [pool, setPool] = useState<MeteoraPoolDetail | null>(null);
  const [iconReloadKey, setIconReloadKey] = useState(0);
  // #1095: the pool detail reading window behind the three windowed
  // numbers — the same control and default as Pools (#1091).
  const params = useLocalSearchParams<{ window?: MeteoraWindow }>();
  const poolWindow = METEORA_WINDOWS.find(value => value === params.window) ?? METEORA_DEFAULT_WINDOW;
  // #1123: the More section under the fee line — collapsed when the screen
  // opens, kept (open or closed) while the screen stays mounted.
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
  const activeTab: MeteoraExecutionTab = 'position';
  const [positionDraft, setPositionDraft] = useState<MeteoraPositionDraft>(EMPTY_POSITION_DRAFT);
  const [rangeChoice, setRangeChoice] = useState<RangePreset | 'Custom'>('Balanced');
  const [draggingRange, setDraggingRange] = useState(false);
  useEffect(() => {
    if (!editing) setDraggingRange(false);
  }, [editing]);
  const [rangeReadFailed, setRangeReadFailed] = useState(false);
  const [rangePoolState, setRangePoolState] = useState<MeteoraExecutionPoolState | null>(null);
  const [poolLiquidity, setPoolLiquidity] = useState<{
    key: string;
    poolAddress: string;
    bins: readonly MeteoraPoolBinLiquidity[];
    error: string | null;
    loading: boolean;
  } | null>(null);
  const [poolLiquidityNonce, setPoolLiquidityNonce] = useState(0);
  const [chartViewport, setChartViewport] = useState<{ poolAddress: string; minBinId: number; maxBinId: number } | null>(null);
  // Keep queued pointer edits available before React commits the next render.
  const positionDraftRef = useRef(positionDraft);
  positionDraftRef.current = positionDraft;
  const [limitDraft, setLimitDraft] = useState<MeteoraLimitDraft>(EMPTY_LIMIT_DRAFT);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [preparedPreview, setPreview] = useState<MeteoraPhaseTwoPreview | null>(null);
  const [autoFillQuote, setAutoFillQuote] = useState<{
    key: string;
    amountX: string;
    amountY: string;
  } | null>(null);
  const preview = walletReady && preparedPreview?.walletAddress === wallet.address ? preparedPreview : null;
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewRetryNonce, setPreviewRetryNonce] = useState(0);
  const [quoteRenewal, setQuoteRenewal] = useState(0);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewBlocker, setPreviewBlocker] = useState<string | null>(null);
  const [review, setReview] = useState<MeteoraPositionReview | null>(null);
  // #1162 send-back: true from the swipe's confirm until the run leaves the
  // busy states — it keeps the review step mounted so the swipe shows the
  // getMeteoraPreviewCta busy label, then the review closes.
  const [reviewClosing, setReviewClosing] = useState(false);
  const [operationState, setOperationState] = useState<MeteoraOperationState>('editing');
  const [transactionStep, setTransactionStep] = useState<Pick<MeteoraExecutionUpdate, 'currentStep' | 'totalSteps'>>({});
  const operationStateRef = useRef(operationState);
  operationStateRef.current = operationState;
  const [operationMessage, setOperationMessage] = useState<string | null>(null);
  const [result, setResult] = useState<MeteoraPoolResult | null>(null);
  // #1163: the result's exits ("View position", "Back to pool", "Close",
  // "Close and check the position") close MarketScreen's sheet, which closes
  // itself exactly when the supplied actionSheet content is null.
  const [resultDismiss, setResultDismiss] = useState(false);
  const [checkedScope, setCheckedScope] = useState<string | null>(null);
  const [recoveryFailed, setRecoveryFailed] = useState(false);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  const [recoveryNonce, setRecoveryNonce] = useState(0);
  const [priceInverted] = useState(false);
  const [priceInputText, setPriceInputText] = useState<Partial<Record<'min' | 'max', string>>>({});
  const [clock, setClock] = useState(Date.now());
  const [walletBalanceNonce, setWalletBalanceNonce] = useState(0);
  const [costRetryNonce, setCostRetryNonce] = useState(0);
  const [positionCost, setPositionCost] = useState<{
    key: string;
    estimate: MeteoraPositionCostEstimate | null;
    error: string | null;
    loading: boolean;
  } | null>(null);
  const [nativeBalance, setNativeBalance] = useState<{
    key: string;
    value: string | null;
    error: string | null;
  } | null>(null);
  const walletPoolKey = pool && walletReady ? `${pool.address}:${wallet.address}` : null;
  recoveryCoordinator.setScope(walletPoolKey);
  const addModeKey = walletPoolKey && positionAddress ? `${walletPoolKey}:${positionAddress}` : null;
  const [walletBalances, setWalletBalances] = useState<{
    key: string;
    x: string | null;
    y: string | null;
    error?: string;
  } | null>(null);
  const walletBalanceX = walletBalances?.key === walletPoolKey ? walletBalances.x : null;
  const walletBalanceY = walletBalances?.key === walletPoolKey ? walletBalances.y : null;
  const walletBalanceError = walletBalances?.key === walletPoolKey ? walletBalances.error : null;
  const [addModeLookup, setAddModeLookup] = useState<{
    key: string;
    position: MeteoraPosition | null;
    error: string | null;
  } | null>(null);
  const addModePosition = addModeLookup?.key === addModeKey ? addModeLookup.position : null;
  const addModeError = addModeLookup?.key === addModeKey ? addModeLookup.error : null;

  // #1124: the other-tiers row ("Other <PAIR> tiers (N) ›" under the
  // positions block) and the tiers sheet it opens. The row needs the
  // pair's other-tier count before the sheet opens, so the pair's read
  // runs here once the pool lands: one listPoolsForPair call (the sheet's
  // own open-time read shares its cache entry). The count is
  // window-agnostic; the read still carries the chosen window so the
  // cached URL matches what the sheet will ask for. A failed read hides
  // the row — the pool screen's own failure surfaces stay.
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
  const { positions: walletMeteoraPositions } = useMeteoraPositions(walletAddressOrNull);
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

  useEffect(() => {
    if (!pool) return undefined;
    // Add-mode locks strategy and range to the existing position; skip the
    // fresh-position default-range calculation entirely.
    if (positionAddress) return undefined;
    const initialPool = defaultRangePoolRef.current !== pool.address;
    defaultRangePoolRef.current = pool.address;
    if (initialPool) {
      defaultRangeBoundsRef.current = null;
      setRangeChoice('Balanced');
      setRangeReadFailed(false);
      setRangePoolState(null);
    }
    defaultRangePriceRef.current = pool.currentPrice;
    if (initialPool) rangeUserEditedRef.current = false;

    // A rounded display price can snap to 71 bins. Keep the last exact
    // bounds during refresh until the SDK supplies the new active bin.
    const fallbackRange = initialPool || !adapter.getDefaultRange
      ? createCenteredRange(pool.currentPrice, pool.binStep)
      : null;
    if (fallbackRange) {
      defaultRangeBoundsRef.current = {
        minPrice: fallbackRange.requestedMinPrice,
        maxPrice: fallbackRange.requestedMaxPrice,
      };
      if (!rangeUserEditedRef.current && !executionRunningRef.current
        && !isBusyOperation(operationStateRef.current) && operationStateRef.current !== 'success') {
        setPositionDraft((current) => applyDefaultTokenRange({
          draft: current,
          bounds: { minPrice: fallbackRange.requestedMinPrice, maxPrice: fallbackRange.requestedMaxPrice },
          currentPrice: pool.currentPrice,
          rangeEdited: rangeUserEditedRef.current,
          fixedRange: false,
          tokenXDecimals: pool.tokenX.decimals,
          tokenYDecimals: pool.tokenY.decimals,
        }));
        setPreview(null);
        setPreviewError(null);
        setOperationMessage(null);
        setOperationState('editing');
      }
    }

    if (!adapter.getDefaultRange) return undefined;
    let cancelled = false;
    void adapter.getDefaultRange(pool).then((range) => {
      if (cancelled) return;
      defaultRangeBoundsRef.current = {
        minPrice: range.requestedMinPrice,
        maxPrice: range.requestedMaxPrice,
        xOnlyMaxPrice: range.xOnlyMaxPrice,
        yOnlyMinPrice: range.yOnlyMinPrice,
      };
      setRangeReadFailed(false);
      const currentPrice = range.currentPrice ?? pool.currentPrice;
      defaultRangePriceRef.current = currentPrice;
      if (Number.isInteger(range.activeBinId) && range.currentPrice) {
        setRangePoolState({
          poolAddress: pool.address,
          activeBinId: range.activeBinId!,
          protocolMinBinId: range.protocolMinBinId,
          protocolMaxBinId: range.protocolMaxBinId,
          activePrice: range.currentPrice,
          binStep: pool.binStep,
          tokenX: pool.tokenX,
          tokenY: pool.tokenY,
          refreshedAt: new Date().toISOString(),
        });
      }
      if (rangeUserEditedRef.current || executionRunningRef.current
        || isBusyOperation(operationStateRef.current) || operationStateRef.current === 'success') return;
      setPositionDraft((current) => applyDefaultTokenRange({
        draft: current,
        bounds: defaultRangeBoundsRef.current,
        currentPrice,
        rangeEdited: rangeUserEditedRef.current,
        fixedRange: false,
        tokenXDecimals: pool.tokenX.decimals,
        tokenYDecimals: pool.tokenY.decimals,
      }));
      setPreview(null);
      setPreviewError(null);
      setOperationMessage(null);
      setOperationState('editing');
    }).catch(() => {
      if (!cancelled) setRangeReadFailed(true);
      // Retain the existing bounds until the next refresh.
    });
    return () => {
      cancelled = true;
    };
  }, [adapter, pool, positionAddress]);

  // Resolve the same exact SDK bin boundaries used for validation. This stays
  // available for over-wide drafts so the UI can report e.g. 71 selected bins.
  const selectedLiquidityWindow = useMemo(() => {
    if (!pool || !rangePoolState || !positionDraft.requestedMinPrice || !positionDraft.requestedMaxPrice) return null;
    try {
      const range = resolveManualRangeForDisplay(
        rangePoolState, positionDraft.requestedMinPrice, positionDraft.requestedMaxPrice,
      );
      return {
        minBinId: range.minBinId, maxBinId: range.maxBinId, binCount: range.binCount,
        executableMinPrice: range.executableMinPrice, executableMaxPrice: range.executableMaxPrice,
      };
    } catch {
      return null;
    }
  }, [pool, rangePoolState, positionDraft.requestedMinPrice, positionDraft.requestedMaxPrice]);

  // Keep a compact viewport stable as a gesture translates a range. It expands
  // only when a selected endpoint leaves the current window.
  useEffect(() => {
    if (!pool || !selectedLiquidityWindow) {
      setChartViewport(null);
      return;
    }
    setChartViewport((previous) => {
      const prior = previous?.poolAddress === pool.address
        ? { minBinId: previous.minBinId, maxBinId: previous.maxBinId } : null;
      const next = nextMeteoraChartBinViewport(selectedLiquidityWindow, prior);
      return next ? { poolAddress: pool.address, ...next } : null;
    });
  }, [pool?.address, selectedLiquidityWindow?.minBinId, selectedLiquidityWindow?.maxBinId]);

  const effectiveChartViewport = useMemo(() => {
    if (!selectedLiquidityWindow || !rangePoolState) return null;
    const centered = centeredBinViewport(selectedLiquidityWindow, rangePoolState.activeBinId);
    if (centered) return centered;
    return chartViewport && chartViewport.poolAddress === pool?.address
      ? { minBinId: chartViewport.minBinId, maxBinId: chartViewport.maxBinId }
      : nextMeteoraChartBinViewport(selectedLiquidityWindow);
  }, [chartViewport, pool?.address, selectedLiquidityWindow, rangePoolState]);
  const poolLiquidityViewport = useMemo(
    () => getMeteoraPoolLiquidityViewport(selectedLiquidityWindow, effectiveChartViewport),
    [selectedLiquidityWindow, effectiveChartViewport],
  );
  const poolLiquidityRequestKey = pool && poolLiquidityViewport
    ? `${pool.address}:${poolLiquidityViewport.minBinId}:${poolLiquidityViewport.maxBinId}:${poolLiquidityNonce}`
    : null;

  // This is a wallet-independent, cancellable SDK read for every canonical
  // bin currently visible in the retained viewport. A far-translated range
  // therefore cannot show old or invented-zero lower bars in its margin.
  useEffect(() => {
    if (!editing) return;
    if (!pool || !adapter.getPoolLiquidity || !selectedLiquidityWindow) {
      setPoolLiquidity(null);
      return undefined;
    }
    if (!poolLiquidityViewport || !poolLiquidityRequestKey) {
      setPoolLiquidity({
        key: `${pool.address}:viewport-too-wide:${poolLiquidityNonce}`,
        poolAddress: pool.address,
        bins: [],
        error: 'Visible liquidity window is too wide to load safely.',
        loading: false,
      });
      return undefined;
    }
    const key = poolLiquidityRequestKey;
    let cancelled = false;
    setPoolLiquidity({ key, poolAddress: pool.address, bins: [], error: null, loading: true });
    const timer = setTimeout(() => void adapter.getPoolLiquidity!(pool.address, poolLiquidityViewport.minBinId, poolLiquidityViewport.maxBinId).then((result) => {
      if (cancelled) return;
      setPoolLiquidity({ key, poolAddress: pool.address, bins: result.bins, error: null, loading: false });
      const activePrice = result.activePrice;
      if (activePrice && Number.isInteger(result.activeBinId)) {
        setRangePoolState((current) => {
          if (!current || current.poolAddress !== pool.address
            || (current.activeBinId === result.activeBinId && current.activePrice === activePrice)) return current;
          return { ...current, activeBinId: result.activeBinId, activePrice, refreshedAt: new Date().toISOString() };
        });
      }
    }).catch((error) => {
      if (!cancelled) setPoolLiquidity({
        key, poolAddress: pool.address, bins: [],
        error: error instanceof Error ? error.message : 'Pool liquidity is unavailable.', loading: false,
      });
    }), 100);
    return () => { cancelled = true; clearTimeout(timer); };
    // The key includes both viewport bounds. Editing amounts or changing a
    // preset within that viewport must not trigger another liquidity read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, adapter, pool?.address, !!selectedLiquidityWindow, poolLiquidityRequestKey, poolLiquidityNonce, liquidityRefreshSignal]);

  // A successful SDK preview is the authoritative active-bin/price snapshot.
  // Updating it changes local snapping and chart markers without replacing a
  // manually edited requested range.
  useEffect(() => {
    const state = preview?.poolState;
    if (!state || state.poolAddress !== pool?.address) return;
    setRangePoolState((current) => (
      current?.poolAddress === state.poolAddress
      && current.activeBinId === state.activeBinId
      && current.activePrice === state.activePrice
        ? current
        : state
    ));
  }, [preview?.poolState, pool?.address]);

  // Add-mode: load the existing position so its range/distribution can be
  // shown as fixed context (TC-DETAIL-008) instead of re-asking goal,
  // distribution, or range.
  useEffect(() => {
    if (!pool || !positionAddress || !walletReady || !addModeKey) return undefined;
    let cancelled = false;
    setAddModeLookup(null);
    (async () => {
      try {
        const result = await getAllPoolPositions(pool.address, wallet.address!);
        if (cancelled) return;
        if (result.freshness.state === 'stale') throw new Error('Refresh this position before adding funds.');
        const { visible } = meteoraPositionSync.reconcile(wallet.address!, pool.address, result.data.items);
        const match = visible.find((item) => item.address === positionAddress && !item.isClosed);
        if (!match) {
          setAddModeLookup({
            key: addModeKey,
            position: null,
            error: 'This position could not be found. It may have been closed.',
          });
          return;
        }
        setAddModeLookup({ key: addModeKey, position: match, error: null });
        setRangePoolState(match.activeBinId != null && match.activePrice ? {
          poolAddress: pool.address, activeBinId: match.activeBinId, activePrice: match.activePrice,
          binStep: pool.binStep, tokenX: pool.tokenX, tokenY: pool.tokenY,
          refreshedAt: new Date().toISOString(),
        } : null);
        setPositionDraft((current) => ({
          ...current,
          preset: 'manual',
          requestedMinPrice: match.minPrice,
          requestedMaxPrice: match.maxPrice,
        }));
      } catch (error) {
        if (cancelled) return;
        setAddModeLookup({
          key: addModeKey,
          position: null,
          error: error instanceof Error ? error.message : 'This position could not be loaded.',
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pool, positionAddress, walletReady, wallet.address, addModeKey]);

  // Load balances on connection and wallet refresh, before amount entry.
  // Retries are bounded; obsolete wallet/pool responses cannot update the row.
  useEffect(() => {
    if (!pool || !walletReady || !walletPoolKey || !adapter.getWalletBalances) {
      setWalletBalances(null);
      return undefined;
    }
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    setWalletBalances(null);
    const walletAddress = wallet.address!;
    const MAX_ATTEMPTS = 3;
    const RETRY_DELAY_MS = 800;

    const attempt = (attemptNumber: number) => {
      void adapter.getWalletBalances!(pool, walletAddress).then((balances) => {
        if (cancelled) return;
        const resolvedX = balances.x ?? null;
        const resolvedY = balances.y ?? null;
        if ((resolvedX === null || resolvedY === null) && attemptNumber < MAX_ATTEMPTS) {
          retryTimer = setTimeout(() => {
            if (!cancelled) attempt(attemptNumber + 1);
          }, RETRY_DELAY_MS * attemptNumber);
          return;
        }
        setWalletBalances({ key: walletPoolKey, x: resolvedX ?? 'Unavailable', y: resolvedY ?? 'Unavailable' });
      }).catch(() => {
        if (cancelled) return;
        if (attemptNumber < MAX_ATTEMPTS) {
          retryTimer = setTimeout(() => {
            if (!cancelled) attempt(attemptNumber + 1);
          }, RETRY_DELAY_MS * attemptNumber);
          return;
        }
        setWalletBalances({
          key: walletPoolKey,
          x: 'Unavailable',
          y: 'Unavailable',
          error: 'Wallet balances are unavailable. Pull down to retry.',
        });
      });
    };
    attempt(1);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [adapter, pool, wallet.address, walletReady, walletPoolKey, walletBalanceNonce]);

  useEffect(() => {
    if (!walletReady) return undefined;
    return subscribeWalletDataChanged(() => {
      walletBalanceClient.clearCache();
      setWalletBalanceNonce((nonce) => nonce + 1);
      if (!executionRunningRef.current) setPreview(null);
    });
  }, [walletReady, wallet.address]);

  const costShape = getMeteoraPositionCostShape(
    positionDraft,
    pool?.tokenX.decimals ?? 9,
    pool?.tokenY.decimals ?? 6,
  );
  const { inputToken: costInputToken, depositMode: costDepositMode } = costShape;
  const costInputKey = useMemo(() => createMeteoraPositionCostKey({
    poolAddress: pool?.address,
    walletAddress: wallet.address,
    freshness: freshness?.servedAt,
    minPrice: positionDraft.requestedMinPrice,
    maxPrice: positionDraft.requestedMaxPrice,
    strategy: positionDraft.strategy,
    inputToken: costInputToken,
    depositMode: costDepositMode,
    retry: costRetryNonce,
  }), [pool?.address, wallet.address, freshness?.servedAt, positionDraft.requestedMinPrice,
    positionDraft.requestedMaxPrice, positionDraft.strategy, costInputToken, costDepositMode, costRetryNonce]);
  const costRangeValid = useMemo(() => {
    if (!rangePoolState || !positionDraft.requestedMinPrice || !positionDraft.requestedMaxPrice) return false;
    try {
      snapRangeToPoolState(rangePoolState, {
        kind: 'manual', minPrice: positionDraft.requestedMinPrice, maxPrice: positionDraft.requestedMaxPrice,
      });
      return true;
    } catch { return false; }
  }, [rangePoolState, positionDraft.requestedMinPrice, positionDraft.requestedMaxPrice]);

  // Costs are not a preview: they stay available for MAX and native-fee
  // validation while the amount draft is empty, invalid, or balance-blocked.
  useEffect(() => {
    if (!editing) return;
    if (!pool || !freshness || !walletReady || positionAddress || !adapter.getPositionCostEstimate || !costRangeValid) {
      setPositionCost(null);
      return undefined;
    }
    let cancelled = false;
    const controller = new AbortController();
    setPositionCost({ key: costInputKey, estimate: null, error: null, loading: true });
    const timeout = setTimeout(() => {
      void adapter.getPositionCostEstimate!({
        signal: controller.signal, pool, poolFreshness: freshness, walletAddress: wallet.address,
        wallet: executionWallet(wallet), connection: wallet.connection,
        getWalletSnapshot: () => executionWallet(walletRef.current),
      }, {
        minPrice: positionDraft.requestedMinPrice, maxPrice: positionDraft.requestedMaxPrice,
        strategy: positionDraft.strategy, inputToken: costInputToken, depositMode: costDepositMode,
      }).then((estimate) => {
        if (!cancelled) setPositionCost({ key: costInputKey, estimate, error: null, loading: false });
      }).catch((error) => {
        if (!cancelled) setPositionCost({
          key: costInputKey, estimate: null,
          error: meteoraPreparationErrorMessage(error, 'Native cost estimate is unavailable.'), loading: false,
        });
      });
    }, 150);
    return () => { cancelled = true; controller.abort(); clearTimeout(timeout); };
  }, [editing, adapter, pool, freshness, walletReady, wallet.address, wallet.connection, positionAddress, costInputKey, costRangeValid,
    positionDraft.requestedMinPrice, positionDraft.requestedMaxPrice, positionDraft.strategy, costInputToken, costDepositMode]);

  useEffect(() => {
    if (!walletReady || !wallet.address || !adapter.getNativeBalance) {
      setNativeBalance(null);
      return undefined;
    }
    const key = `${wallet.address}:${walletBalanceNonce}`;
    let cancelled = false;
    void adapter.getNativeBalance(wallet.address).then((value) => {
      if (!cancelled) setNativeBalance({ key, value, error: null });
    }).catch((error) => {
      if (!cancelled) setNativeBalance({ key, value: null, error: error instanceof Error ? error.message : 'Native SOL balance is unavailable.' });
    });
    return () => { cancelled = true; };
  }, [adapter, walletReady, wallet.address, walletBalanceNonce]);

  const currentPositionCost = positionCost?.key === costInputKey ? positionCost : null;
  const nativeBalanceKey = wallet.address ? `${wallet.address}:${walletBalanceNonce}` : null;
  const currentNativeBalance = nativeBalance?.key === nativeBalanceKey ? nativeBalance.value : null;
  const nativeSolX = pool?.tokenX.address === 'So11111111111111111111111111111111111111112';
  const nativeSolY = pool?.tokenY.address === 'So11111111111111111111111111111111111111112';
  const isCreatingPosition = !positionAddress;
  // A current SDK preview describes the transaction we will ask the wallet to
  // sign, so its complete cost snapshot wins everywhere. If it could not price
  // that transaction, do not quietly permit it using a surrogate range quote.
  const effectivePositionCost = isCreatingPosition && preview
    ? preview.nativeReserve !== null && preview.nativeReserve !== undefined
      ? { costs: preview.costs, nativeReserve: preview.nativeReserve, transactionCount: preview.transactionCount }
      : null
    : currentPositionCost?.estimate ?? null;
  const nativeReserve = isCreatingPosition ? effectivePositionCost?.nativeReserve ?? null : null;
  const anyPositionAmount = isPositiveDecimal(positionDraft.amountX) || isPositiveDecimal(positionDraft.amountY);
  const nativeCostInsufficient = isCreatingPosition && anyPositionAmount && nativeReserve !== null
    && exceedsBalance(nativeReserve, currentNativeBalance);
  // A cost estimate must describe this exact wallet/range/strategy before it is
  // allowed to open the review sheet.  This is intentionally independent from
  // preview state so invalid amounts cannot clear the MAX reservation.
  const nativeCostReady = !isCreatingPosition || !anyPositionAmount || (
    !!effectivePositionCost
    && (!preview && currentPositionCost?.key === costInputKey
      ? !currentPositionCost.loading && !currentPositionCost.error
      : !!preview)
    && nativeReserve !== null
    && currentNativeBalance !== null
    && !nativeCostInsufficient
  );

  useEffect(() => {
    if (
      !visible || !pool
      || !freshness
      || !walletReady
      || !adapter.recoverPending
      || executionRunningRef.current
    ) {
      return undefined;
    }
    const attempt = recoveryCoordinator.beginAttempt();
    if (!attempt) return undefined;
    setRecoveryFailed(false);
    setCheckedScope(null);
    const currentWallet = walletRef.current;
    void adapter.recoverPending({
      pool,
      poolFreshness: freshness,
      walletAddress: wallet.address,
      wallet: executionWallet(currentWallet),
      connection: currentWallet.connection,
      getWalletSnapshot: () => executionWallet(walletRef.current),
    }, (update) => {
      if (!attempt.isCurrent()) return;
      setOperationState(update.state);
      setOperationMessage(update.message);
    }).then((result) => {
      if (!attempt.isCurrent()) return;
      setCheckedScope(walletPoolKey);
      if (!result) {
        setOperationState(state => ['submitted', 'syncing', 'partial'].includes(state) ? 'editing' : state);
        return;
      }
      if (result.state === 'confirmed') setOperationState(result.resourceAddress && !positionAddress ? 'success' : 'editing');
      else if (result.state === 'syncing') setOperationState('syncing');
      else if (result.state === 'partial') setOperationState('partial');
      else if (result.state === 'cancelled') setOperationState('editing');
      else setOperationState('submitted');
      setOperationMessage(result.message);
      if (result.state === 'confirmed') {
        notifyWalletDataChanged();
        if (result.resourceAddress && !positionAddress) {
          setResult({
            kind: 'success', message: result.message, address: result.resourceAddress,
            target: wallet.address ? { walletAddress: wallet.address, poolAddress: pool.address,
              poolName: pool.pair, address: result.resourceAddress, confirmed: true } : undefined,
          });
        }
      }
      if (result.state === 'syncing' || result.state === 'submitted') {
        attempt.retry(() => {
          setRecoveryNonce((value) => value + 1);
        });
      }
    }).catch((error) => {
      if (!attempt.isCurrent()) return;
      setOperationState('error');
      setRecoveryFailed(true);
      setOperationMessage(error instanceof Error ? error.message : 'Pending transaction recovery failed');
    });
    return () => attempt.cancel();
  }, [
    visible, adapter,
    freshness,
    pool,
    wallet.address,
    walletReady,
    wallet.connection,
    wallet.source,
    recoveryNonce,
    recoveryCoordinator,
  ]);

  // Only visible age labels need a ticking clock. The review only changes
  // once, at expiry. Rendering the entire chart every second stalls swipes.
  const needsClock = refreshing || retrying || !!loadFailureKind;
  useEffect(() => {
    if (!needsClock) return;
    setClock(Date.now());
    const interval = setInterval(() => setClock(Date.now()), 1_000);
    return () => clearInterval(interval);
  }, [needsClock]);

  useEffect(() => {
    if (!preview) return;
    const delay = Date.parse(preview.expiresAt) - Date.now();
    if (!Number.isFinite(delay) || delay <= 0) {
      setClock(Date.now());
      return;
    }
    const expiry = setTimeout(() => setClock(Date.now()), delay + 1);
    return () => clearTimeout(expiry);
  }, [preview]);

  const onRefresh = useCallback(async () => {
    if (isBusyOperation(operationState) || executionRunningRef.current) return;
    setRefreshing(true);
    walletBalanceClient.clearCache();
    invalidatePreview();
    await loadPool({ clearCache: true });
    setWalletBalanceNonce((nonce) => nonce + 1);
    setRefreshing(false);
  }, [loadPool, operationState]);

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

  const positionValidation = useMemo(() => validateMeteoraPositionDraft({
    draft: positionDraft,
    tokenX: pool?.tokenX ?? { symbol: 'token X', decimals: 9 },
    tokenY: pool?.tokenY ?? { symbol: 'token Y', decimals: 6 },
    addMode: !!addModePosition,
    poolState: rangePoolState,
  }), [positionDraft, pool, addModePosition, rangePoolState]);
  const amountXError = touched.amountX ? positionValidation.amountXError : null;
  const amountYError = touched.amountY ? positionValidation.amountYError : null;
  const localRangeError = positionValidation.rangeError;
  const limitAmountError = validateAmount(
    limitDraft.amount,
    limitFundingToken(pool, limitDraft.side)?.decimals ?? 9,
    !!touched.limitAmount,
  );
  const limitPriceError = validateLimitPrice(
    limitDraft.requestedPrice,
    pool?.currentPrice ?? null,
    limitDraft.side,
    !!touched.limitPrice,
  );

  const positionLocallyValid = !!pool
    && (!positionAddress || !!addModePosition)
    && positionValidation.valid;

  const limitLocallyValid = !!pool
    && !!limitDraft.amount
    && !!limitDraft.requestedPrice
    && !validateAmount(
      limitDraft.amount,
      limitFundingToken(pool, limitDraft.side)?.decimals ?? 9,
      true,
    )
    && !validateLimitPrice(
      limitDraft.requestedPrice,
      pool.currentPrice,
      limitDraft.side,
      true,
    );
  const locallyValid = activeTab === 'position' ? positionLocallyValid : limitLocallyValid;

  const previewInputKey = useMemo(
    () => JSON.stringify({
      activeTab,
      positionDraft,
      limitDraft,
      poolAddress: pool?.address,
      freshness: freshness?.servedAt,
      wallet: wallet.address,
      walletReady,
      addModePosition: addModePosition?.address,
      walletBalanceNonce,
      previewRetryNonce,
    }),
    [
      activeTab,
      freshness?.servedAt,
      limitDraft,
      pool?.address,
      positionDraft,
      wallet.address,
      walletReady,
      addModePosition,
      walletBalanceNonce,
      previewRetryNonce,
    ],
  );
  const sdkPoolStateKey = getMeteoraPoolStateSnapshotKey(rangePoolState);
  const preparedInputKey = useRef<string | null>(null);
  const previewPoolStateCurrent = !preview?.poolState || !sdkPoolStateKey
    || getMeteoraPoolStateSnapshotKey(preview.poolState) === sdkPoolStateKey;

  // Do not spend an SDK preview request when the wallet rows already prove the
  // draft cannot be funded.  Auto-Fill requires both pool balances, so a zero
  // calculated-side balance is also conclusive before its live quote lands.
  const locallyKnownInsufficient = useMemo(() => {
    if (!pool || !walletReady) return false;
    const xPositive = isPositiveDecimal(positionDraft.amountX);
    const yPositive = isPositiveDecimal(positionDraft.amountY);
    const xReserve = isCreatingPosition && nativeSolX ? nativeReserve ?? '0' : '0';
    const yReserve = isCreatingPosition && nativeSolY ? nativeReserve ?? '0' : '0';
    if ((xPositive && exceedsBalance(positionDraft.amountX, walletBalanceX, false, xReserve))
      || (yPositive && exceedsBalance(positionDraft.amountY, walletBalanceY, false, yReserve))) return true;
    const autoFillSourceX = positionDraft.autoFill && positionDraft.fundingMode === 'both' && xPositive
      && isEmptyTokenAmount(positionDraft.amountY);
    const autoFillSourceY = positionDraft.autoFill && positionDraft.fundingMode === 'both' && yPositive
      && isEmptyTokenAmount(positionDraft.amountX);
    return (autoFillSourceX && walletBalanceY !== null && /^0(?:\.0+)?$/.test(walletBalanceY))
      || (autoFillSourceY && walletBalanceX !== null && /^0(?:\.0+)?$/.test(walletBalanceX))
      || nativeCostInsufficient;
  }, [pool, walletReady, positionDraft, walletBalanceX, walletBalanceY, isCreatingPosition, nativeSolX, nativeSolY, nativeReserve, nativeCostInsufficient]);

  useEffect(() => {
    if (!editing || draggingRange || operationState === 'success' || isBusyOperation(operationState) || executionRunningRef.current) return undefined;
    if (!pool || !freshness || !walletReady || !locallyValid || locallyKnownInsufficient) {
      setPreview(null);
      setPreviewLoading(false);
      if (locallyKnownInsufficient) {
        setPreviewError('Insufficient wallet balance for this deposit.');
        setPreviewBlocker('Insufficient balance');
      }
      return undefined;
    }
    if (positionAddress && !addModePosition) {
      // Waiting on the existing position to load before an add-mode preview
      // can be prepared.
      setPreview(null);
      setPreviewLoading(false);
      return undefined;
    }
    // Mirroring the new quote's own active bin into the chart must not
    // discard it. A different chart snapshot or edited input still requotes.
    if (preview && preparedInputKey.current === previewInputKey && previewPoolStateCurrent
      && previewSecondsRemaining(preview) > 0) return undefined;
    let cancelled = false;
    const controller = new AbortController();
    setPreview(null);
    setPreviewError(null);
    setPreviewLoading(true);
    setPreviewBlocker(null);
    setOperationState('preparing');
    const timeout = setTimeout(async () => {
      try {
        const context = {
          pool,
          signal: controller.signal,
          poolFreshness: freshness,
          walletAddress: wallet.address,
          wallet: executionWallet(wallet),
          connection: wallet.connection,
          getWalletSnapshot: () => executionWallet(walletRef.current),
        };
        let nextPreview: MeteoraPhaseTwoPreview;
        if (addModePosition) {
          nextPreview = await prepareAddModePreview(context, addModePosition, positionDraft, pool, adapter);
        } else {
          nextPreview = activeTab === 'position'
            ? await adapter.preparePosition(context, positionDraft, (amounts) => {
              if (!cancelled) setAutoFillQuote({ key: previewInputKey, ...amounts });
            })
            : await adapter.prepareLimitOrder(context, limitDraft);
        }
        if (cancelled) return;
        if (inlineCreate && !(previewSecondsRemaining(nextPreview) > 0)) {
          throw new Error('The quote was already out of date. Refresh to check the amounts.');
        }
        preparedInputKey.current = previewInputKey;
        setPreview(nextPreview);
        setOperationState(nextPreview.canExecute ? 'ready' : 'editing');
      } catch (error) {
        if (cancelled) return;
        setPreviewError(meteoraPreparationErrorMessage(error));
        setPreviewBlocker(getMeteoraPreviewBlocker(error));
        setOperationState('error');
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timeout);
    };
  // previewInputKey is a stable serialized representation of every preview input.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, draggingRange, previewInputKey, sdkPoolStateKey, locallyValid, locallyKnownInsufficient, walletReady, adapter, positionAddress, addModePosition, quoteRenewal]);

  const previewExpired = !!preview && previewSecondsRemaining(preview) <= 0;
  const stalePool = freshness?.state === 'stale' || !!loadFailureKind ||
    (isCreatingPosition && rangeReadFailed);

  const pair = pool ? `${pool.tokenX.symbol} / ${pool.tokenY.symbol}` : 'Pool';

  const updatePosition = useCallback((
    patch: Partial<MeteoraPositionDraft> | ((current: MeteoraPositionDraft) => Partial<MeteoraPositionDraft>),
    options?: { resetRange?: boolean; rangeEdited?: boolean },
  ) => {
    const manualRangeEdit = options?.rangeEdited || (typeof patch !== 'function'
      && (patch.requestedMinPrice !== undefined || patch.requestedMaxPrice !== undefined));
    if (manualRangeEdit) setRangeChoice('Custom');
    const rangeEdited = options?.resetRange ? false : manualRangeEdit || rangeUserEditedRef.current;
    const bounds = defaultRangeBoundsRef.current;
    const currentPrice = defaultRangePriceRef.current ?? pool?.currentPrice ?? null;
    const current = positionDraftRef.current;
    let next = mergePositionDraftPatch(current, typeof patch === 'function' ? patch(current) : patch);
    const tokenXDecimals = pool?.tokenX.decimals ?? 9;
    const tokenYDecimals = pool?.tokenY.decimals ?? 6;
    const changedMode = getPositionTokenMode(current, tokenXDecimals, tokenYDecimals)
      !== getPositionTokenMode(next, tokenXDecimals, tokenYDecimals);
    const validation = validateMeteoraPositionDraft({
      draft: next,
      tokenX: pool?.tokenX ?? { symbol: 'token X', decimals: tokenXDecimals },
      tokenY: pool?.tokenY ?? { symbol: 'token Y', decimals: tokenYDecimals },
      addMode: !!positionAddress,
      poolState: rangePoolState,
    });
    if (options?.resetRange || (changedMode && !validation.amountXError && !validation.amountYError)) {
      next = applyDefaultTokenRange({
        draft: next,
        bounds,
        currentPrice,
        rangeEdited,
        fixedRange: !!positionAddress,
        tokenXDecimals,
        tokenYDecimals,
      });
    }
    next = mergePositionDraftPatch(current, next);
    if (options?.resetRange) rangeUserEditedRef.current = false;
    if (next === current) return false;
    rangeUserEditedRef.current = !!rangeEdited;
    positionDraftRef.current = next;
    setPositionDraft(next);
    invalidatePreview();
    return true;
  }, [pool, positionAddress, rangePoolState]);

  const updateLimit = useCallback((patch: Partial<MeteoraLimitDraft>) => {
    setLimitDraft((current) => ({ ...current, ...patch }));
    invalidatePreview();
  }, []);

  function invalidatePreview() {
    setPreview(null);
    setPreviewError(null);
    setOperationMessage(null);
    setOperationState('editing');
  }

  const markTouched = useCallback((field: string) => {
    setTouched((current) => ({ ...current, [field]: true }));
  }, []);

  // #1149: the very first open has Auto-Fill on; afterwards the sheet opens
  // with the last choice. The stored flag never blocks the sheet, and the one
  // read only seeds a draft the user has not started editing.
  const autoFillSeededRef = useRef(false);
  useEffect(() => {
    if (positionAddress || autoFillSeededRef.current) return undefined;
    void loadMeteoraAutoFillPreference().then((autoFill) => {
      if (autoFillSeededRef.current) return;
      autoFillSeededRef.current = true;
      if (autoFill) updatePosition((current) => current.autoFill ? current : { ...current, autoFill: true });
    }).catch(() => {
      autoFillSeededRef.current = true;
    });
    return undefined;
  }, [positionAddress, updatePosition]);

  const balanceX = walletReady ? walletBalanceX ?? preview?.spendableBalanceX ?? null : null;
  const balanceY = walletReady ? walletBalanceY ?? preview?.spendableBalanceY ?? null : null;
  const rawCurrentPrice = rangePoolState?.activePrice ?? preview?.currentPrice ?? pool?.currentPrice ?? null;
  const chartCurrentPrice = normalizePoolPrice(rawCurrentPrice);
  // #1151: a range wholly on one side of the price, compared by bin. While the
  // range sits on one side the title names the token; a range the person edited
  // by hand dims the token that cannot go in until the range comes back around
  // the price. The typed one-token default stays a normal row, so only a
  // hand-edited range dims (rangeUserEditedRef).
  const rangeSide = useMemo(() => (addModePosition ? null : getRangeSide({
    minPrice: positionDraft.requestedMinPrice,
    maxPrice: positionDraft.requestedMaxPrice,
    currentPrice: chartCurrentPrice,
    binStep: rangePoolState?.binStep ?? pool?.binStep ?? 1,
  })), [addModePosition, positionDraft.requestedMinPrice, positionDraft.requestedMaxPrice, chartCurrentPrice, rangePoolState?.binStep, pool?.binStep]);
  const rangeHandEdited = !addModePosition && rangeUserEditedRef.current;
  const rangeDimY = rangeSide === 'x_only' && rangeHandEdited; // wholly above: USDC cannot go in
  const rangeDimX = rangeSide === 'y_only' && rangeHandEdited; // wholly below: SOL cannot go in
  const autoFillActive = positionDraft.autoFill && positionDraft.fundingMode === 'both' && !addModePosition;
  const calculatedX = autoFillActive && isEmptyTokenAmount(positionDraft.amountX)
    && !positionValidation.amountXError && isPositiveDecimal(positionDraft.amountY) && !positionValidation.amountYError
    && !rangeDimX;
  const calculatedY = autoFillActive && isEmptyTokenAmount(positionDraft.amountY)
    && !positionValidation.amountYError && isPositiveDecimal(positionDraft.amountX) && !positionValidation.amountXError
    && !rangeDimY;
  const currentAutoFillQuote = autoFillQuote?.key === previewInputKey ? autoFillQuote : null;
  const estimatedAmounts = useMemo(() => estimateAutoFillAmounts({
    draft: { ...positionDraft, autoFill: autoFillActive },
    currentPrice: rawCurrentPrice,
    binStep: rangePoolState?.binStep ?? pool?.binStep ?? 1,
    tokenXDecimals: pool?.tokenX.decimals ?? 9,
    tokenYDecimals: pool?.tokenY.decimals ?? 9,
  }), [positionDraft, autoFillActive, rawCurrentPrice, rangePoolState?.binStep, pool?.binStep, pool?.tokenX.decimals, pool?.tokenY.decimals]);
  const quotedAmountX = preview?.requiredAmountX ?? currentAutoFillQuote?.amountX;
  const quotedAmountY = preview?.requiredAmountY ?? currentAutoFillQuote?.amountY;
  const estimatedX = calculatedX && !quotedAmountX && !!estimatedAmounts;
  const estimatedY = calculatedY && !quotedAmountY && !!estimatedAmounts;
  const autoFillPendingLabel = previewLoading ? 'Calculating…' : previewError ? 'Quote unavailable' : 'Waiting for quote';
  const displayedAmountX = rangeDimX ? ''
    : calculatedX ? quotedAmountX ?? estimatedAmounts?.amountX ?? '' : positionDraft.amountX;
  const displayedAmountY = rangeDimY ? ''
    : calculatedY ? quotedAmountY ?? estimatedAmounts?.amountY ?? '' : positionDraft.amountY;
  const insufficientX = exceedsBalance(displayedAmountX, balanceX, estimatedX, nativeSolX ? nativeReserve ?? '0' : '0');
  const insufficientY = exceedsBalance(displayedAmountY, balanceY, estimatedY, nativeSolY ? nativeReserve ?? '0' : '0');
  const nativeShortcutReadyX = canUseMeteoraBalanceShortcut({
    isNative: !!nativeSolX, isCreating: isCreatingPosition, nativeReserve, nativeBalance: currentNativeBalance,
  });
  const nativeShortcutReadyY = canUseMeteoraBalanceShortcut({
    isNative: !!nativeSolY, isCreating: isCreatingPosition, nativeReserve, nativeBalance: currentNativeBalance,
  });
  // #1149 shortcuts: MAX keeps the native set-aside back, 50%/25% split the
  // plain balance. The native MAX stays dim while the banner cannot price the
  // set-aside; the percent shortcuts never need it.
  const usableShortcut = (amount: string | null, nativeReady: boolean) => !!amount && isPositiveDecimal(amount) && nativeReady;
  const maxAmountX = amountFromBalance(nativeSolX ? currentNativeBalance : balanceX, pool?.tokenX.decimals ?? 9, 1, nativeSolX ? nativeReserve ?? '0' : '0');
  const maxAmountY = amountFromBalance(nativeSolY ? currentNativeBalance : balanceY, pool?.tokenY.decimals ?? 6, 1, nativeSolY ? nativeReserve ?? '0' : '0');
  const canMaxX = usableShortcut(maxAmountX, nativeShortcutReadyX);
  const canMaxY = usableShortcut(maxAmountY, nativeShortcutReadyY);
  const canHalfX = usableShortcut(amountFromBalance(nativeSolX ? currentNativeBalance : balanceX, pool?.tokenX.decimals ?? 9, 2), true);
  const canHalfY = usableShortcut(amountFromBalance(nativeSolY ? currentNativeBalance : balanceY, pool?.tokenY.decimals ?? 6, 2), true);
  const canQuarterX = usableShortcut(amountFromBalance(nativeSolX ? currentNativeBalance : balanceX, pool?.tokenX.decimals ?? 9, 4), true);
  const canQuarterY = usableShortcut(amountFromBalance(nativeSolY ? currentNativeBalance : balanceY, pool?.tokenY.decimals ?? 6, 4), true);
  // #1149 cost banner: the native top-up when the wallet cannot fund the
  // amount plus the set-aside, computed from the displayed amounts.
  const nativeAmountOnSheet = nativeSolX ? displayedAmountX : nativeSolY ? displayedAmountY : '';
  const nativeShortfall = activeTab === 'position' && isCreatingPosition && pool && walletReady
    ? meteoraNativeShortfall(nativeAmountOnSheet, currentNativeBalance, nativeReserve)
    : null;
  // A current SDK preview that could not price its own transaction.
  const actualPreviewCostUnavailable = isCreatingPosition && !!preview
    && (preview.nativeReserve === null || preview.nativeReserve === undefined);
  // The dollar value of the amount at the row's right; a token priced in a
  // USD stable converts directly, otherwise the pooled quote label stands in.
  const secondaryValueX = pool
    ? (calculatedX && !displayedAmountX ? autoFillPendingLabel
      : isPositiveDecimal(displayedAmountX) && chartCurrentPrice
        ? (/^USD/.test(pool.tokenX.symbol)
          ? `$${Number(displayedAmountX).toFixed(2)}`
          : /^USD/.test(pool.tokenY.symbol)
            ? `$${(Number(displayedAmountX) * Number(chartCurrentPrice)).toFixed(2)}`
            : undefined)
        : undefined)
      ?? tokenQuoteLabel(displayedAmountX, chartCurrentPrice, 'x', pool.tokenY.symbol)
    : undefined;
  const secondaryValueY = pool
    ? (calculatedY && !displayedAmountY ? autoFillPendingLabel
      : isPositiveDecimal(displayedAmountY) && chartCurrentPrice
        ? (/^USD/.test(pool.tokenY.symbol)
          ? `$${Number(displayedAmountY).toFixed(2)}`
          : /^USD/.test(pool.tokenX.symbol)
            ? `$${(Number(displayedAmountY) / Number(chartCurrentPrice)).toFixed(2)}`
            : undefined)
        : undefined)
      ?? tokenQuoteLabel(displayedAmountY, chartCurrentPrice, 'y', pool.tokenX.symbol)
    : undefined;
  const quoteLabel = pool
    ? priceInverted ? `${pool.tokenX.symbol}/${pool.tokenY.symbol}` : `${pool.tokenY.symbol}/${pool.tokenX.symbol}`
    : '';
  const displayCurrentPrice = priceInverted ? reciprocalPrice(chartCurrentPrice) : chartCurrentPrice ?? '';
  const displayMinPrice = priceInverted ? reciprocalPrice(positionDraft.requestedMaxPrice) : positionDraft.requestedMinPrice;
  const displayMaxPrice = priceInverted ? reciprocalPrice(positionDraft.requestedMinPrice) : positionDraft.requestedMaxPrice;
  const canonicalChartMinPrice = selectedLiquidityWindow?.executableMinPrice
    ?? preview?.executableMinPrice ?? positionDraft.requestedMinPrice;
  const canonicalChartMaxPrice = selectedLiquidityWindow?.executableMaxPrice
    ?? preview?.executableMaxPrice ?? positionDraft.requestedMaxPrice;
  const chartMinPrice = priceInverted ? reciprocalPrice(canonicalChartMaxPrice) : canonicalChartMinPrice;
  const chartMaxPrice = priceInverted ? reciprocalPrice(canonicalChartMinPrice) : canonicalChartMaxPrice;
  const chartGeometry = useMemo(() => (
    rangePoolState && selectedLiquidityWindow && effectiveChartViewport
      ? rangeChartBinGeometry({
        activeBinId: rangePoolState.activeBinId,
        minBinId: selectedLiquidityWindow.minBinId,
        maxBinId: selectedLiquidityWindow.maxBinId,
        viewport: effectiveChartViewport,
        inverted: priceInverted,
      })
      : null
  ), [rangePoolState, selectedLiquidityWindow, effectiveChartViewport, priceInverted]);
  // The bounded visible viewport is small enough to keep one screen column
  // per canonical bin. Grouping 70 bins into 56 columns aliases Spot's equal
  // per-bin allocation into an artificial jagged pattern.
  const chartBarCount = chartGeometry
    ? chartGeometry.domainMaxBin - chartGeometry.domainMinBin + 1
    : undefined;
  const depositTokenMode = getPositionTokenMode(positionDraft, pool?.tokenX.decimals ?? 9, pool?.tokenY.decimals ?? 6, !!positionAddress);
  const sdkAllocationReady = !!preview?.strategyAllocation && !!chartGeometry && !!rangePoolState;
  // The live preview carries the official SDK allocator, including active-bin
  // reserve mix and strategy math. Editing before a preview uses the labeled
  // estimate below and never substitutes it into execution.
  const liquidityDistribution = useMemo(() => sdkAllocationReady && chartGeometry && rangePoolState
    ? getMeteoraSdkLiquidityDistribution({
      allocations: preview.strategyAllocation!,
      minBinId: chartGeometry.domainMinBin,
      maxBinId: chartGeometry.domainMaxBin,
      activeBinId: rangePoolState.activeBinId,
      activePrice: rangePoolState.activePrice,
      binStep: rangePoolState.binStep,
      tokenXDecimals: pool?.tokenX.decimals ?? 9,
      tokenYDecimals: pool?.tokenY.decimals ?? 6,
      inverted: priceInverted,
      barCount: chartBarCount,
      selectedBinWindow: selectedLiquidityWindow
        ? { minBinId: selectedLiquidityWindow.minBinId, maxBinId: selectedLiquidityWindow.maxBinId }
        : null,
    })
    : getMeteoraLiquidityDistribution({
    strategy: addModePosition ? 'spot' : positionDraft.strategy,
    mode: depositTokenMode,
    amountX: displayedAmountX,
    amountY: displayedAmountY,
    tokenXDecimals: pool?.tokenX.decimals ?? 9,
    tokenYDecimals: pool?.tokenY.decimals ?? 6,
    currentPrice: chartCurrentPrice ?? '',
    minPrice: canonicalChartMinPrice,
    maxPrice: canonicalChartMaxPrice,
    binStep: rangePoolState?.binStep ?? pool?.binStep ?? 1,
    inverted: priceInverted,
    barCount: chartBarCount,
      domainMinBin: chartGeometry && rangePoolState ? chartGeometry.domainMinBin - rangePoolState.activeBinId : undefined,
      domainMaxBin: chartGeometry && rangePoolState ? chartGeometry.domainMaxBin - rangePoolState.activeBinId : undefined,
    }), [
    sdkAllocationReady, preview?.strategyAllocation, rangePoolState, chartGeometry, chartBarCount,
    addModePosition, positionDraft.strategy, depositTokenMode, displayedAmountX, displayedAmountY,
    pool?.tokenX.decimals, pool?.tokenY.decimals, pool?.binStep, chartCurrentPrice,
    canonicalChartMinPrice, canonicalChartMaxPrice, priceInverted,
    selectedLiquidityWindow,
  ]);
  // The top preview layer: the person's own liquidity inside the selected
  // range, one bar per bin, shaped and side-scaled by the allocation.
  const ownLiquidityPreview = useMemo(() => {
    // Empty amounts have no allocation. Show the selected shape on the
    // actual grid until a quote supplies the funded weights.
    const shape = !anyPositionAmount && chartGeometry && selectedLiquidityWindow && rangePoolState
      && selectedLiquidityWindow.binCount <= METEORA_BETA_MAX_POSITION_BINS
      ? priceInverted ? {
        first: chartGeometry.domainMaxBin - selectedLiquidityWindow.maxBinId,
        last: chartGeometry.domainMaxBin - selectedLiquidityWindow.minBinId,
        price: chartGeometry.domainMaxBin - rangePoolState.activeBinId,
      } : {
        first: selectedLiquidityWindow.minBinId - chartGeometry.domainMinBin,
        last: selectedLiquidityWindow.maxBinId - chartGeometry.domainMinBin,
        price: rangePoolState.activeBinId - chartGeometry.domainMinBin,
      } : null;
    return getMeteoraOwnLiquidityPreview({
      bars: liquidityDistribution.bars,
      strategy: addModePosition ? 'spot' : positionDraft.strategy,
      selectedColumns: liquidityDistribution.selectedColumns ?? shape,
    });
  }, [liquidityDistribution, addModePosition, positionDraft.strategy, anyPositionAmount,
    rangePoolState, selectedLiquidityWindow, chartGeometry, priceInverted]);
  const currentPoolLiquidity = poolLiquidityRequestKey && poolLiquidity?.key === poolLiquidityRequestKey
    ? poolLiquidity : null;
  const poolLiquidityState = poolLiquidityViewport
    ? !currentPoolLiquidity || currentPoolLiquidity.loading ? 'loading'
      : currentPoolLiquidity.error ? 'error' : undefined
    : selectedLiquidityWindow ? 'error' : undefined;
  const poolLiquidityBars = useMemo(() => getMeteoraPoolLiquidityDistribution({
    bins: poolLiquidityState ? [] : currentPoolLiquidity?.bins ?? [],
    minBinId: chartGeometry?.domainMinBin ?? 0,
    maxBinId: chartGeometry?.domainMaxBin ?? 0,
    currentPrice: chartCurrentPrice ?? '',
    tokenXDecimals: pool?.tokenX.decimals ?? 9,
    tokenYDecimals: pool?.tokenY.decimals ?? 6,
    inverted: priceInverted,
    barCount: liquidityDistribution.bars.length,
  }), [currentPoolLiquidity, poolLiquidityState, chartGeometry, chartCurrentPrice,
    pool?.tokenX.decimals, pool?.tokenY.decimals, priceInverted, liquidityDistribution.bars.length]);
  const liveBinCount = selectedLiquidityWindow?.binCount ?? null;
  const executionBusy = isBusyOperation(operationState);
  const inlineCreate = isCreatingPosition && activeTab === 'position';
  const awaitingRecovery = inlineCreate && !!adapter.recoverPending && !!walletPoolKey && checkedScope !== walletPoolKey;
  // Renew only a visible, otherwise valid draft. An expired response stops
  // at the explicit error above, never a background retry loop.
  useEffect(() => {
    if (editing && inlineCreate && previewExpired && !executionBusy && !review && !result
      && !stalePool && !draggingRange && !previewLoading && !previewError && !executionRunningRef.current) {
      setQuoteRenewal(n => n + 1);
    }
  }, [editing, inlineCreate, previewExpired, executionBusy, review, result, stalePool, draggingRange, previewLoading, previewError]);

  function changeAmount(side: 'x' | 'y', value: string) {
    if (!pool || executionBusy) return;
    updatePosition((current) => tokenAmountPatch(
      { ...current, autoFill: current.autoFill && current.fundingMode === 'both' && !addModePosition },
      side,
      sanitizeDecimalInput(value, side === 'x' ? pool.tokenX.decimals : pool.tokenY.decimals),
    ));
  }

  function fillFromBalance(side: 'x' | 'y', kind: 'max' | 'half' | 'quarter') {
    if (!pool) return;
    const isNativeSide = side === 'x' ? nativeSolX : nativeSolY;
    // MAX on the native token keeps the banner's set-aside back and does
    // nothing until that reserve is priced (#1149); the percent shortcuts
    // split the plain balance and never reserve.
    if (isNativeSide && kind === 'max' && !canUseMeteoraBalanceShortcut({
      isNative: true, isCreating: isCreatingPosition, nativeReserve, nativeBalance: currentNativeBalance,
    })) return;
    const amount = amountFromBalance(
      isNativeSide ? currentNativeBalance : side === 'x' ? balanceX : balanceY,
      side === 'x' ? pool.tokenX.decimals : pool.tokenY.decimals,
      kind === 'max' ? 1 : kind === 'half' ? 2 : 4,
      isNativeSide && kind === 'max' ? nativeReserve ?? '0' : '0',
    );
    if (amount !== null && isPositiveDecimal(amount)) {
      changeAmount(side, amount);
      markTouched(side === 'x' ? 'amountX' : 'amountY');
    }
  }

  /** Tapping a worked-out ("auto") amount makes it the typed anchor; the other
   *  token is recomputed and takes the "auto" tag instead (#1149). A shortcut
   *  press counts as typing through changeAmount already. */
  function takeOverAutoAmount(side: 'x' | 'y') {
    if (!pool || executionBusy) return;
    const displayed = side === 'x' ? displayedAmountX : displayedAmountY;
    const calculated = side === 'x' ? calculatedX : calculatedY;
    if (!calculated || !isPositiveDecimal(displayed)) return;
    changeAmount(side, displayed);
  }

  function toggleAutoFill(autoFill: boolean) {
    if (executionBusy) return;
    updatePosition((current) => autoFillPatch(current, autoFill, { amountX: quotedAmountX, amountY: quotedAmountY }));
    setTouched((current) => ({ ...current, amountX: false, amountY: false }));
    // #1149: the create sheet remembers the last Auto-Fill choice on the phone.
    if (!positionAddress) void saveMeteoraAutoFillPreference(autoFill);
  }

  function changeRangePrice(edge: 'min' | 'max', value: string) {
    if (positionAddress || executionBusy) return;
    const text = sanitizeDecimalInput(value, 36);
    setPriceInputText((current) => ({ ...current, [edge]: text }));
    const canonicalEdge = priceInverted ? edge === 'min' ? 'max' : 'min' : edge;
    updatePosition({
      preset: 'manual',
      [canonicalEdge === 'min' ? 'requestedMinPrice' : 'requestedMaxPrice']: priceInverted ? reciprocalPrice(text) : text,
    });
  }

  function blurRangePrice(edge: 'min' | 'max') {
    markTouched('range');
    const typed = priceInputText[edge];
    if (typed && pool && !positionAddress && !executionBusy) {
      // A price must sit on a bin edge, so what was typed floors to the edge at
      // or below it when the field loses focus (bin step 10: 58.5 becomes the
      // 58.45… bin shown as 58.45 — meteora.ag behavior). The percent, the bin
      // count, the preview and a worked-out amount update through the draft.
      const canonicalTyped = priceInverted ? reciprocalPrice(typed) : typed;
      const snapped = meteoraFloorPriceToBin(
        canonicalTyped,
        rangePoolState,
        pool.currentPrice,
        pool.binStep,
      );
      if (snapped && snapped !== canonicalTyped) {
        const canonicalEdge = priceInverted ? edge === 'min' ? 'max' : 'min' : edge;
        updatePosition({
          preset: 'manual',
          [canonicalEdge === 'min' ? 'requestedMinPrice' : 'requestedMaxPrice']: snapped,
        });
      }
    }
    if (!localRangeError) setPriceInputText((current) => ({ ...current, [edge]: undefined }));
  }

  function adjustRangePrice(edge: 'min' | 'max', deltaBins: number) {
    if (!pool || positionAddress || executionBusy) return 0;
    setPriceInputText({});
    markTouched('range');
    const canonicalEdge = priceInverted ? edge === 'min' ? 'max' : 'min' : edge;
    const canonicalDelta = priceInverted ? -deltaBins : deltaBins;
    if (rangePoolState) {
      const adjustment = rangePoolBinAdjustment(positionDraftRef.current, {
        poolState: rangePoolState, edge: canonicalEdge, deltaBins: canonicalDelta,
      });
      if (!adjustment || !updatePosition(adjustment.patch, { rangeEdited: true })) return 0;
      return priceInverted ? -adjustment.delta : adjustment.delta;
    }
    const changed = updatePosition((current) => rangeBinDeltaPatch(current, {
        currentPrice: pool.currentPrice, binStep: pool.binStep, edge: canonicalEdge, deltaBins: canonicalDelta,
      }), { rangeEdited: true });
    return changed ? deltaBins : 0;
  }

  function shiftRange(deltaBins: number) {
    if (!pool || positionAddress || executionBusy) return 0;
    setPriceInputText({});
    markTouched('range');
    const changed = updatePosition((current) => rangePoolState
      ? rangePoolBinShiftPatch(current, rangePoolState, priceInverted ? -deltaBins : deltaBins)
      : rangeShiftPatch(current, pool.binStep, priceInverted ? -deltaBins : deltaBins), { rangeEdited: true });
    return changed ? deltaBins : 0;
  }

  function chooseRange(name: RangePreset) {
    if (!pool || positionAddress || executionBusy || !rangePoolState ||
      rangePoolState.poolAddress !== pool.address || RANGE_PRESETS[name] > METEORA_BETA_MAX_POSITION_BINS) return;
    const bounds = presetBounds(rangePoolState, name);
    if (!bounds) return;
    setChartViewport(null);
    setPriceInputText({});
    setTouched(current => ({ ...current, range: false }));
    updatePosition({ preset: 'manual', requestedMinPrice: bounds.requestedMinPrice,
      requestedMaxPrice: bounds.requestedMaxPrice });
    rangeUserEditedRef.current = true;
    setRangeChoice(name);
  }

  const handleExecute = useCallback(async () => {
    if (!pool || !freshness || executionRunningRef.current || isBusyOperation(operationState)) return;
    if (!walletReady) return;
    if (positionAddress && !addModePosition) return;
    if (stalePool || previewExpired) {
      await onRefresh();
      return;
    }
    if (!walletCanSend(wallet)) {
      setOperationState('error');
      setOperationMessage('This wallet can view Meteora, but it cannot sign Solana transactions.');
      return;
    }
    if (!preview || previewExpired || stalePool || !preview.canExecute || !nativeCostReady || !previewPoolStateCurrent) return;
    executionRunningRef.current = true;
    // Invalidate an earlier recovery callback before the wallet flow starts.
    const execution = recoveryCoordinator.beginExecution();
    let executionResultState: string | null = null;
    setTransactionStep({});
    let receiptShown = false;
    let added = false;
    const confirmAdd = (signature?: string) => {
      if (added || !addModePosition || !wallet.address) return;
      added = true;
      const { requiredAmountX: x, requiredAmountY: y } = preview;
      meteoraPositionSync.managed(wallet.address,
        meteoraPoolPositionToWallet(addModePosition, pool.address, pool.pair),
        'add', signature, x && y ? { x, y } : undefined);
    };
    setOperationState('building');
    setOperationMessage('Preparing transaction…');
    try {
      const context = {
        pool,
        poolFreshness: freshness,
        walletAddress: wallet.address,
        wallet: executionWallet(wallet),
        connection: wallet.connection,
        getWalletSnapshot: () => executionWallet(walletRef.current),
      };
      const result = addModePosition
        ? await meteoraPositionActionsAdapter.executeAdd(
          context,
          preview.sourcePreview as Awaited<ReturnType<typeof meteoraPositionActionsAdapter.prepareAdd>>,
          (update: MeteoraExecutionUpdate) => {
            if (!execution.isCurrent()) return;
            if (update.confirmedMutation && !added) {
              confirmAdd(update.confirmedMutation.signature);
              notifyWalletDataChanged();
            }
            setOperationState(update.state);
            setOperationMessage(update.message);
          },
        )
        : await adapter.execute(
          context,
          preview,
          (update) => {
            if (!execution.isCurrent() || receiptShown) return;
            setOperationState(update.state);
            setTransactionStep({ currentStep: update.currentStep, totalSteps: update.totalSteps });
            setOperationMessage(update.message);
            const opened = update.confirmedPosition;
            if (!opened || preview.kind !== 'position' || opened.pool !== pool.address
              || opened.wallet !== context.walletAddress || opened.wallet !== walletRef.current.address) return;
            meteoraPositionSync.created(opened, pool.pair, preview);
            notifyWalletDataChanged();
            if (!inlineCreate) return;
            // The controller keeps its execution lock and pending record until
            // reconciliation finishes. Let the user inspect the real address now.
            receiptShown = true;
            setResult({
              kind: 'syncing', address: opened.address, message: 'Refreshing position data…',
              target: { walletAddress: opened.wallet, poolAddress: opened.pool, poolName: pool.pair,
                address: opened.address, confirmed: true },
            });
          },
        );
      executionResultState = result.state;
      if (!execution.isCurrent()) return;
      if (receiptShown) {
        // Never reopen a dismissed receipt or turn a confirmed signature
        // into a retryable deposit if the background lookup fails.
        if (result.state === 'confirmed') {
          setOperationState(previous => previous === 'syncing' ? 'success' : previous);
          setResult(previous => previous?.kind === 'syncing' && previous.address === result.resourceAddress
            ? { ...previous, kind: 'success', message: result.message } : previous);
        } else {
          executionResultState = 'syncing';
        }
        return;
      }
      if (result.state === 'cancelled' && inlineCreate) {
        setReview(null);
        setInlineNotice(result.message);
        setOperationState('editing');
        setPreview(null);
        setPreviewRetryNonce(n => n + 1);
        return;
      }
      if (result.state === 'submitted') {
        setOperationState('submitted');
      } else if (result.state === 'syncing') {
        setOperationState('syncing');
      } else if (result.state === 'partial') {
        setOperationState('partial');
      } else if (result.state === 'cancelled') {
        setOperationState('editing');
      } else {
        setOperationState('success');
      }
      setOperationMessage(result.message);
      if ((result.state === 'confirmed' || result.state === 'syncing') && result.resourceAddress && !addModePosition
        && preview.kind === 'position' && context.walletAddress) {
        meteoraPositionSync.created({
          wallet: context.walletAddress, pool: pool.address, address: result.resourceAddress, signature: result.signature,
        }, pool.pair, preview);
      } else if (result.state === 'confirmed' || result.state === 'syncing') {
        confirmAdd(result.signature);
      }
      if (result.state === 'confirmed' || result.state === 'syncing') notifyWalletDataChanged();
      // #1163: the result stays in the sheet — confirmed reads success, the
      // other adapter states carry their own words as kind.
      setResult({
        target: (result.state === 'confirmed' || result.state === 'syncing') && context.walletAddress && preview.kind === 'position' ? {
          walletAddress: context.walletAddress, poolAddress: pool.address, poolName: pool.pair,
          address: result.resourceAddress ?? positionAddress ?? undefined, confirmed: true,
        } : undefined,
        kind: result.state === 'confirmed' ? 'success' : result.state,
        address: result.state === 'confirmed' || result.state === 'syncing' ? result.resourceAddress : undefined,
        message: result.message,
      });
    } catch (error) {
      if (!execution.isCurrent()) return;
      if (receiptShown) {
        executionResultState = 'syncing';
        return;
      }
      setOperationState('error');
      setOperationMessage(error instanceof Error ? error.message : 'The transaction could not be completed');
      setResult({
        kind: 'error',
        message: error instanceof Error ? error.message : 'The transaction could not be completed',
      });
    } finally {
      executionRunningRef.current = false;
      if (!execution.isCurrent()) {
        setOperationState('editing');
        setOperationMessage(null);
        setResult(null);
      }
      if (execution.finish(executionResultState)) {
        setRecoveryNonce((value) => value + 1);
      }
    }
  }, [
    adapter,
    inlineCreate,
    freshness,
    pool,
    preview,
    previewExpired,
    onRefresh,
    stalePool,
    wallet,
    walletReady,
    addModePosition,
    positionAddress,
    operationState,
    nativeCostReady,
    previewPoolStateCurrent,
    recoveryCoordinator,
  ]);

  const nativeCostBlocker = activeTab === 'position' && isCreatingPosition && anyPositionAmount
    ? !preview && currentPositionCost?.loading ? 'Calculating native cost'
      : !preview && currentPositionCost?.error ? 'Retry native cost estimate'
        : nativeReserve === null ? 'Native cost estimate unavailable'
          : currentNativeBalance === null ? nativeBalance?.error ? 'Retry native SOL balance' : 'Checking native SOL balance'
            // A funded wallet but a shortfall against the amount plus the
            // set-aside is the cost banner's "Add {n} SOL to continue" (#1149).
            : null
    : null;
  const shortfallCta = activeTab === 'position' && isCreatingPosition && nativeShortfall
    ? `Add ${nativeShortfall} ${METEORA_NATIVE_SYMBOL} to continue`
    : null;
  const retryNativeCost = () => {
    setReview(null);
    setPreview(null);
    setPreviewError(null);
    setPreviewBlocker(null);
    setCostRetryNonce((value) => value + 1);
    setPreviewRetryNonce((value) => value + 1);
  };
  const cta = getMeteoraPreviewCta({
    loading,
    poolAvailable: !!pool,
    activeTab,
    positionFundingMode: positionDraft.fundingMode,
    locallyValid,
    formBlocker: activeTab === 'position'
      ? positionAddress && !addModePosition ? 'Loading position…' : positionValidation.blockerLabel
      : limitAmountError ? 'Fix order amount' : limitPriceError ? 'Fix target price' : null,
    executionBlocker: !previewPoolStateCurrent ? 'Refreshing SDK price' : shortfallCta ?? nativeCostBlocker,
    insufficientBalance: (insufficientX || insufficientY) && !shortfallCta,
    preview,
    previewError,
    previewBlocker,
    previewLoading,
    previewExpired,
    stalePool: !!stalePool,
    walletConnected: walletReady,
    walletSupported: walletCanSend(wallet),
    operationState,
    addMode: !!addModePosition,
  });
  const canReview = walletReady && !cta.disabled && !executionBusy && !stalePool
    && !previewError && !previewExpired && !!preview?.canExecute && previewPoolStateCurrent;
  const missingCost = inlineCreate && preview ? missingDepositCost(preview) : null;
  const inlineReview: MeteoraPositionReview | null = inlineCreate && preview && pool && wallet.address &&
    preparedInputKey.current === previewInputKey && !missingCost && !stalePool && locallyValid && !previewExpired
    ? {
      pool, preview, inputKey: previewInputKey, walletAddress: wallet.address,
      amountX: preview.requiredAmountX ?? displayedAmountX, amountY: preview.requiredAmountY ?? displayedAmountY,
      strategy: positionDraft.strategy, inverted: priceInverted, addMode: false,
      costs: preview.costs, transactionCount: preview.transactionCount,
    } : null;
  const consent = inlineReview ? depositConsentKey(inlineReview) : null;
  const readyToSwipe = editing && !draggingRange && canReview && nativeCostReady && !awaitingRecovery && !recoveryFailed && !result &&
    !refreshing && !retrying && !!inlineReview && !walletBalanceError;
  const currentSwipe = useRef<{ key: string; preview: MeteoraPhaseTwoPreview } | null>(null);
  currentSwipe.current = readyToSwipe && consent && preview ? { key: consent, preview } : null;

  function confirmInline() {
    const current = currentSwipe.current;
    if (!current || !inlineReview || executionRunningRef.current ||
        current.preview !== inlineReview.preview || current.key !== depositConsentKey(inlineReview) ||
        walletRef.current.address !== inlineReview.walletAddress || positionDraftRef.current !== positionDraft ||
        !isMeteoraReviewCurrent(inlineReview, preview, {
          inputKey: previewInputKey, poolAddress: pool?.address ?? null,
          walletAddress: walletRef.current.address, ready: readyToSwipe,
        })) return;
    currentSwipe.current = null;
    Keyboard.dismiss();
    setInlineNotice(null);
    setReview(inlineReview);
    void handleExecute();
  }

  const reviewCurrent = isMeteoraReviewCurrent(review, preview, {
    inputKey: previewInputKey,
    poolAddress: pool?.address ?? null,
    walletAddress: walletReady ? wallet.address : null,
    ready: canReview,
  });
  const reviewBlocker = !review || reviewCurrent ? null : previewExpired
    ? 'This quote expired. Go back to refresh and review the updated position.'
    : 'The position details changed. Go back and review the updated quote.';
  // #1162: the step's "Set aside" line reuses the #1149 cost banner's two
  // values — A is the effective estimate's nativeReserve (the "Total native
  // required" row's source) and B its refundable sum — shown exactly as the
  // banner shows them, never recomputed here.
  const reviewSetAside = review && effectivePositionCost?.nativeReserve
    ? `${effectivePositionCost.nativeReserve} ${METEORA_NATIVE_SYMBOL}`
    : null;
  const reviewComesBack = review && reviewSetAside
    ? meteoraRefundableNativeSum(review.costs ?? review.preview.costs, METEORA_NATIVE_SYMBOL)
    : null;
  // While the action runs the swipe shows getMeteoraPreviewCta's busy label
  // for the current operation state.
  const reviewBusyLabel = cta.busy ? cta.label : null;
  // While that run is active the step stays mounted: staleness and the
  // blocker must not disable the swipe — the busy label shows instead.
  const reviewActionBusy = reviewClosing && reviewBusyLabel !== null;
  // #1149: the reviewable create sheet surfaces the CTA label ("Review"); add
  // mode keeps its existing "Review position" button copy.
  const footerLabel = !walletReady ? 'Connect wallet' : canReview
    ? addModePosition ? 'Review position' : cta.label
    : cta.label;
  const footerDisabled = walletReady && cta.disabled;
  const footerBusy = walletReady && cta.busy;
  const ctaForeground = footerDisabled && operationState !== 'success' && operationState !== 'error'
    ? METEORA_COLORS.textDim
    : METEORA_COLORS.onAccent;

  useEffect(() => {
    if (review && (!walletReady || wallet.address !== review.walletAddress || pool?.address !== review.pool.address)) {
      setReview(null);
    }
  }, [review, walletReady, wallet.address, pool?.address]);

  // #1162 send-back: the review step stays mounted while its action runs so
  // the swipe shows getMeteoraPreviewCta's busy label. #1163: when the run
  // leaves the busy states the result view replaces the review in the sheet —
  // the review object itself stays, so the strip's Retry can return to the
  // same Review view while its preview is still current.
  useEffect(() => {
    if (!reviewClosing || cta.busy) return;
    setReviewClosing(false);
  }, [reviewClosing, cta.busy]);

  // #1163: a pool change ends the shown result — the sheet falls back to the
  // review or the form (the review's own currentness check covers staleness).
  useEffect(() => {
    setResult(null);
    setInlineNotice(null);
  }, [walletPoolKey]);

  function handlePrimaryAction() {
    if (!walletReady) {
      connectSheet.open('solana');
      return;
    }
    if (cta.disabled || inlineCreate) return;
    if (!stalePool && previewExpired && isCreatingPosition) {
      setReview(null);
      setPreviewRetryNonce((value) => value + 1);
      return;
    }
    if (stalePool || previewExpired || previewError || !preview) {
      void onRefresh();
      return;
    }
    if (!canReview || !preview || !pool || !wallet.address) return;
    Keyboard.dismiss();
    // #1163: a new Review clears a standing result.
    setResult(null);
    setReview({
      pool,
      preview,
      inputKey: previewInputKey,
      walletAddress: wallet.address,
      amountX: preview.requiredAmountX ?? displayedAmountX,
      amountY: preview.requiredAmountY ?? displayedAmountY,
      strategy: addModePosition ? 'spot' : positionDraft.strategy,
      inverted: priceInverted,
      addMode: !!positionAddress,
      costs: effectivePositionCost?.costs ?? preview.costs,
      transactionCount: effectivePositionCost?.transactionCount ?? preview.transactionCount,
    });
  }

  function handleConfirmReview() {
    if (!nativeCostReady || !isMeteoraReviewCurrent(review, preview, {
      inputKey: previewInputKey,
      poolAddress: pool?.address ?? null,
      walletAddress: walletReady ? wallet.address : null,
      ready: canReview,
    })) return;
    // The review stays mounted while the action runs (the swipe carries the
    // busy label); the close happens when the run leaves the busy states.
    setReviewClosing(true);
    void handleExecute();
  }

  // ── Result view exits (#1163) ────────────────────────────────────────────────

  /** Reopen an empty editor after a completed deposit. */
  function dismissSuccessResult() {
    // A later pool refresh must not simulate the deposit we just submitted.
    if (review?.preview.kind === 'position') {
      setPositionDraft(current => ({ ...current, amountX: '', amountY: '' }));
      setAutoFillQuote(null);
      setTouched(current => ({ ...current, amountX: false, amountY: false }));
      setPreview(null);
    }
    setResult(null);
    setReview(null);
    setOperationState('editing');
    setOperationMessage(null);
    setResultDismiss(true);
  }

  /** "View position": close the sheet and open Your positions. */
  function handleResultViewPosition() {
    dismissSuccessResult();
    const target = result?.target;
    if (target?.address && target.walletAddress === wallet.address) {
      router.push({ pathname: '/markets/meteora/positions', params: {
        poolAddress: target.poolAddress, positionAddress: target.address, confirmed: '1',
      } });
    } else router.push('/markets/meteora/positions');
  }

  /** "Back to pool": close the sheet; the pool screen's "Your positions
   *  here" list reloads via the notifyWalletDataChanged the run already
   * fired (as today). */
  function handleResultBackToPool() {
    dismissSuccessResult();
  }

  /** Retry (cancelled, error): back to the Review view with the same preview
   * while it is still current, else to the form. */
  function handleResultRetry() {
    setResult(null);
    if (inlineCreate) {
      recoveryCoordinator.requestRecheck();
      setCheckedScope(null);
      setReview(null);
      setPreview(null);
      setPreviewRetryNonce(n => n + 1);
      setRecoveryNonce(n => n + 1);
    } else if (!reviewCurrent) setReview(null);
  }

  /** Close (cancelled, error): clear the result and close the sheet. */
  function handleResultClose() {
    if (inlineCreate) {
      handleResultRetry();
    } else {
      setResult(null);
      setReview(null);
    }
    setResultDismiss(true);
  }

  /** "Close and check the position" (partial, syncing, submitted): close the
   * sheet and open Your positions; no second submit is possible. */
  function handleResultCloseAndCheck() {
    if (result?.kind === 'syncing' && result.target) {
      handleResultViewPosition();
      return;
    }
    setResult(null);
    setReview(null);
    setResultDismiss(true);
    router.push('/markets/meteora/positions');
  }

  // The result view's dismissal closes MarketScreen's sheet: it renders the
  // action sheet gone for one commit, then drops the request.
  useEffect(() => {
    if (!resultDismiss) return;
    setResultDismiss(false);
  }, [resultDismiss]);

  // ── Shared-frame composition (#651) ─────────────────────────────────────────

  // #1095: the top of the screen is never empty — the four numbers block
  // (skeleton until the pool lands) above the chart, which mounts open.
  // #1110: the block escapes the screen gutter only for the price chart's
  // full-bleed canvas; the numbers block, the title, the timeframe row and
  // the legend stay inside the METEORA_SCREEN_MARGIN gutter.
  // #1126: the first load shows the pool's skeleton rows (price row, four
  // numbers, fee line, chart block, positions) while the header stays real;
  // a failed refresh with data on screen dims this content under the
  // could-not-load strip.
  const chartBody = (
    <View style={[styles.fullWidthChart, dimmedUnderStrip ? styles.dimmedBlock : null]}>
      {poolDetailState === 'loading-first-time' ? (
        <MeteoraPoolSkeleton />
      ) : pool && pool.address === poolAddress ? (
        <>
          <MeteoraPoolNumbers pool={pool} window={poolWindow} loading={!pool} />
          <PoolCharts key={`charts:${pool.address}`} pool={pool} adapter={adapter} inverted={priceInverted}
            refreshKey={walletBalanceNonce}>
            <MeteoraPriceChart
              poolAddress={pool.address}
              currentPrice={chartCurrentPrice}
              quoteLabel={quoteLabel}
              inverted={priceInverted}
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
      {addModeError ? (
        <InlineNotice tone="error" title="Position unavailable" message={addModeError} />
      ) : null}
      {positionAddress && walletReady && !addModePosition && !addModeError ? (
        <InlineNotice tone="pending" title="Loading your position…" message="Reading the position you are adding to." />
      ) : null}
      {previewError ? (
        <InlineNotice tone="error" title={previewBlocker ?? 'Preview unavailable'} message={previewError} />
      ) : null}
      {preview?.warnings.filter((warning) => warning.blocking && !(
        warning.code === 'INSUFFICIENT_TOKEN_BALANCE' && (insufficientX || insufficientY)
      )).map((warning) => (
        <InlineNotice
          key={warning.code}
          tone={warning.blocking ? 'error' : 'warning'}
          title={warning.blocking ? 'Action required' : 'Check before signing'}
          message={warning.message}
        />
      ))}
      {/* #1163: the old "Complete" / "Needs attention" / "Transaction status"
          notices and the on-screen "View transaction" link are gone; the
          create sheet's execution result now shows inside the sheet itself
          (MeteoraCreateResult, with the link under its buttons). */}
    </View>
  );

  // The moved position draft form — amount + range + distribution, with the
  // Review CTA beneath it. Edit here, review, then execute; the review step
  // and every execution guard are unchanged.
  const reviewCtaButton = (
    <Pressable
      onPress={handlePrimaryAction}
      disabled={footerDisabled}
      accessibilityRole="button"
      accessibilityLabel={footerLabel}
      accessibilityState={{
        disabled: footerDisabled,
        busy: footerBusy,
      }}
      style={({ pressed }) => [
        styles.cta,
        // #1149: the mock's 32 px gap between the Min/Max fields and the main
        // button = the range section's 16px bottom padding + the sheet's 8px
        // row gap + this 8px.
        activeTab === 'position' && styles.ctaGap,
        footerDisabled && styles.ctaDisabled,
        walletReady && operationState === 'success' && styles.ctaSuccess,
        walletReady && operationState === 'error' && styles.ctaError,
        pressed && !footerDisabled && styles.ctaPressed,
      ]}
    >
      {footerBusy ? (
        <ActivityIndicator size="small" color={ctaForeground} />
      ) : (
        <MaterialIcons
          name={
            !walletReady
              ? 'account-balance-wallet'
              : operationState === 'success'
              ? 'check-circle'
              : operationState === 'error'
                ? 'error-outline'
                : 'arrow-forward'
          }
          size={19}
          color={ctaForeground}
        />
      )}
      <Text style={[styles.ctaText, { color: ctaForeground }]}>{footerLabel}</Text>
    </Pressable>
  );

  // ── Result view model (#1163) ────────────────────────────────────────────────
  // The strip words, buttons and range tag come from the pure helper; the
  // executed amounts and the executed range (as the Review view shows it)
  // come from the review the run used, and the tag and marker read the pool's
  // current price. A pool change would clear the result before these could
  // go stale on screen.
  const resultAmounts = review && pool
    ? [
      ...(isPositiveDecimal(review.amountX) ? [`${review.amountX} ${pool.tokenX.symbol}`] : []),
      ...(isPositiveDecimal(review.amountY) ? [`${review.amountY} ${pool.tokenY.symbol}`] : []),
    ]
    : [];
  const resultRange: MeteoraCreateResultRange | null = useMemo(() => {
    if (!review || !pool) return null;
    const min = review.preview.executableMinPrice;
    const max = review.preview.executableMaxPrice;
    if (!min || !max) return null;
    const minValue = Number(min);
    const maxValue = Number(max);
    if (!Number.isFinite(minValue) || !Number.isFinite(maxValue)) return null;
    return {
      min: minValue,
      max: maxValue,
      text: `${formatMeteoraRangePrice(min)} – ${formatMeteoraRangePrice(max)}`,
    };
  }, [review, pool]);
  const resultView = result
    ? createResultView({
      kind: result.kind,
      canViewConfirmedPosition: !!result.target?.confirmed && !!result.address,
      message: result.message,
      amounts: resultAmounts,
      pair: pool ? `${pool.tokenX.symbol} / ${pool.tokenY.symbol}` : '—',
      range: resultRange,
      price: pool ? rangeCurrentPrice(pool.currentPrice) : null,
      addMode: !!addModePosition,
    })
    : null;

  const pendingCheck = !executionRunningRef.current && ['submitted', 'syncing', 'partial'].includes(operationState);
  const checkAgain = () => {
    recoveryCoordinator.requestRecheck();
    setRecoveryNonce(n => n + 1);
  };
  const quoteProblem = missingCost ?? previewError ?? (!preview && !previewLoading ? currentPositionCost?.error : null);
  const footerRetry = recoveryFailed || (pendingCheck && !awaitingRecovery)
    ? { label: 'Check transaction again', run: checkAgain }
    : executionBusy || awaitingRecovery || refreshing || retrying ? null
      : stalePool || walletBalanceError ? { label: 'Refresh pool and balances', run: () => void onRefresh() }
        : previewExpired || quoteProblem ? { label: 'Refresh quote', run: retryNativeCost } : null;
  const footerNotice = recoveryFailed || pendingCheck ? operationMessage
    : stalePool ? 'Pool data needs a refresh.' : walletBalanceError ?? (locallyValid ? quoteProblem : null) ?? inlineNotice;
  const swipeLabel = readyToSwipe ? undefined
    : recoveryFailed || pendingCheck ? 'Pending transaction'
      : awaitingRecovery ? 'Checking transactions…'
        : previewExpired ? 'Quote expired'
          : draggingRange || (previewLoading && locallyValid) ? 'Calculating…'
            : shortfallCta ?? cta.label;

  const { height: screenHeight } = useWindowDimensions();
  const safeArea = useSafeAreaInsets();
  // Only a fully confirmed intent (including the controller's early
  // confirmedPosition event) gets a completion check. Unresolved signatures
  // must stay locked and keep their explicit status-check action.
  const created = inlineCreate && (result?.kind === 'success'
    || (result?.kind === 'syncing' && !!result.target?.confirmed && !!result.address));
  const showTransaction = created || (inlineCreate && !!review && !result
    && (executionRunningRef.current || executionBusy || operationState === 'success'));
  const actionSheet = (
    <View style={{ flexShrink: 1, maxHeight: Math.max(1, screenHeight - safeArea.top - safeArea.bottom - 64) }}>
    <ScrollView
      style={{ flexShrink: 1 }}
      contentContainerStyle={styles.orderSheet}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      nestedScrollEnabled
    >
      {showTransaction ? (
        <MeteoraTransactionProgress
          action="create" pair={pair} summary={resultAmounts.join(' + ')}
          state={operationState} completed={created} onDismiss={dismissSuccessResult}
          {...transactionStep}
          costs={review ? <MeteoraDepositCosts preview={review.preview}
            comesBack={meteoraRefundableNativeSum(review.preview.costs, METEORA_NATIVE_SYMBOL)} /> : null}
        />
      ) : result && resultView ? (
        <MeteoraCreateResult
          kind={result.kind}
          view={resultView}
          range={resultRange}
          price={pool ? rangeCurrentPrice(pool.currentPrice) : null}
          onViewPosition={handleResultViewPosition}
          onBackToPool={handleResultBackToPool}
          onRetry={handleResultRetry}
          onClose={handleResultClose}
          onCloseAndCheck={handleResultCloseAndCheck}
        />
      ) : review && !inlineCreate ? (
        <MeteoraPositionReviewStep
          pool={review.pool}
          preview={review.preview}
          strategy={review.strategy}
          amountX={review.amountX}
          amountY={review.amountY}
          addMode={review.addMode}
          costs={review.costs}
          setAside={reviewSetAside}
          comesBack={reviewComesBack}
          confirmDisabled={!reviewCurrent && !reviewActionBusy}
          blockerMessage={reviewActionBusy ? null : reviewBlocker}
          busyLabel={reviewBusyLabel}
          onBack={() => setReview(null)}
          onConfirm={handleConfirmReview}
        />
      ) : activeTab === 'position' ? (
        <>
          <View style={styles.amountSection}>
            {!positionAddress && pool ? (
              <View style={styles.sheetHeading}>
                <Text style={styles.sheetHeadingTitle}>{pool.tokenX.symbol}/{pool.tokenY.symbol}</Text>
                <Text style={styles.sheetHeadingTag}>{formatFee(pool.baseFeePct)} · bin {pool.binStep}</Text>
              </View>
            ) : null}
            <View style={styles.amountHeading}>
              <Text style={styles.amountTitle}>Amount</Text>
              {!positionAddress ? (
                <AutoFillControl compact value={positionDraft.autoFill} onChange={toggleAutoFill} disabled={executionBusy} dimmed={rangeDimX || rangeDimY} />
              ) : null}
            </View>
            {addModePosition ? (
              <Text style={styles.selectionExplanation}>Adding to your position · Fixed range · Spot distribution</Text>
            ) : null}
            {/* #1149: in the shortfall state the cost banner owns the copy — the
              amounts stay visible and are not red; red stays only for a genuinely
              invalid amount. */}
            <View style={styles.amountCard}>
              <TokenAmountField
                symbol={pool?.tokenX.symbol ?? 'X'}
                iconUrl={tokenXIconUrl}
                iconReloadKey={iconReloadKey}
                venueIconUrl={pool?.tokenX.iconUrl}
                value={displayedAmountX}
                calculated={calculatedX}
                estimated={estimatedX}
                disabled={executionBusy}
                secondaryValue={secondaryValueX}
                balance={walletReady ? balanceX ?? 'Checking…' : undefined}
                error={pool ? (insufficientX && !nativeShortfall ? `Insufficient ${pool.tokenX.symbol} balance` : calculatedX ? null : amountXError) : amountXError}
                hideErrorMessage={insufficientX}
                accent={METEORA_COLORS.tokenX}
                dimmedNote={rangeDimX ? 'Not needed' : undefined}
                onChangeText={(value) => changeAmount('x', value)}
                onBlur={() => markTouched('amountX')}
                onFocus={() => takeOverAutoAmount('x')}
                onMax={walletReady && canMaxX ? () => fillFromBalance('x', 'max') : undefined}
                onHalf={walletReady && canHalfX ? () => fillFromBalance('x', 'half') : undefined}
                onQuarter={walletReady && canQuarterX ? () => fillFromBalance('x', 'quarter') : undefined}
              />
              <TokenAmountField
                withDivider
                symbol={pool?.tokenY.symbol ?? 'Y'}
                iconUrl={tokenYIconUrl}
                iconReloadKey={iconReloadKey}
                venueIconUrl={pool?.tokenY.iconUrl}
                value={displayedAmountY}
                calculated={calculatedY}
                estimated={estimatedY}
                disabled={executionBusy}
                secondaryValue={secondaryValueY}
                balance={walletReady ? balanceY ?? 'Checking…' : undefined}
                error={pool ? (insufficientY && !nativeShortfall ? `Insufficient ${pool.tokenY.symbol} balance` : calculatedY ? null : amountYError) : amountYError}
                hideErrorMessage={insufficientY}
                accent={METEORA_COLORS.tokenY}
                dimmedNote={rangeDimY ? 'Not needed' : undefined}
                onChangeText={(value) => changeAmount('y', value)}
                onBlur={() => markTouched('amountY')}
                onFocus={() => takeOverAutoAmount('y')}
                onMax={walletReady && canMaxY ? () => fillFromBalance('y', 'max') : undefined}
                onHalf={walletReady && canHalfY ? () => fillFromBalance('y', 'half') : undefined}
                onQuarter={walletReady && canQuarterY ? () => fillFromBalance('y', 'quarter') : undefined}
              />
            </View>

            {walletBalanceError ? (
              <Text style={styles.fieldErrorText} accessibilityRole="alert">{walletBalanceError}</Text>
            ) : null}

            {pool && walletReady && nativeBalance?.key === nativeBalanceKey && nativeBalance.error ? (
              <Pressable
                onPress={() => setWalletBalanceNonce((value) => value + 1)}
                accessibilityRole="button"
                accessibilityLabel="Retry native SOL balance"
              >
                <Text style={styles.fieldErrorText}>Native SOL balance unavailable. Tap to retry.</Text>
              </Pressable>
            ) : null}

            {/* Add mode keeps its cost rows. Create uses the pinned footer. */}
            {positionAddress ? (
              <>
                {pool && walletReady && !preview && currentPositionCost?.loading ? (
                  <Text style={styles.selectionExplanation}>Calculating native cost and refundable rent…</Text>
                ) : !preview && currentPositionCost?.error ? (
                  <Pressable
                    onPress={retryNativeCost}
                    accessibilityRole="button"
                    accessibilityLabel="Retry native cost estimate"
                  >
                    <Text style={styles.fieldErrorText}>Native cost estimate unavailable. Tap to retry.</Text>
                  </Pressable>
                ) : actualPreviewCostUnavailable ? (
                  <Pressable
                    onPress={retryNativeCost}
                    accessibilityRole="button"
                    accessibilityLabel="Retry current preview native cost estimate"
                  >
                    <Text style={styles.fieldErrorText}>Current preview native cost is unavailable. Tap to retry.</Text>
                  </Pressable>
                ) : effectivePositionCost ? (
                  <View style={styles.costSummary} testID="meteora-native-cost-estimate">
                    {effectivePositionCost.costs.map((cost) => (
                      <View key={cost.label} style={styles.costSummaryRow}>
                        <Text style={styles.costSummaryLabel}>{cost.label}{cost.refundable ? ' · refundable' : ''}</Text>
                        <Text style={styles.costSummaryValue}>{cost.value}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
                {insufficientX || insufficientY ? (
                  <InlineNotice
                    tone="info"
                    title={`Insufficient balance for ${[
                      insufficientX ? pool?.tokenX.symbol ?? '' : null,
                      insufficientY ? pool?.tokenY.symbol ?? '' : null,
                    ].filter(Boolean).join(' and ')}`}
                    message="Lower the amount or add tokens to your wallet to create this position."
                  />
                ) : autoFillActive && !positionDraft.amountX && !positionDraft.amountY ? (
                  <Text style={styles.selectionExplanation}>Enter either token amount to calculate the other.</Text>
                ) : null}
                {nativeCostInsufficient ? (
                  <InlineNotice tone="info" title="Insufficient native SOL for fees" message="This wallet needs enough native SOL for the displayed rent and maximum network fee." />
                ) : null}
              </>
            ) : null}
          </View>

          {pool ? (
            <View style={styles.rangeSection}>
              {!addModePosition ? (
                <>
                  <FormLabelLine left="Distribution" />
                  <StrategyShapeTiles
                    value={positionDraft.strategy}
                    onChange={(strategy) => updatePosition({ strategy })}
                    accessibilityLabel="Liquidity distribution strategy"
                    disabled={executionBusy}
                  />
                </>
              ) : null}
              {/* #1151: the title names the side while the range sits on one
                  side of the price ({X} only / {Y} only vs {X} + {Y}). */}
              <FormLabelLine
                left={getRangeTitleLabel(rangeSide, pool.tokenX.symbol, pool.tokenY.symbol)}
                right={(
                  <>
                    {liveBinCount !== null && !draggingRange ? (
                      <Text style={styles.formLabelHint}>{liveBinCount} bins</Text>
                    ) : null}
                    {!positionAddress ? (
                      <Pressable
                        onPress={() => chooseRange('Balanced')}
                        disabled={executionBusy}
                        accessibilityRole="button"
                        accessibilityLabel="Reset price range"
                        accessibilityState={{ disabled: executionBusy }}
                        hitSlop={8}
                      >
                        <Text style={styles.formLabelLink}>Reset</Text>
                      </Pressable>
                    ) : null}
                  </>
                )}
              />
              {!positionAddress && (
                <>
                  <View style={styles.presetRow}>
                    {([...Object.keys(RANGE_PRESETS), 'Custom'] as (RangePreset | 'Custom')[]).map(name => {
                      const disabled = executionBusy || !rangePoolState ||
                        (name !== 'Custom' && (RANGE_PRESETS[name] > METEORA_BETA_MAX_POSITION_BINS ||
                          !presetBounds(rangePoolState, name)));
                      return (
                        <Pressable key={name} disabled={disabled} accessibilityRole="button"
                          accessibilityState={{ disabled, selected: rangeChoice === name }}
                          onPress={() => name === 'Custom' ? setRangeChoice(name) : chooseRange(name)}
                          style={[styles.preset, rangeChoice === name && styles.presetOn, disabled && { opacity: 0.45 }]}>
                          <Text style={styles.presetText}>{name}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              )}
              <RangeVisualization
                bins={ownLiquidityPreview.bins}
                priceLabel={formatMeteoraRangePrice(displayCurrentPrice || null, false, 2)}
                poolLiquidityBars={poolLiquidityBars}
                poolLiquidityState={poolLiquidityState}
                onRetryPoolLiquidity={() => setPoolLiquidityNonce((value) => value + 1)}
                tokenMode={depositTokenMode}
                tokenXSymbol={pool.tokenX.symbol}
                tokenYSymbol={pool.tokenY.symbol}
                interactive={!positionAddress && !executionBusy}
                minLabel={formatMeteoraRangePrice(chartMinPrice)}
                maxLabel={formatMeteoraRangePrice(chartMaxPrice)}
                currentLabel={formatMeteoraRangePrice(displayCurrentPrice)}
                minPercent={chartGeometry?.minPercent}
                maxPercent={chartGeometry?.maxPercent}
                currentPercent={chartGeometry?.currentPercent}
                dragBinSpan={chartGeometry?.binSpan}
                onDraggingChange={setDraggingRange}
                dragLimits={selectedLiquidityWindow && rangePoolState ? {
                  minBinId: selectedLiquidityWindow.minBinId, maxBinId: selectedLiquidityWindow.maxBinId,
                  protocolMinBinId: rangePoolState.protocolMinBinId, protocolMaxBinId: rangePoolState.protocolMaxBinId,
                  inverted: priceInverted,
                } : undefined}
                onAdjustMin={(delta) => adjustRangePrice('min', delta)}
                onAdjustMax={(delta) => adjustRangePrice('max', delta)}
                onShiftRange={shiftRange}
              />
              <View style={styles.priceFields}>
                <PriceField
                  label="Min Price"
                  value={priceInputText.min ?? displayMinPrice}
                  displayValue={formatMeteoraRangePrice(displayMinPrice || null, false, 2)}
                  suffix={priceDeltaLabel(displayMinPrice, displayCurrentPrice)}
                  disabled={!!positionAddress || executionBusy}
                  error={touched.range ? localRangeError : null}
                  hideErrorMessage
                  onChangeText={(value) => changeRangePrice('min', value)}
                  onBlur={() => blurRangePrice('min')}
                  onStep={(direction) => adjustRangePrice('min', direction === 'increment' ? 1 : -1)}
                />
                <PriceField
                  label="Max Price"
                  value={priceInputText.max ?? displayMaxPrice}
                  displayValue={formatMeteoraRangePrice(displayMaxPrice || null, false, 2)}
                  suffix={priceDeltaLabel(displayMaxPrice, displayCurrentPrice)}
                  disabled={!!positionAddress || executionBusy}
                  error={touched.range ? localRangeError : null}
                  hideErrorMessage
                  onChangeText={(value) => changeRangePrice('max', value)}
                  onBlur={() => blurRangePrice('max')}
                  onStep={(direction) => adjustRangePrice('max', direction === 'increment' ? 1 : -1)}
                />
              </View>
              {touched.range && localRangeError ? (
                <Text style={styles.fieldErrorText} accessibilityRole="alert">{localRangeError}</Text>
              ) : null}
            </View>
          ) : null}
        </>
      ) : (
        <LimitOrderForm
          pool={pool}
          draft={limitDraft}
          amountError={limitAmountError}
          priceError={limitPriceError}
          preview={preview}
          connected={walletReady}
          onChange={updateLimit}
          onTouch={markTouched}
        />
      )}
      {review || result || (inlineCreate && walletReady) ? null : reviewCtaButton}
    </ScrollView>
    {!showTransaction && !result && inlineCreate && walletReady && (
      <MeteoraDepositFooter
        pool={pool} preview={inlineReview?.preview ?? null}
        amountX={inlineReview?.amountX ?? displayedAmountX}
        amountY={inlineReview?.amountY ?? displayedAmountY}
        strategy={positionDraft.strategy} fallbackPrice={chartCurrentPrice}
        confirmDisabled={!readyToSwipe} consentKey={consent ?? undefined}
        comesBack={inlineReview ? meteoraRefundableNativeSum(inlineReview.preview.costs, METEORA_NATIVE_SYMBOL) : null}
        pendingLabel={swipeLabel}
        notice={footerNotice}
        retry={footerRetry}
        onConfirm={confirmInline}
      />
    )}
    </View>
  );

  const positionCount = walletMeteoraPositions?.length;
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
              label: positionAddress ? 'Add liquidity' : 'Create position',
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
                label: addModePosition ? 'Add liquidity' : 'Create position',
                variant: 'outline' as const,
                // #1126: the bar stays disabled until the pool is loaded —
                // also during the could-not-load and not-available states.
                disabled: (executionBusy && !pendingCheck) || poolDetailState !== 'loaded',
              },
            ],
            footnote: actionBarFootnote,
          },
    // #1163: the result's exits close MarketScreen's sheet by rendering the
    // content gone for one commit (its own effect reacts to a null
    // actionSheet); the next render restores the form/review content.
    actionSheet: resultDismiss ? null : actionSheet,
  };

  return (
    <View style={styles.screen}>
      <MarketScreen
        vm={vm}
        onSheetVisibilityChange={setOpen}
        onSheetDismiss={created ? dismissSuccessResult : showTransaction ? false : undefined}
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

function LimitOrderForm({
  pool,
  draft,
  amountError,
  priceError,
  preview,
  connected,
  onChange,
  onTouch,
}: {
  pool: MeteoraPoolDetail | null;
  draft: MeteoraLimitDraft;
  amountError: string | null;
  priceError: string | null;
  preview: MeteoraPhaseTwoPreview | null;
  connected: boolean;
  onChange: (patch: Partial<MeteoraLimitDraft>) => void;
  onTouch: (field: string) => void;
}) {
  const fundingToken = limitFundingToken(pool, draft.side);
  const receiveToken = draft.side === 'buy' ? pool?.tokenX : pool?.tokenY;
  const spendableBalance = draft.side === 'buy'
    ? preview?.spendableBalanceY
    : preview?.spendableBalanceX;
  return (
    <>
      <FormSection
        title="Order"
        caption="Buy below the market or sell above it at one executable bin."
      >
        <SegmentedControl
          value={draft.side}
          onChange={(side) => onChange({ side, amount: '', requestedPrice: '' })}
          accessibilityLabel="Limit order side"
          options={[
            {
              id: 'buy',
              label: `Buy ${pool?.tokenX.symbol ?? ''}`,
              description: `Fund with ${pool?.tokenY.symbol ?? ''} below the current price`,
            },
            {
              id: 'sell',
              label: `Sell ${pool?.tokenX.symbol ?? ''}`,
              description: `Fund with ${pool?.tokenX.symbol ?? ''} above the current price`,
            },
          ]}
        />
        <TokenAmountField
          symbol={fundingToken?.symbol ?? ''}
          iconUrl={fundingToken?.iconUrl ?? null}
          value={draft.amount}
          balance={connected ? spendableBalance ?? 'Checking…' : undefined}
          error={amountError}
          accent={draft.side === 'buy' ? METEORA_COLORS.tokenY : METEORA_COLORS.tokenX}
          onChangeText={(amount) => onChange({
            amount: sanitizeDecimalInput(amount, fundingToken?.decimals ?? 9),
          })}
          onBlur={() => onTouch('limitAmount')}
        />
      </FormSection>

      <FormSection
        title="Target Price"
        caption={pool ? `Current: 1 ${pool.tokenX.symbol} = ${formatPoolPrice(pool.currentPrice)} ${pool.tokenY.symbol}` : undefined}
      >
        <View style={styles.limitPriceField}>
          <TextInput
            value={draft.requestedPrice}
            onChangeText={(requestedPrice) => onChange({
              requestedPrice: sanitizeDecimalInput(requestedPrice, 12),
            })}
            onBlur={() => onTouch('limitPrice')}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={METEORA_COLORS.textFaint}
            accessibilityLabel="Requested target price"
            style={styles.limitPriceInput}
          />
          <Text style={styles.limitPriceSuffix}>
            {pool?.tokenY.symbol ?? ''} per {pool?.tokenX.symbol ?? ''}
          </Text>
        </View>
        {priceError ? (
          <Text style={styles.fieldErrorText} accessibilityRole="alert">
            {priceError}
          </Text>
        ) : null}
        {preview?.executableTargetPrice ? (
          <View style={styles.snapRows}>
            <PreviewRow label="Requested" value={formatPoolPrice(preview.requestedTargetPrice ?? null)} />
            <PreviewRow label="Executable bin" value={formatPoolPrice(preview.executableTargetPrice)} />
            <PreviewRow label="From current price" value={preview.distanceFromCurrentPct ?? '—'} />
            <PreviewRow
              label={`Estimated ${receiveToken?.symbol ?? ''} at full fill`}
              value={preview.estimatedOutput ?? '—'}
            />
          </View>
        ) : null}
        <InlineNotice
          tone="info"
          title="Limit orders can fill partially"
          message="Your order may fill across time as the active price reaches this bin. Position monitoring and cancellation are available from Profile in Phase 3."
        />
      </FormSection>
    </>
  );
}

function PreviewRow({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <View style={styles.previewRow}>
      <Text style={styles.previewRowLabel}>{label}</Text>
      <Text style={[styles.previewRowValue, accent && styles.previewRowAccent]}>{value}</Text>
    </View>
  );
}

function isBusyOperation(state: MeteoraOperationState): boolean {
  return ['building', 'simulating', 'awaiting_wallet', 'submitted', 'confirming', 'syncing', 'partial'].includes(state);
}

function limitFundingToken(pool: MeteoraPoolDetail | null, side: 'buy' | 'sell') {
  if (!pool) return null;
  return side === 'buy' ? pool.tokenY : pool.tokenX;
}

/**
 * Normalizes an add-liquidity preview into the same MeteoraPhaseTwoPreview
 * shape the create/limit-order flows use, so the shared review, warnings,
 * and CTA rendering below need no add-mode-specific branching. The raw
 * MeteoraAddLiquidityPreview is stashed on sourcePreview for handleExecute.
 */
async function prepareAddModePreview(
  context: MeteoraPrepareContext,
  position: MeteoraPosition,
  draft: MeteoraPositionDraft,
  pool: MeteoraPoolDetail,
  adapter: MeteoraPhaseTwoAdapter,
): Promise<MeteoraPhaseTwoPreview> {
  const validation = validateMeteoraPositionDraft({ draft, tokenX: pool.tokenX, tokenY: pool.tokenY, addMode: true });
  if (!validation.valid) throw new Error(validation.amountXError ?? validation.amountYError ?? validation.blockerLabel ?? 'Fix position inputs');
  const hasX = isPositiveDecimal(draft.amountX);
  const hasY = isPositiveDecimal(draft.amountY);
  const tokenXAtomic = hasX ? decimalToAtomic(draft.amountX, pool.tokenX.decimals) : '0';
  const tokenYAtomic = hasY ? decimalToAtomic(draft.amountY, pool.tokenY.decimals) : '0';

  const summary = {
    positionAddress: position.address,
    poolAddress: pool.address,
    lowerBinId: position.lowerBinId,
    upperBinId: position.upperBinId,
    activeBinId: position.activeBinId,
    isOutOfRange: position.isOutOfRange,
  };
  const addPreview = await meteoraPositionActionsAdapter.prepareAdd(context, summary, {
    tokenXAtomic,
    tokenYAtomic,
  });

  const warnings: MeteoraPhaseTwoPreview['warnings'] = [];
  let spendableBalanceX: string | undefined;
  let spendableBalanceY: string | undefined;
  if (context.walletAddress && adapter.getWalletBalances) {
    const balances = await adapter.getWalletBalances(pool, context.walletAddress);
    spendableBalanceX = balances.x ?? undefined;
    spendableBalanceY = balances.y ?? undefined;
  }
  if (!context.pool.approvedByMeteora) {
    warnings.push({
      code: 'POOL_NOT_SUPPORTED',
      message: 'This pool is not currently approved for myBoon execution.',
      blocking: true,
    });
  }

  const now = Date.now();
  return {
    id: `add_${position.address}_${now}`,
    kind: 'position',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 30_000).toISOString(),
    currentPrice: pool.currentPrice ?? '0',
    requestedMinPrice: position.minPrice,
    requestedMaxPrice: position.maxPrice,
    executableMinPrice: position.minPrice,
    executableMaxPrice: position.maxPrice,
    minBinId: position.lowerBinId,
    maxBinId: position.upperBinId,
    binCount: position.upperBinId - position.lowerBinId + 1,
    requiredAmountX: draft.amountX || '0',
    requiredAmountY: draft.amountY || '0',
    spendableBalanceX,
    spendableBalanceY,
    transactionCount: addPreview.transactionCount,
    costs: [
      {
        label: 'Network fee and account rent',
        value: 'Validated before wallet approval',
      },
    ],
    warnings,
    canExecute: warnings.every((warning) => !warning.blocking),
    walletAddress: context.walletAddress,
    network: 'mainnet-beta',
    sourcePreview: addPreview,
  };
}

function executionWallet(wallet: ReturnType<typeof useWallet>) {
  return meteoraContextWallet(wallet);
}
