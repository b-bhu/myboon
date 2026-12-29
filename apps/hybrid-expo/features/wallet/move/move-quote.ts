/**
 * Move quote (issue #1048): what the user gets, the fees and the time for a
 * planned Move, before they swipe. `quoteMove(plan, amount)` walks a plan
 * from planMove (#1044) and chains its steps — the output of one step is the
 * input of the next:
 *
 * - `swap` step — `createSwapOrder` without `taker` (features/swap/swap.api);
 *   what the chain keeps = its `outAmountAtomic`; `swapUsd` += max(0, its
 *   input USD minus its output USD) — output priced above input is a gain
 *   the user keeps, never a negative fee (#1062).
 * - `withdraw` Polymarket — `fetchWithdrawalQuote(amountUsd, solanaAddress)`;
 *   its fee breakdown prices the step (appFeeUsd + fillCostUsd → appUsd,
 *   gasUsd → networkUsd) and its errors come out as `MoveQuoteUnavailable`
 *   with the same text. The chain keeps its `estOutputUsd` (the bridge's
 *   price impact is already inside it, so it is not counted a second time).
 * - `deposit` Polymarket — `fetchBridgeQuote` Solana USDC → Polymarket's pUSD
 *   deposit token, the same fee mapping.
 * - `withdraw` Pacifica — appUsd += 1, the $1 fee `PacificaWithdrawModal`
 *   shows; the chain keeps amount − 1.
 * - Phoenix steps and Pacifica deposit — no fee.
 * - `networkUsd` — 0.001 per Solana leg of the plan (planMove's rule: every
 *   step is one Solana leg except a Polymarket withdraw).
 * - `timeSeconds` — 120 per Polymarket step, 20 per other.
 *
 * The plan is steps only (#1044), so the two inputs it does not carry come
 * through `deps`: `tokens` (symbol → mint/decimals for token symbols neither
 * SOL nor USDC; a #1045 screen wires its held tokens here) and `recipients`
 * (the user's Solana address for a Polymarket withdraw, their Polymarket
 * address for a Polymarket deposit). Missing input → MoveQuoteUnavailable
 * with a plain message.
 *
 * The Polymarket functions default to features/polymarket/polymarket.api,
 * loaded lazily — its `@polymarket/client` import graph cannot be resolved
 * in the `tsx --test` runner (ERR_PACKAGE_PATH_NOT_EXPORTED); Metro supports
 * the dynamic import. Same seam the legs use (legs/polymarket.ts). Fixtures
 * recorded live from api.myboon.tech sit in __fixtures__/ per
 * wallet-move-flow.md §5 lesson 1.
 */

import type { BridgeQuote, BridgeQuoteRequest, BridgeSupportedAsset } from '@/features/polymarket/polymarket.api';
import type { SwapOrderRequest, SwapOrderResponse } from '@/features/swap/swap.types';
import { createSwapOrder } from '@/features/swap/swap.api';
import type { MovePlan, MoveStep } from './move-plan';
import { bridgeTerms } from '@/features/polymarket/moveTransfer';

export const MOVE_QUOTE_DEBOUNCE_MS = 300;
export const MOVE_QUOTE_REFRESH_MS = 10000;

/** 120 seconds per Polymarket step, 20 per other step, per the issue contract. */
const POLYMARKET_STEP_SECONDS = 120;
const OTHER_STEP_SECONDS = 20;
/** Pacifica's withdrawal $1 fee (PacificaWithdrawModal.withdrawalFee). */
const PACIFICA_WITHDRAW_FEE = 1;
/** The native-cost line every Solana leg of the plan adds to networkUsd. */
const SOLANA_TX_USD = 0.001;

const USDC = 'USDC';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

/** Polymarket's deposit token: pUSD (same constants polymarket.api exports). */
const POLYGON_CHAIN_ID = '137';
const SOLANA_CHAIN_ID = '1151111081099710';
const POLYMARKET_PUSD = '0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb';

/** Quote refused with a plain message; the text is for the Move slider. */
export class MoveQuoteUnavailable extends Error {
  constructor(message = 'The quote is unavailable right now. Try again.') {
    super(message);
    this.name = 'MoveQuoteUnavailable';
  }
}

export interface MoveQuoteFees {
  networkUsd: number;
  appUsd: number;
  swapUsd: number;
  totalUsd: number;
}

export interface MoveQuote {
  polymarket?: ReturnType<typeof bridgeTerms>;
  /** What the user holds after the last step, in its own units. */
  receiveUi: number;
  receiveSymbol: string;
  fees: MoveQuoteFees;
  timeSeconds: number;
}

/** Known tokens by symbol: the swap step needs mint + decimals. */
export type MoveQuoteTokens = Record<string, { mint: string; decimals: number }>;

const DEFAULT_TOKENS: MoveQuoteTokens = {
  SOL: { mint: SOL_MINT, decimals: 9 },
  USDC: { mint: USDC_MINT, decimals: 6 },
};

/** Recipients a Polymarket step quotes to; the app supplies both. */
export interface MoveQuoteRecipients {
  /** The user's Solana address: a Polymarket withdraw quotes to it. */
  solana?: string;
  /** The user's Polymarket address (tradingAddress ?? polygonAddress): a Polymarket deposit quotes to it. */
  polymarket?: string;
}

/**
 * Only the two Polymarket functions quoteMove calls, stated manually so the
 * deps seam type-checks without loading `@polymarket/client` in the node
 * test runner (the legs' precedent, legs/polymarket.ts).
 */
interface PolymarketApiModule {
  fetchWithdrawalQuote(amount: number, solanaAddress: string): Promise<{ asset: BridgeSupportedAsset; quote: BridgeQuote }>;
  fetchBridgeQuote(request: BridgeQuoteRequest): Promise<BridgeQuote>;
}

export interface MoveQuoteDeps {
  reviewPolymarket?: boolean;
  createSwapOrder?: (request: SwapOrderRequest, signal?: AbortSignal) => Promise<SwapOrderResponse>;
  fetchWithdrawalQuote?: PolymarketApiModule['fetchWithdrawalQuote'];
  fetchBridgeQuote?: PolymarketApiModule['fetchBridgeQuote'];
  /** Token symbols the plan's swap steps name that are neither SOL nor USDC. */
  tokens?: MoveQuoteTokens;
  recipients?: MoveQuoteRecipients;
}

/**
 * Defaults are production: the real swap API statically (its import graph is
 * test-runner-safe), the Polymarket bridge lazily. Each Polymarket function
 * resolves on its own, so a step only loads the module when its function is
 * missing — an injected sibling never triggers the dynamic import.
 */
async function polymarketFunction<K extends 'fetchWithdrawalQuote' | 'fetchBridgeQuote'>(
  deps: MoveQuoteDeps,
  key: K,
): Promise<PolymarketApiModule[K]> {
  const injected = deps[key];
  if (injected !== undefined) return injected as PolymarketApiModule[K];
  const api = await import('@/features/polymarket/polymarket.api');
  return api[key];
}

/** Every leg failure is the same refusal; the leg's own text is kept verbatim. */
function unavailableFrom(err: unknown): MoveQuoteUnavailable {
  if (err instanceof MoveQuoteUnavailable) return err;
  const text = err instanceof Error ? err.message : String(err ?? '');
  return new MoveQuoteUnavailable(text.trim() === '' ? 'The quote is unavailable right now. Try again.' : text);
}

async function unavailable<T>(run: Promise<T>): Promise<T> {
  try {
    return await run;
  } catch (err) {
    throw unavailableFrom(err);
  }
}

/** null breakdown values price as 0; the chain keeps `amount` untouched. */
const feeUsd = (value: number | null): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

function addBridgeFees(fees: MoveQuoteFees, breakdown: BridgeQuote['estFeeBreakdown']): void {
  fees.appUsd += feeUsd(breakdown.appFeeUsd) + feeUsd(breakdown.fillCostUsd);
  fees.networkUsd += feeUsd(breakdown.gasUsd);
}

/**
 * The human amount in base units. Same algorithm as polymarket.api's
 * `decimalAmountToBaseUnits`, kept local so this module never loads that
 * module's unresolvable `@polymarket/client` graph in the test runner.
 */
export function toBaseUnits(amount: number, decimals: number): string {
  if (!Number.isFinite(amount) || amount < 0 || !Number.isInteger(decimals) || decimals < 0) {
    throw new MoveQuoteUnavailable('Enter a valid amount.');
  }
  const fixed = amount.toFixed(decimals);
  const [whole, fraction = ''] = fixed.split('.');
  return `${whole}${fraction.padEnd(decimals, '0')}`.replace(/^0+(?=\d)/u, '');
}

function resolveToken(tokens: MoveQuoteTokens | undefined, symbol: string): { mint: string; decimals: number } {
  const token = { ...DEFAULT_TOKENS, ...tokens }[symbol];
  if (!token) throw new MoveQuoteUnavailable(`Quoting ${symbol} moves is not available yet.`);
  return token;
}

/** One chain state: how much of what symbol the wallet holds after a step. */
interface ChainAmount {
  amount: number;
  symbol: string;
}

async function quoteStep(step: MoveStep, chain: ChainAmount, deps: MoveQuoteDeps, quote: MoveQuote): Promise<ChainAmount> {
  if (step.kind === 'withdraw') {
    quote.timeSeconds += step.app === 'polymarket' ? POLYMARKET_STEP_SECONDS : OTHER_STEP_SECONDS;
    if (step.app === 'polymarket') {
      // The Polymarket withdraw runs through Polymarket's bridge: no user
      // Solana transaction, so no SOL_TX line.
      const address = deps.recipients?.solana;
      if (!address) throw new MoveQuoteUnavailable('Sign in to Polymarket to quote this move.');
      const fetchWithdrawalQuote = await polymarketFunction(deps, 'fetchWithdrawalQuote');
      const answered = await unavailable(fetchWithdrawalQuote(chain.amount, address));
      addBridgeFees(quote.fees, answered.quote.estFeeBreakdown);
      if (deps.reviewPolymarket) quote.polymarket = bridgeTerms(answered.quote, chain.amount);
      return { amount: quote.polymarket?.received ?? answered.quote.estOutputUsd, symbol: USDC };
    }
    quote.fees.networkUsd += SOLANA_TX_USD;
    if (step.app === 'pacifica') {
      quote.fees.appUsd += PACIFICA_WITHDRAW_FEE;
      return { amount: chain.amount - PACIFICA_WITHDRAW_FEE, symbol: USDC };
    }
    return { amount: chain.amount, symbol: USDC };
  }

  if (step.kind === 'deposit') {
    quote.timeSeconds += step.app === 'polymarket' ? POLYMARKET_STEP_SECONDS : OTHER_STEP_SECONDS;
    quote.fees.networkUsd += SOLANA_TX_USD;
    if (step.app === 'polymarket') {
      const address = deps.recipients?.polymarket;
      if (!address) throw new MoveQuoteUnavailable('Sign in to Polymarket to quote this move.');
      const fetchBridgeQuote = await polymarketFunction(deps, 'fetchBridgeQuote');
      const answered = await unavailable(fetchBridgeQuote({
        fromAmountBaseUnit: toBaseUnits(chain.amount, 6),
        fromChainId: SOLANA_CHAIN_ID,
        fromTokenAddress: USDC_MINT,
        recipientAddress: address,
        toChainId: POLYGON_CHAIN_ID,
        toTokenAddress: POLYMARKET_PUSD,
      }));
      addBridgeFees(quote.fees, answered.estFeeBreakdown);
      if (deps.reviewPolymarket) quote.polymarket = bridgeTerms(answered, chain.amount);
      return { amount: quote.polymarket?.received ?? answered.estOutputUsd, symbol: USDC };
    }
    return { amount: chain.amount, symbol: USDC };
  }

  // Swap step: one Solana transaction, priced by the Relay order.
  quote.timeSeconds += OTHER_STEP_SECONDS;
  quote.fees.networkUsd += SOLANA_TX_USD;
  const from = resolveToken(deps.tokens, chain.symbol);
  const to = resolveToken(deps.tokens, step.toSymbol);
  const order = await unavailable((deps.createSwapOrder ?? createSwapOrder)({
    inputMint: from.mint,
    outputMint: to.mint,
    amountAtomic: toBaseUnits(chain.amount, from.decimals),
  }));
  if (order.inUsdValue == null || order.outUsdValue == null) {
    throw new MoveQuoteUnavailable('The swap quote did not include prices. Try again.');
  }
  // A swap priced above its input is a gain the user keeps, not a fee: the
  // step can never pull swapUsd below zero (#1062).
  quote.fees.swapUsd += Math.max(0, order.inUsdValue - order.outUsdValue);
  return { amount: Number(BigInt(order.outAmountAtomic)) / 10 ** to.decimals, symbol: step.toSymbol };
}

/**
 * Quote a planned move. `plan` is planMove's answer; a rejected plan (or an
 * amount planMove already refused) has no price, so the call throws
 * MoveQuoteUnavailable and the screen shows planMove's reason instead.
 */
export async function quoteMove(plan: MovePlan, amount: number | string, deps: MoveQuoteDeps = {}): Promise<MoveQuote> {
  const amountUi = typeof amount === 'string' ? Number(amount.trim()) : amount;
  if (!plan.ok || plan.steps.length === 0) throw new MoveQuoteUnavailable('This move has no steps.');
  if (!Number.isFinite(amountUi) || amountUi <= 0) throw new MoveQuoteUnavailable('Enter an amount.');

  const quote: MoveQuote = {
    receiveUi: 0,
    receiveSymbol: USDC,
    fees: { networkUsd: 0, appUsd: 0, swapUsd: 0, totalUsd: 0 },
    timeSeconds: 0,
  };
  // The chain starts at the source: the first step's From symbol for a swap,
  // else the app's USDC cash (a deposit-only step means the source token is
  // priced USDC by symbol — buildSteps makes no swap in exactly that case).
  let chain: ChainAmount = { amount: amountUi, symbol: plan.steps[0].kind === 'swap' ? plan.steps[0].fromSymbol : USDC };
  for (const step of plan.steps) {
    chain = await quoteStep(step, chain, deps, quote);
  }
  quote.receiveUi = chain.amount;
  quote.receiveSymbol = chain.symbol;
  // No fee line ever shows a negative number: every step's additions are
  // non-negative (the swap step clamps its own), and the returned quote
  // clamps what an external breakdown left behind (#1062).
  quote.fees.networkUsd = Math.max(0, quote.fees.networkUsd);
  quote.fees.appUsd = Math.max(0, quote.fees.appUsd);
  quote.fees.swapUsd = Math.max(0, quote.fees.swapUsd);
  quote.fees.totalUsd = quote.fees.networkUsd + quote.fees.appUsd + quote.fees.swapUsd;
  return quote;
}
