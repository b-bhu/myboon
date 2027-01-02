import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  AppState,
  findNodeHandle,
  Pressable,
  Keyboard,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { KeyboardController } from 'react-native-keyboard-controller';
import { AmountInput, type AmountInputHandle } from '@/components/ui/AmountInput';
import HoldToConfirm from '@/components/ui/HoldToConfirm';
import StretchSlider from '@/components/ui/StretchSlider';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import {
  heldTokensFromBalances,
  SOL,
  SOL_FEE_RESERVE_LAMPORTS,
  USDC,
} from '@/features/swap/useSwapController';
import { formatUsd, formatTokenNumber } from '@/features/swap/swap.format';
import { formatAtomicAmount, parseUiAmountToAtomic, sanitizeAmountInput } from '@/features/swap/swap.math';
import { swapTheme as color } from '@/features/swap/swap.theme';
import type { SwapToken } from '@/features/swap/swap.types';
import { useWallet } from '@/hooks/useWallet';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { WalletNotConnectedPanel } from './WalletNotConnectedPanel';
import { WalletAmountForm } from './WalletAmountForm';
import { MoveEndpoint, MoveFacts, MovePicker, currency, type Side, type SidePick } from './MoveFields';
import { MoveRunSlider, MoveRunStatus, MoveSliderOff } from './MoveRunStatus';
import { useMoveSizing } from './useMoveSizing';
import { walletBalanceClient } from '../wallet.balance-client';
import {
  moveDestinations,
  moveSourcesFrom,
  planMove,
  type MoveOption,
  type MovePlan,
  type MovePlace,
  type MoveSourceOption,
} from '../move/move-plan';
import { moveSignerGap } from '../move/move-run-store';
import { usePhoenixWithdrawal } from '../move/usePhoenixWithdrawal';
import { phoenixLimit } from '../phoenix-cash';
import { useMoveRun } from '../move/useMoveRun';
import { useMoveQuote2 } from '../move/useMoveQuote2';
import { quoteFailure, receiptAtomic, usableQuote } from '../move/move-review';
import { moveTokenRows, walletSolBalanceUi } from '../move/move-token-rows';
import type { MoveQuote, MoveQuoteTokens } from '../move/move-quote';
import {
  applyMovePrefill,
  movePrefillVerb,
  resolveWalletTokenPrefill,
  type MovePrefill,
} from '../move-prefill';
import { useWalletSummary } from '../useWalletSummary';
import type { WalletHoldings } from '@myboon/shared/wallet-summary';
import { useWalletRead } from './WalletRead';
import {
  amountIsSpendable,
  claimMoveIntent,
  spendableAtomic,
  uiAmountToAtomicFloor,
} from '../move/move-amount';

const MOVE_DONE_RESET_MS = 3000;
const idOf = (place: MovePlace): string => (place.kind === 'app' ? place.app : place.token.address);
const samePlace = (left: MovePlace, right: MovePlace): boolean => {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'app' && right.kind === 'app') return left.app === right.app;
  if (left.kind === 'token' && right.kind === 'token') {
    return (
      left.token.address === right.token.address &&
      left.token.decimals === right.token.decimals &&
      left.token.symbol === right.token.symbol
    );
  }
  return false;
};

/** A held token's balance in UI units, read exactly; null when unknown. */
function holdingUi(token: SwapToken | null | undefined): number | null {
  if (
    token === null ||
    token === undefined ||
    token.balanceAtomic === undefined ||
    !/^\d+$/.test(token.balanceAtomic)
  ) {
    return null;
  }
  return Number(BigInt(token.balanceAtomic)) / 10 ** token.decimals;
}

// Planner legs identify swaps by symbol. Reject aliases before a ticker can
// resolve to another mint, including the built-in SOL/USDC quote mappings.
function identified(place: MovePlace, tokens: SwapToken[], holdings?: WalletHoldings | null) {
  if (place.kind === 'app') return true;
  const t = place.token;
  if (!t.symbol || !Number.isInteger(t.decimals) || t.decimals < 0 || t.decimals > 18) return false;
  if (tokens.filter((row) => row.address === t.address).length > 1) return false;
  const matching = holdings?.items.filter((row) => row.mint === t.address) ?? [];
  if (matching.length > 1 || (matching[0]?.kind === 'spl' && t.address === SOL.address)) return false;
  for (const asset of [SOL, USDC]) {
    if (t.symbol === asset.symbol || t.address === asset.address) {
      return t.symbol === asset.symbol && t.address === asset.address && t.decimals === asset.decimals;
    }
  }
  return tokens.filter((row) => row.symbol === t.symbol).length === 1;
}

function atomic(draft: string, decimals: number) {
  try {
    return parseUiAmountToAtomic(draft, decimals);
  } catch {
    return null;
  }
}

function equivalent(place: MovePlace, value: number, held: SwapToken[] | null) {
  if (place.kind !== 'token' || !Number.isFinite(value) || value <= 0) return '—';
  const token = held?.find((row) => row.address === place.token.address);
  const units = holdingUi(token);
  return token?.usdValue && units && units > 0 && token.usdValue > 0
    ? formatUsd((value * token.usdValue) / units)
    : '—';
}

interface MoveProps {
  active?: boolean;
  hidden?: boolean;
  onEntryChange?: (entry: 'amount' | 'recipient' | null) => void;
  onPickerDismiss?: (close: (() => void) | null) => void;
  onLayerDismiss?: (close: (() => void) | null) => void;
  /** The Solana address Move works on; with a disconnected wallet the whole panel is the not-connected one. */
  solanaAddress: string | null;
  /** The summary call's `evm` — the Polymarket deposit wallet, for the summary call. */
  evmAddress: string | null;
  /** The not-connected panel's Connect button. */
  onConnect?: () => void;
  /** #1063: reports true while a move is running, confirming or checking, false otherwise — HomeWalletOverview locks the mode switch on it, the same seam Swap's `onBusyChange` takes. */
  onBusyChange?: (busy: boolean) => void;
  /** A side named before Move opened (Deposit fills To, Withdraw fills From). */
  prefill?: MovePrefill;
  /** Profile's verified cross USDC limit, including a zero when withdrawals are blocked. */
  phoenixWithdrawable?: number;
  profileEntry?: { valid: () => boolean; recover: () => void };
  /** Home's shared holdings read for exact wallet-token identity resolution. */
  holdings?: WalletHoldings | null;
  holdingsLoading?: boolean;
  holdingsError?: string | null;
  holdingsRetry?: () => void;
  /** #805's keyboard-lift refs, the same ones Swap's composer takes. */
  sliderRowRef?: RefObject<View | null>;
  onSliderRowLayout?: () => void;
  amountFieldRef?: RefObject<TextInput | null>;
  /** #1050's move start: called with the confirmed plan and its quote. */
  onStartMove?: (plan: MovePlan, quote: MoveQuote) => void;
}

export function MovePanel(props: MoveProps) {
  const wallet = useWallet();
  const identity = JSON.stringify([wallet.connected, wallet.address, wallet.sessionKey, props.solanaAddress]);
  return <MoveComposer key={identity} wallet={wallet} {...props} />;
}

function MoveComposer({
  wallet,
  active = true,
  hidden = false,
  onEntryChange,
  onPickerDismiss,
  onLayerDismiss,
  solanaAddress,
  evmAddress,
  onConnect,
  onBusyChange,
  prefill,
  phoenixWithdrawable,
  profileEntry,
  holdings,
  holdingsLoading = false,
  holdingsError,
  holdingsRetry,
  sliderRowRef,
  onSliderRowLayout,
  amountFieldRef,
  onStartMove,
}: MoveProps & { wallet: ReturnType<typeof useWallet> }) {
  const { width } = useWindowDimensions();
  const poly = usePolymarketWallet();
  const summary = useWalletSummary(solanaAddress, evmAddress);
  const identityRead = useWalletRead<WalletHoldings>(
    solanaAddress ?? '',
    holdings === undefined && prefill?.fromWalletToken && solanaAddress
      ? `/wallet/holdings?solana=${encodeURIComponent(solanaAddress)}`
      : null,
  );
  const walletTokenRead =
    holdings === undefined
      ? identityRead
      : {
          data: holdings ?? undefined,
          loading: holdingsLoading,
          error: holdingsError ?? undefined,
          retry: holdingsRetry ?? identityRead.retry,
        };
  // Held tokens: the same balances load Swap uses (`spotClient.getWalletBalances`
  // → `heldTokensFromBalances`, its SOL logo fallback inside); null while it runs.
  const [heldTokens, setHeldTokens] = useState<SwapToken[] | null>(null);
  // The typed amount, exactly as typed (Swap's Pay-field rule).
  const [amount, setAmount] = useState('');
  const [amountEditing, setAmountEditing] = useState(false);
  // The From/To picks; null means "the side default", derived below, so a
  // default also repairs itself when the summary or the balances land.
  const [picks, setPicks] = useState<{ from: SidePick | null; to: SidePick | null }>(() => {
    const pre = applyMovePrefill(prefill);
    return { from: pre.from, to: pre.to };
  });

  const [foreground, setForeground] = useState(
    AppState.currentState !== 'background' && AppState.currentState !== 'inactive',
  );
  // A native press can arrive between a background event and React's next commit.
  const visit = useRef(0);
  const opening = visit.current;
  const canRecover = useCallback(
    () => active && foreground && opening === visit.current,
    [active, foreground, opening],
  );
  // The store outlives the editor. A saved or active run replaces the entire form.
  const [picker, setPicker] = useState<Side | null>(null);
  const watchPrediction = picker === 'from' || [picks.from, picks.to].some(pick => pick && idOf(pick.place) === 'polymarket');
  const mover = useMoveRun({ solanaAddress, wallet, poly, canRecover, watchPrediction, newMoveOnly: profileEntry?.valid });
  const run = mover.run;
  const transfer = mover.transfer;
  const protectedCash = transfer?.preview ? transfer.available ?? null : undefined;
  const authorizedRun = useRef<string | null>(null);
  const creditedRun = useRef<typeof run>(null);
  const moveHeld = run !== null;

  const editor = useRef<AmountInputHandle>(null);
  const fromButton = useRef<View>(null);
  const toButton = useRef<View>(null);
  const restore = useRef<{ side: Side; editing: boolean } | null>(null);
  const [search, setSearch] = useState(false);
  const [paused, setPaused] = useState(false);
  const [route, setRoute] = useState(false);
  const [revision, bump] = useState(0);
  const liveIntent = useRef<{ key: string } | null>(null);
  const interrupt = useCallback(() => {
    liveIntent.current = null;
    bump((value) => value + 1);
  }, []);
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        visit.current++;
        interrupt();
      }
      setForeground(state === 'active');
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setSearch(false));
    return () => {
      listener.remove();
      hide.remove();
    };
  }, [interrupt]);

  const closePicker = useCallback(() => {
    // Ask the OS while the focused search field still has its window token.
    if (KeyboardController.isVisible()) void KeyboardController.dismiss();
    Keyboard.dismiss();
    setSearch(false);
    setPaused(false);
    setPicker(null);
  }, []);
  const dismissEditor = useCallback(() => editor.current?.dismiss(), []);
  // Keep the prior pad inert under the picker until search needs the native keyboard.
  const editing = active && foreground && !moveHeld && !route && (picker ? paused && !search : amountEditing);
  const closeLayer = picker ? closePicker : editing ? dismissEditor : null;
  useLayoutEffect(() => {
    onPickerDismiss?.(picker ? closePicker : null);
    onLayerDismiss?.(closeLayer);
    return () => {
      onPickerDismiss?.(null);
      onLayerDismiss?.(null);
    };
  }, [picker, closePicker, closeLayer, onPickerDismiss, onLayerDismiss]);
  useLayoutEffect(() => {
    onEntryChange?.(editing ? 'amount' : picker && search ? 'recipient' : null);
    return () => onEntryChange?.(null);
  }, [editing, picker, search, onEntryChange]);

  useLayoutEffect(() => {
    if (!active || !foreground || moveHeld) {
      restore.current = null;
      editor.current?.dismiss();
      setAmountEditing(false);
      setRoute(false);
      if (picker) closePicker();
      return;
    }
    if (picker || route || !restore.current) return;
    const { side, editing: resume } = restore.current;
    restore.current = null;
    const tag = findNodeHandle((side === 'from' ? fromButton : toButton).current);
    if (tag != null) AccessibilityInfo.setAccessibilityFocus(tag);
    if (resume) editor.current?.focus();
  }, [picker, route, active, foreground, moveHeld, closePicker]);
  function openLayer(side: Side | 'route') {
    interrupt();
    restore.current = { side: side === 'route' ? 'from' : side, editing };
    editor.current?.dismiss();
    setAmountEditing(false);
    if (side === 'route') setRoute(true);
    else {
      setPaused(editing);
      setPicker(side);
    }
  }

  const [reQuote, setReQuote] = useState(0);
  const [readError, setReadError] = useState<'stale' | 'failed' | null>(null);
  const readFailed = readError !== null;
  const [reload, setReload] = useState(0);
  const owner =
    wallet.connected && wallet.sessionKey && wallet.address === solanaAddress ? solanaAddress : null;
  useLayoutEffect(() => {
    if (!owner || !active || !foreground) return;
    let cancelled = false;
    setReadError(null);
    setHeldTokens(null);
    walletBalanceClient
      .getWalletBalances(owner)
      .then((result) => {
        if (cancelled) return;
        if (result.freshness.state === 'stale') return setReadError('stale');
        if (result.data.wallet !== owner) return setReadError('failed');
        setHeldTokens(heldTokensFromBalances(result.data.tokens, (url) => url ?? undefined));
      })
      .catch(() => {
        if (!cancelled) setReadError('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [owner, mover.refreshTick, reload, active, foreground]);

  const walletTokens = useMemo(() => (heldTokens === null ? [] : moveTokenRows(heldTokens)), [heldTokens]);
  const currentSummary =
    owner && !summary.loading && !summary.error && summary.summary?.solana === owner ? summary.summary : null;
  const recipient = poly.depositWalletAddress;
  const polyReady = !!evmAddress && poly.isReady && evmAddress.toLowerCase() === recipient?.toLowerCase();
  const sources = useMemo(
    () =>
      moveSourcesFrom(currentSummary, walletTokens).map((option) => {
        if (option.place.kind === 'token') {
          const { token } = option.place;
          const usable = spendableAtomic(
            token.balanceAtomic ?? null,
            token.address === SOL.address ? SOL_FEE_RESERVE_LAMPORTS.toString() : '0',
          );
          return {
            ...option,
            disabled:
              !usable || usable === '0' || !identified(option.place, heldTokens ?? [], walletTokenRead.data),
          };
        }
        const app = option.place.app;
        if (app === 'phoenix' && phoenixWithdrawable !== undefined) {
          const cap = owner ? phoenixLimit(phoenixWithdrawable) : null;
          return { ...option, balanceUsd: cap, disabled: !cap };
        }
        const slot = currentSummary?.apps[app];
        const currentCash =
          app === 'polymarket'
            ? currentSummary?.apps.polymarket?.summary?.cashUsd
            : app === 'pacifica'
              ? currentSummary?.apps.pacifica?.summary?.availableToSpendUsd
              : option.balanceUsd;
        const valid =
          slot?.status === 'ok' &&
          currentCash != null &&
          Number.isFinite(currentCash) &&
          (app !== 'polymarket' ||
            (polyReady && currentSummary?.evm?.toLowerCase() === evmAddress?.toLowerCase()));
        if (app === 'polymarket' && protectedCash !== undefined) {
          const cap = valid && protectedCash != null ? Math.min(currentCash, protectedCash) : null;
          return { ...option, balanceUsd: cap, disabled: !cap };
        }
        return valid ? option : { ...option, balanceUsd: null, disabled: true };
      }),
    [
      currentSummary,
      walletTokens,
      heldTokens,
      walletTokenRead.data,
      owner,
      phoenixWithdrawable,
      protectedCash,
      polyReady,
      evmAddress,
    ],
  );
  const destinations = useMemo(() => moveDestinations(walletTokens), [walletTokens]);
  // Solana USDC as a place, held or not (the default To and a prefill's other
  // side land on it; the token rule (#1063) lists USDC either way).
  const usdcPlace = useMemo<MovePlace>(() => {
    const held = heldTokens?.find((token) => token.address === USDC.address);
    return { kind: 'token', token: held ?? USDC };
  }, [heldTokens]);

  // Default From: the From option with the highest USD balance (first on a tie).
  const defaultFrom = useMemo<MoveSourceOption | null>(() => {
    let best: MoveSourceOption | null = null;
    let bestValue = -1;
    for (const option of sources) {
      if (option.disabled) continue;
      const value = option.balanceUsd ?? 0;
      if (value > bestValue) {
        best = option;
        bestValue = value;
      }
    }
    return best;
  }, [sources]);

  const target = picks.from === null ? prefill?.fromWalletToken : undefined;
  const exactToken = useMemo(
    () => (target ? resolveWalletTokenPrefill(target, walletTokenRead.data, heldTokens ?? []) : null),
    [target, walletTokenRead.data, heldTokens],
  );
  const implicitSource = picks.from || target || picks.to?.prefilled ? null : defaultFrom?.place;
  const fromPick = useMemo<SidePick>(() => {
    if (run) return { place: run.from, prefilled: false };
    if (target)
      return { place: exactToken ? { kind: 'token', token: exactToken } : usdcPlace, prefilled: true };
    if (picks.from) {
      const fresh = walletTokens.find((token) => samePlace({ kind: 'token', token }, picks.from!.place));
      return fresh ? { ...picks.from, place: { kind: 'token', token: fresh } } : picks.from;
    }
    return { place: implicitSource ?? usdcPlace, prefilled: false };
  }, [run, target, exactToken, usdcPlace, picks.from, implicitSource, walletTokens]);
  const toPick = useMemo<SidePick>(() => {
    if (run) return { place: run.to, prefilled: false };
    if (picks.to) {
      const fresh = destinations.find((row) => samePlace(row.place, picks.to!.place));
      if (fresh) return { ...picks.to, place: fresh.place };
      if (picks.to.place.kind === 'token') return picks.to;
    }
    const phoenix = destinations.find(row => row.id === 'phoenix');
    return {
      place: idOf(fromPick.place) === USDC.address && phoenix ? phoenix.place : usdcPlace,
      prefilled: false,
    };
  }, [run, picks.to, destinations, fromPick, usdcPlace]);

  const fromOption = sources.find((row) => samePlace(row.place, fromPick.place));
  const withdrawal = idOf(fromPick.place) === 'polymarket';
  const prediction = withdrawal || idOf(toPick.place) === 'polymarket';
  const guarded = !!transfer?.preview && prediction;
  const toOption = destinations.find((row) => samePlace(row.place, toPick.place));
  const fromHolding = fromOption?.place.kind === 'token' ? fromOption.place.token : null;
  const missing =
    (!!target && (!exactToken || !!walletTokenRead.error || walletTokenRead.loading)) ||
    !fromOption ||
    !identified(fromPick.place, heldTokens ?? [], walletTokenRead.data);
  const appSource =
    fromPick.place.kind === 'app' && !(fromPick.place.app === 'phoenix' && phoenixWithdrawable !== undefined);
  const dataLoading =
    (!readFailed && heldTokens === null) ||
    (appSource && summary.loading) ||
    (!!target && walletTokenRead.loading);
  const failed =
    readFailed ||
    !owner ||
    (!!target && !!walletTokenRead.error) ||
    (appSource && !summary.loading && (!currentSummary || fromOption?.balanceUsd == null));
  const toMissing =
    !toOption ||
    !identified(toPick.place, heldTokens ?? [], walletTokenRead.data) ||
    (toPick.place.kind === 'app' && toPick.place.app === 'polymarket' && !polyReady);
  const nothingToMove =
    !!currentSummary &&
    sources.every((option) =>
      option.place.kind === 'app'
        ? option.balanceUsd === 0 || currentSummary.apps[option.place.app]?.status === 'not_connected'
        : (holdingUi(option.place.token) ?? 0) === 0,
    );
  // The amount's unit (USDC for apps) and the From balance in that unit.
  const fromSymbol = missing ? '' : currency(fromPick.place);
  const fromToken = fromPick.place.kind === 'app' ? USDC : fromPick.place.token;
  const phoenixSource = fromPick.place.kind === 'app' && fromPick.place.app === 'phoenix';
  const verifyPhoenix = phoenixSource && !moveHeld && phoenixWithdrawable === undefined;
  const displayed = fromOption?.balanceUsd ?? null;
  const check = usePhoenixWithdrawal(
    verifyPhoenix && !dataLoading && !failed ? owner : null,
    wallet.sessionKey,
    currentSummary,
    displayed,
  );
  const fromBalanceUi =
    failed || missing || dataLoading
      ? null
      : fromPick.place.kind === 'token'
        ? (holdingUi(fromHolding) ?? 0)
        : verifyPhoenix && displayed
          ? (check?.cap ?? null)
          : displayed;
  const maxSpendableAtomic = useMemo(() => {
    if (fromBalanceUi === null) return null;
    if (fromPick.place.kind === 'app') {
      return uiAmountToAtomicFloor(fromBalanceUi, USDC.decimals);
    }
    const balance = fromHolding?.balanceAtomic ?? '0';
    return spendableAtomic(
      balance,
      fromHolding?.address === SOL.address ? SOL_FEE_RESERVE_LAMPORTS.toString() : '0',
    );
  }, [fromPick, fromBalanceUi, fromHolding]);

  const decimals = fromToken.decimals;
  const typedAtomic = atomic(amount, decimals);
  // The run stores a number. Require an exact round-trip, including 1 lamport.
  const exactAmount =
    typedAtomic !== null &&
    decimals >= 0 &&
    decimals <= 18 &&
    (phoenixSource
      ? uiAmountToAtomicFloor(Number(amount), decimals)
      : atomic(Number(amount).toFixed(decimals), decimals)) === typedAtomic;
  const spendable = exactAmount && amountIsSpendable(typedAtomic, maxSpendableAtomic);
  const commit = (value: string) => {
    // Pin implicit defaults as soon as a user starts an amount. A later
    // summary refresh may update balances but must not change the source.
    if (!target && !picks.from && value) setPicks((current) => ({ ...current, from: fromPick }));
    setAmount(value);
  };
  const sizing = useMoveSizing({
    source: idOf(fromPick.place),
    hidden,
    available: maxSpendableAtomic,
    decimals,
    amount,
    typed: typedAtomic,
    locked: !active || !foreground || moveHeld || !!picker || route,
    commit,
    interrupt,
  });
  function onAmount(value: string) {
    interrupt();
    sizing.reset();
    if (value && !/^\d+(?:\.\d*)?$/.test(value)) return;
    if (value && /[1-9]/.test(value) && !atomic(value, decimals)) return;
    commit(sanitizeAmountInput(value, decimals));
  }

  // The amount's USD value: the token price applied; unknown when there is no
  // price or no balance to divide it out of (USDC and the apps' cash are $1).
  const amountUsd = useMemo<number | null>(() => {
    const amountValue = Number(amount.trim());
    if (!Number.isFinite(amountValue) || amountValue <= 0) return null;
    if (fromPick.place.kind === 'app') return amountValue;
    if (fromPick.place.token.address === USDC.address) return amountValue;
    if (fromHolding === null || fromHolding.usdValue == null) return null;
    const balance = holdingUi(fromHolding);
    if (balance === null || balance <= 0) return null;
    return amountValue * (fromHolding.usdValue / balance);
  }, [amount, fromPick, fromHolding]);

  // The wallet's SOL, as typed; the planner's fee check reads it. Null only
  // while the balances load: a wallet with no SOL entry holds 0, and the check
  // must refuse then, not skip (a move needing a Solana fee would start and
  // fail halfway).
  const solBalanceUi = useMemo<number | null>(() => walletSolBalanceUi(heldTokens), [heldTokens]);

  const plan = useMemo<MovePlan>(() => {
    if (!active || !foreground || moveHeld || dataLoading || failed || missing || toMissing) {
      return { ok: false, reason: { line: 'Move unavailable', strong: 'Check balances and selections' } };
    }
    if (nothingToMove)
      return { ok: false, reason: { line: 'Nothing to move yet', strong: 'Add funds with Receive' } };
    const result = planMove({
      from: fromPick.place,
      to: toPick.place,
      amountUi: amount,
      amountUsd,
      fromBalanceUi,
      solBalanceUi,
    });
    if (result.ok && !spendable)
      return { ok: false, reason: { line: 'Amount unavailable', strong: 'Try a smaller amount' } };
    return result;
  }, [
    active,
    foreground,
    moveHeld,
    dataLoading,
    failed,
    missing,
    toMissing,
    nothingToMove,
    fromPick,
    toPick,
    amount,
    amountUsd,
    fromBalanceUi,
    solBalanceUi,
    spendable,
  ]);

  // The quote hook keys its effect on the plan's identity; the tap-requote
  // copies the plan (same content, new identity) to ask for a fresh quote.
  const quotePlan = useMemo<MovePlan>(
    () =>
      reQuote === 0 ? plan : plan.ok ? { ok: true, steps: plan.steps } : { ok: false, reason: plan.reason },
    [plan, reQuote],
  );

  // Only include the active route's mints. SOL and USDC use the planner's pinned mappings.
  const quoteTokens = useMemo<MoveQuoteTokens>(() => {
    const tokens: MoveQuoteTokens = {};
    const addToken = (token: SwapToken) => {
      if (token.symbol !== SOL.symbol && token.symbol !== USDC.symbol) {
        tokens[token.symbol] = { mint: token.address, decimals: token.decimals };
      }
    };
    for (const pick of [fromPick, toPick]) {
      if (pick.place.kind === 'token') addToken(pick.place.token);
    }
    return tokens;
  }, [fromPick, toPick]);
  const walletTokenIdentity = (place: MovePlace) => {
    if (place.kind !== 'token') return null;
    return (
      walletTokenRead.data?.items
        .filter(
          (item) =>
            item.mint === place.token.address &&
            item.quantityRaw === place.token.balanceAtomic &&
            item.decimals === place.token.decimals,
        )
        .map((item) => `${item.assetKey}:${item.kind}`)
        .sort() ?? []
    );
  };
  // The signer gap (#1061): every plan step's signer present, else this
  // wallet cannot run the move — the slider stays off and says so before the
  // swipe (a mid-run guard would leave the user holding unasked-for USDC).
  const signerGap = moveSignerGap(quotePlan, {
    signTransaction: typeof wallet.signTransaction === 'function',
    signAndSendTransaction: typeof wallet.signAndSendTransaction === 'function',
    signMessage: typeof wallet.signMessage === 'function',
    polymarketClient: poly.client != null,
  });

  const draftKey = JSON.stringify([
    guarded ? [transfer.identity, transfer.previous, transfer.minimum, transfer.enabled] : null,
    !!signerGap,
    wallet.sessionKey,
    solanaAddress,
    solBalanceUi,
    recipient,
    idOf(fromPick.place),
    fromPick.place.kind === 'token' ? fromPick.place.token.balanceAtomic : null,
    fromPick.place.kind === 'token' ? fromPick.place.token.decimals : null,
    walletTokenIdentity(fromPick.place),
    prefill?.fromWalletToken && picks.from === null ? prefill.fromWalletToken.assetKey : null,
    idOf(toPick.place),
    toPick.place.kind === 'token' ? toPick.place.token.balanceAtomic : null,
    toPick.place.kind === 'token' ? toPick.place.token.decimals : null,
    amount,
    fromBalanceUi,
    maxSpendableAtomic,
    check?.expires,
    quotePlan.ok ? quotePlan.steps : quotePlan.reason,
  ]);
  const move = useMoveQuote2(
    quotePlan,
    amount,
    {
      tokens: quoteTokens,
      reviewPolymarket: guarded,
      recipients: {
        solana: solanaAddress ?? undefined,
        polymarket: recipient ?? undefined,
      },
    },
    draftKey,
  );

  const quote = !signerGap && usableQuote(quotePlan, move.quote) ? move.quote : null;
  const quoteReady = !!quote && !move.refreshing && move.error === null;
  const meetsMinimum = !!quote?.polymarket && transfer?.minimum != null && quote.polymarket.amount >= transfer.minimum;
  const failure = !quotePlan.ok || move.refreshing || quoteReady || signerGap
    ? null
    : quoteFailure(quotePlan, move.error, Number(amount));
  const completedMoveIntent = useRef<string | null>(null);
  const moveIntentKey = JSON.stringify([revision, draftKey, hidden, quote, move.attempt, move.refreshing, failure]);
  useEffect(() => {
    completedMoveIntent.current = null;
  }, [moveIntentKey]);
  const previousRun = useRef(run);
  useEffect(() => {
    if (previousRun.current !== null && run === null) completedMoveIntent.current = null;
    previousRun.current = run;
  }, [run]);

  // The Done phase resets to ready after 3 s, same as Swap; the timer lives
  // here, so returning to a done panel past its deadline dismisses at once.
  useEffect(() => {
    if (mover.phase !== 'done' || mover.dismissal || !active || !foreground) return;
    const elapsed = mover.doneAt != null ? Date.now() - mover.doneAt : 0;
    const timer = setTimeout(mover.dismiss, Math.max(0, MOVE_DONE_RESET_MS - elapsed));
    return () => clearTimeout(timer);
  }, [mover.phase, mover.doneAt, mover.dismiss, mover.dismissal, active, foreground]);

  // The done → ready handover clears the typed amount (the reset rule).
  const previousPhase = useRef(mover.phase);
  // Mark the verified credit before Back can close the visible receipt.
  // Only automatic navigation waits for the existing Done timer.
  useLayoutEffect(() => {
    if (mover.phase === 'done' && run?.id === authorizedRun.current && run?.polymarket?.phase === 'credited' &&
        run.solanaOwner === solanaAddress && canRecover() && creditedRun.current !== run) {
      creditedRun.current = run;
      prefill?.onCredit?.(run);
    }
    if (previousPhase.current === 'done' && mover.phase === 'ready') {
      setAmount('');
      const credit = creditedRun.current;
      creditedRun.current = null;
      authorizedRun.current = null;
      if (credit && canRecover() && credit.solanaOwner === solanaAddress) prefill?.onComplete?.();
    }
    previousPhase.current = mover.phase;
  }, [mover.phase, run, prefill, canRecover, solanaAddress]);

  // #1063: the mode switch locks while a move is pending (mock: "Locked while
  // a move is pending.") — busy is true while the run is running, confirming
  // or checking (an unknown step awaiting or running its check), and false
  // otherwise (ready, done, failed-with-retry). HomeWalletOverview passes
  // `setTradeBusy`, the same seam Swap's onBusyChange takes.
  const moveBusy =
    run !== null && (mover.phase === 'running' || mover.phase === 'confirming' || (run.unknownAt != null && !run.polymarket));
  useEffect(() => {
    // A previous receipt belongs to Wallet. The recovery prompt has no
    // controls to drive it and must let the user leave.
    onBusyChange?.(moveBusy && (!profileEntry || mover.profileGate === 'ready'));
  }, [moveBusy, onBusyChange, profileEntry, mover.profileGate]);

  // Every settled step refreshes the wallet summary; the balances effect
  // below re-runs on the same tick.
  const summaryRetry = summary.retry;
  useEffect(() => {
    if (mover.refreshTick > 0) summaryRetry();
  }, [mover.refreshTick, summaryRetry]);

  function retryBalances() {
    interrupt();
    if (readFailed || !owner) setReload((v) => v + 1);
    if (target) walletTokenRead.retry();
    summaryRetry();
  }
  function pickRow(side: Side, place: MovePlace) {
    const current = side === 'from' ? fromPick : toPick;
    if (!samePlace(current.place, place) || (side === 'from' && missing)) {
      interrupt();
      const selected = { place, prefilled: false };
      setPicks((previous) => {
        if (side === 'from') return { ...previous, from: selected };
        // A To edit must not re-run the default source selection, even before typing.
        // Exact wallet prefills deliberately keep a null pick so every read revalidates them.
        return { from: target ? null : (previous.from ?? fromPick), to: selected };
      });
      if (side === 'from') {
        sizing.reset();
        setAmount('');
      }
    }
    closePicker();
  }
  function choice(side: Side, option: MoveOption, reversing = false) {
    const place = option.place;
    const current = side === 'from' ? fromPick : toPick;
    const opposite = side === 'from' ? toPick : fromPick;
    const selected = !(missing && side === 'from') && samePlace(current.place, place);
    const balance = option.id === 'phoenix' && verifyPhoenix ? fromBalanceUi : option.balanceUsd;
    // During an exact prefill refresh the temporary placeholder is not its mint.
    const oppositeId = side === 'to' && target ? target.mint : idOf(opposite.place);
    const peer = !reversing && option.id === oppositeId && (side === 'to' || !!picks.to);
    const invalid = !identified(place, heldTokens ?? [], walletTokenRead.data);
    const unavailable =
      side === 'from'
        ? (option as MoveSourceOption).disabled || (place.kind === 'app' && !balance)
        : option.id === 'polymarket' && !polyReady;
    const disabled = peer || invalid || unavailable || heldTokens === null;
    let detail = place.kind === 'app' ? 'Deposit' : 'Solana';
    if (side === 'from') {
      const amount = place.kind === 'app' ? balance : (holdingUi(place.token) ?? 0);
      const value = amount == null ? '—' : hidden ? '••••' : formatTokenNumber(amount);
      detail = value + ' ' + currency(place);
    }
    if (invalid) detail = 'Ambiguous token';
    return { option, selected, prefilled: selected && current.prefilled, disabled, detail };
  }
  const reverseSource = sources.find((row) => samePlace(row.place, toPick.place));
  const reverseDestination = destinations.find((row) => samePlace(row.place, fromPick.place));
  const reversible =
    !missing &&
    !toMissing &&
    !dataLoading &&
    !failed &&
    !sizing.dragging &&
    !moveHeld &&
    !picker &&
    !route &&
    active &&
    foreground &&
    !samePlace(fromPick.place, toPick.place) &&
    reverseSource &&
    !choice('from', reverseSource, true).disabled &&
    reverseDestination &&
    !choice('to', reverseDestination, true).disabled &&
    (!verifyPhoenix || !!check?.cap);
  function reverse() {
    if (!reversible || !reverseSource || !reverseDestination) return;
    interrupt();
    sizing.reset();
    setPicks({
      from: { place: reverseSource.place, prefilled: false },
      to: { place: reverseDestination.place, prefilled: false },
    });
    setAmount('');
  }

  const verb = movePrefillVerb(picks);
  const eligible =
    !!owner &&
    active &&
    foreground &&
    !run &&
    !mover.error &&
    !picker &&
    !route &&
    !sizing.dragging &&
    !failed &&
    !dataLoading &&
    !missing &&
    !toMissing &&
    quotePlan.ok &&
    quoteReady &&
    (!guarded || (transfer.enabled && !transfer.loading && !transfer.error && transfer.previous !== undefined &&
      meetsMinimum && !!move.expires && Date.now() < move.expires)) &&
    !signerGap &&
    spendable;
  // A fresh generation prevents callbacks surviving A -> B -> A, a covered
  // form, or a refresh which returned precisely the same quoted amounts.
  const retryable = !!failure && !route && !picker && !sizing.dragging && !mover.error;
  const generation = useMemo(
    () => ({ key: moveIntentKey, eligible, retryable }),
    [moveIntentKey, eligible, retryable],
  );
  useLayoutEffect(() => {
    liveIntent.current = generation.eligible || generation.retryable ? generation : null;
    return () => {
      liveIntent.current = null;
    };
  }, [generation]);
  function onMoveConfirm() {
    if (!eligible || !quotePlan.ok || !quote || generation !== liveIntent.current) return;
    if (!claimMoveIntent(moveIntentKey, liveIntent.current.key, completedMoveIntent.current)) return;
    if (profileEntry && (!profileEntry.valid() || mover.profileGate !== 'ready')) return;
    if (verifyPhoenix && !check?.valid()) return;
    completedMoveIntent.current = moveIntentKey;
    if (!guarded) liveIntent.current = null;
    onStartMove?.(quotePlan, quote);
    mover.start(quotePlan, quote, fromPick.place, toPick.place, Number(amount), guarded ? {
      tokens: quoteTokens, expires: move.expires ?? 0,
      current: () => liveIntent.current === generation && canRecover() && (!profileEntry || profileEntry.valid()),
      opened: id => { authorizedRun.current = id; },
    } : undefined);
  }

  const [settled, setSettled] = useState<string | null>(null);
  const projectionKey = spendable && !sizing.dragging ? draftKey : null;
  useEffect(() => {
    setSettled(null);
    if (!projectionKey) return;
    const timer = setTimeout(() => setSettled(projectionKey), 360);
    return () => clearTimeout(timer);
  }, [projectionKey]);
  const project = !!settled && settled === projectionKey;
  const full = fromHolding?.balanceAtomic ?? maxSpendableAtomic;
  const remainder = project && full && typedAtomic ? String(BigInt(full) - BigInt(typedAtomic)) : null;
  function available(value: string | null, unit: string, precision: number, prefix: string) {
    return value === null
      ? 'Available —'
      : prefix + ' ' + (hidden ? '••••' : formatAtomicAmount(value, precision, precision)) + ' ' + unit;
  }
  const fromBalance =
    remainder === null
      ? available(maxSpendableAtomic, fromSymbol, decimals, 'Available')
      : available(remainder, fromSymbol, decimals, fromPick.place.kind === 'app' ? 'Available →' : '→');
  const toSource = reverseSource?.place;
  const toDecimals = toSource?.kind === 'token' ? toSource.token.decimals : USDC.decimals;
  const toUnits =
    toSource?.kind === 'token'
      ? (toSource.token.balanceAtomic ?? '0')
      : toSource?.app === 'polymarket' && reverseSource?.balanceUsd != null
        ? uiAmountToAtomicFloor(reverseSource.balanceUsd, toDecimals)
        : null;
  const toIncrease =
    project && quoteReady && quote ? receiptAtomic(quote) : null;
  const toBalance =
    toUnits === null || toMissing || !/^\d+$/.test(toUnits)
      ? '—'
      : available(
          toIncrease === null ? toUnits : String(BigInt(toUnits) + BigInt(toIncrease)),
          currency(toPick.place),
          toDecimals,
          toIncrease === null ? 'Available' : '→',
        );

  if (profileEntry && mover.profileGate !== 'ready') {
    if (mover.profileGate === 'checking')
      return <ActivityIndicator accessibilityLabel="Checking previous moves" />;
    return (
      <View style={{ padding: 16, gap: 12 }}>
        <Text style={styles.label}>
          A new move is unavailable. Open Move in Wallet to review previous activity.
        </Text>
        <Pressable accessibilityRole="button" onPress={profileEntry.recover} style={{ minHeight: 44 }}>
          <Text style={styles.action}>Open Wallet</Text>
        </Pressable>
      </View>
    );
  }

  if (!wallet.connected) return <WalletNotConnectedPanel onConnect={onConnect ?? (() => undefined)} />;
  if (run) return <MoveRunStatus mover={mover} hidden={hidden} />;
  if (mover.error)
    return (
      <MoveRunSlider
        kind="failed"
        small={hidden ? 'Could not check previous moves' : mover.error}
        strong="Tap to check again"
        onPress={mover.restore}
      />
    );

  const preview = sizing.displayAmount;
  const estimate = sizing.dragging ? null : quote;
  const size = preview.length > 9 ? 18 : preview.length > 6 || width <= 355 ? 23 : 28;
  const reason = !quotePlan.ok ? quotePlan.reason : null;
  function primary(minHeight: number): ReactNode {
    const action = (label: string, onPress: () => void) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={!!picker || route}
        onPress={onPress}
        style={[styles.primary, { minHeight }]}
      >
        <Text style={styles.action}>{label}</Text>
      </Pressable>
    );
    if (readError === 'stale') return action('Balances out of date · Retry', retryBalances);
    if (readFailed || !owner || (target && walletTokenRead.error))
      return action('Balances unavailable · Retry', retryBalances);
    if (dataLoading) return <MoveSliderOff small="Loading balances…" strong="" />;
    if (guarded && transfer.loading) return <MoveSliderOff small="Checking cash and limits…" strong="" />;
    if (prediction && transfer?.sourceDebitRisk)
      return <MoveSliderOff small="Bridge failed. Refund unverified." strong="Do not send again" />;
    if (prediction && !guarded && transfer?.error && transfer.identity)
      return action(transfer.error + '. Retry', transfer.retry);
    if (guarded && transfer.error) return action(transfer.error + '. Retry', transfer.retry);
    if (guarded && withdrawal && protectedCash == null) return action('Could not verify available cash. Retry', transfer.retry);
    if (guarded && withdrawal && protectedCash === 0) return <MoveSliderOff small="No available pUSD" strong="Open orders reserve cash" />;
    if (verifyPhoenix && (failed || check?.cap === null))
      return (
        <MoveRunSlider
          kind="failed"
          small="Phoenix withdrawal unavailable"
          strong="Tap to refresh"
          onPress={summaryRetry}
        />
      );
    if (failed) return action('Balance unavailable · Retry', retryBalances);
    if (missing) return action('This token is unavailable · Choose another source', () => openLayer('from'));
    if (toMissing) return action('Destination unavailable · Choose another', () => openLayer('to'));
    if (verifyPhoenix && displayed && !check)
      return <MoveSliderOff small="Checking Phoenix balance…" strong="" />;
    if (sizing.dragging) return <MoveSliderOff small="Release to set amount" strong="" />;
    if ((!maxSpendableAtomic || maxSpendableAtomic === '0') && summary.error)
      return action('Balance unavailable · Retry', retryBalances);
    if (nothingToMove) return <MoveSliderOff small="Nothing to move yet" strong="Add funds with Receive" />;
    if (!amount || !Number(amount)) return action('Enter an amount', () => editor.current?.focus());
    if (reason)
      return (
        <MoveSliderOff
          small={reason.line}
          strong={reason.strong}
          copyAddress={reason.needsSol && solanaAddress ? solanaAddress : undefined}
        />
      );
    if (signerGap !== null)
      return (
        <MoveSliderOff
          small="Not possible · This wallet can't sign this move"
          strong="Connect a different wallet"
        />
      );
    if (failure)
      return action(failure + ' · Retry', () => {
        if (!retryable || liveIntent.current !== generation) return;
        liveIntent.current = null;
        setReQuote((v) => v + 1);
      });
    if (guarded && quoteReady && !meetsMinimum) return <MoveSliderOff small="Below bridge minimum" strong="Review the amount" />;
    if (guarded && !transfer.enabled) return <MoveSliderOff small="Preview only" strong="Transfers are disabled" />;
    return (
      <HoldToConfirm
        label={'Hold to ' + verb}
        secondaryText={
          quoteReady ? amount + ' ' + fromSymbol + ' → ' + currency(toPick.place) : 'Getting a quote…'
        }
        eligible={eligible}
        intentKey={moveIntentKey}
        busy={move.refreshing}
        onConfirm={onMoveConfirm}
        alternativeLabel={'Confirm ' + verb}
        walletHeight={minHeight}
        walletAlternative
      />
    );
  }
  const choices =
    picker && (picker === 'from' ? sources : destinations).map((option) => choice(picker, option));
  return (
    <View testID="move-panel">
      <WalletAmountForm
        onKey={(key) => editor.current?.pressKey(key)}
        editing={editing}
        picker={
          picker &&
          choices && (
            <MovePicker
              side={picker}
              choices={choices}
              failed={failed || !!summary.error}
              loading={dataLoading || summary.loading}
              retry={retryBalances}
              close={closePicker}
              select={(place) => pickRow(picker, place)}
              onSearch={setSearch}
            />
          )
        }
        first={
          <>
            <View style={styles.column}>
              <Text style={styles.label}>From</Text>
              <AmountInput
                ref={editor}
                inputRef={amountFieldRef}
                value={preview}
                precision={decimals}
                customKeypad
                inlineSize={size}
                onChangeText={onAmount}
                onInvalidDraft={() => {
                  sizing.reset();
                  interrupt();
                }}
                disabled={missing || readFailed || dataLoading || !active || route}
                accessibilityLabel="Move amount"
                onFocus={() => setAmountEditing(true)}
                onBlur={() => setAmountEditing(false)}
                onDismiss={() => setAmountEditing(false)}
              />
              <Text style={styles.label}>{equivalent(fromPick.place, Number(preview), heldTokens)}</Text>
            </View>
            <MoveEndpoint
              side="from"
              pick={fromPick}
              unavailable={missing}
              balance={fromBalance}
              open={openLayer}
              button={fromButton}
            />
          </>
        }
        divider={
          <Pressable
            disabled={!reversible}
            accessibilityRole="button"
            accessibilityLabel="Reverse move"
            accessibilityState={{ disabled: !reversible }}
            onPress={reverse}
            style={styles.reverse}
          >
            <MaterialIcons name="swap-vert" color={reversible ? color.gold : color.dim} size={21} />
          </Pressable>
        }
        second={
          <>
            <View style={[styles.column, { opacity: estimate && !quoteReady ? 0.55 : 1 }]}>
              <Text style={styles.label}>To</Text>
              <Text
                style={[
                  styles.estimate,
                  { fontSize: width <= 355 ? 23 : 28, color: estimate ? color.positive : color.dim },
                ]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.55}
              >
                {estimate ? '≈ ' + formatTokenNumber(estimate.receiveUi) : '0.00'}
              </Text>
              <Text style={styles.label}>
                {estimate && !quoteReady ? 'Previous estimate' : equivalent(toPick.place, estimate?.receiveUi ?? 0, heldTokens)}
              </Text>
            </View>
            <MoveEndpoint side="to" pick={toPick} balance={toBalance} open={openLayer} button={toButton} />
          </>
        }
        sizing={<StretchSlider key={hidden ? 'hidden' : 'shown'} {...sizing.slider} />}
        facts={
          <MoveFacts
            from={fromPick.place}
            to={toPick.place}
            plan={quotePlan}
            quote={estimate}
            pending={!signerGap && move.refreshing}
            failure={signerGap ? 'This wallet can’t sign this move' : failure}
            canRetry={!!failure}
            open={route}
            show={() => openLayer('route')}
            close={() => setRoute(false)}
          />
        }
        primary={(height) => (
          <View ref={sliderRowRef} onLayout={onSliderRowLayout} style={{ minHeight: height }}>
            {guarded && !hidden && (
              <View style={{ gap: 4, paddingBottom: 10 }}>
                <Text selectable style={styles.label}>Destination {withdrawal ? solanaAddress : recipient}</Text>
                {transfer.minimum != null && <Text style={styles.label}>Bridge minimum ${transfer.minimum}</Text>}
                {estimate?.polymarket && <Text style={styles.label}>
                  Minimum received {estimate.polymarket.minimum} {withdrawal ? 'USDC' : 'pUSD'}
                </Text>}
              </View>
            )}
            {primary(height)}
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  column: { flex: 1, minWidth: 0, paddingRight: 6, gap: 2 },
  label: { color: color.dim, fontSize: 12, fontVariant: ['tabular-nums'] },
  estimate: { fontWeight: '600', fontVariant: ['tabular-nums'] },
  reverse: {
    backgroundColor: '#063343',
    borderColor: '#185A70',
    borderWidth: 1,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: { backgroundColor: '#063343', borderRadius: 18, justifyContent: 'center', alignItems: 'center' },
  action: { color: color.text, fontWeight: '600', fontSize: 15, textAlign: 'center' },
});
