import { allowsEntry } from '@/lib/app-availability';
/**
 * Move run store (issue #1050): the module-level machine that takes the Move
 * panel's swipe and runs the planned steps one by one. Not React state: a run
 * survives leaving the Move tab, the whole Wallet, and the app itself
 * (move-runs.ts persists it under `wallet.move.runs.v1` #1044).
 *
 * Behaviour contract (issue #1050):
 * - `start` opens the run (`startMoveRun`), saves it, and drives the loop:
 *   before each step `beginStep` + save, so a killed app knows a step was in
 *   flight; every leg reports the three `../move-errors` outcomes. A
 *   `MoveStepCancelled` on the FIRST step discards the run (panel back to
 *   ready, no message); on a later step it is a stopped run. A
 *   `MoveStepFailed` is a failed run (balances refresh). A
 *   `MoveStepUnknown` marks the step unknown: the panel shows the checking
 *   state and `retry` runs ONLY that leg's status check, never the leg again.
 * - Each step's amount is what actually arrived from the previous step (the
 *   exact output atomic of a swap, or the Solana USDC balance after minus
 *   before a withdraw) — never the quote. After each step the record is saved
 *   with what the user now holds, and the panel is told to refresh the wallet
 *   summary and balances. The last settle removes the run from storage and
 *   moves to done; the panel auto-resets after 3 s (its own timer) via
 *   `dismissMoveRun`.
 * - `retry` on a failed or stopped run clears the marks (`retryRun`) and
 *   drives from `completed` — a finished step never runs again, and a failed
 *   step whose record still holds a tracking key can only be a chain-reported
 *   revert (#1060: nothing moved, so re-running it is safe).
 * - The check tap (#1060) never re-sends: a Solana step with a saved
 *   signature asks `getSignatureStatuses` — err null and confirmed/finalized
 *   continues the run, err set is a failed (reverted) step, a missing status
 *   or a failing read keeps checking. An unknown step with no key any check
 *   could use flips the record to `nothingToCheck`: the panel shows
 *   NOTHING_TO_CHECK and a Dismiss. `dismissMoveRun` also clears failed,
 *   stopped and nothing-to-check runs (the saved record is removed).
 * - Balance reads go through `context.readBalances` (#1059): a read that
 *   fails before anything is signed fails the step (nothing was sent); after
 *   a send it marks the step unknown (Checking), and so does a confirmed
 *   withdraw whose wallet shows nothing arrived.
 * - A wallet session with no `signAndSendTransaction` but a `signTransaction`
 *   (#1061, Privy) sends the perps legs through a built sign-and-send: sign
 *   with the wallet, send with `connection.sendRawTransaction`. The panel's
 *   `moveSignerGap` tells an unsignable wallet before the swipe.
 * - On app start `ensureMoveRunsLoaded` adopts the saved run in its last
 *   state: failed/stopped/checking wait for the user; a run at a step
 *   boundary (nothing in flight, no outcome) continues from `completed`.
 */

import bs58 from 'bs58';
import type { Connection, VersionedTransaction } from '@solana/web3.js';
import { boundedSolanaRpc, checkSavedSend, statusOf, type SendUsdcSignTransaction } from '@/features/wallet/send-transfer';
import { BALANCE_READ_FAILED, MoveStepCancelled, MoveStepFailed, MoveStepUnknown, NOTHING_TO_CHECK } from './move-errors';
import {
  beginStep,
  cancelStep,
  completeStep,
  failStep,
  markUnknown,
  needsNewPhoenixHold,
  retryRun,
  startMoveRun,
  type MovePlan,
  type MovePlace,
  type MoveRun,
  type MoveStep,
} from './move-plan';
import type { MoveQuote } from './move-quote';
import { legacyConflict, recoveryRequired } from '@/features/polymarket/legacyDispatch';
import { creditedAmount, predictionDirection, sameWallet, transferIntent,
  type MoveReview, type MoveSession, type TransferAuthorization } from '@/features/polymarket/moveTransfer';
import { loadMoveRuns, removeMoveRun, saveMoveRun } from './move-runs';
import { depositToPacifica, depositToPhoenix, withdrawFromPacifica, withdrawFromPhoenix, type MoveLegConnection } from './legs/perps';
import {
  checkPolymarketDeposit,
  checkPolymarketWithdrawal,
  depositSolanaToPolymarket,
  withdrawPolymarketToSolana,
  type PolymarketCheckOutcome,
} from './legs/polymarket';
import { runSwapStep } from '@/features/swap/swap.step';
import { USDC_DECIMALS, USDC_MINT } from '@/features/perps/pacific.config';

/** The phases the hook returns (the checking/stopped states ride on the run record). */
export type MoveRunPhase = 'ready' | 'running' | 'confirming' | 'done' | 'failed';

export interface MoveRunState {
  run: MoveRun | null;
  phase: MoveRunPhase;
  /** Transient. A failed removal never replaces the original step outcome. */
  dismissal?: 'pending' | 'failed';
  /** The stopped/failed step's plain message; null while it runs or after a reset. */
  error: string | null;
  /** The quote's total fee, for the Done line; null after an app restart. */
  feesUsd: number | null;
  /** Date.now() when the done phase began; the panel's 3 s reset reads it. */
  doneAt: number | null;
  /** The move's whole duration, frozen when the last step settled. */
  ranMs: number | null;
  /** Bumped after every settled step and on the done reset: the panel refreshes the wallet summary and balances. */
  refreshTick: number;
}

/** A token as the runner needs it: `move-plan` places and SwapTokens fit. */
export interface MoveRunToken {
  address: string;
  decimals: number;
  symbol: string;
}

/** Wallet and API surfaces the runner and checks need, built fresh per session by the hook. */
export interface MoveRunContext {
  /** Only the live native hold supplies review. Restored runs are check-only. */
  prediction?: MoveSession;
  review?: MoveReview;
  authorization?: TransferAuthorization;
  preview?: boolean;
  solanaAddress: string;
  connection: Connection;
  signTransaction: ((transaction: unknown) => Promise<unknown>) | null;
  signAndSendTransaction: ((transaction: unknown) => Promise<string>) | null;
  signMessage: ((message: Uint8Array) => Promise<Uint8Array>) | null;
  /** `usePolymarketWallet().client`; a withdraw leg needs it, a deposit leg does not. */
  polymarketClient: unknown;
  /** `tradingAddress ?? polygonAddress` — the Polymarket deposit wallet. */
  polymarketDepositWalletAddress: string | null;
  /** Every Solana token's balance in UI units, by mint; a failed read rejects (#1059) — the run then fails or goes unknown. */
  readBalances: (address: string) => Promise<Map<string, number>>;
}

interface MoveRunHeld {
  amountUi: number;
  symbol: string;
}

type BalanceMap = Map<string, number>;

/**
 * The seam for tests (`deps = {}`; defaults are the production legs above).
 * The Polymarket and Solana legs, the status checks and the run storage are
 * all replaceable; the balance reads ride the context (issue #1059).
 */
export interface MoveRunDependencies {
  save?: typeof saveMoveRun;
  load?: typeof loadMoveRuns;
  remove?: typeof removeMoveRun;
  runSwapStep?: typeof runSwapStep;
  withdrawPolymarketToSolana?: typeof withdrawPolymarketToSolana;
  depositSolanaToPolymarket?: typeof depositSolanaToPolymarket;
  withdrawFromPhoenix?: typeof withdrawFromPhoenix;
  depositToPhoenix?: typeof depositToPhoenix;
  withdrawFromPacifica?: typeof withdrawFromPacifica;
  depositToPacifica?: typeof depositToPacifica;
  checkPolymarketWithdrawal?: typeof checkPolymarketWithdrawal;
  checkPolymarketDeposit?: typeof checkPolymarketDeposit;
  now?: () => number;
}

interface ResolvedMoveRunDependencies {
  save: typeof saveMoveRun;
  load: typeof loadMoveRuns;
  remove: typeof removeMoveRun;
  runSwapStep: typeof runSwapStep;
  withdrawPolymarketToSolana: typeof withdrawPolymarketToSolana;
  depositSolanaToPolymarket: typeof depositSolanaToPolymarket;
  withdrawFromPhoenix: typeof withdrawFromPhoenix;
  depositToPhoenix: typeof depositToPhoenix;
  withdrawFromPacifica: typeof withdrawFromPacifica;
  depositToPacifica: typeof depositToPacifica;
  checkPolymarketWithdrawal: typeof checkPolymarketWithdrawal;
  checkPolymarketDeposit: typeof checkPolymarketDeposit;
  now: () => number;
}

function resolveDeps(deps: MoveRunDependencies): ResolvedMoveRunDependencies {
  return {
    save: deps.save ?? saveMoveRun,
    load: deps.load ?? loadMoveRuns,
    remove: deps.remove ?? removeMoveRun,
    runSwapStep: deps.runSwapStep ?? runSwapStep,
    withdrawPolymarketToSolana: deps.withdrawPolymarketToSolana ?? withdrawPolymarketToSolana,
    depositSolanaToPolymarket: deps.depositSolanaToPolymarket ?? depositSolanaToPolymarket,
    withdrawFromPhoenix: deps.withdrawFromPhoenix ?? withdrawFromPhoenix,
    depositToPhoenix: deps.depositToPhoenix ?? depositToPhoenix,
    withdrawFromPacifica: deps.withdrawFromPacifica ?? withdrawFromPacifica,
    depositToPacifica: deps.depositToPacifica ?? depositToPacifica,
    checkPolymarketWithdrawal: deps.checkPolymarketWithdrawal ?? checkPolymarketWithdrawal,
    checkPolymarketDeposit: deps.checkPolymarketDeposit ?? checkPolymarketDeposit,
    now: deps.now ?? (() => Date.now()),
  };
}

/** The Solana wallet's USDC: `pacific.config`'s authority, the same mint the Phoenix and Pacifica legs read. */
const USDC_TOKEN: MoveRunToken = { address: USDC_MINT, decimals: USDC_DECIMALS, symbol: 'USDC' };

/** The wallet session's signing abilities, as booleans (#1061): the panel builds it from its useWallet(). */
export interface MoveSigners {
  signTransaction: boolean;
  signAndSendTransaction: boolean;
  signMessage: boolean;
  polymarketClient: boolean;
}

/**
 * The first step the wallet session cannot sign (#1061), or null when every
 * step has its signer. A swap and the Polymarket deposit need a local signer;
 * the Phoenix and Pacifica sends need either signer — the store builds a
 * sign-and-send from `signTransaction` (#1061) —; the Pacifica withdraw needs
 * the message signer; a Polymarket withdraw needs the client. The panel turns
 * the slider off before the swipe; the run store keeps its per-step guards.
 */
export function moveSignerGap(plan: MovePlan, signers: MoveSigners): MoveStep | null {
  if (!plan.ok) return null;
  for (const step of plan.steps) {
    if (step.kind === 'swap') {
      if (!signers.signTransaction) return step;
      continue;
    }
    if (step.kind === 'withdraw') {
      if (step.app === 'polymarket') {
        if (!signers.polymarketClient) return step;
      } else if (step.app === 'pacifica' ? !signers.signMessage : !signers.signTransaction && !signers.signAndSendTransaction) {
        return step;
      }
      continue;
    }
    if (step.app === 'polymarket') {
      if (!signers.signTransaction) return step;
    } else if (!signers.signTransaction && !signers.signAndSendTransaction) {
      return step;
    }
  }
  return null;
}

/** Plain one-liners the legs do not name themselves. */
const UNSUPPORTED_WALLET =
  'This wallet cannot sign this step. Connect a Solana wallet that supports Solana transactions.';
const POLYMARKET_NOT_CONNECTED = 'Polymarket is not connected. Sign in to Polymarket and try again.';
const NOTHING_ARRIVED = 'The step moved nothing. The money is still where it was.';
const UNSPECIFIED_STEP_FAILURE = 'This step failed. Nothing was lost.';
const CHECK_FAILED_MESSAGE = 'The step failed. Your money is where the record says.';

/** The failed balance-read copy (issue #1059); the string lives in move-errors.ts so the legs share it. */
export { BALANCE_READ_FAILED };

/** The nothing-to-check copy (issue #1060); the string lives in move-errors.ts, the panel reads it from here. */
export { NOTHING_TO_CHECK };

let state: MoveRunState = { run: null, phase: 'ready', error: null, feesUsd: null, doneAt: null, ranMs: null, refreshTick: 0 };
const listeners = new Set<() => void>();

/** The one snapshot the hook's useSyncExternalStore reads. */
export function moveRunSnapshot(): MoveRunState {
  return state;
}

export function subscribeMoveRun(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(next: Partial<MoveRunState>): void {
  state = { ...state, ...next, dismissal: next.dismissal };
  for (const listener of listeners) listener();
}

function bumpRefresh(): void {
  publish({ refreshTick: state.refreshTick + 1 });
}

// Never show the previous account's receipt during a wallet change.
export function snapshotForWallet(snapshot: MoveRunState, owner: string | null): MoveRunState {
  if (owner && (!snapshot.run || snapshot.run.solanaOwner === owner)) return snapshot;
  return { run: null, phase: 'ready', error: null, feesUsd: null, doneAt: null, ranMs: null, refreshTick: snapshot.refreshTick };
}

let requestedOwner: string | null = null;
let pendingLoad: (() => Promise<void>) | null = null;

function resumePendingLoad() {
  if (checking || drivingRunId || state.dismissal === 'pending' || !pendingLoad) return;
  const load = pendingLoad;
  pendingLoad = null;
  void load().catch(() => console.warn('[move] Could not restore wallet moves'));
}

let checking = false;
let drivingRunId: string | null = null;

// Profile may initiate a new move only. Wallet alone owns adoption and recovery.
function canClaimDriver(owner: string) {
  if (checking || state.dismissal === 'pending' || drivingRunId || loading || pendingLoad) return false;
  if (!state.run) return true;
  return !!state.run.solanaOwner && state.run.solanaOwner !== owner &&
    (state.phase === 'failed' || state.phase === 'done' ||
      state.run.failedAt != null || state.run.cancelledAt != null);
}

export async function checkNewMove(owner: string, deps: MoveRunDependencies = {}) {
  if (!canClaimDriver(owner)) return false;
  const saved = await resolveDeps(deps).load();
  return canClaimDriver(owner) && !saved.some(run => !run.solanaOwner || run.solanaOwner === owner);
}

/** Open a run on a planned move and drive it. Returns false when a run is already live or the plan was rejected. */
export async function startMoveRunFromPanel(
  plan: MovePlan,
  quote: MoveQuote,
  from: MovePlace,
  to: MovePlace,
  amountUi: number,
  context: MoveRunContext,
  deps: MoveRunDependencies = {},
  newMoveOnly?: () => boolean,
): Promise<boolean> {
  if (!plan.ok || !Number.isFinite(amountUi) || amountUi <= 0) return false;
  const resolved = resolveDeps(deps);
  if (newMoveOnly) {
    const owner = context.solanaAddress;
    if (!(await checkNewMove(owner, deps)) || !canClaimDriver(owner) || !newMoveOnly()) return false;
    // Replace only an inactive foreign receipt. Its persisted record remains intact.
    requestedOwner = owner;
    loadedOwner = owner;
  } else {
    if (state.run !== null || checking || drivingRunId) return false;
    await ensureMoveRunsLoaded(context, deps);
    if (state.run !== null || requestedOwner !== context.solanaAddress) return false;
  }
  const run = startMoveRun(plan, from, to, amountUi);
  run.solanaOwner = context.solanaAddress;
  if (plan.steps.some(step => step.kind === 'withdraw' && step.app === 'pacifica')) {
    run.pacificaOwner = context.solanaAddress;
  }
  const direction = predictionDirection(plan);
  if (direction && context.preview) {
    const { prediction, review } = context;
    const terms = quote.polymarket;
    if (!prediction || !review || !terms || !review.current() || !prediction.current() ||
        (direction === 'withdraw' && amountUi !== terms.amount) ||
        context.polymarketDepositWalletAddress?.toLowerCase() !== prediction.owner.wallet.toLowerCase()) return false;
    const { guard, owner } = prediction;
    const ready = () => prediction.current() && context.solanaAddress === requestedOwner;
    const result = await guard.start(transferIntent(owner), review.reviewedId, ready, async attempt => {
      const valid = () => attempt.current() && resolved.now() < review.expires && review.ordersCurrent?.() !== false;
      if (!valid() || !review.current() || !(await review.verify()) || !valid() || !review.current() ||
          state.run || drivingRunId || checking) return 'failed';
      run.polymarket = {
        owner, attemptId: attempt.id, direction, phase: 'preparing', expected: terms.received,
        amount: terms.amount, feeEstimate: terms.cost, minimum: terms.minimum, impact: terms.impact,
        expectedUnit: direction === 'deposit' ? 'pUSD' : 'USDC',
        destination: direction === 'deposit' ? owner.wallet : context.solanaAddress,
      };
      await resolved.save(run);
      if (!valid() || !review.current() || state.run || checking || drivingRunId) {
        run.polymarket.phase = 'failed';
        run.cancelledAt = 0;
        await resolved.save(run);
        await resolved.remove(run.id);
        return 'failed';
      }
      await attempt.beforeDispatch({ runId: run.id });
      if (!valid() || !review.current() || state.run || checking || drivingRunId) {
        run.polymarket.phase = 'failed';
        run.cancelledAt = 0;
        await resolved.save(run);
        await resolved.remove(run.id);
        return 'failed';
      }
      review.opened?.(run.id);
      publish({ run, phase: 'running', error: null, feesUsd: quote.fees.totalUsd, doneAt: null, ranMs: null });
      await driveRun(run, { ...context, authorization: { attempt, valid } }, resolved);
      if (run.unknownAt != null) return 'pending';
      if (run.failedAt != null || run.cancelledAt != null) return 'failed';
      return run.polymarket.phase === 'credited' && run.completed === run.steps.length ? 'completed' : 'pending';
    });
    return !!result && (result.state !== 'failed' || state.run != null);
  }
  publish({ run, phase: 'running', error: null, feesUsd: quote.fees.totalUsd, doneAt: null, ranMs: null });
  try {
    await resolved.save(run);
  } catch (error) {
    publish({ run: null, phase: 'ready' });
    throw error;
  }
  void driveRun(run, context, resolved);
  return true;
}

/** Retry a failed or stopped run, or run the unknown step's status check only. */
export async function retryMoveRun(context: MoveRunContext | null, deps: MoveRunDependencies = {}): Promise<void> {
  if (checking || drivingRunId || state.dismissal === 'pending') return;
  const run = state.run;
  if (run?.needsOutputReview || !run?.solanaOwner || run.solanaOwner !== context?.solanaAddress || run.solanaOwner !== requestedOwner) return;
  const resolved = resolveDeps(deps);
  if (run.polymarket && (!sameWallet(run.polymarket.owner, context.prediction?.owner) ||
      !context.prediction?.current())) return;
  if (run.unknownAt != null) {
    checking = true;
    try {
      await checkUnknownStep(run, context, resolved);
      const updated = state.run;
      if (run.polymarket && updated?.id === run.id && updated.unknownAt == null && context.prediction) {
        const { guard, owner, current } = context.prediction;
        await guard.check(transferIntent(owner), run.polymarket.attemptId, current, async row =>
          row.runId !== updated.id || updated.polymarket?.sourceDebitRisk ? 'pending'
            : updated.failedAt != null || updated.polymarket?.phase === 'failed'
            ? 'failed' : updated.polymarket?.phase === 'credited' ? 'completed' : 'pending');
      }
    } finally { checking = false; resumePendingLoad(); }
    return;
  }
  if (run.polymarket || (context.preview && predictionDirection(run))) return;
  if (needsNewPhoenixHold(run) || (run.failedAt == null && run.cancelledAt == null)) return;
  retryRun(run);
  run.failedMessage = undefined;
  publish({ phase: 'running', error: null });
  // driveRun persists the running step before any wallet request.
  void driveRun(run, context, resolved);
}

/**
 * The done panel's 3 s reset (#1050), and the Dismiss tap of the failed,
 * stopped and nothing-to-check states (#1060): forget the run and go back to
 * ready. The saved record is removed — a done run's record is already gone
 * (saveMoveRun drops it at the last settle), while a failed run's must not
 * survive, or the panel would refuse every new move. Refreshes the wallet
 * summary and balances; never signs or sends.
 */
export async function dismissMoveRun(deps: MoveRunDependencies = {}): Promise<void> {
  const run = state.run;
  if (!run || run.solanaOwner !== requestedOwner || checking || drivingRunId || state.dismissal === 'pending') return;
  const eligible = run.unknownAt != null ? !run.polymarket && run.nothingToCheck : state.phase === 'done' || state.phase === 'failed';
  if (!eligible) return;
  publish({ dismissal: 'pending' });
  try {
    await resolveDeps(deps).remove(run.id);
    if (state.run === run) {
      publish({ run: null, phase: 'ready', error: null, doneAt: null, ranMs: null, refreshTick: state.refreshTick + 1 });
    }
  } catch {
    if (state.run === run) publish({ dismissal: 'failed' });
  } finally {
    resumePendingLoad();
  }
}

const restored = new WeakSet<MoveRun>();
let loadedOwner: string | undefined;
let loading: Promise<MoveRun[]> | undefined;

// The old schema did not bind a run to its owner. Only recover an
// already-sent final bridge deposit whose original fee payer is provable.
// The deposit checker also verifies transfer authority, recipient and amount.
// Never resume an unsigned boundary or retry an ownerless failed leg.
async function ownedMove(runs: MoveRun[], context: MoveRunContext): Promise<MoveRun | undefined> {
  const owner = context.solanaAddress;
  const saved = runs.find(run => run.solanaOwner === owner &&
    (!run.polymarket || sameWallet(run.polymarket.owner, context.prediction?.owner)));
  // A process can exit between the shared ACK checkpoint and saving the
  // expanded Wallet receipt. Restore only the exact attempt and original run.
  if (saved?.polymarket?.withdrawal && saved.unknownAt != null && !saved.stepResults[saved.unknownAt] &&
      context.prediction?.current()) {
    const transfer = saved.polymarket;
    const rows = await context.prediction.guard.list(transfer.owner);
    const receipt = rows.find(row => row.kind === 'move' && row.id === transfer.attemptId && row.runId === saved.id);
    if (receipt?.transactionId && transfer.withdrawal && !transfer.withdrawal.transactionId) {
      saved.stepResults[saved.unknownAt] = receipt.transactionId;
      transfer.withdrawal = { ...transfer.withdrawal, transactionId: receipt.transactionId,
        transactionHash: receipt.transactionHash ?? null, status: 'SUBMITTED' };
      transfer.phase = 'accepted';
    }
  }
  if (saved) return saved;
  for (const run of runs) {
    const index = run.unknownAt;
    if (run.solanaOwner || index == null || index !== run.steps.length - 1 || index !== run.completed) continue;
    const step = run.steps[index];
    const signature = run.stepResults[index];
    if (step.kind !== 'deposit' || step.app !== 'polymarket' || !signature) continue;
    const tx = await boundedSolanaRpc(context.connection.getParsedTransaction(signature, {
      commitment: 'confirmed', maxSupportedTransactionVersion: 0,
    }));
    const payer = tx?.transaction.message.accountKeys[0];
    if (tx?.meta?.err === null && tx.transaction.signatures[0] === signature && payer?.signer && payer.pubkey.toBase58() === owner) {
      return { ...run, solanaOwner: owner, bridge: undefined };
    }
  }
  return undefined;
}

export async function ensureMoveRunsLoaded(context: MoveRunContext | null, deps: MoveRunDependencies = {}): Promise<void> {
  const resolved = resolveDeps(deps);
  requestedOwner = context?.solanaAddress ?? null;
  pendingLoad = null;
  if (!context) return;
  if (drivingRunId || checking || state.dismissal === 'pending') {
    pendingLoad = () => ensureMoveRunsLoaded(context, deps);
    return;
  }
  const loadKey = JSON.stringify([context.solanaAddress, context.prediction?.owner]);
  if (state.run?.solanaOwner && (state.run.solanaOwner !== context.solanaAddress ||
      (state.run.polymarket && !sameWallet(state.run.polymarket.owner, context.prediction?.owner)))) {
    publish({ run: null, phase: 'ready', error: null, doneAt: null, ranMs: null });
    loadedOwner = undefined;
  }
  if (state.run === null && loadedOwner !== loadKey) {
    loading ??= resolved.load().finally(() => { loading = undefined; });
    let saved: MoveRun | undefined;
    try {
      saved = await ownedMove(await loading, context);
    } catch (error) {
      if (requestedOwner === context.solanaAddress && !state.run) {
        publish({ phase: 'failed', error: 'Could not check previous moves' });
      }
      throw error;
    }
    if (requestedOwner !== context.solanaAddress || (context.prediction && !context.prediction.current())) return;
    loadedOwner = loadKey;
    if (!state.run && !saved && state.error) publish({ phase: 'ready', error: null });
    if (state.run === null && saved) {
      // A restored attempt never carries permission to continue, even with
      // the preview disabled after the original send.
      if (saved.polymarket || (context.preview && predictionDirection(saved))) {
        const interrupted = saved.steps[saved.completed];
        if (saved.polymarket?.phase === 'preparing' && interrupted?.kind !== 'swap' &&
            interrupted?.app === 'polymarket' && !saved.stepResults[saved.completed]) {
          // Both protected legs persist 'sending' before any possible send.
          saved.polymarket.phase = 'failed';
          saved.cancelledAt = saved.completed;
          saved.unknownAt = null;
          await resolved.save(saved);
          if (!context.prediction?.current() || state.run || requestedOwner !== context.solanaAddress) return;
        }
        if (saved.unknownAt == null && saved.failedAt == null && saved.cancelledAt == null) {
          saved.needsOutputReview = true;
          saved.failedAt = saved.completed;
          saved.failedMessage = 'Review the remaining steps before moving funds again.';
        }
        publish({ run: saved, phase: 'failed', error: null, feesUsd: null });
        return;
      }
      if (needsNewPhoenixHold(saved) && saved.failedAt == null && saved.cancelledAt == null) {
        if (saved.stepResults[0]) saved.unknownAt = 0;
        else {
          saved.failedAt = 0;
          saved.failedMessage = 'This withdrawal was interrupted before confirmation.';
        }
      }
      restored.add(saved);
      const paused = saved.needsOutputReview || needsNewPhoenixHold(saved)
        || saved.failedAt != null || saved.cancelledAt != null;
      publish({ run: saved, phase: paused ? 'failed' : 'running', error: null, feesUsd: null });
    }
  }
  const run = state.run;
  if (run?.needsOutputReview || !run?.solanaOwner || run.solanaOwner !== context.solanaAddress) return;
  // Reopening a receipt before its reset must not recheck a finished run.
  if (run.completed >= run.steps.length) return;
  if (run.polymarket || (context.preview && predictionDirection(run))) return;
  // Only a new confirmation can enter the first Phoenix withdrawal step.
  if (needsNewPhoenixHold(run)) return;
  // Other step boundaries (nothing in flight, no outcome) continue.
  if (run && run.unknownAt == null && run.failedAt == null && run.cancelledAt == null && run.runningStep == null && drivingRunId !== run.id) {
    void driveRun(run, context, resolved);
  }
}

// ---- the step loop ---------------------------------------------------------

// Intermediate Move steps always deliver USDC. A wallet-wide balance change
// can include unrelated credits, so a recovered run must prove the net from
// the previous signed transaction before authorizing any further spending.
async function recoveredUsdc(run: MoveRun, context: MoveRunContext): Promise<string | null> {
  const index = run.completed - 1;
  const leg = run.steps[index];
  const signature = run.stepResults[index];
  if (!signature || !(leg.kind === 'swap' || (leg.kind === 'withdraw' && leg.app === 'phoenix'))) return null;
  try {
    const tx = await boundedSolanaRpc(context.connection.getParsedTransaction(signature, {
      commitment: 'confirmed', maxSupportedTransactionVersion: 0,
    }));
    if (tx?.meta?.err !== null || tx.transaction.signatures[0] !== signature) return null;
    const keys = tx.transaction.message.accountKeys;
    if (!keys.some(key => key.signer && key.pubkey.toBase58() === context.solanaAddress)) return null;
    const { preTokenBalances, postTokenBalances } = tx.meta;
    if (!preTokenBalances || !postTokenBalances) return null;
    // Require complete, attributable rows. Newly created or closed accounts
    // without matching rows go to manual review rather than assuming zero.
    const amounts = (rows: typeof preTokenBalances) => {
      const byAccount = new Map<number, bigint>();
      for (const row of rows) {
        if (row.mint !== USDC_MINT) continue;
        if (!row.owner) return null;
        if (row.owner !== context.solanaAddress) continue;
        if (!keys[row.accountIndex] || byAccount.has(row.accountIndex)
          || row.uiTokenAmount.decimals !== USDC_DECIMALS || !/^\d+$/.test(row.uiTokenAmount.amount)) return null;
        byAccount.set(row.accountIndex, BigInt(row.uiTokenAmount.amount));
      }
      return byAccount;
    };
    const before = amounts(preTokenBalances);
    const after = amounts(postTokenBalances);
    if (!before || !after || before.size !== after.size) return null;
    let received = 0n;
    for (const [account, amount] of after) {
      const previous = before.get(account);
      if (previous == null) return null;
      received += amount - previous;
    }
    return received > 0n && received <= BigInt(Number.MAX_SAFE_INTEGER) ? received.toString() : null;
  } catch {
    return null;
  }
}

async function driveRun(run: MoveRun, context: MoveRunContext | null, deps: ResolvedMoveRunDependencies): Promise<void> {
  if (drivingRunId !== null || !run.solanaOwner || run.solanaOwner !== requestedOwner || run.solanaOwner !== context?.solanaAddress) return;
  drivingRunId = run.id;
  let arrivedAtomic: string | null = null;
  try {
    if (restored.has(run) && run.completed > 0 && !run.steps.slice(run.completed).some(step => step.kind === 'deposit' && step.app === 'pacifica')) {
      arrivedAtomic = await recoveredUsdc(run, context);
      if (arrivedAtomic === null) {
        // No new leg began. A previous stopped index would look in flight on reload.
        run.runningStep = null;
        run.needsOutputReview = true;
        try { await deps.save(run); } catch { console.warn('[move] Could not save review state'); }
        publish({ phase: 'failed', error: null });
        return;
      }
      run.heldAmountUi = fromAtomic(arrivedAtomic, USDC_DECIMALS);
      run.heldSymbol = 'USDC';
    }
    for (;;) {
      if (run.unknownAt != null) {
        // An unknown step is never re-run; only the checking tap decides.
        publish({ phase: 'failed', error: null });
        return;
      }
      if (requestedOwner !== run.solanaOwner) return;
      const index = beginStep(run);
      if (index === null) return;
      run.stepResults[index] = '';
      run.arrivalBaseline = undefined;
      run.lastValidBlockHeight = undefined;
      try {
        await deps.save(run);
      } catch {
        failStep(run);
        run.failedMessage = 'Could not save this move. Check device storage before retrying.';
        publish({ phase: 'failed', error: run.failedMessage });
        return;
      }
      publish({ phase: 'running', error: null });
      try {
        // Check the whole remaining path before moving any funds for a saved inbound run.
        // Already submitted work takes the checkUnknownStep path above.
        if (run.steps.slice(index).some(step => step.kind === 'deposit' && step.app === 'pacifica')) {
          throw new MoveStepFailed('deposit', 'Pacifica is exit only. Dismiss and choose a different destination.');
        }
        // Check before *any* new leg. Do not withdraw into a blocked swap or
        // deposit. Previously broadcast steps still reconcile above.
        const blocked = run.steps.slice(index).find(leg =>
          leg.kind === 'deposit' ? !allowsEntry(leg.app) : leg.kind === 'swap' && !allowsEntry('swap'));
        if (blocked) throw new MoveStepFailed(blocked.kind, 'This move is unavailable. Check your current balances.');
        // The step's 'before' read is part of the step (#1059): a failed read
        // fails the run before anything was signed, while after a send the
        // arrival reads inside executeStep turn a failed read — or a withdraw
        // that measurably arrived nothing — into MoveStepUnknown (Checking).
        const step = run.steps[index];
        if (run.steps.some(leg => leg.kind === 'withdraw' && leg.app === 'pacifica')
          && (!run.pacificaOwner || context?.solanaAddress !== run.pacificaOwner)) {
          throw new MoveStepFailed(step.kind, 'Check the original Pacifica wallet before continuing. Dismiss an unsigned move and start again.');
        }
        const before = await beforeBalances(run, index, context);
        if (step.kind !== 'deposit') {
          const mint = arrivalTokenFor(run, index).address;
          const amountUi = before.get(mint) ?? 0;
          if (!Number.isFinite(amountUi) || amountUi < 0) throw new MoveStepFailed(step.kind, BALANCE_READ_FAILED);
          run.arrivalBaseline = { index, mint, amountUi };
          if (step.kind === 'withdraw' && step.app === 'pacifica') run.pacificaBaseline = amountUi;
          await deps.save(run);
        }
        // A failed bridge can be dismissed while its source debit is still
        // unresolved. Check before any precursor too, on new and resumed runs.
        const direction = predictionDirection({ steps: run.steps.slice(index) });
        if (!run.polymarket && direction) {
          const session = context.prediction;
          const rows = session?.current() ? await session.guard.list(session.owner).catch(() => null) : null;
          if (!rows || !session?.current() || context.preview ||
              context.polymarketDepositWalletAddress?.toLowerCase() !== session.owner.wallet.toLowerCase() ||
              legacyConflict(rows, direction)) throw new MoveStepFailed(step.kind, recoveryRequired);
        }
        if (requestedOwner !== run.solanaOwner) throw new MoveStepCancelled();
        if (run.polymarket && !context.authorization?.valid()) throw new MoveStepCancelled();
        const settled = await executeStep(run, index, arrivedAtomic, before, context, deps);
        completeStep(run, settled.key, settled.held ?? undefined);
        // What the next step spends: the exact atomic output when the step
        // reported one, else the converted hold (never the quote).
        arrivedAtomic = nextArrivedAtomic(settled, run);
        try { await deps.save(run); } catch {
          // The durable running record remains check-only. The next step
          // must itself save the completed prefix before it can run.
          console.warn('[move] Could not save completed step');
        }
        bumpRefresh();
        if (run.completed >= run.steps.length) {
          publish({
            phase: 'done',
            error: null,
            doneAt: deps.now(),
            ranMs: Math.max(0, deps.now() - run.createdAt),
          });
          return;
        }
      } catch (error) {
        if (error instanceof MoveStepCancelled) {
          if (index === 0 && !run.polymarket) {
            // Nothing changed: the run is discarded and the panel goes back
            // to ready with no message.
            await deps.remove(run.id);
            publish({ run: null, phase: 'ready', error: null, doneAt: null, ranMs: null });
            return;
          }
          cancelStep(run);
          if (run.polymarket) run.polymarket.phase = 'failed';
          await deps.save(run);
          publish({ phase: 'failed', error: null });
          return;
        }
        if (error instanceof MoveStepUnknown) {
          markUnknown(run);
          // The check-only tap needs the step's tracking key later: the
          // signature, the relayer transfer id, or '' for a Pacifica
          // withdrawal (whose check is the balance). Never re-sent.
          if (run.stepResults[index] !== error.signature) run.lastValidBlockHeight = undefined;
          run.stepResults[index] = error.signature;
          try { await deps.save(run); } catch {
            // The running record is already durable; keep checking in memory.
            console.warn('[move] Could not save receipt');
          }
          publish({ phase: 'failed', error: null });
          return;
        }
        const message = error instanceof MoveStepFailed ? error.message : UNSPECIFIED_STEP_FAILURE;
        failStep(run);
        if (run.polymarket) run.polymarket.phase = 'failed';
        // The leg's plain message rides the record: a reopened run keeps its error line.
        run.failedMessage = message;
        await deps.save(run);
        bumpRefresh();
        publish({ phase: 'failed', error: message });
        return;
      }
    }
  } finally {
    if (drivingRunId === run.id) drivingRunId = null;
    resumePendingLoad();
  }
}

/** The failed step's plain message for the money line above the slider. */
export function moveRunErrorLine(run: MoveRun): string {
  if (run.cancelledAt != null && run.failedAt == null) return 'You cancelled this step. Nothing was sent.';
  return run.failedMessage ?? state.error ?? UNSPECIFIED_STEP_FAILURE;
}

/** The next step's arrive amount as an exact atomic string; null when no step follows. */
interface MoveStepSettled {
  key: string;
  held: MoveRunHeld | null;
  outputAtomic: string | null;
}

/** The next step's arrive amount as an exact atomic string; null when no step follows. */
function nextArrivedAtomic(settled: MoveStepSettled, run: MoveRun): string | null {
  if (run.completed >= run.steps.length) return null;
  const atomic = settled.outputAtomic != null && /^\d+$/.test(settled.outputAtomic) && BigInt(settled.outputAtomic) > 0n
    ? settled.outputAtomic
    : toAtomic(run.heldAmountUi, USDC_DECIMALS);
  return atomic === '0' ? null : atomic;
}

function requireAuthorization(context: MoveRunContext) {
  if (context.authorization && (!context.authorization.valid() || requestedOwner !== context.solanaAddress)) {
    throw new MoveStepCancelled();
  }
}

// A local signer cannot send. Check both sides of its prompt so an old
// account or expired review never hands signed bytes to the next adapter.
function reviewedSigner<T, R>(context: MoveRunContext, sign: (input: T) => Promise<R>) {
  return async (input: T) => {
    requireAuthorization(context);
    const result = await sign(input);
    requireAuthorization(context);
    return result;
  };
}

/**
 * The send the perps legs act through (#1061): the wallet's own
 * `signAndSendTransaction`, or — a Privy embedded wallet exposes none — one
 * built from `signTransaction`: sign with the wallet, then send the signed
 * bytes with the context's connection and return the signature string. The
 * legs are unchanged: once the send returns, their #1060 rule owns the
 * outcome (any later error is `MoveStepUnknown`).
 */
function contextSignAndSend(context: MoveRunContext, saveSignature: (signature: string, lastValidBlockHeight?: number) => Promise<void>) {
  const walletSend = context.signAndSendTransaction;
  if (walletSend) return async (transaction: unknown) => {
    requireAuthorization(context);
    // The running step is already durable. The wallet can broadcast before
    // returning a receipt, so only a clear user cancellation permits retry.
    let signature: string;
    try {
      signature = await walletSend(transaction);
    } catch (error) {
      const code = (error as { code?: unknown })?.code;
      if (String(code) === '4001' || /user (rejected|cancelled|denied|dismissed)/i.test(String(error))) {
        throw new MoveStepCancelled();
      }
      throw new MoveStepUnknown('');
    }
    if (!signature || typeof signature !== 'string') throw new MoveStepUnknown('');
    try { await saveSignature(signature); } catch { throw new MoveStepUnknown(signature); }
    return signature;
  };
  const sign = context.signTransaction;
  if (!sign) return null;
  return async (transaction: unknown) => {
    const { recentBlockhash, lastValidBlockHeight } = transaction as { recentBlockhash?: string; lastValidBlockHeight?: number };
    const signed = (await reviewedSigner(context, sign)(transaction)) as { signature: Uint8Array; recentBlockhash?: string; serialize(): Uint8Array };
    const wire = signed.serialize();
    if (signed.signature?.length !== 64) throw new Error('Missing signature');
    const signature = bs58.encode(signed.signature);
    await saveSignature(signature, recentBlockhash && signed.recentBlockhash === recentBlockhash ? lastValidBlockHeight : undefined);
    requireAuthorization(context);
    try {
      await boundedSolanaRpc(context.connection.sendRawTransaction(wire));
    } catch {
      throw new MoveStepUnknown(signature);
    }
    return signature;
  };
}

async function executeStep(
  run: MoveRun,
  index: number,
  arrivedAtomic: string | null,
  before: BalanceMap,
  context: MoveRunContext | null,
  deps: ResolvedMoveRunDependencies,
): Promise<MoveStepSettled> {
  if (!context) throw new MoveStepFailed(run.steps[index].kind, UNSUPPORTED_WALLET);
  const saveSignature = async (signature: string, lastValidBlockHeight?: number) => {
    if (lastValidBlockHeight && Number.isSafeInteger(lastValidBlockHeight) && lastValidBlockHeight > 0) {
      run.lastValidBlockHeight = lastValidBlockHeight;
    }
    run.stepResults[index] = signature;
    await deps.save(run);
  };
  const step = run.steps[index];
  switch (step.kind) {
    case 'withdraw': {
      // A withdraw always opens the move, so it spends the typed amount from the app's cash.
      const amountUi = run.amountUi;
      if (step.app === 'polymarket') {
        if (!context.polymarketClient) throw new MoveStepFailed('withdraw', POLYMARKET_NOT_CONNECTED);
        const authorization = context.authorization;
        const result = await deps.withdrawPolymarketToSolana({
          protectedMove: run.polymarket && authorization ? {
            transfer: run.polymarket,
            current: authorization.valid,
            beforeSubmit: async () => {
              if (!authorization.valid() || !(await context.review?.verify())) return false;
              await deps.save(run);
              return authorization.valid();
            },
            accepted: async ids => {
              run.stepResults[index] = ids.transactionId ?? '';
              await authorization.attempt.recordIds(ids);
              await deps.save(run);
            },
          } : undefined,
          client: context.polymarketClient as never,
          amountUsd: amountUi,
          solanaAddress: context.solanaAddress,
        });
        return { outputAtomic: null, ...(await walletArrival(result.transactionId, before, context)) };
      }
      // The perps withdraw acts through the wallet's send, or (#1061) the
      // Privy fallback built from `signTransaction`; without either signer
      // the step fails before anything was built.
      const send = contextSignAndSend(context, saveSignature);
      if (send == null) throw new MoveStepFailed('withdraw', UNSUPPORTED_WALLET);
      // The Phoenix (and Pacifica) send prompt opens inside this call: Confirming.
      const wallet = { address: context.solanaAddress, signAndSendTransaction: signPromptGate(send) };
      if (step.app === 'phoenix') {
        const { signature } = await deps.withdrawFromPhoenix({ amountUi, wallet, connection: legConnection(context) });
        return { outputAtomic: null, ...(await walletArrival(signature, before, context)) };
      }
      if (context.signMessage == null) throw new MoveStepFailed('withdraw', UNSUPPORTED_WALLET);
      const { requestedAt } = await deps.withdrawFromPacifica({
        amountUi,
        wallet,
        // The Pacifica withdrawal's prompt is the message signer: gate it too.
        signMessage: signPromptGate(reviewedSigner(context, context.signMessage)),
        connection: legConnection(context),
      });
      return { outputAtomic: null, ...(await walletArrival(String(requestedAt), before, context)) };
    }
    case 'swap': {
      const input = index === 0 && run.from.kind === 'token' ? run.from.token : USDC_TOKEN;
      const output = run.to.kind === 'token' ? run.to.token : USDC_TOKEN;
      const amountAtomic = index === 0
        ? toAtomic(run.amountUi, input.decimals)
        : arrivedAtomic ?? toAtomic(run.heldAmountUi, USDC_DECIMALS);
      if (BigInt(amountAtomic) <= 0n) throw new MoveStepFailed('swap', NOTHING_ARRIVED);
      if (context.signTransaction == null) throw new MoveStepFailed('swap', UNSUPPORTED_WALLET);
      const result = await deps.runSwapStep({
        beforeSubmit: async (signature, height) => {
          requireAuthorization(context);
          await saveSignature(signature, height);
          requireAuthorization(context);
        },
        inputMint: input.address,
        outputMint: output.address,
        amountAtomic,
        wallet: {
          address: context.solanaAddress,
          // The wallet prompt opens inside this call: the panel shows Confirming.
          signTransaction: signPromptGate(reviewedSigner(context, context.signTransaction)) as (transaction: VersionedTransaction) => Promise<VersionedTransaction>,
        },
        connection: context.connection,
      });
      let held: MoveRunHeld | null = null;
      if (result.outputAmountAtomic != null && /^\d+$/.test(result.outputAmountAtomic) && BigInt(result.outputAmountAtomic) > 0n) {
        held = { amountUi: fromAtomic(result.outputAmountAtomic, output.decimals), symbol: output.symbol };
      }
      return { key: result.signature, held: held ?? (await balancedDiffHeld(output, before, context, result.signature)), outputAtomic: result.outputAmountAtomic };
    }
    case 'deposit': {
      if (!allowsEntry(step.app)) throw new MoveStepFailed('deposit', 'Deposits are unavailable in this build.');
      if ((arrivedAtomic !== null && BigInt(arrivedAtomic) <= 0n) || (arrivedAtomic === null && run.heldAmountUi <= 0)) {
        throw new MoveStepFailed('deposit', NOTHING_ARRIVED);
      }
      const amountAtomic = arrivedAtomic ?? toAtomic(run.heldAmountUi, USDC_DECIMALS);
      const amountUi = fromAtomic(amountAtomic, USDC_DECIMALS);
      if (step.app === 'polymarket') {
        if (context.polymarketDepositWalletAddress == null || context.signTransaction == null) {
          throw new MoveStepFailed('deposit', POLYMARKET_NOT_CONNECTED);
        }
        if (run.polymarket) {
          const baseline = await context.prediction?.credit();
          if (baseline == null || !Number.isFinite(baseline) || baseline < 0 || !context.authorization?.valid() ||
              amountUi !== run.polymarket.amount || !(await context.review?.verify()) ||
              !context.authorization.valid()) throw new MoveStepCancelled();
          if (BigInt(toAtomic(before.get(USDC_MINT) ?? 0, USDC_DECIMALS)) < BigInt(amountAtomic)) {
            throw new MoveStepFailed('deposit', 'USDC balance changed. Review a smaller transfer.');
          }
          run.polymarket.depositBalance = baseline;
        }
        const result = await deps.depositSolanaToPolymarket({
          protectedMove: run.polymarket,
          depositWalletAddress: context.polymarketDepositWalletAddress,
          beforeBroadcast: async (signature, bridge, height) => {
            run.bridge = bridge;
            if (run.polymarket) {
              run.polymarket.phase = 'sending';
              run.polymarket.destination = context.polymarketDepositWalletAddress!;
              if (!context.authorization?.valid()) throw new MoveStepCancelled();
            }
            await saveSignature(signature, height);
            if (run.polymarket) {
              await context.authorization!.attempt.recordIds({ transactionHash: signature });
              if (!context.authorization?.valid()) throw new MoveStepCancelled();
            }
          },
          amountAtomic,
          balanceAtomic: toAtomic(before.get(USDC_MINT) ?? 0, USDC_DECIMALS),
          wallet: {
            address: context.solanaAddress,
            signTransaction: signPromptGate(reviewedSigner(context, context.signTransaction)) as SendUsdcSignTransaction,
          },
          connection: context.connection,
        });
        return { key: result.signature, held: { amountUi, symbol: 'USDC' }, outputAtomic: null };
      }
      // The perps deposit acts through the wallet's send, or (#1061) the
      // Privy fallback built from `signTransaction`; without either signer
      // the step fails before anything was built.
      const send = contextSignAndSend(context, saveSignature);
      if (send == null) throw new MoveStepFailed('deposit', UNSUPPORTED_WALLET);
      // The Phoenix/Pacifica deposit prompt opens inside this call: Confirming.
      const wallet = { address: context.solanaAddress, signAndSendTransaction: signPromptGate(send) };
      const leg = step.app === 'phoenix'
        ? deps.depositToPhoenix({ amountUi, wallet, connection: legConnection(context) })
        : context.signMessage == null
          ? Promise.reject(new MoveStepFailed('deposit', UNSUPPORTED_WALLET))
          : deps.depositToPacifica({ amountUi, wallet, connection: legConnection(context) });
      const { signature } = await leg;
      return { key: signature, held: { amountUi, symbol: 'USDC' }, outputAtomic: null };
    }
  }
}

/**
 * The wallet prompt gate: while the user's sign call is open, the panel
 * shows 'Confirming' instead of the step name. Every leg's sign goes through
 * it — the swap, the Polymarket deposit, the Phoenix/Pacifica sends, and the
 * Pacifica withdrawal's message prompt. A Polymarket withdraw signs inside
 * its bridge flow, which owns its own prompts — the step name stays.
 */
function signPromptGate<T, R>(sign: (transaction: T) => Promise<R>): (transaction: T) => Promise<R> {
  return async (transaction) => {
    publish({ phase: 'confirming' });
    try {
      return await sign(transaction);
    } finally {
      if (state.phase === 'confirming') publish({ phase: 'running' });
    }
  };
}

/**
 * What arrived in the Solana wallet from a withdraw: the USDC after minus
 * before, in the wallet's UI units (#1059). The send already happened — a
 * failed read marks the step unknown (Checking), and so does a confirmed
 * withdraw whose wallet shows nothing (or less) arrived: Retry can never
 * withdraw twice.
 */
async function walletArrival(key: string, before: BalanceMap, context: MoveRunContext): Promise<{ key: string; held: MoveRunHeld }> {
  let after: BalanceMap;
  try {
    after = await context.readBalances(context.solanaAddress);
  } catch (error) {
    console.warn('[move][run] arrival read failed:', error);
    throw new MoveStepUnknown(key);
  }
  const diff = (after.get(USDC_MINT) ?? 0) - (before.get(USDC_MINT) ?? 0);
  if (!Number.isFinite(diff) || diff <= 0) throw new MoveStepUnknown(key);
  return { key, held: { amountUi: diff, symbol: 'USDC' } };
}

/**
 * The output token's after-minus-before, the fallback when a swap reported
 * no output amount. The send already happened (#1059): a failed read marks
 * the step unknown (Checking); a read that shows the diff stayed flat keeps
 * the step checking until the credited amount is known.
 */
async function balancedDiffHeld(token: MoveRunToken, before: BalanceMap, context: MoveRunContext, sent: string): Promise<MoveRunHeld | null> {
  let after: BalanceMap;
  try {
    after = await context.readBalances(context.solanaAddress);
  } catch (error) {
    console.warn('[move][run] arrival read failed:', error);
    throw new MoveStepUnknown(sent);
  }
  const diff = (after.get(token.address) ?? 0) - (before.get(token.address) ?? 0);
  if (!Number.isFinite(diff) || diff <= 0) throw new MoveStepUnknown(sent);
  return { amountUi: diff, symbol: token.symbol };
}

/**
 * The step's 'before' balances, read through the context only. No wallet
 * context yields the empty map the no-sign guard needs; a failed read fails
 * the step before anything was signed (#1059).
 */
async function beforeBalances(run: MoveRun, index: number, context: MoveRunContext | null): Promise<BalanceMap> {
  if (!context) return new Map<string, number>();
  try {
    return await context.readBalances(context.solanaAddress);
  } catch (error) {
    console.warn('[move][run] balance read failed:', error);
    throw new MoveStepFailed(run.steps[index].kind, BALANCE_READ_FAILED);
  }
}

// ---- the checking tap ------------------------------------------------------

// A failed write must leave the displayed record check-only. Publishing a fresh
// snapshot also retires any tap retained from before the storage failure.
async function saveCheck(run: MoveRun, deps: ResolvedMoveRunDependencies) {
  try {
    await deps.save(run);
  } catch {
    publish({ error: 'Could not save the status. Check device storage and tap to check again.' });
    return false;
  }
  return true;
}

async function showNothingToCheck(run: MoveRun, deps: ResolvedMoveRunDependencies) {
  run.nothingToCheck = true;
  if (await saveCheck(run, deps)) publish({ run, error: null });
}

/**
 * One status check for the unknown step: Polymarket asks its status feeds,
 * a Solana step reads its saved signature's status (`getSignatureStatuses`,
 * #1060), and a Pacifica withdrawal (no signature) checks the wallet's USDC
 * balance. It never signs or sends again — not even when the check fails. A
 * confirmed result completes the step and the run continues; a failed result
 * (the chain reported a revert) becomes the failed state; anything else keeps
 * the checking state; a step with no key any check could use flips the
 * record to nothingToCheck (the NOTHING_TO_CHECK line + Dismiss in the
 * panel).
 */
async function checkUnknownStep(current: MoveRun, context: MoveRunContext | null, deps: ResolvedMoveRunDependencies): Promise<void> {
  const index = current.unknownAt;
  if (index == null) return;
  // completeStep writes into stepResults. Stage both until storage succeeds.
  const run = { ...current, stepResults: [...current.stepResults],
    ...(current.polymarket && { polymarket: { ...current.polymarket } }) };
  if (restored.has(current)) restored.add(run);
  const step = run.steps[index];
  const tracked = run.stepResults[index] ?? '';
  const pacifica = step.kind === 'withdraw' && step.app === 'pacifica';
  const baseline = run.arrivalBaseline;
  const before = baseline && baseline.index === index && baseline.mint === arrivalTokenFor(run, index).address
    && Number.isFinite(baseline.amountUi) && baseline.amountUi >= 0
    ? new Map([[baseline.mint, baseline.amountUi]]) : null;
  // A signature without a baseline cannot establish the output to spend.
  // A bridge deposit without a signature cannot be matched by amount alone.
  if (!pacifica && !tracked) {
    if (run.polymarket) return;
    if (!run.nothingToCheck) await showNothingToCheck(run, deps);
    return;
  }
  let outcome: PolymarketCheckOutcome | 'confirmed' | 'failed';
  let arrival: MoveRunHeld | null = null;
  if (step.kind !== 'swap' && step.app === 'polymarket') {
    if (step.kind === 'withdraw') {
      outcome = !context?.polymarketClient || !tracked
        ? 'pending'
        : await deps.checkPolymarketWithdrawal({ client: context.polymarketClient as never, transactionId: tracked,
          transfer: run.polymarket });
      // A confirmed withdraw must measurably have landed (#1059): a failed
      // arrival read or a flat wallet keeps the step checking.
      if (outcome === 'confirmed' && before && context && (run.polymarket || index + 1 === run.steps.length)) {
        try {
          arrival = (await walletArrival(tracked, before, context)).held;
          if (run.polymarket) {
            const amount = creditedAmount(run.polymarket, arrival.amountUi);
            if (amount === null) outcome = 'pending';
            else arrival = { amountUi: amount, symbol: 'USDC' };
          }
        } catch (readError) {
          console.warn('[move][check] arrival read failed:', readError);
          outcome = 'pending';
        }
      }
    } else {
      // The deposit's sent amount is what the record says the user held.
      outcome = !context?.polymarketDepositWalletAddress
        ? 'pending'
        : await deps.checkPolymarketDeposit({
          transfer: run.polymarket,
          depositWalletAddress: context.polymarketDepositWalletAddress,
          signature: tracked,
          lastValidBlockHeight: run.lastValidBlockHeight,
          connection: context.connection,
          owner: context.solanaAddress,
          bridge: run.bridge,
          intendedAmountUi: run.heldAmountUi,
          startedAt: run.createdAt,
        });
      if (outcome === 'confirmed' && run.polymarket) {
        run.polymarket.phase = 'bridging';
        const balance = await context?.prediction?.credit().catch(() => null);
        const baseline = run.polymarket.depositBalance;
        const amount = balance == null || baseline == null ? null : creditedAmount(run.polymarket, balance - baseline);
        if (amount === null) outcome = 'pending';
        else arrival = { amountUi: amount, symbol: 'pUSD' };
      }
    }
  } else if (step.kind === 'withdraw' && step.app === 'pacifica') {
    // Pacifica has no chain signature for the request. Never credit a pre-existing
    // wallet balance, another owner's funds, or a smaller unrelated transfer.
    if (run.pacificaBaseline == null || !run.pacificaOwner) {
      await showNothingToCheck(run, deps);
      return;
    }
    if (!context || context.solanaAddress !== run.pacificaOwner) return;
    const net = run.amountUi - 1;
    try {
      const balance = (await context.readBalances(context.solanaAddress)).get(USDC_MINT) ?? 0;
      if (!(net > 0 && balance >= run.pacificaBaseline + net)) return;
      arrival = { amountUi: net, symbol: 'USDC' };
      outcome = 'confirmed';
    } catch { return; }
  } else if (tracked !== '' && context != null) {
    // A Solana step with a signature: read its status once —
    // getSignatureStatuses with searchTransactionHistory, so a settled
    // transaction answers even after a restart. The chain's verdict decides
    // (#1060): err not null → failed, the transaction reverted (nothing
    // moved, Retry may run the leg); confirmed/finalized with err null →
    // confirmed, the run continues; a missing status or a failing read keeps
    // the checking state — confirmTransaction's long wait would turn a
    // timeout or an RPC outage into the money-safe Failed, whose Retry sends
    // the step again.
    try {
      const status = run.lastValidBlockHeight && !run.polymarket
        ? await checkSavedSend(context.connection, { signature: tracked, lastValidBlockHeight: run.lastValidBlockHeight })
        : await statusOf(context.connection, tracked);
      outcome = status === 'failed' || status === 'confirmed' ? status : 'pending';
    } catch (error) {
      console.warn('[move][check] signature status read failed:', error);
      outcome = 'pending';
    }
    if (outcome === 'confirmed' && before && step.kind !== 'deposit' && index + 1 === run.steps.length) {
      // The arrival read is never the thing that fails a step (#1059): after
      // a confirmed wait it only keeps the step checking, and a withdraw
      // that measurably arrived nothing stays checking too — nothing to
      // book until the payout lands.
      try {
        arrival = step.kind === 'withdraw'
          ? (await walletArrival(tracked, before, context)).held
          : await balancedDiffHeld(arrivalTokenFor(run, index), before, context, tracked);
      } catch (readError) {
        console.warn('[move][check] arrival read failed:', readError);
        outcome = 'pending';
      }
    }
  } else {
    outcome = 'pending';
  }

  if (run.polymarket && !context?.prediction?.current()) return;
  if (outcome === 'pending') {
    if (run.polymarket && (run.polymarket.phase !== current.polymarket?.phase ||
        run.polymarket.truncated !== current.polymarket?.truncated) && await saveCheck(run, deps))
      publish({ run });
    return;
  }
  run.nothingToCheck = undefined;
  if (outcome === 'failed') {
    run.unknownAt = null;
    if (run.runningStep == null) run.runningStep = index;
    failStep(run);
    if (run.polymarket) run.polymarket.phase = 'failed';
    run.failedMessage = run.polymarket?.sourceDebitRisk
      ? 'The source transfer was confirmed. A refund has not been verified. Do not send again.'
      : CHECK_FAILED_MESSAGE;
    run.runningStep = null;
    if (await saveCheck(run, deps)) {
      publish({ run, phase: 'failed', error: run.failedMessage, refreshTick: state.refreshTick + 1 });
    }
    return;
  }
  if (run.polymarket && step.kind !== 'swap' && step.app === 'polymarket' && !arrival) return;
  if (step.kind !== 'deposit' && !arrival && index + 1 === run.steps.length) {
    // Only a settled receipt can be dismissed when its exact output is
    // unavailable. A missing status never grants permission to move again.
    await showNothingToCheck(run, deps);
    return;
  }
  // A confirmed result completes the step and the run continues.
  run.unknownAt = null;
  if (run.runningStep == null) run.runningStep = index;
  restored.add(run);
  completeStep(run, tracked, arrival ?? undefined);
  if (run.polymarket && step.kind !== 'swap' && step.app === 'polymarket') {
    run.polymarket.phase = 'credited';
    run.polymarket.paid = arrival?.amountUi;
  }
  if ((run.polymarket || (context?.preview && predictionDirection(run))) && run.completed < run.steps.length) {
    // A background check can establish arrival. It cannot authorize a new leg.
    run.needsOutputReview = true;
    if (run.polymarket && run.polymarket.phase !== 'credited') {
      run.polymarket.phase = 'failed';
      run.failedMessage = 'The source step settled. No Polymarket transfer was sent.';
    }
    if (await saveCheck(run, deps)) publish({ run, phase: 'failed', error: null, refreshTick: state.refreshTick + 1 });
    return;
  }
  if (!await saveCheck(run, deps)) return;
  const refreshTick = state.refreshTick + 1;
  if (run.completed >= run.steps.length) {
    const doneAt = deps.now();
    publish({ run, phase: 'done', error: null, doneAt, ranMs: Math.max(0, doneAt - run.createdAt), refreshTick });
    return;
  }
  publish({ run, phase: 'running', error: null, refreshTick });
  void driveRun(run, context, deps);
}

/** The token whose balance grew from this step: the swap's output, or USDC. */
function arrivalTokenFor(run: MoveRun, index: number): MoveRunToken {
  const step = run.steps[index];
  return step.kind === 'swap' ? (run.to.kind === 'token' ? run.to.token : USDC_TOKEN) : USDC_TOKEN;
}

/** The runner's full connection seen through the legs' narrow surface: the runtime calls match. */
function legConnection(context: MoveRunContext): MoveLegConnection {
  return context.connection as unknown as MoveLegConnection;
}

// ---- numbers ---------------------------------------------------------------

/** A UI amount into an atomic digit string, read exactly (no Number drift below 2^53). */
function toAtomic(amountUi: number, decimals: number): string {
  if (!Number.isFinite(amountUi) || amountUi <= 0) return '0';
  return BigInt(Math.round(amountUi * 10 ** decimals)).toString();
}

function fromAtomic(atomic: string, decimals: number): number {
  if (!/^\d+$/.test(atomic)) return 0;
  return Number(BigInt(atomic)) / 10 ** decimals;
}

/** The module singleton back to its start, the same reset hook the other stateful modules carry. */
export function resetMoveRunStateForTests(): void {
  state = { run: null, phase: 'ready', error: null, feesUsd: null, doneAt: null, ranMs: null, refreshTick: 0 };
  listeners.clear();
  drivingRunId = null;
  requestedOwner = null;
  pendingLoad = null;
  loadedOwner = undefined;
  loading = undefined;
  checking = false;
}
