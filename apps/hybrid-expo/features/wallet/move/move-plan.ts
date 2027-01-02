import { allowsEntry } from '@/lib/app-availability';
/**
 * Move planner (issue #1044): given what the user holds and a From/To pick,
 * answer either the ordered steps of the move or the reason it cannot run,
 * plus the run record that knows where the money is after each step.
 *
 * Pure module, no React, no network — the unit sibling of the run-record
 * machine and of move-runs.ts (persistence only). Copies are exact per the
 * issue; no error is thrown for a bad pick, every one is `{ ok: false,
 * reason }` with the small line / strong line pair.
 *
 * Places (wallet-move-flow.md §1): an app place is one of polymarket,
 * phoenix, pacifica; a token place is a token in the user's Solana wallet.
 * Meteora, Orca, Raydium, Kamino are never places.
 */

import type { WalletSummary } from '@myboon/shared/wallet-summary';
import type { SwapToken } from '@/features/swap/swap.types';

import { phoenixCash, phoenixLimit } from '../phoenix-cash';

/** The three apps Move treats as places, in dial order. */
export type MoveAppKey = 'polymarket' | 'phoenix' | 'pacifica';

export interface MoveAppPlace {
  kind: 'app';
  app: MoveAppKey;
}
export interface MoveTokenPlace {
  kind: 'token';
  token: SwapToken;
}
/** A From/To place: an app or a held Solana token. */
export type MovePlace = MoveAppPlace | MoveTokenPlace;
/** A To pick: any place (the To list itself only offers the three apps, SOL and USDC). */
export type MoveDestination = MovePlace;

export const MOVE_APPS: readonly MoveAppKey[] = ['polymarket', 'phoenix', 'pacifica'] as const;

const APP_NAMES: Record<MoveAppKey, string> = {
  polymarket: 'Polymarket',
  phoenix: 'Phoenix',
  pacifica: 'Pacifica',
};

/** A wallet needs a little SOL for every Solana leg but a Polymarket one: 0.005 SOL in lamports. */
const MIN_SOL_LAMPORTS = 5_000_000;
/** Native SOL, the same mint the Swap controller pins as `SOL.address`. */
const SOL_MINT = 'So11111111111111111111111111111111111111112';
/** Solana USDC, the other token a move may end in. */
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const USDC_SYMBOL = 'USDC';

/** Movable USD cash: Polymarket cash, eligible Phoenix withdrawals, Pacifica availableToSpend. */
const APP_CASH: Record<MoveAppKey, (summary: WalletSummary) => number | null> = {
  polymarket: (summary) => summary?.apps?.polymarket?.summary?.cashUsd ?? null,
  phoenix: phoenixCash,
  pacifica: (summary) => summary?.apps?.pacifica?.summary?.availableToSpendUsd ?? null,
};

/** One From/To list row; `place` is what a pick resolves to. */
export interface MoveOption {
  /** The app key or the token mint. */
  id: string;
  /** Row label: 'Polymarket' / 'Phoenix' / 'Pacifica' / token symbol. */
  name: string;
  place: MoveDestination;
  /** Apps: movable USD cash (null for unknown Phoenix cash). Tokens: the balance's USD value (null when unknown). */
  balanceUsd: number | null;
}

/** A From row; apps whose cash is 0 or unknown are disabled. */
export interface MoveSourceOption extends MoveOption {
  /** True when the app's cash is 0 or unknown. Held tokens are never disabled. */
  disabled: boolean;
}

/**
 * From options: the three apps with their movable cash, then every held
 * Solana token (the list Swap shows as "Your tokens"), biggest USD value
 * first — the same rule heldTokensFromBalances already sorted with, so an
 * already-sorted list round-trips unchanged.
 */
export function moveSourcesFrom(summary: WalletSummary | null, heldTokens: SwapToken[]): MoveSourceOption[] {
  const appOptions: MoveSourceOption[] = MOVE_APPS.map((app) => {
    const cash = summary ? APP_CASH[app](summary) : null;
    const usable = cash != null && cash > 0;
    return {
      id: app,
      name: APP_NAMES[app],
      place: { kind: 'app', app },
      balanceUsd: app === 'phoenix' ? cash : usable ? (cash as number) : 0,
      disabled: !usable,
    };
  });
  return [...appOptions, ...tokenOptions(heldTokens).map((option) => ({ ...option, disabled: false }))];
}

/**
 * To options: the three apps, then SOL and USDC, and nothing else. A move can
 * start from any held token, but it only ends in an app, SOL or USDC: there is
 * no "Other token…" row and no other held token in this list. (The caller's
 * `heldTokens` already carries SOL and USDC; see move-token-rows.ts.)
 */
export function moveDestinations(heldTokens: SwapToken[]): MoveOption[] {
  const appOptions: MoveOption[] = MOVE_APPS.filter(app => app !== 'pacifica' && allowsEntry(app)).map((app) => ({
    id: app,
    name: APP_NAMES[app],
    place: { kind: 'app', app },
    balanceUsd: null,
  }));
  const endingTokens = heldTokens.filter((token) => token.address === SOL_MINT || token.address === USDC_MINT);
  return [...appOptions, ...tokenOptions(endingTokens)];
}

function tokenOptions(heldTokens: SwapToken[]): MoveOption[] {
  return heldTokens
    .map((token) => ({ token, usd: token.usdValue ?? -1, symbol: token.symbol }))
    .sort((left, right) => right.usd - left.usd || left.symbol.localeCompare(right.symbol))
    .map(({ token }) => ({
      id: token.address,
      name: token.symbol,
      place: { kind: 'token', token } as MoveTokenPlace,
      balanceUsd: token.usdValue ?? null,
    }));
}

/** One ordered step: the app of a withdraw/deposit leg, or the swap's token symbols. */
export type MoveStep =
  | { kind: 'withdraw'; app: MoveAppKey; name: string }
  | { kind: 'swap'; fromSymbol: string; toSymbol: string; name: string }
  | { kind: 'deposit'; app: MoveAppKey; name: string };

/** The slider's not-possible pair: small line, then strong line. */
export interface MoveReason {
  line: string;
  strong: string;
  /**
   * The wallet has too little SOL for a Solana fee. The tile then shows the
   * wallet's address with a copy button in place of `line` (the user's next
   * step is to send SOL there); `line` stays as the plain-text fallback.
   */
  needsSol?: true;
}

/** A plan that can run. */
export interface MovePlanOk {
  ok: true;
  steps: MoveStep[];
}
export interface MovePlanReject {
  ok: false;
  reason: MoveReason;
}
/** planMove's answer: the steps, or the exact reason pair. */
export type MovePlan = MovePlanOk | MovePlanReject;

export interface MovePlanInput {
  from: MovePlace;
  to: MoveDestination;
  /** The amount as typed; an empty or non-numeric entry means "Enter an amount". */
  amountUi: number | string;
  /** The amount in USD (the token price applied); null when unknown. */
  amountUsd: number | null;
  /** What the From side holds, as typed; null when unknown (then no check). */
  fromBalanceUi: number | null;
  /** Wallet SOL, as typed; null when unknown (then no fee check). */
  solBalanceUi: number | null;
}

/**
 * Plan a move. Checks, in the issue's order: amount entered, two different
 * places, enough of the source, Pacifica's withdrawal fee and exit-only
 * status, then a little SOL for Solana legs (every step but a Polymarket
 * withdraw is one).
 */
export function planMove(input: MovePlanInput): MovePlan {
  const amount = typeof input.amountUi === 'string' ? Number(input.amountUi.trim()) : input.amountUi;
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, reason: { line: 'Enter an amount', strong: '' } };
  }
  if (samePlace(input.from, input.to)) {
    return { ok: false, reason: { line: 'Not possible · Pick two different places', strong: 'Choose another To' } };
  }
  const phoenix = input.from.kind === 'app' && input.from.app === 'phoenix';
  const balance = phoenix ? phoenixLimit(input.fromBalanceUi) : input.fromBalanceUi;
  if (phoenix && balance === null) {
    return { ok: false, reason: { line: 'Phoenix withdrawal unavailable', strong: 'Refresh or choose another source' } };
  }
  if (balance != null && amount > balance) {
    const line =
      input.from.kind === 'app'
        ? `Not possible · Not enough USDC in ${APP_NAMES[input.from.app]}`
        : `Not possible · Not enough ${input.from.token.symbol}`;
    return { ok: false, reason: { line, strong: 'Lower the amount' } };
  }
  if (input.from.kind === 'app' && input.from.app === 'pacifica' && input.amountUsd != null && input.amountUsd <= 1) {
    return { ok: false, reason: { line: 'Not possible · Pacifica charges $1 to withdraw', strong: 'Enter more than $1' } };
  }
  if (input.to.kind === 'app' && input.to.app === 'pacifica') {
    return { ok: false, reason: { line: 'Pacifica is exit only', strong: 'Choose another To' } };
  }
  const steps = buildSteps(input.from, input.to);
  if (steps.some(step => step.kind === 'deposit' ? !allowsEntry(step.app) : step.kind === 'swap' && !allowsEntry('swap'))) {
    return { ok: false, reason: { line: 'This move is unavailable', strong: 'Choose another To' } };
  }
  if (steps.length === 0) {
    // Same symbol on both sides (two tokens that share one, or nothing to
    // change): moving it nowhere — the same-place line is the honest answer.
    return { ok: false, reason: { line: 'Not possible · Pick two different places', strong: 'Choose another To' } };
  }
  const solOnly = steps.every((step) => step.kind === 'withdraw' && step.app === 'polymarket');
  if (input.solBalanceUi != null && !solOnly) {
    const moved = isNativeSol(input.from) ? amount : 0;
    // Whole lamports: in floating point balance − (balance − 0.005) can land
    // just under 0.005 and wrongly refuse Max (issue #1062).
    if (Math.round(input.solBalanceUi * 10 ** 9) - Math.round(moved * 10 ** 9) < MIN_SOL_LAMPORTS) {
      return { ok: false, reason: { line: 'No SOL for network fees', strong: 'Keep 0.005 SOL in your wallet', needsSol: true } };
    }
  }
  return { ok: true, steps };
}

function samePlace(from: MovePlace, to: MoveDestination): boolean {
  if (from.kind === 'app' && to.kind === 'app') return from.app === to.app;
  if (from.kind === 'token' && to.kind === 'token') return from.token.address === to.token.address;
  return false;
}

function isNativeSol(from: MovePlace): boolean {
  return from.kind === 'token' && from.token.address === SOL_MINT;
}

/** Steps, each only when needed (wallet-move-flow.md §2). */
function buildSteps(from: MovePlace, to: MoveDestination): MoveStep[] {
  const steps: MoveStep[] = [];
  if (from.kind === 'app') {
    steps.push({ kind: 'withdraw', app: from.app, name: `Withdrawing from ${APP_NAMES[from.app]}` });
  }
  // What the source puts in the Solana wallet, and what the destination wants.
  const have = from.kind === 'app' ? USDC_SYMBOL : from.token.symbol;
  const need = to.kind === 'app' ? USDC_SYMBOL : to.kind === 'token' ? to.token.symbol : null;
  if (need != null && have !== need) {
    steps.push({ kind: 'swap', fromSymbol: have, toSymbol: need, name: `Swapping ${have} → ${need}` });
  }
  if (to.kind === 'app') {
    steps.push({ kind: 'deposit', app: to.app, name: `Depositing to ${APP_NAMES[to.app]}` });
  }
  return steps;
}

/** The saved run record: where the money is after each step, in plain numbers. */
export interface MoveRun {
  polymarket?: import('@/features/polymarket/moveTransfer').Transfer;
  solanaOwner?: string;
  lastValidBlockHeight?: number;
  needsOutputReview?: boolean;
  arrivalBaseline?: { index: number; mint: string; amountUi: number };
  bridge?: { svm: string; startedAt: number; amountAtomic: string; baselineTransactionKeys: string[] };
  /** Saved before any Pacifica prompt. Existing cash must never count as a payout. */
  pacificaOwner?: string;
  pacificaBaseline?: number;
  id: string;
  createdAt: number;
  from: MovePlace;
  to: MovePlace;
  amountUi: number;
  steps: MoveStep[];
  /** Steps finished; never goes back, so a finished step never runs again. */
  completed: number;
  /** The step the record says is running; saved before any prompt. */
  runningStep: number | null;
  failedAt: number | null;
  unknownAt: number | null;
  cancelledAt: number | null;
  /** One entry per step; set when its step settles, '' before that. */
  stepResults: string[];
  /** What the user holds now, wherever the record says it is. */
  heldAmountUi: number;
  heldSymbol: string;
  /** The failed (never cancelled) step's plain message, recorded when the failure lands so a reopened run keeps its error line. */
  failedMessage?: string;
  /**
   * Set by the check tap (#1060) when the unknown step holds no key any check
   * could use: the panel shows the NOTHING_TO_CHECK line and a Dismiss; the
   * run is never retried, only dismissed.
   */
  nothingToCheck?: boolean;
}

/** What moneyLocation answers: the UI renders "Your <amountUi> <symbol> is in <where>". */
export interface MoveMoneyLocation {
  where: string;
  amountUi: number;
  symbol: string;
}

/** A saved run is never a reusable authorization to start a Phoenix withdrawal.
 * Unknown signatures are checked separately and settled legs stay settled. */
export function needsNewPhoenixHold(run: MoveRun) {
  const first = run.steps[0];
  return run.completed === 0 && run.unknownAt == null && first?.kind === 'withdraw' && first.app === 'phoenix';
}

/**
 * Open a run on a planned move. The record starts at the source — the app's
 * name, or `your Solana wallet` for a token source — holding `amountUi` of
 * the source's symbol.
 */
export function startMoveRun(plan: MovePlanOk, from: MovePlace, to: MovePlace, amountUi: number): MoveRun {
  if (!plan.ok) {
    throw new Error('startMoveRun: the plan was rejected, there is nothing to run');
  }
  return {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    from,
    to,
    amountUi,
    steps: plan.steps,
    completed: 0,
    runningStep: null,
    failedAt: null,
    unknownAt: null,
    cancelledAt: null,
    stepResults: plan.steps.map(() => ''),
    heldAmountUi: amountUi,
    heldSymbol: from.kind === 'app' ? USDC_SYMBOL : from.token.symbol,
  };
}

/**
 * Begin the next unfinished step (returns its index), or null when nothing is
 * runnable: the record is spent, or it carries a step of unknown fate — an
 * unknown step is never re-run, only a retry (which never clears unknownAt)
 * would be the runner's explicit choice.
 */
export function beginStep(run: MoveRun): number | null {
  if (run.unknownAt != null || run.completed >= run.steps.length) return null;
  run.runningStep = run.completed;
  return run.runningStep;
}

/**
 * Settle the running step as done: `completed` advances, `runningStep`
 * clears, `result` is recorded, and `held` — when given — is what the user
 * now holds (e.g. USDC after a SOL→USDC swap). Past the last step the call
 * is a no-op so `completed` never goes back.
 */
export function completeStep(run: MoveRun, result: string, held?: { amountUi: number; symbol: string }): void {
  if (run.completed >= run.steps.length) return;
  const index = run.completed;
  run.stepResults[index] = result;
  run.completed = index + 1;
  run.runningStep = null;
  if (held) {
    run.heldAmountUi = held.amountUi;
    run.heldSymbol = held.symbol;
  }
}

/** The running step failed; it stays runnable after a retry. */
export function failStep(run: MoveRun): void {
  if (run.runningStep == null) return;
  run.failedAt = run.runningStep;
}

/** The running step was sent on chain but its outcome never settled. */
export function markUnknown(run: MoveRun): void {
  if (run.runningStep == null) return;
  run.unknownAt = run.runningStep;
}

/** The user backed out of the running step; a retry forgets the cancel mark. */
export function cancelStep(run: MoveRun): void {
  if (run.runningStep == null) return;
  run.cancelledAt = run.runningStep;
}

/**
 * Retry: forget failure and cancel only. A finished step (completed) never
 * runs again and an unknown step stays unknown, so nothing runs twice.
 */
export function retryRun(run: MoveRun): void {
  run.failedAt = null;
  run.cancelledAt = null;
}

/** Where the money is now, and how much of what — the run line the screen shows. */
export function moneyLocation(run: MoveRun): MoveMoneyLocation {
  const settled = run.steps[run.completed - 1];
  const where =
    settled && settled.kind === 'deposit'
      ? APP_NAMES[settled.app]
      : run.completed === 0 && run.from.kind === 'app'
        ? APP_NAMES[run.from.app]
        : 'your Solana wallet';
  return { where, amountUi: run.heldAmountUi, symbol: run.heldSymbol };
}
