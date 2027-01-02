import { requireEntry } from '@/lib/app-availability';
import { dollarsToSol, useSwapPrices, type DollarDraft, type PriceIssue } from './swap.usd';
import { disclosedNetworkCost, routeReady, termsChanged, validateWalletFees, walletFeeNotice, type WalletFeeNotice } from '@/features/swap/swap.checks';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Connection, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import { SpotDataApiClient } from '@myboon/shared/spot';
import {
  createSwapOrder,
  executeSwap,
  fetchTokenPrices,
  searchSwapTokens,
} from '@/features/swap/swap.api';
import {
  describeSwapError,
  plainSwapError,
  SwapExecutionError,
  SwapOrderExpiredError,
  SwapPriceChangedError,
  warnSwapError,
  type PlainSwapError,
} from '@/features/swap/swap.errors';
import {
  AUTO_SLIPPAGE_FLOOR_BPS,
  autoSlippageFloorBps,
  shouldRetrySwapBlock,
} from '@/features/swap/swap.slippage';
import { eligibleSwapBalanceAtomic } from '@/features/swap/swap.confirm-intent';
import { formatTokenAtomic } from '@/features/swap/swap.format';
import {
  formatAtomicAmount,
  isAtomicAmountAtLeast,
  parseSlippagePercentToBps,
  parseUiAmountToAtomic,
  sanitizeAmountInput,
} from '@/features/swap/swap.math';
import { createSwapPairMemory } from '@/features/swap/swap.pair-memory';
import {
  settledSwapBalancesFromTransaction,
  type SwapConfirmedTransactionLike,
  type SwapSettledBalances,
} from '@/features/swap/swap-settle-balances';
import {
  createSwapSignatureWatch,
  type SwapSignatureOutcome,
  type SwapSignatureWatch,
} from '@/features/swap/swap-signature-watch';
import {
  createSwapPendingStore,
  type SwapPendingStore,
  isPendingSwapExpired,
  shouldDiscardExpiredPendingSwap,
} from '@/features/swap/swap.pending';
import {
  finalizeWalletSignedSwapTransaction,
  simulateValidatedSwap,
  validateSwapTransactionForSigning,
} from '@/features/swap/swap-transaction-validation';
import type { SwapControllerDependencies } from '@/features/swap/swap.controller.dependencies';
import type {
  PendingSwapExecution,
  SwapEntryMode,
  SwapExecuteResponse,
  SwapExecutionPhase,
  SwapOrderResponse,
  SwapSide,
  SwapToken,
} from '@/features/swap/swap.types';
import {
  createSwapSession,
  endSwapSession,
  invalidatePreparedSession,
} from '@/features/swap/swap.controller.core';
import { useWalletSheet } from '@/features/wallet/WalletSheetProvider';
import { notifyWalletDataChanged } from '@/features/wallet/wallet.refresh';
import { SOLANA_RPC, SOLANA_RPC_WS } from '@/features/perps/pacific.config';
import { useWallet } from '@/hooks/useWallet';
import { resolveApiBaseUrl } from '@/lib/api';

export const SOL: SwapToken = {
  address: 'So11111111111111111111111111111111111111112',
  symbol: 'SOL',
  name: 'Solana',
  decimals: 9,
  logoURI: `${resolveApiBaseUrl()}/tokens/icon/sol`,
};
export const USDC: SwapToken = {
  address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  symbol: 'USDC',
  name: 'USD Coin',
  decimals: 6,
  logoURI: `${resolveApiBaseUrl()}/tokens/icon/usdc`,
};
export const SOL_FEE_RESERVE_LAMPORTS = 5_000_000n;
const EMPTY_BALANCES: Record<string, string> = {};

function spendableBalance(balance: string | undefined, mint: string) {
  return eligibleSwapBalanceAtomic(balance, mint, SOL.address, SOL_FEE_RESERVE_LAMPORTS);
}

function precisionConflict(
  held: SwapToken[],
  pair: { inputMint: string; inputDecimals: number; outputMint: string; outputDecimals: number },
) {
  return held.some((row) =>
    (row.address === pair.inputMint && row.decimals !== pair.inputDecimals) ||
    (row.address === pair.outputMint && row.decimals !== pair.outputDecimals));
}

const PRECISION_ERROR = 'Swap balance precision unavailable';

/** Quotes follow typing after this pause. */
export const QUOTE_DEBOUNCE_MS = 300;
/** An idle screen with a valid amount re-quotes this often. */
export const QUOTE_REFRESH_MS = 10_000;
/** A quote older than this is fetched again, silently, when Swap is pressed. */
export const QUOTE_STALE_MS = 15_000;
/** How long the Done receipt stays before the form starts fresh. */
export const DONE_RESET_MS = 3_000;
/** After a confirmed swap the received token's balance feed is read again this often. */
export const SWAP_BALANCE_POLL_MS = 3_000;
/** The read-again poll stops this long after the swap confirmed: the receive line then says to pull to refresh. */
export const SWAP_BALANCE_POLL_LIMIT_MS = 30_000;

interface PendingRecovery {
  check?: Promise<void>;
  delivery?: { requestId: string; phase: 'confirmed' | 'failed' };
}

// At most one outstanding cleanup per wallet. Keep it across tray remounts,
// but forget it as soon as storage acknowledges removal. No receipt data lives here.
const delivered = new WeakMap<SwapPendingStore, Map<string, string>>();

async function remainingPending(store: SwapPendingStore, address: string) {
  const cleanup = delivered.get(store);
  const requestId = cleanup?.get(address);
  if (cleanup && requestId) {
    await store.remove(requestId);
    if (cleanup.get(address) === requestId) cleanup.delete(address);
  }
  return store.list(address);
}

/** A confirmed swap waiting for the receive token's balance feed to catch up. */
interface SwapBalanceWaitState {
  /** The received token. */
  mint: string;
  /** Its atomic balance when the swap was submitted; null when the wallet had none. */
  baseline: string | null;
  /** Milliseconds at confirmation; the poll stops SWAP_BALANCE_POLL_LIMIT_MS later. */
  startedAt: number;
  /** True once the limit passed without a change: the receive line says to pull to refresh. */
  still: boolean;
  /** The two balances the confirmed transaction shows. Feed reads that have not caught up above these keep them on the cards. */
  settled?: Record<string, string> | null;
}
/** Remote token search follows typing after this pause. */
export const TOKEN_SEARCH_DEBOUNCE_MS = 250;
const asyncStorage = {
  getItem: (key: string) => AsyncStorage.getItem(key),
  setItem: (key: string, value: string) => AsyncStorage.setItem(key, value),
};
const pendingStore = createSwapPendingStore(asyncStorage);
const pairMemory = createSwapPairMemory(asyncStorage);
const activeIntents = new Set<string>();

export type SlippageMode = 'auto' | 'fixed' | 'custom';

export function modeFrom(value: string | string[] | undefined): SwapEntryMode {
  const item = Array.isArray(value) ? value[0] : value;
  return item === 'buy' || item === 'sell' ? item : 'swap';
}

/** Raw error text for logs and for state that never reaches the screen. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The trade could not be completed.';
}

export function sumAtomicStrings(...values: (string | null)[]): string {
  return values.reduce<bigint>((total, value) => total + BigInt(value ?? '0'), 0n).toString();
}
export function maximumReviewedInput(
  order: Extract<SwapOrderResponse, { kind: 'signable' }>,
): string {
  return sumAtomicStrings(
    order.inAmountAtomic,
    order.fees.providerFeeMint === order.inputMint ? order.fees.providerFeeAtomic : null,
  );
}
/**
 * The SOL the server disclosed for network cost (signature, priority fee, account
 * rent). When it disclosed none of them, the SOL the app already asks the user to
 * keep for fees is the limit, so a route is not refused for a missing number.
 */
export function maximumReviewedNetworkCost(
  order: Extract<SwapOrderResponse, { kind: 'signable' }>,
): string {
  return (disclosedNetworkCost(order.fees) ?? SOL_FEE_RESERVE_LAMPORTS).toString();
}

async function reconcileSubmittedSignature(
  connection: Pick<Connection, 'getSignatureStatuses'>,
  signature: string,
  timeoutMs = 20_000,
): Promise<'confirmed' | 'failed' | 'unknown'> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const status = (
        await connection.getSignatureStatuses([signature], { searchTransactionHistory: true })
      ).value[0];
      if (status?.err) return 'failed';
      if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized')
        return 'confirmed';
    } catch {
      return 'unknown';
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 1_500));
  }
  return 'unknown';
}

export interface SwapControllerOptions {
  mode?: SwapEntryMode;
  active?: boolean;
  requestedMint?: string;
  /** Explicit disposable seams used only by the native verification fixture. */
  controllerOptions?: SwapControllerDependencies;
  /**
   * Keeps the Swap form (pay/receive tokens and amount) while the Wallet shows
   * another mode. The owner keeps the object alive across the unmount.
   */
  formMemory?: SwapFormMemory;
  walletTray?: boolean;
}

function spendError(token: SwapToken, balance: string | undefined, amount: string) {
  if (!isAtomicAmountAtLeast(balance, amount)) return `Not enough ${token.symbol}`;
  if (!isAtomicAmountAtLeast(spendableBalance(balance, token.address), amount))
    return 'Keep 0.005 SOL for fees';
  return null;
}

/** The Swap form the Wallet remembers for one wallet session. */
export type SwapFormDraft = {
  walletKey: string;
  inputToken: SwapToken;
  outputToken: SwapToken;
  amount: string;
  usd?: DollarDraft;
  /** The slippage control's choice, remembered with the pair and amount (#1081). */
  slippageMode: SlippageMode;
  customSlippage: string;
};
export type SwapFormMemory = { current: SwapFormDraft | null };

/** The seeded slippage mode and the custom value behind it. */
function rememberedSlippageChoice(remembered: {
  slippageMode: SlippageMode;
  customSlippage: string;
}): Pick<SwapFormDraft, 'slippageMode' | 'customSlippage'> {
  let customSlippage = remembered.customSlippage;
  let valid = true;
  try {
    parseSlippagePercentToBps(customSlippage);
  } catch {
    valid = false;
    customSlippage = '0.5';
  }
  // A custom value that was not valid when the user left is never restored.
  const slippageMode = remembered.slippageMode === 'custom' && !valid ? 'auto' : remembered.slippageMode;
  return { slippageMode, customSlippage };
}

type Signable = Extract<SwapOrderResponse, { kind: 'signable' }>;

type FeeReview = {
  display: SwapOrderResponse;
  prepared: Signable | null;
  notice: WalletFeeNotice;
};

/** Copy service values at the boundary so a later response cannot redefine a hold. */
function snapshotOrder<T extends SwapOrderResponse>(order: T): T {
  validateWalletFees(order.fees);
  return { ...order, fees: { ...order.fees }, route: order.route.map((step) => ({ ...step })) };
}

export interface SwapSizing {
  current: () => boolean;
  finish: () => void;
  preview: (percent: number) => string | undefined;
  restore: () => void;
}

export interface SwapController {
  mode: SwapEntryMode;
  wallet: ReturnType<typeof useWallet>;
  /** The connected wallet's name when the wallet layer knows it ("Solflare"), else null. */
  walletName: string | null;
  inputToken: SwapToken;
  outputToken: SwapToken;
  selectedToken: SwapToken | null;
  requestedTokenStatus: 'loading' | 'failed' | 'resolved';
  retryRequestedToken: () => void;
  amount: string;
  phase: SwapExecutionPhase;
  pickerSide: SwapSide;
  pickerActive?: boolean;
  tokenQuery: string;
  /** Remote token rows. They answer `tokenResultsFor`, which may lag the query while a search runs. */
  tokenResults: SwapToken[];
  tokenResultsFor: string;
  tokenLoading: boolean;
  tokenError: boolean;
  /** What the wallet holds, sorted by USD value. Empty until balances are loaded. */
  heldTokens: SwapToken[];
  balances: Record<string, string>;
  balancesResolved: boolean;
  balancesError: string | null;
  pendingReady: boolean;
  pendingError: string | null;
  prices: Record<string, number | null>;
  /** The latest quote. It stays on screen, dimmed, while a newer one is on its way. */
  quote: SwapOrderResponse | null;
  /** The quote is for the pair, amount and slippage on screen right now. */
  quoteCurrent: boolean;
  quoteRevision?: number;
  feeReview?: { prepared: boolean; notice: WalletFeeNotice };
  solDollars?: string;
  usdTyped?: boolean;
  priceIssue?: PriceIssue;
  refreshPrice?: () => void;
  sizing?: {
    available: boolean;
    revision: number;
    canStart: () => boolean;
    begin: () => SwapSizing;
  };
  restoreSizing?: (amount: string, dollars?: string, typed?: boolean) => void;
  toggleDollars?: () => void;
  editDollars?: (value: string) => void;
  quoteRefreshing: boolean;
  quoteError: PlainSwapError | null;
  /** The signable order a Swap press is running (receipt and fees read from it). */
  activeOrder: Extract<SwapOrderResponse, { kind: 'signable' }> | null;
  slippageMode: SlippageMode;
  customSlippage: string;
  customSlippageError: string | null;
  slippageBps: number | undefined;
  extremeConfirmation: string;
  failure: PlainSwapError | null;
  unknownRequestId: string | null;
  resultMessage: string | null;
  /** What actually arrived once a swap confirmed, in atomic units of the receive token. */
  sentAtomic?: string | null;
  receivedAtomic: string | null;
  amountAtomic: string | null;
  inputUsd: number | null;
  outputUi: string;
  outputUsd: number | null;
  balanceError: string | null;
  receiveAtLeast: string;
  inputBalanceAtomic?: string;
  outputBalanceAtomic?: string;
  /** The received token's balance just after a confirmed swap, while the feed still shows the old
      value: 'polling' while the controller reads the balance again, 'waiting' past
      SWAP_BALANCE_POLL_LIMIT_MS when the receive line asks the user to pull to refresh, and null
      the rest of the time. */
  outputBalanceWait: null | 'polling' | 'waiting';
  isDangerousSlippage: boolean;
  isExtremeSlippage: boolean;
  interactionBusy: boolean;
  tradeInteractionBusy: boolean;
  /** Build the order, check it, ask the wallet to sign, send it. The only place a transaction is built. */
  swap: () => Promise<void>;
  invalidatePreparedTrade: () => boolean;
  setManualAmount: (value: string) => void;
  openPicker: (side: SwapSide) => void;
  selectToken: (token: SwapToken) => void;
  cancelPicker: () => void;
  setTokenQuery: (value: string) => void;
  retryTokenSearch: () => void;
  reversePair: () => void;
  retry: () => void;
  retryBalances: () => Promise<void>;
  setSlippageMode: (mode: SlippageMode) => void;
  setCustomSlippage: (value: string) => void;
  setExtremeConfirmation: (value: string) => void;
  balancePercent: (percent: number) => void;
  setBalancePercent: (percent: number) => void;
  reconcilePending: () => Promise<void>;
}

/** Held tokens from the wallet's balances, biggest USD value first. */
export function heldTokensFromBalances(
  tokens: {
    mint: string;
    symbol: string | null;
    name: string | null;
    iconUrl: string | null;
    decimals: number;
    amount: string;
    valueUsd: number | null;
  }[],
  iconUrl: (url: string | null) => string | undefined = () => undefined,
): SwapToken[] {
  return tokens
    .filter((token) => /^\d+$/.test(token.amount ?? '') && BigInt(token.amount) > 0n && Number.isInteger(token.decimals))
    .map((token) => ({
      address: token.mint,
      symbol: token.symbol ?? `${token.mint.slice(0, 4)}…`,
      name: token.name ?? token.symbol ?? token.mint,
      decimals: token.decimals,
      // The balance feed sends no logo for native SOL; use the app's own.
      logoURI: iconUrl(token.iconUrl) ?? (token.mint === SOL.address ? SOL.logoURI : undefined),
      balanceAtomic: token.amount,
      usdValue: token.valueUsd,
    }))
    .sort((left, right) => (right.usdValue ?? -1) - (left.usdValue ?? -1) || left.symbol.localeCompare(right.symbol));
}

export function useSwapController({
  mode = 'swap',
  active = true,
  requestedMint,
  controllerOptions,
  formMemory,
  walletTray = false,
}: SwapControllerOptions = {}): SwapController {
  // Call the real hooks on every render so hook ordering and production context
  // behavior remain unchanged. The fixture may then replace their returned
  // values with an explicitly supplied, disposable context.
  const runtimeWallet = useWallet();
  const runtimeWalletSheet = useWalletSheet();
  const wallet = controllerOptions?.wallet ?? runtimeWallet;
  const walletSheet = controllerOptions?.walletSheet ?? runtimeWalletSheet;
  const rpc = useMemo(
    () => controllerOptions?.rpc ?? wallet.connection ?? new Connection(SOLANA_RPC, {
      commitment: 'confirmed',
      wsEndpoint: SOLANA_RPC_WS,
    }),
    [controllerOptions?.rpc, wallet.connection],
  );
  const spotClient = useMemo(() => new SpotDataApiClient({ apiBaseUrl: resolveApiBaseUrl() }), []);
  const getWalletBalances = controllerOptions?.getWalletBalances;
  const swapPendingStore = controllerOptions?.pendingStore ?? pendingStore;
  const requestSwapOrder = controllerOptions?.createSwapOrder ?? createSwapOrder;
  const requestExecuteSwap = controllerOptions?.executeSwap ?? executeSwap;
  const requestSearchTokens = controllerOptions?.searchSwapTokens ?? searchSwapTokens;
  const requestTokenPrices = controllerOptions?.fetchTokenPrices ?? fetchTokenPrices;
  const requestValidateTransaction =
    controllerOptions?.validateSwapTransactionForSigning ?? validateSwapTransactionForSigning;
  const requestSimulateTransaction =
    controllerOptions?.simulateValidatedSwap ?? simulateValidatedSwap;
  const requestFinalizeTransaction =
    controllerOptions?.finalizeWalletSignedSwapTransaction ??
    finalizeWalletSignedSwapTransaction;
  const refreshWalletData = controllerOptions?.notifyWalletDataChanged ?? notifyWalletDataChanged;
  const notifySuccess = useMemo(
    () =>
      controllerOptions?.notifySuccess ??
      (() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
    [controllerOptions?.notifySuccess],
  );
  const reversal = useRef<{ amount: string; usd?: DollarDraft } | null>(null);
  const formWalletKey = walletTray ? JSON.stringify([wallet.address, wallet.sessionKey]) : wallet.sessionKey ?? wallet.address ?? 'disconnected';
  const walletName = (wallet as { walletName?: string | null }).walletName ?? null;
  // Only the plain Wallet Swap form (no Spot prefill) is remembered across a mode switch.
  const remembersForm = !!formMemory && mode === 'swap' && !requestedMint;
  const rememberedForm =
    remembersForm && formMemory?.current?.walletKey === formWalletKey ? formMemory.current : null;
  const rememberedSlippage = rememberedForm ? rememberedSlippageChoice(rememberedForm) : null;
  // A previous lookup (including a miss or error) is never evidence for a new opening.
  const [attempt, setAttempt] = useState(0);
  const lookup = useMemo(
    () => ({ active, mode, requestedMint, formWalletKey, requestSearchTokens, attempt }),
    [active, mode, requestedMint, formWalletKey, requestSearchTokens, attempt],
  );
  const [result, setResult] = useState<{
    lookup: typeof lookup;
    token: SwapToken | null;
    failed: boolean;
  }>();
  const knownToken =
    requestedMint === SOL.address && (walletTray || mode !== 'swap')
      ? SOL
      : walletTray && requestedMint === USDC.address ? USDC : null;
  const current = result?.lookup === lookup ? result : null;
  const selectedToken = knownToken ?? current?.token ?? null;
  const solPrefill = walletTray && requestedMint === SOL.address;
  const [inputToken, setInputToken] = useState<SwapToken>(
    rememberedForm?.inputToken ?? (walletTray && !solPrefill ? USDC : SOL),
  );
  const [outputToken, setOutputToken] = useState<SwapToken>(
    rememberedForm?.outputToken ?? (walletTray && !solPrefill ? SOL : USDC),
  );
  const [savedAmount, setAmount] = useState(rememberedForm?.amount ?? '');
  const solPay = walletTray && inputToken.address === SOL.address;
  const { prices, issue: priceIssue, fresh, refresh } = useSwapPrices(
    requestTokenPrices, active, JSON.stringify([formWalletKey, requestedMint, mode]),
    inputToken.address, outputToken.address, solPay, QUOTE_STALE_MS, !!controllerOptions?.fetchTokenPrices,
  );
  const solPrice = prices[SOL.address];
  const [savedUsd, setUsd] = useState(solPay ? rememberedForm?.usd : undefined);
  // A unit switch is only a display choice until the user actually types.
  // Keep the last converted amount for an explicit exit from an expired price.
  const usd = solPay ? savedUsd : undefined;
  const frozen = !!usd && !!priceIssue;
  const amount = usd?.typed && solPrice ? dollarsToSol(usd.text, solPrice) : savedAmount;
  const amountAtomic = useMemo(() => {
    try {
      return parseUiAmountToAtomic(amount, inputToken.decimals);
    } catch {
      return null;
    }
  }, [amount, inputToken.decimals]);
  const dollars = usd && !usd.typed && solPrice
    ? (amount ? (Number(amount) * solPrice).toFixed(2) : '') : usd?.text;
  useEffect(() => {
    if (amount !== savedAmount) setAmount(amount);
    if (usd && dollars !== undefined && dollars !== usd.text) setUsd({ ...usd, text: dollars });
  }, [amount, savedAmount, dollars, usd]);
  const [phase, setPhase] = useState<SwapExecutionPhase>('compose');
  const [pickerSide, setPickerSide] = useState<SwapSide>('input');
  const [tokenQuery, setTokenQueryState] = useState('');
  const [tokenResults, setTokenResults] = useState<SwapToken[]>([]);
  const [tokenResultsFor, setTokenResultsFor] = useState<string | null>(null);
  const [tokenLoading, setTokenLoading] = useState(false);
  const [tokenError, setTokenError] = useState(false);
  const [tokenRetryKey, setTokenRetryKey] = useState(0);
  // A reopened tray, even for the same address, must not inherit a previous
  // session's picker, amount map or error for a render before the effect runs.
  const balanceScope = useMemo(
    () => ({ active, address: wallet.address, sessionKey: wallet.sessionKey, connected: wallet.connected }),
    [active, wallet.address, wallet.connected, wallet.sessionKey],
  );
  const scopeRef = useRef(balanceScope);
  scopeRef.current = balanceScope;
  const [read, setRead] = useState<{
    scope: typeof balanceScope;
    balances: Record<string, string>;
    held: SwapToken[];
    error: string | null;
  } | null>(null);
  const draft = {
    inputMint: inputToken.address,
    outputMint: outputToken.address,
    amount,
    amountAtomic,
    inputDecimals: inputToken.decimals,
    outputDecimals: outputToken.decimals,
  };
  const draftRef = useRef(draft);
  draftRef.current = draft;

  // Search and saved pairs can arrive after the balance. Check both sides
  // before displaying any units, including on selection and reversal.
  const currentRead = read?.scope === balanceScope ? read : null;
  const balancesError = currentRead && precisionConflict(currentRead.held, draft)
    ? PRECISION_ERROR
    : currentRead?.error ?? null;
  const snapshot = balancesError ? null : currentRead;
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const balances = snapshot?.balances ?? EMPTY_BALANCES;
  const balancesResolved = !!snapshot;
  const heldTokens = useMemo(() => {
    // A confirmed transaction can supersede lagging units in the DAS feed.
    if (!snapshot) return [];
    const rows = snapshot.held.slice();
    if (!getWalletBalances) {
      for (const token of [inputToken, outputToken]) {
        if (snapshot.balances[token.address] && !rows.some((row) => row.address === token.address)) {
          rows.push({ ...token, usdValue: null });
        }
      }
    }
    return rows.flatMap((token) => {
      const amount = snapshot.balances[token.address];
      if (!amount || amount === '0') return [];
      return token.balanceAtomic === amount ? [token] : [{ ...token, balanceAtomic: amount, usdValue: null }];
    });
  }, [getWalletBalances, inputToken, outputToken, snapshot]);
  const [pendingReady, setPendingReady] = useState(false);
  const [waitingForEdit, setWaitingForEdit] = useState(false);
  const [pendingError, setPendingError] = useState<string | null>(null);
  const [quote, setQuote] = useState<SwapOrderResponse | null>(null);
  const [quoteRefreshing, setQuoteRefreshing] = useState(false);
  const [quoteError, setQuoteError] = useState<PlainSwapError | null>(null);
  const [quoteRefreshKey, setQuoteRefreshKey] = useState(0);
  const [activeOrder, setActiveOrder] = useState<Extract<
    SwapOrderResponse,
    { kind: 'signable' }
  > | null>(null);
  const [slippageMode, setSlippageModeState] = useState<SlippageMode>(
    rememberedSlippage?.slippageMode ?? 'auto',
  );
  const [customSlippage, setCustomSlippageState] = useState(rememberedSlippage?.customSlippage ?? '0.5');
  const [extremeConfirmation, setExtremeConfirmationState] = useState('');
  const [failure, setFailure] = useState<PlainSwapError | null>(null);
  const [, setTerminalSignature] = useState<string | null>(null);
  const [unknownRequestId, setUnknownRequestId] = useState<string | null>(null);
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const [sentAtomic, setSentAtomic] = useState<string | null>(null);
  const [receivedAtomic, setReceivedAtomic] = useState<string | null>(null);
  const [balanceWait, setBalanceWait] = useState<SwapBalanceWaitState | null>(null);
  const [pairReady, setPairReady] = useState(false);
  const preparingReviewRef = useRef(false);
  const preparationSequenceRef = useRef(0);
  // Even an edit to the same text must retire the previous sizing handlers.
  const [, refreshSizing] = useState(0);
  const liveSizing = useRef<object | null>(null);
  const sizingTurn = useRef<{ owner?: object; revision?: number }>({});
  const focusEpoch = useRef(0);
  const sessionRef = useRef(createSwapSession());
  const preparedWalletRef = useRef<{ address: string; sessionKey?: string } | null>(null);
  const quoteRef = useRef<SwapOrderResponse | null>(null);
  const quoteAtRef = useRef(0);
  // Never put an unsigned fee proposal in form memory, pending storage or the public quote.
  const reviewRef = useRef<FeeReview | null>(null);
  const reviewing = reviewRef.current?.display === quote;
  const eligibleQuote = useRef<SwapOrderResponse | null>(null);
  const [foreground, setForeground] = useState(() => !AppState.currentState || AppState.currentState === 'active');
  const walletAvailable = wallet.connected && !!wallet.address && !wallet.isPreparing &&
    runtimeWalletSheet.access?.kind !== 'restoring';
  const canPrepare = useRef(walletAvailable);
  canPrepare.current = foreground && walletAvailable;
  const quoteOwner = useRef<string | undefined>(undefined);
  /** True while the quote on screen is the Auto re-ask at the 0.5% floor: the order build asks for the floor too, so the built order's minimum is the minimum on screen. */
  const autoFloorQuoteRef = useRef(false);
  const immediateQuoteRef = useRef(false);
  const tokenResultsForRef = useRef<string | null>(null);
  const pairTouchedRef = useRef(false);
  const pendingReadyRef = useRef(pendingReady);
  const pendingErrorRef = useRef(pendingError);
  const quoteSequence = useRef(0);
  const mountedRef = useRef(true);
  const activeRef = useRef(active);
  const phaseRef = useRef(phase);
  const tradeBusyRef = useRef(false);
  const balanceRequestRef = useRef(0);
  const recoveryRef = useRef<PendingRecovery>({});
  // Mirrors balanceWait for code that runs outside a render (interval ticks, reads in flight).
  const balanceWaitRef = useRef<SwapBalanceWaitState | null>(null);
  /** The signature watch of the running swap, if the execute call has started. */
  const signatureWatchRef = useRef<SwapSignatureWatch | null>(null);
  /** True once this swap's outcome (confirmed or failed) was claimed and shown. */
  const settledClaimRef = useRef(false);
  const walletAddressRef = useRef(wallet.address);
  const walletSessionRef = useRef(wallet.sessionKey);
  const previousModeRef = useRef(mode);
  const previousRequestedMintRef = useRef(requestedMint);
  const previousContextRef = useRef(
    `${mode}:${requestedMint ?? ''}:${formWalletKey}`,
  );

  const customSlippageState = useMemo(() => {
    if (slippageMode !== 'custom') return { value: undefined, error: null as string | null };
    try {
      return { value: parseSlippagePercentToBps(customSlippage), error: null as string | null };
    } catch (error) {
      return { value: undefined, error: errorMessage(error) };
    }
  }, [customSlippage, slippageMode]);
  const slippageBps =
    slippageMode === 'auto' ? undefined : slippageMode === 'fixed' ? 50 : customSlippageState.value;
  const explicitSlippageBps = slippageBps ?? 0;
  const isDangerousSlippage = explicitSlippageBps > 500;
  const isExtremeSlippage = explicitSlippageBps > 1500;
  activeRef.current = active;
  walletAddressRef.current = wallet.address;
  walletSessionRef.current = wallet.sessionKey;
  phaseRef.current = phase;
  quoteRef.current = quote;
  pendingReadyRef.current = pendingReady;
  pendingErrorRef.current = pendingError;
  tradeBusyRef.current =
    phase === 'preparing' ||
    phase === 'awaiting_signature' ||
    phase === 'executing' ||
    phase === 'unknown';
  const tradeInteractionBusy = useCallback(() => tradeBusyRef.current, []);

  const discardReview = useCallback(() => {
    if (!reviewRef.current) return;
    reviewRef.current = null;
    eligibleQuote.current = null;
    quoteSequence.current += 1;
    setQuote(null);
    setQuoteRefreshKey((n) => n + 1);
  }, []);

  const clearPrepared = useCallback(
    (nextPhase?: SwapExecutionPhase, forceBoundary = false, preserveSubmittedRecovery = false) => {
      if (!forceBoundary && (tradeInteractionBusy() || preparingReviewRef.current)) return false;
      // Even reopening settings without editing them invalidates the old hold.
      // Refresh an eligible preview so a no-op state update cannot strand its callback.
      if (eligibleQuote.current && !reviewRef.current) setQuoteRefreshKey((n) => n + 1);
      discardReview();
      preparationSequenceRef.current += 1;
      if (walletTray) refreshSizing((n) => n + 1);
      sessionRef.current = invalidatePreparedSession(sessionRef.current);
      preparedWalletRef.current = null;
      if (forceBoundary) preparingReviewRef.current = false;
      if (forceBoundary && !preserveSubmittedRecovery && phaseRef.current === 'unknown') {
        phaseRef.current = 'compose';
        tradeBusyRef.current = false;
        setActiveOrder(null);
        setUnknownRequestId(null);
        setFailure(null);
        setResultMessage(null);
        setPhase('compose');
        return true;
      }
      if (
        forceBoundary &&
        (phaseRef.current === 'preparing' || phaseRef.current === 'awaiting_signature')
      ) {
        phaseRef.current = 'compose';
        tradeBusyRef.current = false;
        setActiveOrder(null);
        setPhase('compose');
        return false;
      }
      if (forceBoundary && phaseRef.current === 'executing') {
        if (preserveSubmittedRecovery) {
          phaseRef.current = 'unknown';
          tradeBusyRef.current = true;
          setPendingReady(false);
          setPhase('unknown');
        } else {
          // A wallet/session transition belongs to the new context. Keep the
          // submitted record durable for reconciliation, but never surface the
          // old wallet's busy/unknown phase in the new wallet's composer.
          phaseRef.current = 'compose';
          tradeBusyRef.current = false;
          setPendingReady(false);
          setActiveOrder(null);
          setPhase('compose');
        }
        return false;
      }
      if (tradeInteractionBusy() || preparingReviewRef.current) return false;
      setActiveOrder(null);
      setFailure(null);
      setTerminalSignature(null);
      setUnknownRequestId(null);
      setResultMessage(null);
      setSentAtomic(null);
      setReceivedAtomic(null);
      if (nextPhase && phase !== 'picker') setPhase(nextPhase);
      return true;
    },
    [discardReview, phase, tradeInteractionBusy, walletTray],
  );

  const setBalanceWaitCurrent = useCallback((next: SwapBalanceWaitState | null) => {
    balanceWaitRef.current = next;
    setBalanceWait(next);
  }, []);
  const stopBalanceWait = useCallback(() => setBalanceWaitCurrent(null), [setBalanceWaitCurrent]);
  /** Record what the wallet held before the swap: the bar the balance feed must rise above. */
  const startBalanceWait = useCallback(
    (
      mint: string,
      baseline: string | null,
      settled: Record<string, string> | null = null,
    ) =>
      setBalanceWaitCurrent({ mint, baseline, startedAt: Date.now(), still: false, settled }),
    [setBalanceWaitCurrent],
  );

  const loadBalances = useCallback(
    async (force = false) => {
      const { active, connected, address } = balanceScope;
      if (!active || !mountedRef.current || scopeRef.current !== balanceScope) return null;
      const request = ++balanceRequestRef.current;
      const current = () =>
        mountedRef.current && scopeRef.current === balanceScope && request === balanceRequestRef.current;
      if (!connected || !address) {
        setRead(null);
        return null;
      }
      if (force) spotClient.clearCache();
      try {
        let next: Record<string, string>;
        let held: SwapToken[] = [];
        if (getWalletBalances) next = await getWalletBalances(address);
        else {
          const result = await spotClient.getSwapBalances(address);
          if (!['live', 'fresh'].includes(result.freshness.state) || result.data.wallet !== address) {
            throw new Error('Swap balances unavailable');
          }
          const loaded = result.data.tokens;
          held = heldTokensFromBalances(loaded, (url) => url ?? undefined);
          // A forced pre-order check must reject a conflict before returning
          // spendable units to the caller, even before the next React render.
          if (precisionConflict(held, draftRef.current)) throw new Error(PRECISION_ERROR);
          next = Object.fromEntries(loaded.map((token) => [token.mint, token.amount]));
        }
        if (!current()) return null;
        // While a settled confirm's catch-up runs, a feed read that has not
        // reached the confirmed transaction's balances yet does not lower the
        // cards back to the stale values; once it does, the feed is fresh.
        const wait = balanceWaitRef.current;
        if (wait?.settled) {
          const settledAfter = wait.settled[wait.mint];
          const feedAfter = next[wait.mint];
          const caughtUp =
            settledAfter !== undefined &&
            feedAfter !== undefined &&
            /^\d+$/.test(settledAfter) &&
            /^\d+$/.test(feedAfter) &&
            BigInt(feedAfter) >= BigInt(settledAfter);
          if (caughtUp) {
            stopBalanceWait();
            refreshWalletData();
          } else {
            next = { ...next, ...wait.settled };
          }
        }
        setRead({ scope: balanceScope, balances: next, held, error: null });
        return next;
      } catch (error) {
        if (!current()) return null;
        setRead({ scope: balanceScope, balances: {}, held: [], error: errorMessage(error) || 'Balance unavailable' });
        throw error;
      }
    },
    [balanceScope, getWalletBalances, refreshWalletData, spotClient, stopBalanceWait],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reviewRef.current = null;
      eligibleQuote.current = null;
      signatureWatchRef.current?.stop();
      quoteSequence.current += 1;
      balanceRequestRef.current += 1;
    };
  }, []);
  useEffect(() => {
    setRead(null);
    if (active) void loadBalances(true).catch(() => null);
  }, [active, loadBalances]);
  // The balance catch-up ends when any balance read shows the received token above its
  // recorded pre-swap balance: the same read also tells the Wallet surfaces to re-read
  // so the received token appears in the portfolio.
  useEffect(() => {
    const wait = balanceWaitRef.current;
    if (!wait) return;
    // A settled confirm's catch-up stops from its own feed reads in loadBalances:
    // the balances it keeps on the cards already show the change.
    if (wait.settled) return;
    const moved = balances[wait.mint];
    if (moved !== undefined && (wait.baseline === null || BigInt(moved) > BigInt(wait.baseline))) {
      refreshWalletData();
      stopBalanceWait();
    }
  }, [balanceWait, balances, refreshWalletData, stopBalanceWait]);
  // A balance catch-up belongs to the wallet that confirmed the swap.
  useEffect(() => {
    stopBalanceWait();
  }, [stopBalanceWait, wallet.address, wallet.sessionKey]);
  useEffect(() => {
    const { active, requestedMint, requestSearchTokens } = lookup;
    if (!active || !requestedMint || knownToken) return;
    let cancelled = false;
    void requestSearchTokens(requestedMint)
      .then((found) => {
        if (cancelled) return;
        const token = found.find((candidate) => candidate.address === requestedMint) ?? null;
        setResult({ lookup, token, failed: false });
      })
      .catch((error) => {
        if (cancelled) return;
        warnSwapError('load requested token', error);
        setResult({ lookup, token: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [lookup, knownToken]);
  useEffect(() => {
    if (!selectedToken) return;
    if (mode === 'buy') {
      setInputToken(SOL);
      setOutputToken(selectedToken);
    } else if (mode === 'sell') {
      setInputToken(selectedToken);
      setOutputToken(SOL);
    }
  }, [mode, selectedToken]);
  const quoteContext = JSON.stringify([wallet.address, wallet.sessionKey, slippageMode, slippageBps, dollars]);
  // Quote while typing (spec 3.2): follows the amount after a short pause, keeps
  // the previous quote on screen until the new one lands, and never builds a
  // transaction. Only a Swap press builds one.
  useEffect(() => {
    if (!active || frozen || phase !== 'compose' || (walletTray && (!foreground || reviewing))) return;
    let amountAtomic: string;
    try {
      amountAtomic = parseUiAmountToAtomic(amount, inputToken.decimals);
    } catch {
      quoteSequence.current += 1;
      setQuote(null);
      setQuoteError(null);
      setQuoteRefreshing(false);
      return;
    }
    if (customSlippageState.error || inputToken.address === outputToken.address) {
      quoteSequence.current += 1;
      setQuote(null);
      setQuoteError(null);
      setQuoteRefreshing(false);
      return;
    }
    const sequence = ++quoteSequence.current;
    eligibleQuote.current = null;
    const controller = new AbortController();
    const delay = immediateQuoteRef.current ? 0 : QUOTE_DEBOUNCE_MS;
    immediateQuoteRef.current = false;
    setQuoteRefreshing(true);
    const timer = setTimeout(() => {
      const request = {
        inputMint: inputToken.address,
        outputMint: outputToken.address,
        amountAtomic,
        ...(slippageBps === undefined ? {} : { slippageBps }),
      };
      const show = (settled: SwapOrderResponse, onFloor: boolean) => {
        if (controller.signal.aborted || sequence !== quoteSequence.current || !mountedRef.current) return;
        if (walletTray) {
          if (settled.kind !== 'quote') throw new Error('Expected a quote.');
          settled = snapshotOrder(settled);
        }
        quoteAtRef.current = Date.now();
        quoteOwner.current = quoteContext;
        autoFloorQuoteRef.current = onFloor;
        setQuote(settled);
        setQuoteError(null);
        setQuoteRefreshing(false);
      };
      void requestSwapOrder(request, controller.signal)
        .then((nextQuote) => {
          // On Auto a provider tolerance below 0.5% is raised: the same ask is repeated
          // at the floor, so the minimum received on screen uses it. A tolerance of 50
          // or more, and Fixed 0.5% and Custom, are used as they are.
          const floorBps = slippageBps === undefined ? autoSlippageFloorBps(nextQuote.slippageBps) : null;
          if (floorBps === null) {
            show(nextQuote, false);
            return;
          }
          return requestSwapOrder({ ...request, slippageBps: floorBps }, controller.signal).then((raised) =>
            show(raised, true),
          );
        })
        .catch((error) => {
          if (controller.signal.aborted || sequence !== quoteSequence.current) return;
          warnSwapError('quote', error);
          setQuote(null);
          setQuoteError(describeSwapError(error, 'quote'));
          setQuoteRefreshing(false);
        });
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    active,
    amount,
    customSlippageState.error,
    inputToken.address,
    inputToken.decimals,
    outputToken.address,
    phase,
    quoteRefreshKey,
    frozen,
    quoteContext,
    walletTray,
    foreground,
    reviewing,
    wallet.address,
    wallet.sessionKey,
    requestSwapOrder,
    slippageBps,
  ]);

  const quoteCurrent =
    !frozen &&
    (!walletTray || (foreground && Date.now() - quoteAtRef.current < QUOTE_STALE_MS)) &&
    routeReady(quote, Date.now()) &&
    quoteOwner.current === quoteContext &&
    quote.inputMint === inputToken.address &&
    quote.outputMint === outputToken.address &&
    quote.inAmountAtomic === amountAtomic &&
    (slippageBps === undefined || quote.slippageBps === slippageBps);
  const inputBalanceAtomic = balances[inputToken.address];
  const balanceError = !frozen && wallet.connected && balancesResolved && amountAtomic
    ? spendError(inputToken, inputBalanceAtomic, amountAtomic)
    : null;
  const quoteRevision = quoteSequence.current;
  eligibleQuote.current = walletTray && active && phase === 'compose' && walletAvailable &&
    !walletSheet.isOpen && pendingReady && !pendingError && balancesResolved && !balancesError &&
    quoteCurrent && !quoteRefreshing && !quoteError && !customSlippageState.error &&
    !!amountAtomic && !balanceError &&
    (!isExtremeSlippage || extremeConfirmation.trim().toUpperCase() === 'CONFIRM')
    ? quote : null;

  const [, tickExpiry] = useState(0);
  useEffect(() => {
    if (!walletTray || !quote || (!quoteCurrent && !reviewing)) return;
    const deadline = Math.min(
      quoteAtRef.current + QUOTE_STALE_MS,
      quote.expiresAt ? Date.parse(quote.expiresAt) : Infinity,
    );
    const timer = setTimeout(() => {
      if (reviewRef.current?.display === quote) discardReview();
      else tickExpiry((n) => n + 1);
    }, Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [walletTray, quoteCurrent, quote, reviewing, discardReview]);
  // An idle screen with a valid amount keeps its price fresh.
  useEffect(() => {
    if (!active || phase !== 'compose' || !quoteCurrent || reviewing) return;
    const timer = setInterval(() => {
      immediateQuoteRef.current = true;
      setQuoteRefreshKey((value) => value + 1);
    }, QUOTE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [active, phase, quoteCurrent, quote?.requestId, reviewing]);

  // Losing focus during an unsigned prepare must also stop its late responses.
  // A wallet signature already in progress may itself launch another app.
  const interruptReview = useCallback(() => {
    eligibleQuote.current = null;
    discardReview();
    if (phaseRef.current === 'preparing') clearPrepared('compose', true, true);
  }, [clearPrepared, discardReview]);
  useEffect(() => {
    if (!frozen) return;
    quoteSequence.current += 1;
    interruptReview();
    setQuote(null);
    setQuoteError(null);
    setQuoteRefreshing(false);
  }, [frozen, interruptReview]);
  useEffect(() => {
    if (walletTray && !walletAvailable) interruptReview();
  }, [walletTray, walletAvailable, interruptReview]);
  useEffect(() => {
    if (!walletTray) return;
    const blur = () => {
      liveSizing.current = null;
      focusEpoch.current += 1;
      quoteSequence.current += 1;
      setQuoteRefreshKey((n) => n + 1);
      setForeground(false);
      interruptReview();
    };
    const focus = () => setForeground(true);
    const change = AppState.addEventListener('change', (state) => state === 'active' ? focus() : blur());
    const lost = Platform.OS === 'android' ? AppState.addEventListener('blur', blur) : null;
    const gained = Platform.OS === 'android' ? AppState.addEventListener('focus', focus) : null;
    return () => {
      change.remove();
      lost?.remove();
      gained?.remove();
    };
  }, [walletTray, interruptReview]);

  // One check per opening. A timer or foreground event joins the running check.
  // A new opening gets its own owner even when the address hasn't changed.
  useLayoutEffect(() => () => {
    recoveryRef.current = {};
  }, [active, mode, requestedMint, swapPendingStore, wallet.address, wallet.sessionKey]);

  const checkPending = useCallback(async (owner: PendingRecovery) => {
    const address = wallet.address;
    const sessionKey = wallet.sessionKey;
    setWaitingForEdit(false);
    setPendingError(null);
    if (!active || !address) {
      setPendingReady(true);
      return;
    }
    eligibleQuote.current = null;
    setPendingReady(false);
    const isCurrent = () =>
      owner === recoveryRef.current &&
      activeRef.current &&
      walletAddressRef.current === address &&
      walletSessionRef.current === sessionKey &&
      mountedRef.current;
    try {
      const pending = await remainingPending(swapPendingStore, address);
      if (!isCurrent()) return;
      if (pending.length) {
        discardReview();
        // Keep the last result visible until editing, without rearming the hold.
        if (walletTray && (phaseRef.current === 'confirmed' || phaseRef.current === 'failed')) {
          setWaitingForEdit(true);
          return;
        }
        if (walletTray) setPhase('unknown');
      }
      const currentBlockHeight = pending.length ? await rpc.getBlockHeight('confirmed').catch(() => null) : null;
      if (!isCurrent()) return;
      for (const item of pending) {
        if (!isCurrent()) return;
        const expired =
          currentBlockHeight !== null && isPendingSwapExpired(item, currentBlockHeight);
        if (!item.signature) {
          if (expired) {
            await swapPendingStore.remove(item.requestId);
            continue;
          }
          setUnknownRequestId(item.requestId);
          setResultMessage(
            'A previous swap may have been submitted. Do not submit it again while its status is unknown.',
          );
          setPendingReady(false);
          setPhase('unknown');
          return;
        }
        try {
          const status = (
            await rpc.getSignatureStatuses([item.signature], { searchTransactionHistory: true })
          ).value[0];
          if (!isCurrent()) return;
          if (status?.err) {
            owner.delivery = { requestId: item.requestId, phase: 'failed' };
            setTerminalSignature(item.signature);
            setFailure(describeSwapError(new SwapExecutionError('The previous swap failed on Solana.', null), 'send'));
            setResultMessage(
              'The previous swap failed on Solana. Review a fresh quote before trying again.',
            );
            setPhase('failed');
            return;
          }
          if (
            status?.confirmationStatus === 'confirmed' ||
            status?.confirmationStatus === 'finalized'
          ) {
            let received: string | null = null;
            if (
              walletTray &&
              item.inputMint === draftRef.current.inputMint &&
              item.outputMint === draftRef.current.outputMint
            ) {
              const tx = await rpc
                .getTransaction(item.signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' })
                .catch(() => null);
              if (!isCurrent()) return;
              const settled = tx
                ? settledSwapBalancesFromTransaction(tx as unknown as SwapConfirmedTransactionLike, item)
                : null;
              received = settled?.receivedAtomic ?? null;
            }
            spotClient.clearCache();
            const refreshed = await loadBalances(true)
              .then((next) => next !== null)
              .catch(() => false);
            if (!isCurrent()) return;
            if (walletTray) {
              const matching = item.inputMint === draftRef.current.inputMint &&
                item.outputMint === draftRef.current.outputMint;
              // A matching pair can show the receipt, but only the exact spend
              // belongs to this draft. An edit may have exposed an older row.
              reversal.current = null;
              setQuote(null);
              setQuoteError(null);
              setQuoteRefreshing(false);
              setActiveOrder((order) => matching && order?.requestId === item.requestId ? order : null);
              if (matching && draftRef.current.amountAtomic === item.inAmountAtomic) {
                setUsd(undefined);
                setAmount('');
              }
              setSentAtomic(matching ? item.inAmountAtomic : null);
              setReceivedAtomic(matching ? received : null);
            }
            owner.delivery = { requestId: item.requestId, phase: 'confirmed' };
            setTerminalSignature(item.signature);
            setResultMessage(
              refreshed
                ? 'The previous swap is confirmed. Balances have been refreshed.'
                : 'The previous swap is confirmed. Refresh Wallet to update balances.',
            );
            setPhase('confirmed');
            return;
          }
          if (shouldDiscardExpiredPendingSwap(item, currentBlockHeight, status !== null)) {
            await swapPendingStore.remove(item.requestId);
            continue;
          }
          setPendingReady(false);
          setUnknownRequestId(item.requestId);
          setTerminalSignature(item.signature);
          setResultMessage('A previous swap is still being reconciled. Do not submit it again.');
          setPhase('unknown');
          return;
        } catch {
          if (!isCurrent()) return;
          setPendingReady(false);
          setUnknownRequestId(item.requestId);
          setTerminalSignature(item.signature);
          setResultMessage('A previous swap still needs a status check. Do not submit it again.');
          setPhase('unknown');
          return;
        }
      }
      if (isCurrent()) {
        setPendingReady(true);
        if (phaseRef.current === 'unknown' || (walletTray && pending.length)) setPhase('compose');
      }
    } catch (error) {
      if (isCurrent()) {
        setPendingReady(false);
        setPendingError(errorMessage(error));
      }
    }
  }, [
    active,
    loadBalances,
    rpc,
    spotClient,
    swapPendingStore,
    discardReview,
    walletTray,
    wallet.address,
    wallet.sessionKey,
  ]);
  const reconcilePending = useCallback(async () => {
    if (!mountedRef.current || active !== activeRef.current ||
      wallet.address !== walletAddressRef.current || wallet.sessionKey !== walletSessionRef.current) return;
    const owner = recoveryRef.current;
    if (owner.check) return owner.check;
    if (active && wallet.address && tradeBusyRef.current && phaseRef.current !== 'unknown') return;
    const check = checkPending(owner);
    owner.check = check;
    try {
      await check;
    } finally {
      if (owner.check === check && !owner.delivery) owner.check = undefined;
    }
  }, [active, checkPending, wallet.address, wallet.sessionKey]);

  // Keep the durable record until this opening commits the terminal state.
  // Leaving before that commit lets the original wallet recover on return.
  useLayoutEffect(() => {
    const owner = recoveryRef.current;
    const delivery = owner.delivery;
    if (!delivery || phase !== delivery.phase || !active || !wallet.address) return;
    owner.delivery = undefined;
    owner.check = undefined;
    const cleanup = delivered.get(swapPendingStore) ?? new Map<string, string>();
    cleanup.set(wallet.address, delivery.requestId);
    delivered.set(swapPendingStore, cleanup);
    void reconcilePending();
    if (phase === 'confirmed') refreshWalletData();
  });
  useEffect(() => {
    if (waitingForEdit && active && phase !== 'confirmed' && phase !== 'failed') void reconcilePending();
  }, [waitingForEdit, active, phase, reconcilePending]);

  useEffect(() => {
    void reconcilePending().catch((error) => {
      if (activeRef.current) {
        setPendingReady(false);
        setPendingError(errorMessage(error));
      }
    });
  }, [reconcilePending]);
  useEffect(() => {
    if (!active) return;
    const listener = (next: AppStateStatus) => {
      if (next === 'active')
        void reconcilePending().catch((error) => {
          if (activeRef.current) {
            setPendingReady(false);
            setPendingError(errorMessage(error));
          }
        });
    };
    const subscription = AppState.addEventListener('change', listener);
    return () => subscription.remove();
  }, [active, reconcilePending]);

  useEffect(() => {
    const context = `${mode}:${requestedMint ?? ''}:${formWalletKey}`;
    if (context === previousContextRef.current) return;
    previousContextRef.current = context;
    const modeChanged = previousModeRef.current !== mode;
    previousModeRef.current = mode;
    const requestedMintChanged = previousRequestedMintRef.current !== requestedMint;
    previousRequestedMintRef.current = requestedMint;
    sessionRef.current = endSwapSession(sessionRef.current);
    setSlippageModeState('auto');
    setCustomSlippageState('0.5');
    setExtremeConfirmationState('');
    setPendingReady(false);
    setPendingError(null);
    if (modeChanged || requestedMintChanged || walletTray) setAmount('');
    if (walletTray) {
      reversal.current = null;
      setQuote(null);
      setQuoteError(null);
      setPhase('compose');
      setUsd(undefined);
      setTokenResults([]);
      setTokenResultsFor(null);
      tokenResultsForRef.current = null;
      setInputToken(solPrefill ? SOL : USDC);
      setOutputToken(solPrefill ? USDC : SOL);
    }
    quoteSequence.current += 1;
    clearPrepared('compose', true, false);
    if (active) {
      setQuoteRefreshKey(key => key + 1);
      void reconcilePending().catch((error) => {
        if (activeRef.current) {
          setPendingReady(false);
          setPendingError(errorMessage(error));
        }
      });
    }
  }, [
    active,
    clearPrepared,
    formWalletKey,
    walletTray,
    mode,
    reconcilePending,
    requestedMint,
    wallet.address,
    wallet.sessionKey,
  ]);
  useEffect(() => {
    if (active) return;
    sessionRef.current = endSwapSession(sessionRef.current);
    // Leaving stops here: the slippage choice survives (memory seeds it back),
    // only the extreme confirmation and the prepared order do not. A custom
    // value that was not valid when the user left is not kept either.
    setExtremeConfirmationState('');
    if (slippageMode === 'custom' && customSlippageState.error) {
      setSlippageModeState('auto');
      setCustomSlippageState('0.5');
    }
    quoteSequence.current += 1;
    if (walletTray) {
      setQuote(null);
      setQuoteError(null);
      quoteOwner.current = undefined;
      if (phase === 'picker') setPhase('compose');
    }
    clearPrepared('compose', true, true);
  }, [active, clearPrepared, customSlippageState.error, slippageMode, phase, walletTray]);

  useEffect(() => {
    if (walletTray && requestedMint && formMemory) {
      formMemory.current = null;
      return;
    }
    if (!remembersForm || !formMemory) return;
    formMemory.current = {
      walletKey: formWalletKey,
      ...(usd && { usd }),
      inputToken,
      outputToken,
      amount,
      slippageMode,
      customSlippage,
    };
  }, [
    remembersForm,
    usd,
    walletTray,
    requestedMint,
    formMemory,
    formWalletKey,
    inputToken,
    outputToken,
    amount,
    slippageMode,
    customSlippage,
  ]);

  // The only place a transaction is built (spec 3.7). Preparing: an order for
  // this wallet, a check of the transaction, a simulation. Then the wallet signs
  // and the signed transaction is sent. The cards lock for the whole run.
  const draftRevision = preparationSequenceRef.current;
  const swap = useCallback(async () => {
    if (!active || !mountedRef.current) return;
    if (walletTray && ((usd && !fresh()) || !quote || quote !== eligibleQuote.current || quoteRevision !== quoteSequence.current ||
      draftRevision !== preparationSequenceRef.current || wallet.address !== walletAddressRef.current ||
      wallet.sessionKey !== walletSessionRef.current)) return;
    if (!wallet.connected || !wallet.address) {
      walletSheet.open('solana');
      return;
    }
    if (!snapshot || snapshotRef.current !== snapshot || scopeRef.current !== balanceScope) return;
    if (!pendingReady || pendingError || phaseRef.current !== 'compose' || tradeBusyRef.current) return;
    if (preparingReviewRef.current || tradeInteractionBusy()) return;
    if (
      customSlippageState.error ||
      (isExtremeSlippage && extremeConfirmation.trim().toUpperCase() !== 'CONFIRM')
    )
      return;
    let amountAtomicNow: string;
    try {
      amountAtomicNow = parseUiAmountToAtomic(amount, inputToken.decimals);
    } catch {
      return;
    }
    const approved = quoteRef.current;
    const approvedAt = quoteAtRef.current;
    if (!quoteCurrent || !routeReady(approved, Date.now()) || Date.now() - approvedAt >= QUOTE_STALE_MS) {
      discardReview();
      setQuote(null);
      immediateQuoteRef.current = true;
      setQuoteRefreshKey(v => v + 1);
      return;
    }
    // A hold consumes this exact proposal before any asynchronous work. A rejected
    // wallet prompt, failed balance check or cancelled run cannot reuse it.
    const candidate = reviewRef.current?.display === approved ? reviewRef.current.prepared : null;
    const onScreen = walletTray ? snapshotOrder(approved) : approved;
    reviewRef.current = null;
    eligibleQuote.current = null;
    if (walletTray) quoteSequence.current += 1;
    const signTransaction = wallet.signTransaction as
      | ((transaction: VersionedTransaction) => Promise<VersionedTransaction>)
      | null;
    if (!signTransaction) {
      setFailure(plainSwapError('other'));
      phaseRef.current = 'failed';
      setPhase('failed');
      return;
    }
    preparingReviewRef.current = true;
    const sequence = ++preparationSequenceRef.current;
    settledClaimRef.current = false;
    // A superseded run's watch has no verdict to give this one.
    signatureWatchRef.current?.stop();
    signatureWatchRef.current = null;
    const executionWalletAddress = wallet.address;
    const executionWalletSession = wallet.sessionKey;
    const isCurrent = () =>
      sequence === preparationSequenceRef.current &&
      activeRef.current &&
      mountedRef.current &&
      phaseRef.current !== 'unknown' &&
      (!walletTray || phaseRef.current !== 'preparing' || canPrepare.current) &&
      walletAddressRef.current === executionWalletAddress &&
      walletSessionRef.current === executionWalletSession;
    const movePhase = (next: SwapExecutionPhase) => {
      phaseRef.current = next;
      tradeBusyRef.current =
        next === 'preparing' ||
        next === 'awaiting_signature' ||
        next === 'executing' ||
        next === 'unknown';
      setPhase(next);
    };
    // The chain decides beside the server call: the watch and the run the
    // settle helpers serve outlive this async run into the unknown recovery,
    // so their guards accept everything but a replaced run or wallet.
    const isRecoverable = () =>
      sequence === preparationSequenceRef.current &&
      activeRef.current &&
      mountedRef.current &&
      walletAddressRef.current === executionWalletAddress &&
      walletSessionRef.current === executionWalletSession;
    let step: 'quote' | 'build' | 'sign' | 'send' = 'build';
    let order: Extract<SwapOrderResponse, { kind: 'signable' }> | null = null;
    let intentId: string | null = null;
    let executionStarted = false;
    let submittedPending: PendingSwapExecution | null = null;
    let receivedBalanceBefore: string | null = null;
    let executionSignature: string | null = null;
    let executionOrder: Extract<SwapOrderResponse, { kind: 'signable' }> | null = null;
    let executionResponse: SwapExecuteResponse | null = null;
    let signatureWatch: SwapSignatureWatch | null = null;
    const fallbackReceivedAtomic = () =>
      executionResponse?.outputAmountResultAtomic ?? executionResponse?.totalOutputAmountAtomic ?? null;
    /** The wallet's before-and-after balances the confirmed transaction shows. */
    const settledFromTransaction = async (): Promise<SwapSettledBalances | null> => {
      const confirmedOrder = executionOrder;
      if (!confirmedOrder || !executionSignature) return null;
      const read = async () => {
        // The RPC response structurally matches the parse's slice; the versioned
        // message types are a wider union than the read needs.
        const confirmed = (await rpc.getTransaction(executionSignature!, {
          maxSupportedTransactionVersion: 0,
          commitment: 'confirmed',
        })) as unknown as SwapConfirmedTransactionLike | null;
        return confirmed
          ? settledSwapBalancesFromTransaction(confirmed, {
              inputMint: confirmedOrder.inputMint,
              outputMint: confirmedOrder.outputMint,
              walletAddress: executionWalletAddress,
            })
          : null;
      };
      try {
        // The ledger can lag its own confirmation by a beat: one more read back to
        // back; anything still missing leaves the receipt to the server's amount.
        return (await read()) ?? (await read());
      } catch {
        // A read that fails leaves the receipt to the server's amount.
        return null;
      }
    };
    /** Confirms on screen: chain balances first, then the existing side effects. */
    const settleSwapConfirmed = async (
      guard: () => boolean,
      balancesCopy: string,
    ): Promise<void> => {
      if (!guard() || settledClaimRef.current || phaseRef.current === 'confirmed') return;
      settledClaimRef.current = true;
      signatureWatch?.stop();
      const confirmedOrder = executionOrder;
      if (!confirmedOrder) return;
      const settled = await settledFromTransaction();
      await swapPendingStore.remove(confirmedOrder.requestId).catch(() => null);
      if (!guard()) return;
      spotClient.clearCache();
      if (settled) setRead((current) =>
        current?.scope === balanceScope ? { ...current, balances: { ...current.balances, ...settled.balances } } : current,
      );
      startBalanceWait(confirmedOrder.outputMint, receivedBalanceBefore, settled?.balances ?? null);
      const refreshed = await loadBalances(true)
        .then((next) => next !== null)
        .catch(() => false);
      if (!guard()) return;
      refreshWalletData();
      setResultMessage(refreshed ? balancesCopy : 'Swap confirmed. Refresh Wallet to update balances.');
      setSentAtomic(
        executionResponse?.inputAmountResultAtomic ??
          executionResponse?.totalInputAmountAtomic ??
          confirmedOrder.inAmountAtomic,
      );
      setReceivedAtomic(settled ? settled.receivedAtomic : fallbackReceivedAtomic());
      await Promise.resolve(notifySuccess()).catch(() => null);
      if (!guard()) return;
      setPendingReady(true);
      if (walletTray) {
        reversal.current = null;
        setUsd(undefined);
        setAmount('');
      }
      movePhase('confirmed');
    };
    /** Fails on screen from the chain's own verdict, with its existing copy. */
    const failFromChain = async (
      guard: () => boolean,
      executionError: SwapExecutionError,
    ): Promise<void> => {
      const confirmedOrder = executionOrder;
      if (!confirmedOrder || !guard() || settledClaimRef.current) return;
      settledClaimRef.current = true;
      signatureWatch?.stop();
      await swapPendingStore.remove(confirmedOrder.requestId).catch(() => null);
      if (!guard()) return;
      warnSwapError('execute', executionError);
      setPendingReady(true);
      setFailure(describeSwapError(executionError, 'send'));
      setActiveOrder(null);
      movePhase('failed');
    };
    const applyChainVerdict = async (
      verdict: SwapSignatureOutcome,
      guard: () => boolean,
    ): Promise<void> => {
      if (verdict.kind === 'confirmed') {
        await settleSwapConfirmed(guard, 'The transaction was confirmed and balances have been refreshed.');
        return;
      }
      if (verdict.kind === 'failed') {
        await failFromChain(guard, new SwapExecutionError(verdict.reason ?? 'The transaction failed on Solana.', null));
        return;
      }
      if (verdict.kind === 'expired') {
        await failFromChain(guard, new SwapExecutionError('The swap order expired on Solana before it could land; nothing was spent.', null));
      }
    };
    setFailure(null);
    setTerminalSignature(null);
    setUnknownRequestId(null);
    setResultMessage(null);
    setReceivedAtomic(null);
    setActiveOrder(null);
    // A new swap is its own catch-up: the previous one stops when this one starts.
    stopBalanceWait();
    movePhase('preparing');
    try {
      const latestBalances = await loadBalances(true);
      if (!isCurrent()) return;
      const latestBalance = latestBalances?.[inputToken.address];
      // What the receive token showed before the swap: the bar a confirmed swap waits
      // for the balance feed to rise above.
      receivedBalanceBefore = latestBalances?.[outputToken.address] ?? null;
      if (spendError(inputToken, latestBalance, amountAtomicNow)) {
        // The slider already says why (not enough, keep SOL for fees); nothing to build.
        movePhase('compose');
        return;
      }
      if (walletTray) {
        // A different surface may have submitted while the proposal was on screen.
        const pending = await swapPendingStore.list(executionWalletAddress).catch(() => null);
        if (!isCurrent()) return;
        if (!pending || pending.length) {
          movePhase('compose');
          await reconcilePending();
          return;
        }
      }
      const quoteRequest = {
        inputMint: inputToken.address,
        outputMint: outputToken.address,
        amountAtomic: amountAtomicNow,
        ...(slippageBps === undefined ? {} : { slippageBps }),
      };
      const expired = () => (!!usd && !fresh()) || !routeReady(onScreen, Date.now()) || Date.now() - approvedAt >= QUOTE_STALE_MS;
      if (expired()) {
        throw new SwapOrderExpiredError('Review a fresh route.');
      }
      const reviewCosts = (next: SwapOrderResponse) => {
        if (!walletTray) return false;
        if (expired()) throw new SwapOrderExpiredError();
        const notice = walletFeeNotice(onScreen.fees, next.fees, next.kind === 'signable', !!candidate);
        if (!notice) return false;
        const display: SwapOrderResponse = {
          ...next, kind: 'quote', taker: null, transaction: null, lastValidBlockHeight: null,
          fees: { ...next.fees }, route: next.route.map((step) => ({ ...step })),
        };
        reviewRef.current = { display, notice, prepared: next.kind === 'signable' ? next : null };
        quoteAtRef.current = Date.now();
        quoteSequence.current += 1;
        quoteRef.current = display;
        setQuote(display);
        setActiveOrder(null);
        sessionRef.current = invalidatePreparedSession(sessionRef.current);
        preparedWalletRef.current = null;
        movePhase('compose');
        return true;
      };
      let prepareRetried = false;
      const prepareOrder = async (): Promise<Signable | null> => {
        let seen = onScreen;
        if (prepareRetried) {
          step = 'quote';
          const fresh = await requestSwapOrder(quoteRequest);
          if (!isCurrent()) return null;
          // On Auto a provider tolerance below 0.5% is raised: the same ask is repeated at
          // the floor, so the minimum received, the order and the simulation all use it.
          const floorBps = slippageBps === undefined ? autoSlippageFloorBps(fresh.slippageBps) : null;
          const replacement = floorBps === null ? fresh : await requestSwapOrder({ ...quoteRequest, slippageBps: floorBps });
          if (!isCurrent()) return null;
          if (walletTray && replacement.kind !== 'quote') throw new Error('Expected a quote.');
          const settled = walletTray ? snapshotOrder(replacement) : replacement;
          autoFloorQuoteRef.current = floorBps !== null;
          quoteAtRef.current = Date.now();
          quoteRef.current = settled;
          setQuote(settled);
          if (!routeReady(settled, Date.now()) || termsChanged(onScreen, settled))
            throw new SwapPriceChangedError();
          if (reviewCosts(settled)) return null;
          seen = settled;
          step = 'build';
        }
        // The order asks for the tolerance the quote on screen used: on that quote's
        // floor, the built order and its simulation use 0.5% too.
        if (usd && !fresh()) throw new SwapOrderExpiredError();
        const builtWithFloor =
          slippageBps === undefined && autoFloorQuoteRef.current ? { slippageBps: AUTO_SLIPPAGE_FLOOR_BPS } : {};
        const result = candidate && !prepareRetried ? candidate :
          await requestSwapOrder({ ...quoteRequest, ...builtWithFloor, taker: executionWalletAddress });
        if (!isCurrent()) return null;
        if (result.kind !== 'signable')
          throw new Error('The server did not return a signable transaction.');
        const built = walletTray ? snapshotOrder(result) : result;
        if (
          built.inputMint !== quoteRequest.inputMint ||
          built.outputMint !== quoteRequest.outputMint ||
          built.inAmountAtomic !== amountAtomicNow ||
          built.taker !== executionWalletAddress
        )
          throw new Error('The order does not match the swap on screen.');
        // The price the user saw is the price they agreed to: worse than its minimum means ask again.
        if (!routeReady(built, Date.now()) || termsChanged(seen, built)) {
          if (!walletTray) {
            quoteAtRef.current = Date.now();
            quoteRef.current = built;
            setQuote(built);
          }
          throw new SwapPriceChangedError();
        }
        if (reviewCosts(built)) return null;
        const id = `${executionWalletAddress}:${built.requestId}`;
        if (activeIntents.has(id)) return null;
        activeIntents.add(id);
        intentId = id;
        setActiveOrder(built);
        sessionRef.current = { ...sessionRef.current, preparedRequestId: built.requestId };
        preparedWalletRef.current = {
          address: executionWalletAddress,
          sessionKey: executionWalletSession,
        };
        const validated = await requestValidateTransaction({
          transactionBase64: built.transaction,
          walletAddress: executionWalletAddress,
        });
        if (!isCurrent()) return null;
        if (walletTray && (expired() || !routeReady(built, Date.now()))) throw new SwapOrderExpiredError();
        await requestSimulateTransaction({
          transaction: validated.transaction,
          connection: rpc,
          walletAddress: executionWalletAddress,
          inputMint: built.inputMint,
          outputMint: built.outputMint,
          inputAmountAtomic: built.inAmountAtomic,
          maximumInputAmountAtomic: maximumReviewedInput(built),
          maximumNetworkCostLamports: maximumReviewedNetworkCost(built),
          minimumOutAmountAtomic: built.minimumOutAmountAtomic,
        });
        if (!isCurrent()) return null;
        const currentBlockHeight = await rpc.getBlockHeight('confirmed');
        if (!isCurrent()) return null;
        if (BigInt(currentBlockHeight) + 10n >= BigInt(built.lastValidBlockHeight))
          throw new SwapOrderExpiredError('The order is too close to expiry to sign.');
        return built;
      };
      let prepared: Extract<SwapOrderResponse, { kind: 'signable' }> | null;
      try {
        prepared = await prepareOrder();
      } catch (error) {
        if (!isCurrent() || (walletTray && expired()) || !shouldRetrySwapBlock(error, prepareRetried)) throw error;
        // One silent answer to a blocked prepare, before anything is signed: the quote
        // is fetched again and the order rebuilt once. The next block stops as today.
        prepareRetried = true;
        if (intentId) {
          activeIntents.delete(intentId);
          intentId = null;
        }
        prepared = await prepareOrder();
      }
      if (prepared === null || !isCurrent()) return;
      const built = prepared;
      // The reviewed order is the execution's record of both sides.
      order = built;
      requireEntry('swap');
      executionOrder = built;
      step = 'sign';
      movePhase('awaiting_signature');
      const unsigned = VersionedTransaction.deserialize(Buffer.from(built.transaction, 'base64'));
      if ((walletTray && expired()) || !routeReady(built, Date.now()))
        throw new SwapOrderExpiredError('Refresh the expired route.');
      const walletSigned = await signTransaction(unsigned);
      if (!isCurrent()) return;
      if (!routeReady(built, Date.now())) throw new SwapOrderExpiredError('Refresh the expired route.');
      step = 'send';
      const signed = await requestFinalizeTransaction({
        reviewedTransactionBase64: built.transaction,
        signedTransaction: walletSigned,
        walletAddress: executionWalletAddress,
        connection: rpc,
      });
      if (!isCurrent()) return;
      const localSignature = bs58.encode(signed.signatures[0]);
      const signedBase64 = Buffer.from(signed.serialize()).toString('base64');
      const now = new Date().toISOString();
      submittedPending = {
        version: 1,
        requestId: built.requestId,
        walletAddress: executionWalletAddress,
        inputMint: built.inputMint,
        outputMint: built.outputMint,
        inAmountAtomic: built.inAmountAtomic,
        minimumOutAmountAtomic: built.minimumOutAmountAtomic,
        signature: localSignature,
        lastValidBlockHeight: built.lastValidBlockHeight,
        outcome: 'submitted',
        createdAt: now,
        updatedAt: now,
      };
      await swapPendingStore.save(submittedPending);
      if (!isCurrent()) {
        if (!executionStarted) await swapPendingStore.remove(built.requestId).catch(() => null);
        return;
      }
      setTerminalSignature(localSignature);
      executionSignature = localSignature;
      movePhase('executing');
      executionStarted = true;
      // The chain watches its own signature beside the server call; the first
      // definite answer between the two decides.
      const chainWatch = createSwapSignatureWatch({
        connection: rpc,
        signature: localSignature,
        lastValidBlockHeight: built.lastValidBlockHeight,
      });
      signatureWatch = chainWatch;
      signatureWatchRef.current = chainWatch;
      void chainWatch.outcome().then(async (verdict) => {
        if (verdict.kind === 'unsettled') return;
        await applyChainVerdict(verdict, isRecoverable);
      });
      const result = await requestExecuteSwap({
        signedTransaction: signedBase64,
        requestId: built.requestId,
        lastValidBlockHeight: built.lastValidBlockHeight,
      });
      executionResponse = result;
      if (!isCurrent()) {
        if (!settledClaimRef.current)
          await swapPendingStore
            .save({ ...submittedPending, outcome: 'unknown', updatedAt: new Date().toISOString() })
            .catch(() => null);
        return;
      }
      // The chain already decided while the answer was under way.
      if (settledClaimRef.current) return;
      setTerminalSignature(result.signature ?? localSignature);
      setResultMessage(result.message);
      const chainFirst = signatureWatch?.peek() ?? null;
      if (chainFirst && chainFirst.kind !== 'unsettled') {
        await applyChainVerdict(chainFirst, isCurrent);
        return;
      }
      if (result.outcome === 'confirmed') {
        await settleSwapConfirmed(isCurrent, 'Balances have been refreshed.');
        return;
      }
      if (result.outcome === 'failed') {
        // The server's failure stands; the chain has reported nothing to countermand it.
        settledClaimRef.current = true;
        signatureWatch?.stop();
        await swapPendingStore.remove(built.requestId);
        if (!isCurrent()) return;
        const executionError = new SwapExecutionError(
          result.message ?? 'The transaction failed on Solana.',
          result.code,
        );
        warnSwapError('execute', executionError);
        setPendingReady(true);
        setFailure(describeSwapError(executionError, 'send'));
        setActiveOrder(null);
        movePhase('failed');
        return;
      }
      await swapPendingStore.save({
        ...submittedPending,
        signature: result.signature ?? localSignature,
        outcome: 'unknown',
        updatedAt: new Date().toISOString(),
      });
      if (!isCurrent() || settledClaimRef.current) return;
      const reconciled = await reconcileSubmittedSignature(rpc, result.signature ?? localSignature);
      if (!isCurrent() || settledClaimRef.current) return;
      if (reconciled === 'confirmed') {
        await settleSwapConfirmed(isCurrent, 'The transaction was confirmed and balances have been refreshed.');
      } else if (reconciled === 'failed') {
        await failFromChain(isCurrent, new SwapExecutionError('The transaction failed on Solana.', null));
      } else {
        setPendingReady(false);
        setUnknownRequestId(built.requestId);
        movePhase('unknown');
      }
    } catch (error) {
      if (!isCurrent()) {
        if (executionStarted && submittedPending && !settledClaimRef.current) {
          await swapPendingStore
            .save({ ...submittedPending, outcome: 'unknown', updatedAt: new Date().toISOString() })
            .catch(() => null);
        }
        return;
      }
      if (executionStarted && submittedPending && order) {
        if (settledClaimRef.current) return;
        const chainFirstCatch = signatureWatch?.peek() ?? null;
        if (chainFirstCatch && chainFirstCatch.kind !== 'unsettled') {
          await applyChainVerdict(chainFirstCatch, isRecoverable);
          return;
        }
        // The request went out and the answer was lost: it may have landed. The
        // watch keeps checking the chain for the first definite answer.
        warnSwapError('send', error);
        await swapPendingStore
          .save({ ...submittedPending, outcome: 'unknown', updatedAt: new Date().toISOString() })
          .catch(() => null);
        setPendingReady(false);
        setFailure(null);
        setUnknownRequestId(order.requestId);
        setResultMessage(
          'The submission response was interrupted. This swap may have landed; do not submit it again.',
        );
        movePhase('unknown');
      } else {
        warnSwapError(step, error);
        const plain = describeSwapError(error, step);
        setPendingReady(true);
        setActiveOrder(null);
        if (walletTray && plain.kind === 'rejected') {
          setQuote(null);
          setFailure({ ...plain, reason: 'Wallet approval rejected', action: 'Refresh quote' });
          movePhase('failed');
        } else if (plain.kind === 'rejected') {
          // Closing or rejecting the wallet popup is not an error: back to ready.
          setFailure(null);
          movePhase('compose');
        } else {
          setFailure(plain);
          movePhase('failed');
        }
      }
    } finally {
      if (intentId) activeIntents.delete(intentId);
      if (sequence === preparationSequenceRef.current) preparingReviewRef.current = false;
      if (
        sequence === preparationSequenceRef.current &&
        mountedRef.current &&
        (phaseRef.current as SwapExecutionPhase) === 'preparing'
      )
        movePhase('compose');
    }
  }, [
    active,
    amount,
    balanceScope,
    snapshot,
    customSlippageState.error,
    extremeConfirmation,
    inputToken,
    isExtremeSlippage,
    reconcilePending,
    loadBalances,
    notifySuccess,
    outputToken.address,
    pendingError,
    pendingReady,
    refreshWalletData,
    requestExecuteSwap,
    requestFinalizeTransaction,
    requestSimulateTransaction,
    requestSwapOrder,
    requestValidateTransaction,
    startBalanceWait,
    stopBalanceWait,
    rpc,
    slippageBps,
    spotClient,
    swapPendingStore,
    tradeInteractionBusy,
    wallet.address,
    wallet.connected,
    wallet.sessionKey,
    wallet.signTransaction,
    draftRevision,
    usd,
    fresh,
    quoteRevision,
    discardReview,
    quote,
    quoteCurrent,
    walletTray,
    walletSheet,
  ]);

  const invalidatePreparedTrade = useCallback(() => clearPrepared('compose'), [clearPrepared]);
  const setManualAmount = useCallback(
    (value: string) => {
      if (invalidatePreparedTrade()) {
        // An edit ends the confirmed swap's balance catch-up.
        stopBalanceWait();
        reversal.current = null;
        setUsd(undefined);
        if (walletTray && value !== draftRef.current.amount) {
          setQuote(null);
          setQuoteError(null);
        }
        setAmount(value);
      }
    },
    [invalidatePreparedTrade, stopBalanceWait, walletTray],
  );
  // Done stays on screen for DONE_RESET_MS, then the form starts fresh. Any edit
  // before that starts fresh at once (the edit paths above). Balances are read
  // again here because the balance feed often lags the confirmation by seconds.
  useEffect(() => {
    if (phase !== 'confirmed' || !active || walletTray) return;
    const timer = setTimeout(() => {
      if (phaseRef.current !== 'confirmed') return;
      if (invalidatePreparedTrade()) setAmount('');
      spotClient.clearCache();
      void loadBalances(true).catch(() => null);
      refreshWalletData();
    }, DONE_RESET_MS);
    return () => clearTimeout(timer);
  }, [active, invalidatePreparedTrade, loadBalances, phase, refreshWalletData, spotClient, walletTray]);
  // After a confirmed swap the balance feed often lags the confirmation by seconds:
  // read again every SWAP_BALANCE_POLL_MS until the receive token's rise is seen or
  // SWAP_BALANCE_POLL_LIMIT_MS passes; past the limit the receive line says the balance
  // is still updating and the user can pull to refresh. A read that shows the change
  // stops the wait (the effect above it); the limit flag flips on the tick at the limit
  // while that final read is still in flight, and the read itself can still end the wait.
  // An edit or a new swap ends it at once instead.
  useEffect(() => {
    if (!balanceWait || balanceWait.still) return;
    const wait = balanceWait;
    const timer = setInterval(() => {
      // A cleared or replaced wait has no poll: its interval is on the way out.
      if (balanceWaitRef.current !== wait) return;
      void loadBalances(true).catch(() => null);
      if (Date.now() - wait.startedAt >= SWAP_BALANCE_POLL_LIMIT_MS)
        setBalanceWaitCurrent({ ...wait, still: true });
    }, SWAP_BALANCE_POLL_MS);
    return () => clearInterval(timer);
  }, [balanceWait, loadBalances, setBalanceWaitCurrent]);
  const openPicker = useCallback(
    (side: SwapSide) => {
      if (
        (mode === 'sell' && side === 'input') ||
        (mode === 'buy' && side === 'output') ||
        !invalidatePreparedTrade()
      )
        return;
      setPickerSide(side);
      // The rows from the last open stay until new ones arrive: the list never blanks.
      setTokenQueryState('');
      setTokenError(false);
      setPhase('picker');
    },
    [invalidatePreparedTrade, mode],
  );
  const cancelPicker = useCallback(() => {
    if (phase === 'picker') setPhase('compose');
  }, [phase]);
  const selectToken = useCallback(
    (token: SwapToken) => {
      if (walletTray && token.address === (pickerSide === 'input' ? outputToken : inputToken).address) return;
      if (!invalidatePreparedTrade()) return;
      stopBalanceWait();
      // Picking the token that is on the other side swaps the two. The typed amount stays.
      const nextInput =
        pickerSide === 'input' ? token : token.address === inputToken.address ? outputToken : inputToken;
      const nextOutput =
        pickerSide === 'output' ? token : token.address === outputToken.address ? inputToken : outputToken;
      pairTouchedRef.current = true;
      if (nextInput.address !== inputToken.address) setUsd(undefined);
      // Remember token identity only. A retained quantity could reappear in the
      // Receive picker when a later read has no such holding.
      setInputToken({ ...nextInput, balanceAtomic: undefined, usdValue: undefined });
      setOutputToken({ ...nextOutput, balanceAtomic: undefined, usdValue: undefined });
      reversal.current = null;
      setAmount((typed) =>
        walletTray
          ? nextInput.address === inputToken.address
            ? typed
            : ''
          : sanitizeAmountInput(typed, nextInput.decimals),
      );
      setQuote(null);
      setQuoteError(null);
      setPhase('compose');
    },
    [inputToken, invalidatePreparedTrade, outputToken, pickerSide, stopBalanceWait, walletTray],
  );
  const reversePair = useCallback(() => {
    if (!invalidatePreparedTrade()) return;
    stopBalanceWait();
    // A reversal remembers only the editable text, never the route.
    if (walletTray) {
      setUsd(outputToken.address === SOL.address ? reversal.current?.usd : undefined);
      const current = quoteRef.current;
      const valid =
        quoteCurrent && (!usd || fresh()) &&
        current === quote &&
        routeReady(current, Date.now()) &&
        Date.now() - quoteAtRef.current <= QUOTE_STALE_MS;
      setAmount(
        reversal.current?.amount ??
          (valid
            ? formatAtomicAmount(current.outAmountAtomic, outputToken.decimals, outputToken.decimals)
            : ''),
      );
      reversal.current = { amount, usd };
    } else {
      setAmount((typed) => sanitizeAmountInput(typed, outputToken.decimals));
    }
    pairTouchedRef.current = true;
    setInputToken(outputToken);
    setOutputToken(inputToken);
    setQuote(null);
    setQuoteError(null);
  }, [
    inputToken,
    invalidatePreparedTrade,
    outputToken,
    stopBalanceWait,
    walletTray,
    amount,
    usd,
    fresh,
    quoteCurrent,
    quote,
  ]);
  const retry = useCallback(() => {
    if (phase === 'unknown' || !invalidatePreparedTrade()) return;
    stopBalanceWait();
    setQuoteError(null);
    immediateQuoteRef.current = true;
    setQuoteRefreshKey((value) => value + 1);
  }, [invalidatePreparedTrade, phase, stopBalanceWait]);
  const setTokenQuery = useCallback((value: string) => setTokenQueryState(value), []);
  const retryTokenSearch = useCallback(() => {
    tokenResultsForRef.current = null;
    setTokenError(false);
    setTokenRetryKey((value) => value + 1);
  }, []);
  const setSlippageMode = useCallback(
    (value: SlippageMode) => {
      if (invalidatePreparedTrade()) {
        reversal.current = null;
        sessionRef.current = { ...sessionRef.current, slippageMode: value };
        setSlippageModeState(value);
        setExtremeConfirmationState('');
      }
    },
    [invalidatePreparedTrade],
  );
  const setCustomSlippage = useCallback(
    (value: string) => {
      if (invalidatePreparedTrade()) {
        reversal.current = null;
        sessionRef.current = {
          ...sessionRef.current,
          slippageMode: 'custom',
          customSlippage: value.replace(/[^\d.]/g, ''),
        };
        setCustomSlippageState(value.replace(/[^\d.]/g, ''));
        setExtremeConfirmationState('');
      }
    },
    [invalidatePreparedTrade],
  );
  const setExtremeConfirmation = useCallback(
    (value: string) => {
      if (invalidatePreparedTrade()) setExtremeConfirmationState(value);
    },
    [invalidatePreparedTrade],
  );
  // Token search (spec 3.4): the empty query is the Popular list, fetched once;
  // a typed query follows after a short pause. Rows are never cleared, only replaced.
  useEffect(() => {
    if (phase !== 'picker' || !active || (walletTray && pickerSide === 'input')) return;
    const query = tokenQuery.trim();
    if (query === '' && tokenResultsForRef.current === '') {
      setTokenLoading(false);
      return;
    }
    let cancelled = false;
    if (walletTray) setTokenError(false);
    setTokenLoading(true);
    const timer = setTimeout(
      () => {
        void requestSearchTokens(query)
          .then((results) => {
            if (cancelled) return;
            tokenResultsForRef.current = query;
            setTokenResults(results);
            setTokenResultsFor(query);
            setTokenError(false);
          })
          .catch((error) => {
            if (cancelled) return;
            warnSwapError('token search', error);
            setTokenError(true);
          })
          .finally(() => {
            if (!cancelled) setTokenLoading(false);
          });
      },
      query === '' ? 0 : TOKEN_SEARCH_DEBOUNCE_MS,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, phase, pickerSide, walletTray, requestSearchTokens, tokenQuery, tokenRetryKey, formWalletKey]);

  // A swap that may have landed keeps checking the chain until it can say how it ended.
  useEffect(() => {
    if (!active || phase !== 'unknown') return;
    const timer = setInterval(() => {
      void reconcilePending().catch(() => null);
    }, 5_000);
    return () => clearInterval(timer);
  }, [active, phase, reconcilePending]);

  // The last pair a wallet used comes back next time (spec 3.1).
  const remembersPair = !walletTray && mode === 'swap' && !requestedMint;
  useEffect(() => {
    setPairReady(false);
    if (!active || !wallet.address || !remembersPair) return;
    let cancelled = false;
    void pairMemory.load(wallet.address).then((pair) => {
      if (cancelled) return;
      const atDefaults =
        draftRef.current.inputMint === SOL.address && draftRef.current.outputMint === USDC.address;
      if (pair && atDefaults && !pairTouchedRef.current) {
        setInputToken(pair.input);
        setOutputToken(pair.output);
        setAmount((typed) => sanitizeAmountInput(typed, pair.input.decimals));
      }
      setPairReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [active, remembersPair, wallet.address]);
  useEffect(() => {
    if (!pairReady || !wallet.address || !remembersPair) return;
    void pairMemory.save(wallet.address, { input: inputToken, output: outputToken });
  }, [pairReady, remembersPair, wallet.address, inputToken, outputToken]);

  const outputBalanceAtomic = balances[outputToken.address];
  // What the receive line does about its balance after the latest confirmed swap.
  const outputBalanceWait: null | 'polling' | 'waiting' =
    balanceWait && balanceWait.mint === outputToken.address
      ? balanceWait.still
        ? 'waiting'
        : 'polling'
      : null;
  const inputUsd =
    amountAtomic && prices[inputToken.address] != null
      ? Number(formatAtomicAmount(amountAtomic, inputToken.decimals, inputToken.decimals)) *
        (prices[inputToken.address] ?? 0)
      : null;
  const quoteForPair =
    !frozen && quote && quote.inputMint === inputToken.address && quote.outputMint === outputToken.address
      ? quote
      : null;
  const outputUi = quoteForPair ? formatTokenAtomic(quoteForPair.outAmountAtomic, outputToken.decimals) : '—';
  const outputUsd = quoteForPair?.outUsdValue ?? null;
  // Retired editors must not interpret a queued key in a different unit or account.
  const usdMode = !!usd;
  const sizingScope = useMemo(() => ({
    active, foreground, formWalletKey, requestedMint, pay: inputToken.address, receive: outputToken.address, phase,
  }), [active, foreground, formWalletKey, requestedMint, inputToken.address, outputToken.address, phase]);
  const editor = useMemo(() => ({ sizingScope, usdMode, priceIssue }), [sizingScope, usdMode, priceIssue]);
  const liveEditor = useRef(editor);
  liveEditor.current = editor;
  const sameForm = () => mountedRef.current && active && foreground && phase !== 'picker' &&
    liveEditor.current.sizingScope === sizingScope;
  const canEdit = () => sameForm() && liveEditor.current === editor;
  const spendable = spendableBalance(inputBalanceAtomic, inputToken.address);
  const available = active && foreground && walletAvailable && !walletSheet.isOpen &&
    balancesResolved && !balancesError && pendingReady && !pendingError && !frozen &&
    !!spendable && BigInt(spendable) > 0n && !tradeInteractionBusy() && phase !== 'picker';
  // Quotes may refresh during a drag. A change of balance, owner, pair or
  // availability retires the gesture even if the old values later return.
  const sizingKey = JSON.stringify([
    available, focusEpoch.current, formWalletKey, mode, requestedMint, inputToken.address, inputToken.decimals,
    outputToken.address, outputToken.decimals, spendable,
  ]);
  const sizingOwner = useMemo(() => ({ sizingKey }), [sizingKey]);
  liveSizing.current = sizingOwner;
  const applyPercent = (percent: number) => {
    if (!spendable || !Number.isInteger(percent) || percent < 0 || percent > 100) return;
    const atomic = (BigInt(spendable) * BigInt(percent)) / 100n;
    const text = formatAtomicAmount(atomic.toString(), inputToken.decimals, inputToken.decimals);
    setManualAmount(text);
    return text;
  };
  const sizingCurrent = (revision: number) => available && mountedRef.current &&
    liveSizing.current === sizingOwner && revision === preparationSequenceRef.current &&
    !tradeInteractionBusy() && !preparingReviewRef.current;
  // Claim this draft synchronously, before any preview. Releasing an
  // untouched drag must not revive the callbacks from before it started.
  const turn = sizingTurn.current;
  const claimed = turn.owner === sizingOwner && turn.revision === draftRevision;
  const canStart = () => !claimed && sizingTurn.current === turn &&
    sizingCurrent(draftRevision) && canEdit() && (!usd || fresh());
  const begin = (): SwapSizing => {
    const claim = { owner: sizingOwner, revision: draftRevision };
    if (canStart()) sizingTurn.current = claim;
    const current = () => sizingTurn.current === claim && sizingCurrent(claim.revision);
    const before = reversal.current;
    return {
      current,
      finish: () => {
        if (!current()) return;
        sizingTurn.current = {};
        refreshSizing((n) => n + 1);
      },
      preview: (percent) => {
        if (!current()) return;
        const text = applyPercent(percent);
        // Only previews from this gesture may advance its accepted revision.
        claim.revision = preparationSequenceRef.current;
        return text;
      },
      restore: () => {
        if (!current()) return;
        setManualAmount(amount);
        setUsd(usd);
        reversal.current = before;
      },
    };
  };
  const balancePercent = (percent: number) => {
    if (!walletTray && (snapshotRef.current !== snapshot || draftRef.current.inputMint !== inputToken.address)) return;
    if (!walletTray || canStart()) applyPercent(percent);
  };
  const exitDollars = () => {
    if (!canEdit() || !invalidatePreparedTrade()) return;
    setUsd(undefined);
    setQuote(null);
  };
  const receiveAtLeast = quoteForPair
    ? formatTokenAtomic(quoteForPair.minimumOutAmountAtomic, outputToken.decimals)
    : '0';
  return {
    mode,
    wallet,
    walletName,
    inputToken,
    outputToken,
    selectedToken,
    requestedTokenStatus: current?.failed ? 'failed'
      : active && requestedMint && !knownToken && !current ? 'loading' : 'resolved',
    retryRequestedToken: () => {
      if (current?.failed) setAttempt(attempt + 1);
    },
    amount,
    phase,
    pickerSide,
    pickerActive: active && foreground && phase === 'picker',
    tokenQuery,
    tokenResults,
    tokenResultsFor: tokenResultsFor ?? '',
    tokenLoading,
    tokenError,
    heldTokens,
    balances,
    balancesResolved,
    balancesError,
    pendingReady,
    pendingError,
    sizing: walletTray ? { available, revision: draftRevision, canStart, begin } : undefined,
    restoreSizing: (text, value, typed = true) => {
      if (walletTray ? !canStart() : !sameForm()) return;
      setManualAmount(text);
      if (solPay && value !== undefined) setUsd({ text: value, typed });
    },
    solDollars: dollars,
    usdTyped: usd?.typed,
    priceIssue,
    refreshPrice: priceIssue && priceIssue !== 'loading' ? () => {
      if (!canEdit() || !invalidatePreparedTrade()) return;
      refresh();
    } : undefined,
    toggleDollars: usd ? exitDollars : solPay && !priceIssue ? () => {
      if (!canEdit() || !fresh() || !invalidatePreparedTrade()) return;
      setUsd({ text: inputUsd?.toFixed(2) ?? '', typed: false });
      setQuote(null);
    } : undefined,
    editDollars: (draft) => {
      if (!usd || !canEdit() || !fresh() || !solPrice || !/^\d*(?:\.\d{0,2})?$/.test(draft) ||
          !invalidatePreparedTrade()) return;
      setManualAmount(dollarsToSol(draft, solPrice));
      setUsd({ text: draft, typed: true });
    },
    prices,
    quote: quoteForPair,
    quoteRevision,
    feeReview: !frozen && reviewing && reviewRef.current
      ? { prepared: !!reviewRef.current.prepared, notice: reviewRef.current.notice }
      : undefined,
    quoteCurrent,
    quoteRefreshing,
    quoteError,
    activeOrder,
    slippageMode,
    customSlippage,
    customSlippageError: customSlippageState.error,
    slippageBps,
    extremeConfirmation,
    failure,
    unknownRequestId,
    resultMessage,
    sentAtomic,
    receivedAtomic,
    amountAtomic,
    inputUsd,
    outputUi,
    outputUsd,
    balanceError,
    receiveAtLeast,
    inputBalanceAtomic,
    outputBalanceAtomic,
    outputBalanceWait,
    isDangerousSlippage,
    isExtremeSlippage,
    interactionBusy: tradeInteractionBusy(),
    tradeInteractionBusy: tradeInteractionBusy(),
    swap,
    invalidatePreparedTrade,
    setManualAmount: walletTray ? (value) => {
      if (canEdit() && !usd) setManualAmount(value);
    } : setManualAmount,
    openPicker,
    selectToken,
    cancelPicker,
    setTokenQuery,
    retryTokenSearch,
    reversePair,
    retry,
    retryBalances: async () => {
      if ((await loadBalances(true)) && phase === 'failed' && balancesError) retry();
    },
    reconcilePending,
    setSlippageMode,
    setCustomSlippage,
    setExtremeConfirmation,
    balancePercent,
    setBalancePercent: balancePercent,
  };
}
