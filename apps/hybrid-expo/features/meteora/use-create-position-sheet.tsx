import { useSafeAreaInsets } from 'react-native-safe-area-context';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type {
  MeteoraFreshness,
  MeteoraPoolDetail,
  MeteoraExecutionPoolState,
} from '@myboon/shared/meteora';
import { METEORA_BETA_MAX_POSITION_BINS, snapRangeToPoolState, meteoraPreparationErrorMessage } from '@myboon/shared/meteora';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import {
  AutoFillControl,
  FormLabelLine,
  InlineNotice,
  PriceField,
  RangeVisualization,
  StrategyShapeTiles,
  TokenAmountField,
} from '@/features/meteora/components/MeteoraExecutionControls';
import { METEORA_COLORS } from '@/features/meteora/meteora.theme';
import {
  meteoraRefundableNativeSum,
} from '@/features/meteora/components/MeteoraCostBanner';
import { MeteoraCreateResult } from '@/features/meteora/components/MeteoraCreateResult';
import { MeteoraTransactionProgress } from './components/MeteoraTransactionProgress';
import { depositConsentKey, missingDepositCost, isMeteoraReviewCurrent, type MeteoraPositionReview } from '@/features/meteora/meteora.review';
import { createResultView } from './meteora.create-result';
import { estimateAutoFillAmounts } from '@/features/meteora/meteora.auto-fill';
import {
  loadMeteoraAutoFillPreference,
  saveMeteoraAutoFillPreference,
} from '@/features/meteora/meteora.auto-fill-preference';
import { meteoraContextWallet, walletCanSend } from '@/features/meteora/meteora.wallet-send';
import { getMeteoraPreviewBlocker, getMeteoraPreviewCta } from '@/features/meteora/meteora.preview-cta';
import { isEmptyTokenAmount, validateMeteoraPositionDraft } from '@/features/meteora/meteora.position-validation';
import { styles } from './meteora.pool-screen.styles';
import { MeteoraDepositCosts, MeteoraDepositFooter } from './components/MeteoraDepositFooter';
import { presetBounds, RANGE_PRESETS, type RangePreset, applyDefaultTokenRange, getPositionTokenMode, getRangeSide, getRangeTitleLabel } from '@/features/meteora/meteora.position-range';
import { createMeteoraPositionCostKey, getMeteoraPositionCostShape } from '@/features/meteora/meteora.position-cost';
import { useCreateDistribution } from './use-create-distribution';
import { rangeShiftPatch } from '@/features/meteora/meteora.range-drag';
import {
  amountFromBalance,
  autoFillPatch,
  canUseMeteoraBalanceShortcut,
  exceedsBalance,
  getMeteoraPoolStateSnapshotKey,
  mergePositionDraftPatch,
  meteoraFloorPriceToBin,
  meteoraNativeShortfall,
  priceDeltaLabel,
  rangeBinDeltaPatch,
  rangePoolBinAdjustment,
  rangePoolBinShiftPatch,
  tokenAmountPatch,
  tokenQuoteLabel,
} from '@/features/meteora/meteora.position-form';
import {
  EMPTY_POSITION_DRAFT,
  createCenteredRange,
  formatMeteoraRangePrice,
  normalizePoolPrice,
  isPositiveDecimal,
  previewSecondsRemaining,
  sanitizeDecimalInput,
  type MeteoraOperationState,
  type MeteoraPhaseTwoAdapter,
  type MeteoraPhaseTwoPreview,
  type MeteoraPositionDraft,
  type MeteoraPositionCostEstimate,
} from '@/features/meteora/meteora.form';
import { walletBalanceClient } from '@/features/wallet/wallet.balance-client';
import { subscribeWalletDataChanged } from '@/features/wallet/wallet.refresh';
import type { useWallet } from '@/hooks/useWallet';
import { useCreateTransaction } from './use-create-transaction';
import { formatFee } from '@/lib/format';

const PREVIEW_DEBOUNCE_MS = 240;
/** The cost reserve (rents and network fee) is always priced in native SOL. */
const METEORA_NATIVE_SYMBOL = 'SOL';

/** Keep the form draft across sheet closes; only request previews while editing. */
export function useCreatePositionSheet({
  adapter, pool, freshness, editing, loading, refreshing, retrying, refreshPool, loadFailed,
  wallet, tokenXIconUrl, tokenYIconUrl, iconReloadKey, liquidityRefreshSignal, connectWallet,
}: {
  adapter: MeteoraPhaseTwoAdapter;
  pool: MeteoraPoolDetail | null;
  freshness: MeteoraFreshness | null;
  editing: boolean;
  loading: boolean;
  refreshing: boolean;
  retrying: boolean;
  refreshPool: () => Promise<void>;
  loadFailed: boolean;
  wallet: ReturnType<typeof useWallet>;
  tokenXIconUrl: string | null;
  tokenYIconUrl: string | null;
  iconReloadKey: number;
  liquidityRefreshSignal?: number;
  connectWallet: () => void;
}) {
  const router = useRouter();
  const walletReady = wallet.connected && !!wallet.address;
  const walletRef = useRef(wallet);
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

  const tx = useCreateTransaction(adapter, walletRef, pool?.address);
  const { running: executionBusy, runningRef: executionRunningRef, recovery, submission } = tx;
  const review = submission?.review;
  const result = submission?.outcome;
  const [positionDraft, setPositionDraft] = useState<MeteoraPositionDraft>(EMPTY_POSITION_DRAFT);
  const [rangeChoice, setRangeChoice] = useState<RangePreset | 'Custom'>('Balanced');
  const [draggingRange, setDraggingRange] = useState(false);
  useEffect(() => {
    if (!editing) setDraggingRange(false);
  }, [editing]);
  const [rangeReadFailed, setRangeReadFailed] = useState(false);
  const [rangePoolState, setRangePoolState] = useState<MeteoraExecutionPoolState | null>(null);
  // Keep queued pointer edits available before React commits the next render.
  const positionDraftRef = useRef(positionDraft);
  positionDraftRef.current = positionDraft;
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
  const [draftState, setOperationState] = useState<MeteoraOperationState>('editing');
  const operationState = submission?.state ?? draftState;
  const operationStateRef = useRef(operationState);
  operationStateRef.current = operationState;
  const [resultDismiss, setResultDismiss] = useState(false);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  const [priceInputText, setPriceInputText] = useState<Partial<Record<'min' | 'max', string>>>({});
  const [, setClock] = useState(Date.now());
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
  const [walletBalances, setWalletBalances] = useState<{
    key: string;
    x: string | null;
    y: string | null;
    error?: string;
  } | null>(null);
  const walletBalanceX = walletBalances?.key === walletPoolKey ? walletBalances.x : null;
  const walletBalanceY = walletBalances?.key === walletPoolKey ? walletBalances.y : null;
  const walletBalanceError = walletBalances?.key === walletPoolKey ? walletBalances.error : null;

  useEffect(() => {
    if (!pool) return undefined;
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
      setOperationState('editing');
    }).catch(() => {
      if (!cancelled) setRangeReadFailed(true);
      // Retain the existing bounds until the next refresh.
    });
    return () => {
      cancelled = true;
    };
  }, [adapter, pool, executionRunningRef]);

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
  }, [walletReady, wallet.address, executionRunningRef]);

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
    if (!pool || !freshness || !walletReady || !adapter.getPositionCostEstimate || !costRangeValid) {
      setPositionCost(null);
      return undefined;
    }
    let cancelled = false;
    const controller = new AbortController();
    setPositionCost({ key: costInputKey, estimate: null, error: null, loading: true });
    const timeout = setTimeout(() => {
      void adapter.getPositionCostEstimate!({
        signal: controller.signal, pool, poolFreshness: freshness, walletAddress: wallet.address,
        wallet: meteoraContextWallet(walletRef.current), connection: wallet.connection,
        getWalletSnapshot: () => meteoraContextWallet(walletRef.current),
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
  }, [editing, adapter, pool, freshness, walletReady, wallet.address, wallet.connection, costInputKey, costRangeValid,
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
  // A current SDK preview describes the transaction we will ask the wallet to
  // sign, so its complete cost snapshot wins everywhere. If it could not price
  // that transaction, do not quietly permit it using a surrogate range quote.
  const effectivePositionCost = preview
    ? preview.nativeReserve !== null && preview.nativeReserve !== undefined
      ? { costs: preview.costs, nativeReserve: preview.nativeReserve, transactionCount: preview.transactionCount }
      : null
    : currentPositionCost?.estimate ?? null;
  const nativeReserve = effectivePositionCost?.nativeReserve ?? null;
  const anyPositionAmount = isPositiveDecimal(positionDraft.amountX) || isPositiveDecimal(positionDraft.amountY);
  const nativeCostInsufficient = anyPositionAmount && nativeReserve !== null
    && exceedsBalance(nativeReserve, currentNativeBalance);
  // A cost estimate must describe this exact wallet/range/strategy before it is
  // allowed to enable the swipe. This is intentionally independent from
  // preview state so invalid amounts cannot clear the MAX reservation.
  const nativeCostReady = !anyPositionAmount || (
    !!effectivePositionCost
    && (!preview && currentPositionCost?.key === costInputKey
      ? !currentPositionCost.loading && !currentPositionCost.error
      : !!preview)
    && nativeReserve !== null
    && currentNativeBalance !== null
    && !nativeCostInsufficient
  );

  // Re-render only once when a preview expires.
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
  async function onRefresh() {
    if (submission || executionRunningRef.current) return;
    walletBalanceClient.clearCache();
    invalidatePreview();
    await refreshPool();
    setWalletBalanceNonce(nonce => nonce + 1);
  }

  const positionValidation = useMemo(() => validateMeteoraPositionDraft({
    draft: positionDraft,
    tokenX: pool?.tokenX ?? { symbol: 'token X', decimals: 9 },
    tokenY: pool?.tokenY ?? { symbol: 'token Y', decimals: 6 },
    poolState: rangePoolState,
  }), [positionDraft, pool, rangePoolState]);
  const amountXError = touched.amountX ? positionValidation.amountXError : null;
  const amountYError = touched.amountY ? positionValidation.amountYError : null;
  const localRangeError = positionValidation.rangeError;
  const locallyValid = !!pool && positionValidation.valid;

  const previewInputKey = useMemo(
    () => JSON.stringify({
      positionDraft,
      poolAddress: pool?.address,
      freshness: freshness?.servedAt,
      wallet: wallet.address,
      walletReady,
      walletBalanceNonce,
      previewRetryNonce,
    }),
    [
      freshness?.servedAt,
      pool?.address,
      positionDraft,
      wallet.address,
      walletReady,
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
    const xReserve = nativeSolX ? nativeReserve ?? '0' : '0';
    const yReserve = nativeSolY ? nativeReserve ?? '0' : '0';
    if ((xPositive && exceedsBalance(positionDraft.amountX, walletBalanceX, false, xReserve))
      || (yPositive && exceedsBalance(positionDraft.amountY, walletBalanceY, false, yReserve))) return true;
    const autoFillSourceX = positionDraft.autoFill && positionDraft.fundingMode === 'both' && xPositive
      && isEmptyTokenAmount(positionDraft.amountY);
    const autoFillSourceY = positionDraft.autoFill && positionDraft.fundingMode === 'both' && yPositive
      && isEmptyTokenAmount(positionDraft.amountX);
    return (autoFillSourceX && walletBalanceY !== null && /^0(?:\.0+)?$/.test(walletBalanceY))
      || (autoFillSourceY && walletBalanceX !== null && /^0(?:\.0+)?$/.test(walletBalanceX))
      || nativeCostInsufficient;
  }, [pool, walletReady, positionDraft, walletBalanceX, walletBalanceY, nativeSolX, nativeSolY, nativeReserve, nativeCostInsufficient]);

  useEffect(() => {
    if (!editing || submission || draggingRange || operationState === 'success' || isBusyOperation(operationState) || executionRunningRef.current) return undefined;
    if (!pool || !freshness || !walletReady || !locallyValid || locallyKnownInsufficient) {
      setPreview(null);
      setPreviewLoading(false);
      if (locallyKnownInsufficient) {
        setPreviewError('Insufficient wallet balance for this deposit.');
        setPreviewBlocker('Insufficient balance');
      }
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
          wallet: meteoraContextWallet(wallet),
          connection: wallet.connection,
          getWalletSnapshot: () => meteoraContextWallet(walletRef.current),
        };
        const nextPreview = await adapter.preparePosition(context, positionDraft, amounts => {
          if (!cancelled) setAutoFillQuote({ key: previewInputKey, ...amounts });
        });
        if (cancelled) return;
        if (!(previewSecondsRemaining(nextPreview) > 0)) {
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
  }, [editing, draggingRange, previewInputKey, sdkPoolStateKey, locallyValid, locallyKnownInsufficient, walletReady, adapter, quoteRenewal]);

  const previewExpired = !!preview && previewSecondsRemaining(preview) <= 0;
  const stalePool = freshness?.state === 'stale' || loadFailed || rangeReadFailed;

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
      poolState: rangePoolState,
    });
    if (options?.resetRange || (changedMode && !validation.amountXError && !validation.amountYError)) {
      next = applyDefaultTokenRange({
        draft: next,
        bounds,
        currentPrice,
        rangeEdited,
        fixedRange: false,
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
  }, [pool, rangePoolState]);

  function invalidatePreview() {
    setPreview(null);
    setPreviewError(null);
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
    if (autoFillSeededRef.current) return undefined;
    void loadMeteoraAutoFillPreference().then((autoFill) => {
      if (autoFillSeededRef.current) return;
      autoFillSeededRef.current = true;
      if (autoFill) updatePosition((current) => current.autoFill ? current : { ...current, autoFill: true });
    }).catch(() => {
      autoFillSeededRef.current = true;
    });
    return undefined;
  }, [updatePosition]);

  const balanceX = walletReady ? walletBalanceX ?? preview?.spendableBalanceX ?? null : null;
  const balanceY = walletReady ? walletBalanceY ?? preview?.spendableBalanceY ?? null : null;
  const rawCurrentPrice = rangePoolState?.activePrice ?? preview?.currentPrice ?? pool?.currentPrice ?? null;
  const chartCurrentPrice = normalizePoolPrice(rawCurrentPrice);
  // #1151: a range wholly on one side of the price, compared by bin. While the
  // range sits on one side the title names the token; a range the person edited
  // by hand dims the token that cannot go in until the range comes back around
  // the price. The typed one-token default stays a normal row, so only a
  // hand-edited range dims (rangeUserEditedRef).
  const rangeSide = useMemo(() => getRangeSide({
    minPrice: positionDraft.requestedMinPrice,
    maxPrice: positionDraft.requestedMaxPrice,
    currentPrice: chartCurrentPrice,
    binStep: rangePoolState?.binStep ?? pool?.binStep ?? 1,
  }), [positionDraft.requestedMinPrice, positionDraft.requestedMaxPrice, chartCurrentPrice, rangePoolState?.binStep, pool?.binStep]);
  const rangeHandEdited = rangeUserEditedRef.current;
  const rangeDimY = rangeSide === 'x_only' && rangeHandEdited; // wholly above: USDC cannot go in
  const rangeDimX = rangeSide === 'y_only' && rangeHandEdited; // wholly below: SOL cannot go in
  const autoFillActive = positionDraft.autoFill && positionDraft.fundingMode === 'both';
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
    isNative: !!nativeSolX, isCreating: true, nativeReserve, nativeBalance: currentNativeBalance,
  });
  const nativeShortcutReadyY = canUseMeteoraBalanceShortcut({
    isNative: !!nativeSolY, isCreating: true, nativeReserve, nativeBalance: currentNativeBalance,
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
  const nativeShortfall = pool && walletReady
    ? meteoraNativeShortfall(nativeAmountOnSheet, currentNativeBalance, nativeReserve)
    : null;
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
  const displayCurrentPrice = chartCurrentPrice ?? '';
  const displayMinPrice = positionDraft.requestedMinPrice;
  const displayMaxPrice = positionDraft.requestedMaxPrice;
  const {
    chartGeometry, selectedLiquidityWindow, chartMinPrice, chartMaxPrice, liveBinCount,
    ownLiquidityPreview, poolLiquidityBars, poolLiquidityState, depositTokenMode, resetViewport, reloadLiquidity,
  } = useCreateDistribution({
    adapter, editing, pool, preview, rangePoolState, setRangePoolState, positionDraft,
    displayedAmountX, displayedAmountY, anyPositionAmount, chartCurrentPrice, liquidityRefreshSignal,
  });
  // Renew only a visible, otherwise valid draft. An expired response stops
  // at the explicit error above, never a background retry loop.
  useEffect(() => {
    if (editing && previewExpired && !executionBusy && !review && !result
      && !stalePool && !draggingRange && !previewLoading && !previewError && !executionRunningRef.current) {
      setQuoteRenewal(n => n + 1);
    }
  }, [editing, previewExpired, executionBusy, executionRunningRef, review, result, stalePool, draggingRange, previewLoading, previewError]);

  function changeAmount(side: 'x' | 'y', value: string) {
    if (!pool || executionBusy) return;
    updatePosition((current) => tokenAmountPatch(
      { ...current, autoFill: current.autoFill && current.fundingMode === 'both' },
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
      isNative: true, isCreating: true, nativeReserve, nativeBalance: currentNativeBalance,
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
    void saveMeteoraAutoFillPreference(autoFill);
  }

  function changeRangePrice(edge: 'min' | 'max', value: string) {
    if (executionBusy) return;
    const text = sanitizeDecimalInput(value, 36);
    setPriceInputText((current) => ({ ...current, [edge]: text }));
    updatePosition({
      preset: 'manual',
      [edge === 'min' ? 'requestedMinPrice' : 'requestedMaxPrice']: text,
    });
  }

  function blurRangePrice(edge: 'min' | 'max') {
    markTouched('range');
    const typed = priceInputText[edge];
    if (typed && pool && !executionBusy) {
      // A price must sit on a bin edge, so what was typed floors to the edge at
      // or below it when the field loses focus (bin step 10: 58.5 becomes the
      // 58.45… bin shown as 58.45 — meteora.ag behavior). The percent, the bin
      // count, the preview and a worked-out amount update through the draft.
      const snapped = meteoraFloorPriceToBin(
        typed,
        rangePoolState,
        pool.currentPrice,
        pool.binStep,
      );
      if (snapped && snapped !== typed) {
        updatePosition({
          preset: 'manual',
          [edge === 'min' ? 'requestedMinPrice' : 'requestedMaxPrice']: snapped,
        });
      }
    }
    if (!localRangeError) setPriceInputText((current) => ({ ...current, [edge]: undefined }));
  }

  function adjustRangePrice(edge: 'min' | 'max', deltaBins: number) {
    if (!pool || executionBusy) return 0;
    setPriceInputText({});
    markTouched('range');
    if (rangePoolState) {
      const adjustment = rangePoolBinAdjustment(positionDraftRef.current, {
        poolState: rangePoolState, edge, deltaBins,
      });
      if (!adjustment || !updatePosition(adjustment.patch, { rangeEdited: true })) return 0;
      return adjustment.delta;
    }
    const changed = updatePosition((current) => rangeBinDeltaPatch(current, {
        currentPrice: pool.currentPrice, binStep: pool.binStep, edge, deltaBins,
      }), { rangeEdited: true });
    return changed ? deltaBins : 0;
  }

  function shiftRange(deltaBins: number) {
    if (!pool || executionBusy) return 0;
    setPriceInputText({});
    markTouched('range');
    const changed = updatePosition((current) => rangePoolState
      ? rangePoolBinShiftPatch(current, rangePoolState, deltaBins)
      : rangeShiftPatch(current, pool.binStep, deltaBins), { rangeEdited: true });
    return changed ? deltaBins : 0;
  }

  function chooseRange(name: RangePreset) {
    if (!pool || executionBusy || !rangePoolState ||
      rangePoolState.poolAddress !== pool.address || RANGE_PRESETS[name] > METEORA_BETA_MAX_POSITION_BINS) return;
    const bounds = presetBounds(rangePoolState, name);
    if (!bounds) return;
    resetViewport();
    setPriceInputText({});
    setTouched(current => ({ ...current, range: false }));
    updatePosition({ preset: 'manual', requestedMinPrice: bounds.requestedMinPrice,
      requestedMaxPrice: bounds.requestedMaxPrice });
    rangeUserEditedRef.current = true;
    setRangeChoice(name);
  }

  const nativeCostBlocker = anyPositionAmount
    ? !preview && currentPositionCost?.loading ? 'Calculating native cost'
      : !preview && currentPositionCost?.error ? 'Retry native cost estimate'
        : nativeReserve === null ? 'Native cost estimate unavailable'
          : currentNativeBalance === null ? nativeBalance?.error ? 'Retry native SOL balance' : 'Checking native SOL balance'
            // A funded wallet but a shortfall against the amount plus the
            // set-aside is the cost banner's "Add {n} SOL to continue" (#1149).
            : null
    : null;
  const shortfallCta = nativeShortfall
    ? `Add ${nativeShortfall} ${METEORA_NATIVE_SYMBOL} to continue`
    : null;
  const retryNativeCost = () => {
    setPreview(null);
    setPreviewError(null);
    setPreviewBlocker(null);
    setCostRetryNonce((value) => value + 1);
    setPreviewRetryNonce((value) => value + 1);
  };
  const cta = getMeteoraPreviewCta({
    loading,
    poolAvailable: !!pool,
    activeTab: 'position',
    positionFundingMode: positionDraft.fundingMode,
    locallyValid,
    formBlocker: positionValidation.blockerLabel,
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
    addMode: false,
  });
  const canReview = walletReady && !cta.disabled && !executionBusy && !stalePool
    && !previewError && !previewExpired && !!preview?.canExecute && previewPoolStateCurrent;
  const missingCost = preview ? missingDepositCost(preview) : null;
  const inlineReview: MeteoraPositionReview | null = preview && pool && wallet.address &&
    preparedInputKey.current === previewInputKey && !missingCost && !stalePool && locallyValid && !previewExpired
    ? {
      pool, preview, inputKey: previewInputKey, walletAddress: wallet.address,
      amountX: preview.requiredAmountX ?? displayedAmountX, amountY: preview.requiredAmountY ?? displayedAmountY,
      strategy: positionDraft.strategy, inverted: false, addMode: false,
      costs: preview.costs, transactionCount: preview.transactionCount,
    } : null;
  const consent = inlineReview ? depositConsentKey(inlineReview) : null;
  const readyToSwipe = editing && !draggingRange && canReview && nativeCostReady && !recovery.blocked && !submission &&
    !refreshing && !retrying && !!inlineReview && !walletBalanceError;
  const currentSwipe = useRef<{ key: string; preview: MeteoraPhaseTwoPreview } | null>(null);
  currentSwipe.current = readyToSwipe && consent && preview ? { key: consent, preview } : null;

  function confirmInline() {
    const current = currentSwipe.current;
    if (!current || !inlineReview || executionRunningRef.current || !freshness || recovery.blocked ||
        current.preview !== inlineReview.preview || current.key !== depositConsentKey(inlineReview) ||
        walletRef.current.address !== inlineReview.walletAddress || positionDraftRef.current !== positionDraft ||
        !isMeteoraReviewCurrent(inlineReview, preview, {
          inputKey: previewInputKey, poolAddress: pool?.address ?? null,
          walletAddress: walletRef.current.address, ready: readyToSwipe,
        })) return;
    currentSwipe.current = null;
    Keyboard.dismiss();
    setInlineNotice(null);
    void tx.submit(inlineReview, freshness, message => {
      setInlineNotice(message);
      setPreview(null);
      setPreviewRetryNonce(n => n + 1);
    });
  }

  useEffect(() => { setInlineNotice(null); }, [walletPoolKey]);

  function dismissSuccessResult() {
    setPositionDraft(current => ({ ...current, amountX: '', amountY: '' }));
    setAutoFillQuote(null);
    setTouched(current => ({ ...current, amountX: false, amountY: false }));
    invalidatePreview();
    tx.reset();
    setResultDismiss(true);
  }

  // Return to a new quote. No result action can resubmit the previous intent.
  function retryDeposit() {
    tx.reset();
    recovery.recheck();
    invalidatePreview();
    setPreviewRetryNonce(n => n + 1);
  }

  function dismissOutcome() {
    if (result?.kind === 'error') {
      retryDeposit();
      setResultDismiss(true);
    } else dismissSuccessResult();
  }

  function checkPosition() {
    dismissSuccessResult();
    router.push('/markets/meteora/positions');
  }

  // The result view's dismissal closes MarketScreen's sheet: it renders the
  // action sheet gone for one commit, then drops the request.
  useEffect(() => {
    if (!resultDismiss) return;
    setResultDismiss(false);
  }, [resultDismiss]);
  const editorNotice = (
    <>
      {!editing && recovery.notice}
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
    </>
  );

  const resultAmounts = review && pool
    ? [
      ...(isPositiveDecimal(review.amountX) ? [`${review.amountX} ${pool.tokenX.symbol}`] : []),
      ...(isPositiveDecimal(review.amountY) ? [`${review.amountY} ${pool.tokenY.symbol}`] : []),
    ]
    : [];
  const resultView = result ? createResultView({
    ...result, amounts: resultAmounts, pair, range: null, price: null, addMode: false,
  }) : null;
  const quoteProblem = missingCost ?? previewError ?? (!preview && !previewLoading ? currentPositionCost?.error : null);
  const footerRetry = executionBusy || recovery.blocked || refreshing || retrying ? null
      : stalePool || walletBalanceError ? { label: 'Refresh pool and balances', run: () => void onRefresh() }
        : previewExpired || quoteProblem ? { label: 'Refresh quote', run: retryNativeCost } : null;
  const footerNotice = recovery.blocked ? null
    : stalePool ? 'Pool data needs a refresh.' : walletBalanceError ?? (locallyValid ? quoteProblem : null) ?? inlineNotice;
  const swipeLabel = readyToSwipe ? undefined
    : recovery.blocked ? recovery.notice ? 'Pending transaction' : 'Checking transactions…'
        : previewExpired ? 'Quote expired'
          : draggingRange || (previewLoading && locallyValid) ? 'Calculating…'
            : shortfallCta ?? cta.label;

  const { height: screenHeight } = useWindowDimensions();
  const safeArea = useSafeAreaInsets();
  const created = submission?.state === 'success';
  const showTransaction = !!submission && !result;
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
          {...submission?.step}
          costs={review ? <MeteoraDepositCosts preview={review.preview}
            comesBack={meteoraRefundableNativeSum(review.preview.costs, METEORA_NATIVE_SYMBOL)} /> : null}
        />
      ) : result && resultView ? (
        <MeteoraCreateResult
          kind={result.kind}
          view={resultView}
          range={null} price={null}
          onViewPosition={checkPosition}
          onBackToPool={dismissSuccessResult}
          onRetry={retryDeposit}
          onClose={dismissOutcome}
          onCloseAndCheck={checkPosition}
        />
      ) : (
        <>
          <View style={styles.amountSection}>
            {pool ? (
              <View style={styles.sheetHeading}>
                <Text style={styles.sheetHeadingTitle}>{pool.tokenX.symbol}/{pool.tokenY.symbol}</Text>
                <Text style={styles.sheetHeadingTag}>{formatFee(pool.baseFeePct)} · bin {pool.binStep}</Text>
              </View>
            ) : null}
            <View style={styles.amountHeading}>
              <Text style={styles.amountTitle}>Amount</Text>
              <AutoFillControl compact value={positionDraft.autoFill} onChange={toggleAutoFill} disabled={executionBusy} dimmed={rangeDimX || rangeDimY} />
            </View>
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
          </View>

          {pool ? (
            <View style={styles.rangeSection}>
              <FormLabelLine left="Distribution" />
              <StrategyShapeTiles
                value={positionDraft.strategy}
                onChange={(strategy) => updatePosition({ strategy })}
                accessibilityLabel="Liquidity distribution strategy"
                disabled={executionBusy}
              />
              {/* #1151: the title names the side while the range sits on one
                  side of the price ({X} only / {Y} only vs {X} + {Y}). */}
              <FormLabelLine
                left={getRangeTitleLabel(rangeSide, pool.tokenX.symbol, pool.tokenY.symbol)}
                right={(
                  <>
                    {liveBinCount !== null && !draggingRange ? (
                      <Text style={styles.formLabelHint}>{liveBinCount} bins</Text>
                    ) : null}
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
                  </>
                )}
              />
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
              <RangeVisualization
                bins={ownLiquidityPreview.bins}
                priceLabel={formatMeteoraRangePrice(displayCurrentPrice || null, false, 2)}
                poolLiquidityBars={poolLiquidityBars}
                poolLiquidityState={poolLiquidityState}
                onRetryPoolLiquidity={reloadLiquidity}
                tokenMode={depositTokenMode}
                tokenXSymbol={pool.tokenX.symbol}
                tokenYSymbol={pool.tokenY.symbol}
                interactive={!executionBusy}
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
                  inverted: false,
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
                  disabled={executionBusy}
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
                  disabled={executionBusy}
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
          {!walletReady && (
            <Pressable onPress={connectWallet} accessibilityRole="button" accessibilityLabel="Connect wallet"
              style={({ pressed }) => [styles.cta, styles.ctaGap, pressed && styles.ctaPressed]}>
              <MaterialIcons name="account-balance-wallet" size={19} color={METEORA_COLORS.onAccent} />
              <Text style={[styles.ctaText, { color: METEORA_COLORS.onAccent }]}>Connect wallet</Text>
            </Pressable>
          )}
        </>
      )}
    </ScrollView>
    {editing && !showTransaction && recovery.notice}
    {!showTransaction && !result && walletReady && (
      <MeteoraDepositFooter
        pool={pool} preview={inlineReview?.preview ?? null}
        amountX={inlineReview?.amountX ?? displayedAmountX}
        amountY={inlineReview?.amountY ?? displayedAmountY}
        fallbackPrice={chartCurrentPrice}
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
  return {
    chartCurrentPrice, stalePool, walletBalanceNonce, executionBusy, onRefresh, editorNotice,
    actionSheet: resultDismiss ? null : actionSheet,
    onSheetDismiss: created || result ? dismissOutcome : showTransaction ? false as const : undefined,
  };
}
function isBusyOperation(state: MeteoraOperationState): boolean {
  return ['building', 'simulating', 'awaiting_wallet', 'submitted', 'confirming', 'syncing', 'partial'].includes(state);
}
