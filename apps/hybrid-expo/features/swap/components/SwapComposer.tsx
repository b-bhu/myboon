import { allowsEntry } from '@/lib/app-availability';
import { SwapChecks } from '@/features/swap/components/SwapChecks';
import { disclosedNetworkCost, impactLabel, routeReady } from '@/features/swap/swap.checks';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { RefObject } from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ScrollView,
  useWindowDimensions,
  AccessibilityInfo,
  ActivityIndicator,
  findNodeHandle,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { AssetSwap, type PillBounds } from '@/features/swap/components/AssetSwap';
import { SwapTokenPicker } from '@/features/swap/components/SwapTokenPicker';
import HoldToConfirm, { type HoldToConfirmProps } from '@/components/ui/HoldToConfirm';
import { SwipeToConfirm } from '@/features/swap/components/SwipeToConfirm';
import { formatAtomicAmount, parseUiAmountToAtomic } from '@/features/swap/swap.math';
import { formatTokenAtomic, formatUsd } from '@/features/swap/swap.format';
import { exchangeRate, formatTook, minimumReceivedLabel, providerFee, walletProviderFee, swapReceiptLine, swapSliderCopy } from '@/features/swap/swap.display';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { eligibleSwapBalanceAtomic, swapConfirmIntentKey } from '@/features/swap/swap.confirm-intent';
import { walletPrimaryHeight } from '@/features/wallet/components/WalletAmountForm';
import { WalletTokenPicker } from '@/features/wallet/components/WalletTokenPicker';
import type { SwapToken, SwapSide } from '@/features/swap/swap.types';
import { SOL, SOL_FEE_RESERVE_LAMPORTS, type SwapController } from '@/features/swap/useSwapController';
import { useWalletSheet } from '@/features/wallet/WalletSheetProvider';
import { WalletSecondarySheet } from '@/features/wallet/WalletSecondarySheet';
import {
  createReverseGesture,
  WALLET_ACTION_MENU,
  type ReverseGestureController,
  type WalletAction,
} from '@/features/wallet/wallet-action-gesture';

type Surface = 'actions' | 'slippage' | 'details' | null;

/**
 * The slider row for a state that does not swipe: a running swap, a failed
 * step (tap to retry), a step with nothing to tap (dim), or done.
 */
type SlideState = {
  kind: 'pending' | 'failed' | 'off' | 'done';
  /** The small line: the step, or the plain reason. */
  small: string;
  /** The big line: what the slider does or offers. */
  big: string;
  /** Tap action; only a retryable failure has one. */
  action?: () => void;
};

const NO_OP = () => {};
const actionIcons = {
  swap: 'currency-exchange',
  send: 'arrow-upward',
  receive: 'arrow-downward',
  transfer: 'swap-horiz',
} as const;

type WalletSheet = Pick<ReturnType<typeof useWalletSheet>, 'isOpen' | 'open' | 'close'>;

export type SwapComposerProps = {
  active: boolean;
  surfaceKey: string;
  onBusyChange: (busy: boolean) => void;
  controller: SwapController;
  walletSheet?: WalletSheet;
  walletActions?: boolean;
  /** Wallet body: no heading row, no action menu (mode switch already covers it). */
  inWallet?: boolean;
  hidden?: boolean;
  onPreview?: (token: SwapToken, preview?: boolean) => void;
  chartToken?: SwapToken;
  /** Pay token came from a Spot row (#906): tag it "From Spot" and lock the pay pill. */
  payFromSpot?: boolean;
  /** Wallet keeps stable focus and measurement targets while the tray handles the keyboard. */
  sliderRowRef?: RefObject<View | null>;
  onSliderRowLayout?: () => void;
  amountFieldRef?: RefObject<TextInput | null>;
  searching?: boolean;
  compactSearch?: boolean;
  onSearchChange?: (value: boolean) => void;
  onAmountEntryChange?: (active: boolean, dismiss?: () => void) => void;
};

// One mounted control per eligible Wallet intent. Native accessibility events
// can outlive their button, even if the same quote is later shown again.
function WalletSwapHold({ onConfirm, ...props }: HoldToConfirmProps) {
  const available = useRef(false);
  useLayoutEffect(() => {
    available.current = props.eligible;
    return () => {
      available.current = false;
    };
  }, [props.eligible]);
  return (
    <HoldToConfirm
      {...props}
      onConfirm={() => {
        if (!available.current) return;
        available.current = false;
        onConfirm();
      }}
    />
  );
}

export function SwapComposer({
  active,
  surfaceKey,
  onBusyChange,
  controller: c,
  walletSheet: walletSheetOverride,
  walletActions = true,
  inWallet = false,
  hidden = false,
  onPreview, chartToken,
  payFromSpot = false,
  sliderRowRef,
  onSliderRowLayout,
  amountFieldRef,
  searching, compactSearch = false, onSearchChange, onAmountEntryChange,
}: SwapComposerProps) {
  const { height } = useWindowDimensions();
  const [sourcePill, setSourcePill] = useState<PillBounds>();
  const returnFrom = useRef<PillBounds | undefined>(undefined);
  const [returningSide, setReturningSide] = useState<SwapSide>();
  const [typing, setTyping] = useState(false);
  const [sizing, setSizing] = useState(false);
  const primaryHeight = walletPrimaryHeight(height);
  const hideSecondary = searching ? compactSearch : typing && height <= 610;
  const runtimeWalletSheet = useWalletSheet();
  const walletSheet = walletSheetOverride ?? runtimeWalletSheet;
  const [surface, setSurface] = useState<Surface>(null);
  // The slider remounts after each press so a press that starts nothing leaves the thumb at the start.
  const [swipeKey, setSwipeKey] = useState(0);
  const [comingSoon, setComingSoon] = useState<string | null>(null);
  const payInputRef = useRef<TextInput>(null);
  // #805: when the Wallet passes a measure ref, the same amount node fills it.
  const attachPayInput = useCallback(
    (node: TextInput | null) => {
      payInputRef.current = node;
      if (amountFieldRef) amountFieldRef.current = node;
    },
    [amountFieldRef],
  );
  const payInputSlot = amountFieldRef ? attachPayInput : payInputRef;
  useEffect(() => {
    if (!inWallet) return;
    return () => {
      setSizing(false);
      setTyping(false);
      onAmountEntryChange?.(false);
      onSearchChange?.(false);
    };
  }, [inWallet, active, surfaceKey, c.wallet.sessionKey, c.wallet.address, onAmountEntryChange, onSearchChange]);
  const actionHeadingRef = useRef<View>(null);
  const rateRef = useRef<View>(null);
  const restorePayFocus = useRef(false);
  const gesture = useRef<ReverseGestureController | null>(null);
  const { phase } = c;
  const latest = useRef({ c, active, surface, walletSheetOpen: walletSheet.isOpen });
  latest.current = { c, active, surface, walletSheetOpen: walletSheet.isOpen };
  // #810: what the done state shows. Taken from the controller's own values at
  // the moment the swap confirms; cleared as soon as the phase leaves it.
  const swipedAt = useRef<number | null>(null);
  // Back-to-back recoveries can arrive without an intermediate compose render.
  const receiptKey = inWallet
    ? JSON.stringify([c.inputToken.address, c.outputToken.address, c.sentAtomic, c.receivedAtomic])
    : '';
  const [captured, setReceipt] = useState<{
    key: string; sent: string; got: string; took: number | null; fees: string;
  } | null>(null);

  const receipt = captured?.key === receiptKey ? captured : null;
  const cancelGesture = useCallback(() => gesture.current?.cancel(), []);
  const openActions = useCallback(() => {
    const state = latest.current;
    cancelGesture();
    if (!state.active || state.c.interactionBusy || !state.c.invalidatePreparedTrade()) return;
    restorePayFocus.current = payInputRef.current?.isFocused() ?? false;
    Keyboard.dismiss();
    setSurface('actions');
  }, [cancelGesture]);

  useEffect(() => {
    const recognizer = createReverseGesture({
      isEnabled: () =>
        latest.current.active &&
        ['compose', 'confirmed', 'failed'].includes(latest.current.c.phase) &&
        !latest.current.c.interactionBusy &&
        latest.current.surface === null &&
        !latest.current.walletSheetOpen,
      onSingleTap: () => latest.current.c.reversePair(),
      onDoubleTap: inWallet ? NO_OP : openActions,
    });
    gesture.current = recognizer;
    return () => {
      recognizer.dispose();
      gesture.current = null;
    };
  }, [openActions, inWallet]);

  useLayoutEffect(() => {
    cancelGesture();
  }, [active, c.interactionBusy, c.phase, surfaceKey, surface, walletSheet.isOpen, cancelGesture]);
  useEffect(() => {
    onBusyChange(
      c.interactionBusy || surface !== null || c.phase === 'picker',
    );
  }, [c.interactionBusy, c.phase, surface, onBusyChange]);
  useEffect(() => {
    if (!active) {
      setSurface(null);
      setComingSoon(null);
      restorePayFocus.current = false;
    }
  }, [active, c.phase]);
  useEffect(() => {
    if (!comingSoon) return;
    AccessibilityInfo.announceForAccessibility(comingSoon);
    const timer = setTimeout(() => setComingSoon(null), 1800);
    return () => clearTimeout(timer);
  }, [comingSoon]);

  function rememberFocus() {
    cancelGesture();
    restorePayFocus.current = payInputRef.current?.isFocused() ?? false;
    Keyboard.dismiss();
  }
  function restoreFocus() {
    requestAnimationFrame(() => {
      if (!latest.current.active) return;
      if (restorePayFocus.current) payInputRef.current?.focus();
      // findNodeHandle is native-only; web has no accessibility-focus API to call.
      else if (Platform.OS !== 'web') {
        const handle = findNodeHandle(inWallet ? rateRef.current : actionHeadingRef.current);
        if (handle !== null) AccessibilityInfo.setAccessibilityFocus(handle);
      }
      restorePayFocus.current = false;
    });
  }
  function closeSurface() {
    cancelGesture();
    if (c.interactionBusy && c.phase !== 'unknown') return;
    if (c.phase === 'picker') c.cancelPicker();
    setSurface(null);
    restoreFocus();
  }
  function openSurface(next: Surface) {
    rememberFocus();
    if (c.interactionBusy) return;
    if (next === 'slippage' && !c.invalidatePreparedTrade()) return;
    setSurface(next);
  }
  function openPicker(side: SwapSide, bounds?: PillBounds) {
    rememberFocus();
    if (c.interactionBusy) return;
    setSurface(null);
    if (inWallet) {
      setReturningSide(side);
      setSourcePill(bounds);
      returnFrom.current = undefined;
    }
    c.openPicker(side);
  }
  function chooseAction(action: WalletAction) {
    cancelGesture();
    if (c.interactionBusy) return;
    setSurface(null);
    if (action !== 'swap')
      setComingSoon(`${WALLET_ACTION_MENU.find((item) => item.id === action)?.label}: Coming soon`);
    restoreFocus();
  }

  // What the user typed, said plainly when it cannot be a swap amount.
  let amountError: string | null = null;
  if (c.amount.trim()) {
    try { parseUiAmountToAtomic(c.amount, c.inputToken.decimals); }
    catch (failure) {
      amountError = /too large/i.test(String((failure as { message?: unknown } | null)?.message ?? '')) ? 'Amount too large' : 'Enter an amount';
    }
  }
  const pickerOpen = c.phase === 'picker';
  const order = c.quote;
  const feeOrder = c.activeOrder ?? (inWallet || order?.kind === 'signable' ? order : null);
  const networkLamports = feeOrder ? disclosedNetworkCost(feeOrder.fees)?.toString() ?? null : null;
  const networkFees = networkLamports === null ? 'Unavailable' : `${formatAtomicAmount(networkLamports, 9, 9)} SOL`;
  const quotedProviderFee = feeOrder
    ? (inWallet ? walletProviderFee : providerFee)(feeOrder, c.inputToken, c.outputToken)
    : 'Unavailable';
  const feeSource = c.feeReview?.prepared ? 'Prepared' : 'Estimate';
  const networkTerms = networkLamports === null
    ? 'unavailable · Limit ' + formatAtomicAmount(SOL_FEE_RESERVE_LAMPORTS.toString(), 9, 9) + ' SOL'
    : networkFees;
  const notice = inWallet && active && c.quoteCurrent && c.phase === 'compose' ? c.feeReview?.notice : undefined;
  const announced = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (notice && (c.quoteRevision == null || c.quoteRevision !== announced.current)) {
      announced.current = c.quoteRevision;
      AccessibilityInfo.announceForAccessibility(notice);
    }
  }, [notice, c.quoteRevision]);
  const feeSummary = feeOrder
    ? `Network ${networkFees}${quotedProviderFee === 'Unavailable' ? '' : ` · Provider ${quotedProviderFee}`}`
    : 'Fees update with quote';
  const solPrice = c.prices[SOL.address];
  // Done shows the network fee in dollars when the SOL price is known, else in SOL.
  const feeCopy = networkLamports === null ? '—'
    : solPrice != null ? (() => { const usd = formatUsd(Number(formatAtomicAmount(networkLamports, 9, 9)) * solPrice); return usd.startsWith('<') ? usd : `~${usd}`; })()
    : `~${formatTokenAtomic(networkLamports, 9)} SOL`;
  const startedAtRef = swipedAt;
  // Recovery can confirm a different pair. Its amounts do not belong to these cards.
  const previousPair = inWallet && phase === 'confirmed' && !c.sentAtomic && !c.activeOrder;
  useEffect(() => {
    if (phase === 'preparing' || phase === 'awaiting_signature' || phase === 'executing') startedAtRef.current ??= Date.now();
    else if (phase !== 'confirmed') startedAtRef.current = null;
    if (phase !== 'confirmed' || previousPair) { setReceipt(null); return; }
    setReceipt(
      (current) =>
        current?.key === receiptKey ? current : {
          key: receiptKey,
          sent:
            inWallet && !c.sentAtomic && !c.activeOrder
              ? 'Unavailable'
              : `${formatTokenAtomic(c.sentAtomic ?? c.activeOrder?.inAmountAtomic ?? c.amountAtomic, c.inputToken.decimals)} ${c.inputToken.symbol}`,
          got:
            inWallet && !c.receivedAtomic
              ? 'Unavailable'
              : `${c.receivedAtomic ? formatTokenAtomic(c.receivedAtomic, c.outputToken.decimals) : c.outputUi} ${c.outputToken.symbol}`,
          took: startedAtRef.current === null ? null : Date.now() - startedAtRef.current,
          fees: feeCopy,
        },
    );
  }, [phase,previousPair,receiptKey,inWallet,c.sentAtomic, c.activeOrder, c.amountAtomic, c.receivedAtomic, c.outputUi, c.inputToken.decimals, c.inputToken.symbol, c.outputToken.decimals, c.outputToken.symbol, feeCopy, startedAtRef]);
  const minimum = inWallet && order
    ? formatAtomicAmount(order.minimumOutAmountAtomic, c.outputToken.decimals, c.outputToken.decimals)
    : minimumReceivedLabel(order, c.outputToken.decimals);
  const rateText = (() => { const text = exchangeRate(order, c.inputToken, c.outputToken); return text === 'Unavailable' ? '—' : text; })();
  // A number from an older quote stays visible, dimmed, until the new quote lands.
  const factsDimmed = !!order && !c.quoteCurrent;
  const available = eligibleSwapBalanceAtomic(
    c.inputBalanceAtomic,
    c.inputToken.address,
    SOL.address,
    SOL_FEE_RESERVE_LAMPORTS,
  );
  const frozen = inWallet && c.solDollars !== undefined && !!c.priceIssue;
  const recoverPrice = frozen && !c.interactionBusy && phase !== 'confirmed';
  const canSwipe = allowsEntry('swap') &&
    !frozen &&
    (!inWallet || (!sizing && !c.quoteRefreshing && !c.quoteError && !c.wallet.isPreparing)) &&
    active &&
    surface === null &&
    !walletSheet.isOpen &&
    c.phase === 'compose' &&
    runtimeWalletSheet.access?.kind !== 'restoring' &&
    c.wallet.connected &&
    c.pendingReady &&
    !c.pendingError &&
    c.balancesResolved &&
    !c.balancesError &&
    !c.interactionBusy &&
    !!order &&
    c.quoteCurrent &&
    !c.balanceError &&
    !c.customSlippageError &&
    (!c.isExtremeSlippage || c.extremeConfirmation.trim().toUpperCase() === 'CONFIRM');
  let status: string | null = null;
  let statusAction: (() => void) | undefined;
  let loading = false;
  let slide: SlideState | null = null;
  let noRoute = false;
  const stepCopy = (label: string, step: number) => {
    const copy = swapSliderCopy({ state: 'pending', step, stepCount: 3, stepLabel: label });
    return { kind: 'pending' as const, small: copy.small, big: copy.strong };
  };
  const failureSlide = (reason: string, action: string, retryable: boolean): SlideState =>
    ({ kind: retryable ? 'failed' : 'off', small: reason, big: action, action: retryable ? c.retry : undefined });
  if (inWallet && c.pendingError && (phase === 'confirmed' || phase === 'unknown')) {
    status = 'Retry pending status check';
    statusAction = () => void c.reconcilePending();
  } else if (previousPair) status = c.resultMessage ?? 'Swap complete';
  else if (c.phase === 'confirmed' && receipt) {
    const doneCopy = swapSliderCopy({ state: 'done', fees: receipt.fees, time: formatTook(receipt.took), received: receipt.got });
    slide = {
      kind: 'done',
      small: doneCopy.small,
      big: receipt.got === 'Unavailable' ? 'Swap confirmed' : doneCopy.strong,
    };
  } else if (c.phase === 'confirmed') status = 'Swap complete';
  else if (c.phase === 'unknown') slide = stepCopy('Checking your swap…', 3);
  else if (c.phase === 'preparing') slide = stepCopy('Preparing…', 1);
  else if (c.phase === 'awaiting_signature') slide = stepCopy('Confirming', 2);
  else if (c.phase === 'executing') slide = stepCopy('Swapping…', 3);
  else if (inWallet && c.wallet.isPreparing) { status = 'Checking wallet…'; loading = true; }
  else if (!c.wallet.connected || runtimeWalletSheet.access?.kind === 'restoring') {
    status = runtimeWalletSheet.access?.label || 'Connect wallet';
    if (runtimeWalletSheet.access?.kind !== 'restoring') statusAction = () => walletSheet.open('solana');
  }
  else if (c.pendingError) { status = 'Retry pending status check'; statusAction = () => void c.reconcilePending(); }
  else if (c.balancesError && c.pendingReady) { status = 'Retry balance'; statusAction = () => void c.retryBalances().catch(() => {}); }
  else if (c.phase === 'failed' && c.failure && (inWallet || c.pendingReady)) slide = failureSlide(c.failure.reason, c.failure.action, c.failure.retryable);
  else if (!c.pendingReady) { status = 'Checking previous swap…'; loading = true; }
  else if (c.quoteError?.kind === 'no-route') { noRoute = true; slide = failureSlide(c.quoteError.reason, c.quoteError.action, false); }
  else if (c.quoteError) slide = failureSlide(c.quoteError.reason, c.quoteError.action, c.quoteError.retryable);
  else if (order && !routeReady(order, Date.now())) { status = 'Refresh route'; statusAction = c.retry; }
  else if (!c.amountAtomic) status = amountError ?? 'Enter an amount';
  else if (!c.balancesResolved) { status = 'Checking balance…'; loading = true; }
  else if (c.balanceError || c.customSlippageError) status = c.balanceError ?? c.customSlippageError;
  else if (c.isExtremeSlippage && c.extremeConfirmation.trim().toUpperCase() !== 'CONFIRM') {
    status = 'Confirm slippage in settings'; statusAction = () => openSurface('slippage');
  }

  if (
    inWallet &&
    (phase === 'compose' || pickerOpen) &&
    c.wallet.connected &&
    c.pendingReady &&
    !c.pendingError &&
    !c.balancesError &&
    runtimeWalletSheet.access?.kind !== 'restoring'
  ) {
    if (!c.amount) {
      slide = null;
      status = 'Enter an amount';
      statusAction = () => payInputRef.current?.focus();
    } else if (!c.amountAtomic || c.balanceError) {
      slide = null;
      status = c.balanceError
        ? 'Insufficient ' + c.inputToken.symbol
        : amountError === 'Amount too large'
          ? amountError
          : 'Amount too small';
      statusAction = undefined;
    } else if (!c.customSlippageError && c.balancesResolved && !noRoute) {
      if (c.quoteRefreshing || sizing) {
        slide = null;
        status = 'Getting quote…';
        loading = true;
        statusAction = undefined;
      } else if (!order || !c.quoteCurrent || !routeReady(order, Date.now()) || c.quoteError) {
        status = null;
        slide = failureSlide(order ? 'Quote expired' : 'Quote unavailable', 'Refresh quote', true);
      }
    }
  }
  // A status with nothing to tap (a validation or balance message) is blocked: dimmed, grey tile.
  const blocked = !loading && !statusAction && c.phase !== 'confirmed';
  const showSwipe = slide === null && status === null;
  const swipeText = order
    ? `${formatTokenAtomic(order.inAmountAtomic, c.inputToken.decimals)} ${c.inputToken.symbol} for ${formatTokenAtomic(order.outAmountAtomic, c.outputToken.decimals)} ${c.outputToken.symbol}`
    : `${c.amount} ${c.inputToken.symbol}`;
  const intentKey = swapConfirmIntentKey({
    walletSession: c.wallet.sessionKey,
    walletAddress: c.wallet.address,
    inputMint: c.inputToken.address,
    outputMint: c.outputToken.address,
    amount: c.amountAtomic,
    draft: inWallet ? JSON.stringify([
      c.amount, c.solDollars, typing, surfaceKey, c.quoteRevision, c.slippageMode, order?.slippageBps,
      order?.fees, feeSource,
    ]) : c.amount,
    quoteId: order?.requestId ?? null,
    quotedInput: order?.inAmountAtomic ?? null,
    quotedOutput: order?.outAmountAtomic ?? null,
    minimumOutput: order?.minimumOutAmountAtomic ?? null,
    expiresAt: order?.expiresAt ?? null,
    slippageBps: c.slippageBps,
    route: order?.route ?? null,
  });
  const heading = c.mode === 'swap' ? 'Swap' :`${c.mode === 'buy' ? 'Buy' : 'Sell'} ${c.selectedToken?.symbol ?? ''}`.trim();
  // The facts row: always there, at one height. Dashes until a quote exists.
  const facts =
    inWallet && !noRoute && (phase !== 'confirmed' || previousPair) ? (
      <View
        style={{
          minHeight: height <= 760 ? 32 : 39,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Pressable
          accessibilityRole="button"
          ref={rateRef}
          accessibilityLabel={(c.quoteCurrent && order ? rateText : 'Rate unavailable') + ' · Swap details and slippage settings'}
          disabled={c.interactionBusy}
          style={{ flex:1, minHeight:height<=760?32:39,alignItems:'center',justifyContent:'center' }}
          onPress={() => openSurface('details')}
        >
          <Text style={{ color: color.dim, fontSize: 12,textAlign:'center' }}>{c.quoteCurrent ? rateText : 'Rate —'}  ·  Details ›</Text>
        </Pressable>
      </View>
    ) : noRoute ? (
      <View style={[styles.noRouteStrip, inWallet && { height: undefined, minHeight: 39 }]}>
        <MaterialIcons name="block" size={18} color={color.error} />
        <Text
          numberOfLines={inWallet ? undefined : 2}
          style={styles.noRouteText}
        >{`No route for ${c.amount} ${c.inputToken.symbol}. Try a smaller amount.`}</Text>
      </View>
    ) : c.phase === 'confirmed' && receipt ? (
      <Text
        accessibilityLabel={swapReceiptLine(receipt)}
        numberOfLines={inWallet ? undefined : 1}
        style={
          inWallet
            ? { color: color.dim, minHeight: 39, fontSize: 12, textAlign: 'center', textAlignVertical: 'center' }
            : styles.receiptLine
        }
      >
        Receipt: sent <Text style={styles.receiptValue}>{receipt.sent}</Text> · got{' '}
        <Text style={styles.receiptValue}>{receipt.got}</Text>
      </Text>
    ) : (
      <View style={[styles.quoteStrip, factsDimmed && styles.dimmed]}>
        <Pressable
          style={[styles.metric, styles.metricRate]}
          accessibilityRole="button"
          accessibilityLabel="Rate and token checks"
          onPress={() => openSurface('details')}
          disabled={c.interactionBusy}
        >
          <Text style={styles.metricLabel}>{inWallet ? 'Rate · Checks ⌄' : 'Exchange rate'}</Text>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            accessibilityLabel={rateText === '—' ? 'Rate unavailable' : rateText}
            style={styles.metricValue}
          >
            {rateText}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.metric, styles.metricSlippage]}
          onPress={() => openSurface('slippage')}
          disabled={c.interactionBusy}
          accessibilityRole="button"
          accessibilityLabel="Slippage settings"
          accessibilityState={{ disabled: c.interactionBusy }}
        >
          <Text style={styles.metricLabel}>Slippage</Text>
          <Text style={styles.metricValue}>
            {c.slippageMode === 'auto' ? 'Auto' : c.slippageBps === undefined ? 'Invalid' : `${c.slippageBps / 100}%`} ⌄
          </Text>
        </Pressable>
        <View style={[styles.metric, styles.metricMin]}>
          <Text style={styles.metricLabel}>{inWallet ? 'Min received' : 'Minimum received'}</Text>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            accessibilityLabel={
              minimum === '—' ? 'Minimum received unavailable' : `Minimum received ${minimum} ${c.outputToken.symbol}`
            }
            style={styles.metricValue}
          >
            {minimum === '—' ? '—' : `${minimum} ${c.outputToken.symbol}`}
          </Text>
        </View>
      </View>
    );
  const detailsToggle = !inWallet ? (
    <Pressable
      style={styles.feeToggle}
      onPress={() => openSurface('details')}
      disabled={c.interactionBusy}
      accessibilityRole="button"
      accessibilityLabel="Swap fees and route details"
      accessibilityHint="Opens the swap details dialog"
      accessibilityState={{ disabled: c.interactionBusy, expanded: surface === 'details' }}
    >
      <Text style={[styles.feeText, styles.feeSummary]}>{feeSummary}</Text>
      <Text style={styles.feeText}>Details ⌄</Text>
    </Pressable>
  ) : null;
  // Keep the same measurement target through swipe, status and entry states.
  const slider = (
    <View
      ref={sliderRowRef}
      collapsable={false}
      onLayout={onSliderRowLayout}
      style={inWallet ? { minHeight: primaryHeight } : styles.sliderRow}
    >
      {!!notice && <Text style={[styles.warning, { textAlign: 'center', paddingBottom: 4 }]}>{notice}</Text>}
      {recoverPrice ? (
        <View style={{ gap: 2 }}>
          <Text accessibilityLiveRegion="polite" style={{ textAlign: 'center', color: color.text }}>
            {c.priceIssue === 'loading' ? 'Refreshing SOL price…' :
              c.priceIssue === 'expired' ? 'SOL price expired' : 'SOL price unavailable'}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {[
              { label: 'Refresh price', action: c.refreshPrice },
              { label: 'Use SOL', action: c.toggleDollars },
            ].map(({ label, action }) => (
              <Pressable
                key={label}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ disabled: !action }}
                disabled={!action}
                onPress={action}
                style={{ flex: 1, minHeight: 44, justifyContent: 'center', backgroundColor: '#0A4A60', borderRadius: 22 }}
              >
                <Text style={{ textAlign: 'center', fontWeight: '600', color: action ? color.gold : color.dim }}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : showSwipe && (!inWallet || !pickerOpen || (!!order && c.quoteCurrent)) ? (
        !allowsEntry('swap') ? <Text style={{ color: color.dim }}>Preview only. Swaps are unavailable in this build.</Text> : inWallet ? (
          <WalletSwapHold
            key={canSwipe ? intentKey : 'disabled'}
            walletHeight={primaryHeight}
            walletAlternative
            alternativeLabel="Confirm swap"
            label="Hold to swap"
            secondaryText={
              feeSource + ' · Min ' + (minimum === '—' ? 'Unavailable' : minimum + ' ' + c.outputToken.symbol) +
              ' · Network fee ' + networkTerms + ' · Provider fee ' + quotedProviderFee
            }
            eligible={canSwipe}
            intentKey={intentKey}
            busy={c.interactionBusy}
            resultText={c.phase === 'confirmed' ? 'Swap complete' : undefined}
            onConfirm={() => {
              if (!canSwipe || !routeReady(order, Date.now())) return;
              cancelGesture();
              Keyboard.dismiss();
              void c.swap();
            }}
          />
        ) : (
          <SwipeToConfirm
            key={swipeKey}
            receiveAmount={c.outputUi}
            outputToken={c.outputToken}
            disabled={!canSwipe}
            slider={{ state: 'idle', route: 'SWAP', action: swipeText }}
            onComplete={() => {
              cancelGesture();
              Keyboard.dismiss();
              setSwipeKey((value) => value + 1);
              void c.swap();
            }}
          />
        )
      ) : inWallet ? (
        <Pressable
          disabled={!(slide?.action ?? statusAction) || loading}
          onPress={slide?.action ?? statusAction}
          accessibilityRole="button"
          accessibilityLabel={slide ? slide.small + ' ' + slide.big : (status ?? 'Swap')}
          style={{
            minHeight: primaryHeight,
            borderRadius: 32,
            backgroundColor: slide?.kind==='done' ? color.positive : '#0A4A60',
            justifyContent: 'center',
            alignItems: 'center',
            paddingHorizontal: 12,
          }}
        >
          {slide && <Text style={{ fontSize: 12, color: slide.kind==='done'?color.navy:color.dim, textAlign: 'center' }}>{slide.small}</Text>}
          <Text
            style={{
              color:
                slide?.kind === 'done'
                  ? color.navy
                  : slide?.kind === 'failed' || c.balanceError
                    ? color.error
                    : color.text,
              fontWeight: '600',
              textAlign: 'center',
            }}
          >
            {slide?.kind==='done'?'✓ ':''}{slide?.big ?? status ?? (order && c.quoteCurrent ? 'Hold to swap' : 'Enter an amount')}
          </Text>
          {!hidden && status === 'Enter an amount' && available && c.balancesResolved && (
            <Text style={{color:color.dim,fontSize:12}}>{formatTokenAtomic(available, c.inputToken.decimals)} {c.inputToken.symbol} available</Text>
          )}
        </Pressable>
      ) : slide ? (
        <SlideStatus slide={slide} />
      ) : (
        <Pressable
          disabled={!statusAction || loading}
          onPress={() => {
            Keyboard.dismiss();
            statusAction?.();
          }}
          accessibilityRole="button"
          accessibilityLabel={status ?? 'Swap'}
          accessibilityState={{ disabled: !statusAction || loading, busy: loading }}
          style={[styles.inlineAction, c.phase === 'confirmed' && styles.inlineSuccess, blocked && styles.slideOff]}
        >
          <View
            style={[
              styles.statusThumb,
              loading && styles.slideThumbBusy,
              blocked && styles.slideThumbOff,
              c.phase === 'confirmed' && styles.successThumb,
            ]}
          >
            {loading ? (
              <ActivityIndicator size="small" color={color.gold} />
            ) : blocked ? (
              <MaterialIcons name="block" size={20} color={color.dim} />
            ) : (
              <MaterialIcons name={c.phase === 'confirmed' ? 'check' : 'arrow-forward'} size={21} color={color.navy} />
            )}
          </View>
          <View style={styles.statusCopy}>
            <Text numberOfLines={2} style={styles.statusLabel}>
              {status}
            </Text>
          </View>
        </Pressable>
      )}
    </View>
  );
  const pair = (
    <AssetSwap
      key={inWallet ? JSON.stringify([active, surfaceKey, c.wallet.sessionKey, c.wallet.address]) : undefined}
      returningSide={returningSide}
      returnFrom={returnFrom.current}
      sizing={inWallet ? c.sizing : undefined}
      sizingDisabled={inWallet && (!active || pickerOpen || surface !== null || walletSheet.isOpen ||
        !c.pendingReady || !!c.pendingError || !!c.balancesError ||
        c.wallet.isPreparing || c.tradeInteractionBusy)}
      dollars={c.solDollars}
      usdTyped={c.usdTyped}
      priceIssue={c.priceIssue}
      onRefreshPrice={c.refreshPrice}
      onCurrency={c.toggleDollars}
      onSizing={setSizing}
      inputToken={c.inputToken}
      outputToken={c.outputToken}
      amount={c.amount}
      outputAmount={c.outputUi}
      inputUsd={c.inputUsd}
      outputUsd={c.outputUsd}
      inputBalance={c.inputBalanceAtomic}
      outputBalance={c.outputBalanceAtomic}
      eligibleBalanceAtomic={available}
      outputBalanceWait={c.outputBalanceWait}
      projected={
        inWallet && order && c.quoteCurrent && !c.balanceError && !c.quoteRefreshing && c.phase === 'compose'
          ? { pay: order.inAmountAtomic, receive: order.outAmountAtomic }
          : undefined
      }
      connected={c.wallet.connected}
      balancesResolved={c.balancesResolved}
      receiveDimmed={factsDimmed}
      fixed={inWallet}
      hidden={inWallet && hidden}
      sizingSession={inWallet && active ? surfaceKey : undefined}
      busy={c.interactionBusy}
      payInputRef={payInputSlot}
      inputLocked={c.mode === 'sell' || payFromSpot}
      outputLocked={c.mode === 'buy'}
      canReverse={c.mode === 'swap' && !payFromSpot}
      payTag={payFromSpot ? 'From Spot' : undefined}
      onAmount={(value) => {
        cancelGesture();
        if (c.solDollars !== undefined) c.editDollars?.(value);
        else c.setManualAmount(value);
      }}
      // The next tap on the amount after a finished swap starts a fresh one.
      onAmountFocus={(dismiss) => {
        setTyping(true);
        onAmountEntryChange?.(true, dismiss);
        if (c.phase === 'confirmed') c.invalidatePreparedTrade();
      }}
      onAmountBlur={() => {
        setTyping(false);
        onAmountEntryChange?.(false);
      }}
      onPicker={openPicker}
      onReverse={() => (inWallet ? c.reversePair() : gesture.current?.handleTap())}
      onBalancePercent={(percent) => {
        cancelGesture();
        c.balancePercent(percent);
      }}
      footer={inWallet ? null : slider}
    >
      {!recoverPrice && (!inWallet || !hideSecondary || noRoute) && facts}
      {detailsToggle}
    </AssetSwap>
  );
  const dim = { opacity: pickerOpen ? 0.45 : 1, transitionDuration: '200ms' };
  const walletBody = !inWallet ? (
    pair
  ) : (
    <>
      {pickerOpen ? (
        <WalletTokenPicker
          key={c.pickerSide + c.wallet.sessionKey}
          controller={c}
          hidden={hidden}
          sourcePill={sourcePill}
          onCardBounds={(bounds) => {
            returnFrom.current = bounds;
          }}
          onPreview={onPreview}
          chartToken={chartToken}
          onSearchChange={onSearchChange}
        />
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" style={{ flexShrink: 1, flexGrow: 0 }}>
          {pair}
        </ScrollView>
      )}
      {pickerOpen && !hideSecondary && (
        <View
          style={dim}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {facts}
        </View>
      )}
      {!(pickerOpen && hideSecondary) && (
        <View
          style={dim}
          pointerEvents={pickerOpen ? 'none' : 'auto'}
          accessibilityElementsHidden={pickerOpen}
          importantForAccessibility={pickerOpen ? 'no-hide-descendants' : 'auto'}
        >
          {slider}
        </View>
      )}
    </>
  );
  return (
    <View style={inWallet?{flexShrink:1}:undefined}>
      {!inWallet && <View style={styles.heading}>
        {walletActions ? <Pressable
          ref={actionHeadingRef}
          onPress={openActions}
          disabled={c.interactionBusy}
          style={styles.actionHeading}
          accessibilityRole="button"
          accessibilityLabel="Swap, choose wallet action"
          accessibilityHint="Opens Swap, Send, Receive and Transfer"
          accessibilityState={{ disabled: c.interactionBusy, expanded: surface === 'actions' }}
        >
          <Text style={styles.actionName}>{heading}</Text>
          <MaterialIcons name="expand-more" size={22} color={color.navy} />
        </Pressable> : <View ref={actionHeadingRef}><Text accessibilityRole="header" style={styles.actionName}>{heading}</Text></View>}
      </View>}
      {walletBody}
      {c.phase === 'confirmed' && c.resultMessage ? <Text accessibilityLiveRegion="polite" style={styles.srStatus}>{c.resultMessage}</Text> : null}
      {comingSoon ? <Text accessibilityLiveRegion="polite" style={styles.feedback}>{comingSoon}</Text> : null}
      <WalletSecondarySheet
        inWindow={inWallet && surface === 'details'}
        visible={active && (surface !== null || (!inWallet && pickerOpen))}
        title={
          pickerOpen
            ? `Choose ${c.pickerSide === 'input' ? 'Pay' : 'Receive'} asset`
            : surface === 'actions'
              ? 'Wallet actions'
              : surface === 'slippage'
                ? 'Slippage settings'
                : 'Swap details'
        }
        onClose={closeSurface}
        busy={c.interactionBusy && c.phase !== 'unknown'}
        presentation={surface === 'details' ? 'dialog' : 'sheet'}
      >
        {pickerOpen && !inWallet ? (
          <SwapTokenPicker
            query={c.tokenQuery}
            onQuery={c.setTokenQuery}
            held={c.heldTokens}
            remote={c.tokenResults}
            remoteFor={c.tokenResultsFor}
            loading={c.tokenLoading}
            error={c.tokenError}
            onRetry={c.retryTokenSearch}
            onSelect={(token) => {
              c.selectToken(token);
              restoreFocus();
            }}
          />
        ) : null}
        {surface === 'actions' && !pickerOpen
          ? WALLET_ACTION_MENU.map(({ id, label: name }) => (
              <Pressable
                key={id}
                onPress={() => chooseAction(id)}
                style={styles.actionOption}
                accessibilityRole="button"
                accessibilityLabel={name}
                accessibilityHint={id === 'swap' ? 'Keep Swap selected' : 'Coming soon'}
              >
                <MaterialIcons name={actionIcons[id]} size={22} color={color.gold} />
                <View style={styles.actionCopy}>
                  <Text style={styles.optionName}>{name}</Text>
                  <Text style={styles.optionHint}>
                    {id === 'swap' ? 'Exchange Solana assets' : 'Coming soon'}
                  </Text>
                </View>
                {id === 'swap' ? <MaterialIcons name="check" size={22} color={color.gold} /> : null}
              </Pressable>
            ))
          : null}
        {surface === 'details' && !pickerOpen ? <View style={styles.fees}>
          {[c.inputToken, c.outputToken].map(token => (
            <SwapChecks key={token.address} mint={token.address} symbol={token.symbol} onClose={closeSurface} />
          ))}
          {inWallet && <Pressable accessibilityRole="button" accessibilityLabel="Slippage settings" style={{minHeight:42,justifyContent:'center'}} onPress={()=>openSurface('slippage')}>
            <Text style={{color:color.gold}}>Slippage settings ›</Text>
          </Pressable>}
          <FeeDetail label="Slippage tolerance"  value={order ? `${order.slippageBps / 100}%` : 'Unavailable'} />
          {inWallet&&<FeeDetail label="Minimum received" value={minimum==="—"?"Unavailable":minimum+" "+c.outputToken.symbol}/>}
          <FeeDetail label="Price impact" value={impactLabel(order, c.quoteCurrent, Date.now())} />
          {inWallet && order && <FeeDetail label={feeSource + ' network fee'} value={networkTerms} />}
          <FeeDetail label="Provider fee" value={quotedProviderFee} />
          {inWallet && feeOrder && BigInt(feeOrder.fees.providerFeeAtomic ?? '0') > 0n &&
            <FeeDetail label="Provider fee mint" value={feeOrder.fees.providerFeeMint ?? 'Unavailable'} />}
          <FeeDetail label="Signature fee" value={feeOrder?.fees.signatureFeeLamports == null ? 'Unavailable' : `${formatAtomicAmount(feeOrder.fees.signatureFeeLamports, 9, 9)} SOL`} />
          <FeeDetail label="Priority fee" value={feeOrder?.fees.priorityFeeLamports == null ? 'Unavailable' : `${formatAtomicAmount(feeOrder.fees.priorityFeeLamports, 9, 9)} SOL`} />
          <FeeDetail label="Account creation" value={feeOrder?.fees.rentFeeLamports == null ? 'Unavailable' : `${formatAtomicAmount(feeOrder.fees.rentFeeLamports, 9, 9)} SOL`} />
          <FeeDetail label="MyBoon fee" value={feeOrder ? feeOrder.fees.myboonFeeAtomic : 'Unavailable'} />
          <FeeDetail label="Route" value={order ? order.route.map((step) => `${step.label} ${step.percent}%`).join(' · ') || order.router : 'Unavailable'} />
        </View> : null}
        {surface === 'slippage' ? (
          <>
            <Text style={styles.darkNote}>
              Auto uses the provider’s tolerance. Custom slippage supports up to 50%.
            </Text>
            <View style={styles.slipOptions}>
              {(['auto', 'fixed', 'custom'] as const).map((mode) => (
                <Pressable
                  key={mode}
                  onPress={() => c.setSlippageMode(mode)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    mode === 'fixed' ? '0.5 percent slippage' : `${mode} slippage`
                  }
                  accessibilityState={{ selected: c.slippageMode === mode }}
                  style={[styles.slipChoice, c.slippageMode === mode && styles.selectedChoice]}
                >
                  <Text style={styles.choiceText}>
                    {mode === 'fixed' ? '0.5%' : mode === 'auto' ? 'Auto' : 'Custom'}
                  </Text>
                </Pressable>
              ))}
            </View>
            {c.slippageMode === 'custom' ? (
              <TextInput
                value={c.customSlippage}
                onChangeText={c.setCustomSlippage}
                keyboardType="decimal-pad"
                style={styles.slippageInput}
                accessibilityLabel="Custom slippage percentage"
                placeholder="0–50%"
                placeholderTextColor={color.placeholder}
              />
            ) : null}
            {c.slippageMode === 'custom' && c.slippageBps === 0 ? (
              <Text style={styles.warning}>0% slippage will likely fail</Text>
            ) : null}
            {c.isDangerousSlippage ? (
              <Text style={styles.warning}>
                Slippage above 5% applies only to this compose session. Leaving this screen or changing
                wallet resets it.
              </Text>
            ) : null}
            {c.isExtremeSlippage ? (
              <>
                <Text style={styles.warning}>
                  Type CONFIRM before reviewing slippage above 15%.
                </Text>
                <TextInput
                  value={c.extremeConfirmation}
                  onChangeText={c.setExtremeConfirmation}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  style={styles.slippageInput}
                  accessibilityLabel="Type CONFIRM for slippage above 15 percent"
                  placeholder="CONFIRM"
                  placeholderTextColor={color.placeholder}
                />
              </>
            ) : null}
            {c.customSlippageError ? (
              <Text selectable style={styles.warning}>
                {c.customSlippageError}
              </Text>
            ) : null}
            <Pressable
              onPress={closeSurface}
              style={styles.choice}
              accessibilityRole="button"
              accessibilityLabel="Return to Swap"
            >
              <Text style={styles.choiceText}>Done</Text>
            </Pressable>
          </>
        ) : null}
      </WalletSecondarySheet>
    </View>
  );
}


function FeeDetail({ label, value }: { label: string; value: string }) {
  return <View style={styles.feeRow}><Text style={styles.feeLabel}>{label}</Text><Text selectable style={styles.feeValue}>{value}</Text></View>;
}

/** Pending, failed, dim and done slider rows. Only a retryable failure is pressable. */
function SlideStatus({ slide }: { slide: SlideState }) {
  const thumb =
    slide.kind === 'pending' ? (
      <View style={[styles.statusThumb, styles.slideThumbBusy]}>
        <ActivityIndicator size="small" color={color.gold} />
      </View>
    ) : slide.kind === 'failed' ? (
      <View style={[styles.statusThumb, styles.slideThumbFailed]}>
        <MaterialIcons name="refresh" size={20} color={color.error} />
      </View>
    ) : slide.kind === 'done' ? (
      <View style={[styles.statusThumb, styles.successThumb]}>
        <MaterialIcons name="check" size={21} color={color.navy} />
      </View>
    ) : (
      <View style={[styles.statusThumb, styles.slideThumbOff]}>
        <MaterialIcons name="block" size={20} color={color.dim} />
      </View>
    );
  const copy = (
    <View style={styles.slideCopy}>
      <Text numberOfLines={2} style={styles.slideSmall}>{slide.small}</Text>
      <Text numberOfLines={1} style={[styles.slideBig, slide.kind === 'failed' && styles.slideBigError]}>{slide.big}</Text>
    </View>
  );
  if (slide.kind === 'failed') {
    return (
      <Pressable
        onPress={slide.action}
        accessibilityRole="button"
        accessibilityLabel={`${slide.small} ${slide.big}`}
        accessibilityHint="Tries again"
        style={[styles.slideRow, styles.slideFailed]}
      >
        {copy}
        {thumb}
      </Pressable>
    );
  }
  return (
    <View
      accessible
      accessibilityLabel={`${slide.small} ${slide.big}`}
      accessibilityState={slide.kind === 'pending' ? { busy: true } : { disabled: true }}
      style={[styles.slideRow, slide.kind === 'off' && styles.slideOff, slide.kind === 'done' && styles.inlineSuccess]}
    >
      {slide.kind === 'off' ? thumb : null}
      {copy}
      {slide.kind === 'off' ? null : thumb}
    </View>
  );
}

const styles = StyleSheet.create({
  heading: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  actionHeading: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 },
  actionName: { color: color.navy, fontSize: 20, fontWeight: '700' },
  // Mock .vs-facts: one 40 high row, three columns 1.5 : 1 : 1.1.
  quoteStrip: { height: 40, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4 },
  dimmed: { opacity: 0.5 },
  receiptLine: { height: 40, color: color.dim, fontSize: 11, fontFamily: 'monospace', textAlign: 'center', textAlignVertical: 'center', lineHeight: 40 },
  receiptValue: { color: color.text, fontWeight: '500' },
  metric: { justifyContent: 'center', gap: 2 },
  metricRate: { flex: 1.5 },
  metricSlippage: { flex: 1 },
  metricMin: { flex: 1.1 },
  metricLabel: { color: color.dim, fontSize: 10, fontFamily: 'monospace', letterSpacing: 0.6, textTransform: 'uppercase' },
  metricValue: { color: color.text, fontSize: 11, fontFamily: 'monospace', fontVariant: ['tabular-nums'], flexShrink: 1 },
  feeToggle: { minHeight: 44, gap: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  feeText: { color: color.dim, fontSize: 10 },
  feeSummary: { flex: 1 },
  fees: { gap: 14, paddingVertical: 8 },
  feeRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  feeLabel: { color: color.dim, fontSize: 13, flex: 1 },
  feeValue: { color: color.text, fontSize: 13, lineHeight: 19, textAlign: 'right', flex: 1.3, fontVariant: ['tabular-nums'] },
  sliderRow: { height: 54 },
  inlineAction: { height: 54, borderWidth: 1, borderColor: color.border, borderRadius: 12, backgroundColor: color.card, flexDirection: 'row', alignItems: 'center', padding: 4, gap: 6 },
  slideRow: { height: 54, borderWidth: 1, borderColor: color.border, borderRadius: 12, backgroundColor: color.card, flexDirection: 'row', alignItems: 'center', padding: 4, gap: 8 },
  slideFailed: { borderColor: color.error },
  slideOff: { opacity: 0.55 },
  slideCopy: { flex: 1, alignItems: 'flex-start', gap: 3, paddingHorizontal: 8 },
  slideSmall: { color: color.dim, fontSize: 10.5, fontWeight: '500', fontFamily: 'monospace', letterSpacing: 0.6, textTransform: 'uppercase' },
  slideBig: { fontSize: 14, fontWeight: '600', color: color.text },
  slideBigError: { color: color.error },
  slideThumbBusy: { backgroundColor: color.card, borderWidth: 1.5, borderColor: color.gold },
  slideThumbFailed: { backgroundColor: color.card, borderWidth: 1.5, borderColor: color.error },
  slideThumbOff: { backgroundColor: color.card, borderWidth: 1, borderColor: color.border },
  noRouteStrip: { height: 40, borderWidth: 1, borderColor: color.border, borderRadius: 8, backgroundColor: color.card, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12 },
  noRouteText: { flex: 1, color: color.dim, fontSize: 12 },
  inlineSuccess: { borderColor: color.positive },
  statusThumb: { width: 46, height: 46, borderRadius: 10, backgroundColor: color.gold, alignItems: 'center', justifyContent: 'center' },
  successThumb: { backgroundColor: color.positive },
  statusCopy: { flex: 1, alignItems: 'flex-start', gap: 3, paddingHorizontal: 8 },
  statusLabel: { color: color.dim, fontSize: 13 },
  // Read out by screen readers, not drawn: it must not add height under the panel.
  srStatus: { position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' },
  feedback: { color: color.navy, paddingVertical: 8, fontSize: 14 },
  actionOption: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderBottomWidth: 1,
    borderColor: color.border,
    paddingVertical: 10,
  },
  actionCopy: { flex: 1, gap: 5 },
  optionName: { color: color.text, fontSize: 16, fontWeight: '600' },
  optionHint: { color: color.dim, fontSize: 13 },
  darkNote: { color: color.dim, fontSize: 14, lineHeight: 20 },
  choice: {
    minHeight: 48,
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.border,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
  },
  choiceText: { color: color.gold, fontSize: 14, fontWeight: '600' },
  slipOptions: { flexDirection: 'row', gap: 6 },
  slipChoice: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: color.border,
  },
  selectedChoice: { borderColor: color.gold },
  slippageInput: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.card,
    borderRadius: 10,
    padding: 10,
    color: color.text,
    fontSize: 16,
  },
  warning: { color: color.gold, fontSize: 14, lineHeight: 20 },
});
