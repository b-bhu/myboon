/**
 * Move legs for Polymarket (issue #1046): the two step functions the Move
 * screen (#1050) runs, one per direction. Each reuses Polymarket's existing
 * bridge code and reports the Move outcomes (`../move-errors`):
 *
 * - `withdrawPolymarketToSolana`: `preparePolymarketWithdrawal` →
 *   `submitPreparedWithdrawal` → poll `fetchWithdrawalTransferStatus` every
 *   5 s up to 10 min. The pUSD transfer is final-success at
 *   `STATE_CONFIRMED`; `STATE_FAILED`/`STATE_INVALID` are final failure;
 *   `STATE_NEW`/`STATE_EXECUTED`/`STATE_MINED` keep polling. A prompt
 *   rejection is `MoveStepCancelled`; the 10 min cap without a final state is
 *   `MoveStepUnknown` with the relayer transaction id, and so is every later
 *   error once the withdrawal is submitted (#1060) — Retry must never submit
 *   a second withdrawal after a status-read outage.
 * - `depositSolanaToPolymarket`: read `fetchDepositAddresses(depositWalletAddress).svm`,
 *   snapshot the existing deposit feed, send Solana USDC to it with
 *   `sendUsdcOnSolana`, then poll `fetchDepositStatus(svm)` until a completed
 *   bridge transaction matches this send (`depositTracking.ts` matching).
 *   Timeout → `MoveStepUnknown` with the send's signature; a rejected prompt
 *   is `MoveStepCancelled` (`sendUsdcOnSolana` reports that as `cancelled`).
 *
 * `deps` carries the Polymarket functions, the delay and the chain/token
 * constants so the fake-clock tests inject replays and never load
 * `features/polymarket/polymarket.api`: its `@polymarket/client` import
 * graph cannot be resolved in the `tsx --test` runner
 * (ERR_PACKAGE_PATH_NOT_EXPORTED), so the defaults load the module lazily
 * (`await import`). The app always uses the defaults, i.e. the real bridge
 * code. Raw errors go to `console.warn` only.
 *
 * The signature-rejection check mirrors the `user_rejected` rule of
 * `features/polymarket/polymarket/errors.ts` (plus the wallet code 4001) as
 * a local function; importing that module at runtime would load
 * `@polymarket/client` here too.
 *
 * Fixtures recorded live from api.myboon.tech sit next to the test
 * (`__fixtures__/polymarket-*.json`) per wallet-move-flow.md §5 lesson 1.
 */

import type { Connection } from '@solana/web3.js';
import type { SecureClient, TransactionHandle } from '@polymarket/client';
import type {
  BridgeDepositAddresses,
  DepositBridgeTransaction,
  PreparedWithdrawal,
  WithdrawalTransferStatus,
} from '@/features/polymarket/polymarket.api';
import type {
  SendUsdcSignTransaction,
} from '@/features/wallet/send-transfer';
import type { MoveRun } from '../move-plan';
import { reviewedWithdrawal, type Transfer } from '@/features/polymarket/moveTransfer';
import { createPreparedWithdrawal, markWithdrawalSubmitted, markWithdrawalSubmitting,
  reconcileWithdrawalTracking } from '@/features/polymarket/withdrawalTracking';
import { usdcAssociatedTokenAddress, sendUsdcOnSolana, checkSavedSend, statusOf } from '@/features/wallet/send-transfer';
import {
  depositTransactionKey,
  isCompletedDepositEvidence,
  matchingDepositTransactions,
} from '@/features/polymarket/depositTracking';
import type { TrackedDepositEvidence } from '@/features/polymarket/depositTracking';
import { MoveStepCancelled, MoveStepFailed, MoveStepUnknown } from '../move-errors';

export const POLYMARKET_POLL_MS = 5000;
export const POLYMARKET_TIMEOUT_MS = 600_000;
/** The finite poll cap: 10 min / 5 s = 120 checks, then the leg gave up. */
export const POLYMARKET_MAX_POLLS = POLYMARKET_TIMEOUT_MS / POLYMARKET_POLL_MS;

const USDC_TOKEN_DECIMALS = 6;

/** The withdraw relayer states from fetchWithdrawalTransferStatus. */
const RELAYER_SUCCESS = 'STATE_CONFIRMED';
const RELAYER_FAILURES = ['STATE_FAILED', 'STATE_INVALID'];

/** Withdraw is refused before anything moves for these quote messages; their text goes to the user. */
const MINIMUM_WITHDRAWAL_PATTERN = /^Minimum withdrawal is \$\d/u;
const SWAP_IMPACT_PATTERN = /^Bridge swap impact is /u;

const POLYMARKET_DEPOSITS_UNAVAILABLE = 'Polymarket deposits are unavailable right now.';
const POLYMARKET_WITHDRAW_FAILED_MESSAGE = "Polymarket couldn't send the money. Nothing left Polymarket.";
const POLYMARKET_DEPOSIT_FAILED_MESSAGE = "Polymarket couldn't take this deposit. Your USDC is still in your Solana wallet.";

/** Chain/token constants of the two legs, mirroring polymarket.api exports. */
const SOLANA_CHAIN_ID = '1151111081099710';
const POLYGON_CHAIN_ID = '137';
const SOLANA_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const POLYMARKET_PUSD = '0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb';

/** The user's Solana wallet: the funding address plus the USDC signer. */
export interface MovePolymarketWallet {
  address: string;
  signTransaction: SendUsdcSignTransaction;
}

export interface PolymarketWithdrawLegInput {
  protectedMove?: {
    transfer: Transfer; beforeSubmit(): Promise<boolean>; current(): boolean;
    accepted(ids: { transactionId?: string; transactionHash?: string }): Promise<void>;
  };
  /** The client from `usePolymarketWallet()`; opaque to this module. */
  client: SecureClient;
  /** The pUSD amount to move out of Polymarket in human units, e.g. 25 = $25. */
  amountUsd: number;
  solanaAddress: string;
}

export interface PolymarketDepositLegInput {
  protectedMove?: Transfer;
  beforeBroadcast: (signature: string, bridge: NonNullable<MoveRun['bridge']>, height: number) => Promise<void>;
  /** The wallet whose Polymarket deposit addresses are derived (`tradingAddress ?? polygonAddress`). */
  depositWalletAddress: string;
  /** Atomic (6-decimals digit strings): the USDC amount and the wallet's balance. */
  amountAtomic: string;
  balanceAtomic: string;
  wallet: MovePolymarketWallet;
  connection: Connection;
}

/** A withdrawal accepted by the relayer; outcome tracked by its transfer id. */
export interface MovePolymarketWithdrawResult {
  transactionId: string;
}

/** A deposit the bridge recorded as completed on the Polymarket side. */
export interface MovePolymarketDepositResult {
  signature: string;
}

/**
 * The seam for the fake-clock tests (`{ sleep, now }` precedent in
 * `legs/perps.ts`): the Polymarket functions, the delay and the chain/token
 * constants. Optional; every default is the production value.
 */
export interface PolymarketLegDeps {
  preparePolymarketWithdrawal?: PolymarketApiModule['preparePolymarketWithdrawal'];
  submitPreparedWithdrawal?: PolymarketApiModule['submitPreparedWithdrawal'];
  fetchWithdrawalTransferStatus?: PolymarketApiModule['fetchWithdrawalTransferStatus'];
  fetchDepositAddresses?: PolymarketApiModule['fetchDepositAddresses'];
  fetchDepositStatus?: PolymarketApiModule['fetchDepositStatus'];
  delay?: (ms: number) => Promise<void>;
  solanaChainId?: string;
  polygonChainId?: string;
  solanaUsdcMint?: string;
  polymarketPusd?: string;
}

/**
 * Only the functions the legs call from `features/polymarket/polymarket.api`,
 * stated manually so the deps seam can type-check without loading
 * `@polymarket/client` in the node test runner.
 */
interface PolymarketApiModule {
  preparePolymarketWithdrawal(client: SecureClient, params: { amount: number; solanaAddress: string }): Promise<PreparedWithdrawal>;
  submitPreparedWithdrawal(client: SecureClient, prepared: PreparedWithdrawal): Promise<TransactionHandle>;
  fetchWithdrawalTransferStatus(client: SecureClient, transactionId: string): Promise<WithdrawalTransferStatus>;
  fetchDepositAddresses(walletAddress: string): Promise<BridgeDepositAddresses>;
  fetchDepositStatus(depositAddress: string, strict?: boolean, recent?: (truncated: boolean) => void): Promise<DepositBridgeTransaction[]>;
}

const pollDelay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// The Wallet proxy supports the newest page only. A missing row, even on a
// complete page, never proves failure. Positive proof requires the source ID.
function recent(transfer?: Transfer) {
  return transfer && ((truncated: boolean) => { transfer.truncated = truncated; });
}

function polymarketModuleNeeded(deps: PolymarketLegDeps): boolean {
  return deps.preparePolymarketWithdrawal === undefined
    || deps.submitPreparedWithdrawal === undefined
    || deps.fetchWithdrawalTransferStatus === undefined
    || deps.fetchDepositAddresses === undefined
    || deps.fetchDepositStatus === undefined;
}

/**
 * Defaults: the real Polymarket module, loaded lazily and only when a
 * function dep is missing, so importing this module or running the injected
 * tests (tests, the run record) never triggers the unresolvable
 * `@polymarket/client` graph. Metro supports the dynamic import.
 */
async function resolveDeps(deps: PolymarketLegDeps): Promise<Required<PolymarketLegDeps>> {
  const api = polymarketModuleNeeded(deps)
    ? await import('@/features/polymarket/polymarket.api')
    : null;
  const fromModule = <K extends keyof PolymarketApiModule>(key: K): PolymarketApiModule[K] => {
    const injected = deps[key];
    if (injected !== undefined) return injected as PolymarketApiModule[K];
    if (api === null) throw new Error(`Polymarket leg deps missing: ${key}`);
    return api[key];
  };
  return {
    preparePolymarketWithdrawal: fromModule('preparePolymarketWithdrawal'),
    submitPreparedWithdrawal: fromModule('submitPreparedWithdrawal'),
    fetchWithdrawalTransferStatus: fromModule('fetchWithdrawalTransferStatus'),
    fetchDepositAddresses: fromModule('fetchDepositAddresses'),
    fetchDepositStatus: fromModule('fetchDepositStatus'),
    delay: deps.delay ?? pollDelay,
    solanaChainId: deps.solanaChainId ?? SOLANA_CHAIN_ID,
    polygonChainId: deps.polygonChainId ?? POLYGON_CHAIN_ID,
    solanaUsdcMint: deps.solanaUsdcMint ?? SOLANA_USDC_MINT,
    polymarketPusd: deps.polymarketPusd ?? POLYMARKET_PUSD,
  };
}

/**
 * User-cancel shapes for the EVM transfer prompt, mirroring
 * `polymarket.errors.ts`'s `user_rejected` rule. Anything else is a real
 * failure: a wrong `MoveStepCancelled` would tell the user they backed out
 * when the transfer actually failed.
 */
function isSignatureRejected(err: unknown): boolean {
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (code === 4001 || code === '4001') return true;
  }
  const text = err instanceof Error ? err.message : String(err ?? '');
  return /user rejected|request rejected by user|cancelled signing|denied signature|signature cancelled|user cancelled|action cancelled|dismissed|4001/iu.test(text);
}

/**
 * The withdraw contract: the bridge minimum and the swap-impact refusals
 * surface their own message (they are user-input checks, the same text the
 * modals show); every other failure keeps the money-safe copy.
 */
function withdrawFailureMessage(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err ?? '');
  if (MINIMUM_WITHDRAWAL_PATTERN.test(text) || SWAP_IMPACT_PATTERN.test(text)) return text;
  return POLYMARKET_WITHDRAW_FAILED_MESSAGE;
}

export async function withdrawPolymarketToSolana(
  { client, amountUsd, solanaAddress, protectedMove }: PolymarketWithdrawLegInput,
  deps: PolymarketLegDeps = {},
): Promise<MovePolymarketWithdrawResult> {
  const resolved = await resolveDeps(deps);
  try {
    const prepared = await resolved.preparePolymarketWithdrawal(client, { amount: amountUsd, solanaAddress });
    if (protectedMove) {
      const { transfer } = protectedMove;
      if (prepared.amount !== amountUsd || prepared.solanaAddress !== solanaAddress ||
          prepared.asset.chainId !== resolved.solanaChainId || prepared.asset.token.address !== resolved.solanaUsdcMint ||
          !reviewedWithdrawal(prepared.quote, transfer, amountUsd)) {
        throw new MoveStepFailed('withdraw', 'Bridge quote changed. Review the withdrawal again.');
      }
      transfer.excluded = (await resolved.fetchDepositStatus(prepared.bridgeAddress, true, recent(transfer))).map(depositTransactionKey);
      transfer.withdrawal = markWithdrawalSubmitting(createPreparedWithdrawal({
        amount: amountUsd, recipientAddress: solanaAddress, bridgeAddress: prepared.bridgeAddress, quote: prepared.quote,
      }));
      transfer.phase = 'sending';
      if (!(await protectedMove.beforeSubmit()) || !protectedMove.current()) throw new MoveStepCancelled();
      let id = '';
      try {
        const handle = await resolved.submitPreparedWithdrawal(client, prepared);
        id = handle.transactionId ?? '';
        transfer.withdrawal = markWithdrawalSubmitted(transfer.withdrawal, handle.transactionId, handle.transactionHash);
        transfer.phase = 'accepted';
        await protectedMove.accepted({ transactionId: id || undefined, transactionHash: handle.transactionHash ?? undefined });
      } catch (error) {
        // A response can be lost after the relay has accepted the transfer.
        if (transfer.phase === 'sending' && error && typeof error === 'object' &&
            (('code' in error && String(error.code) === '4001') ||
              ('name' in error && error.name === 'CancelledSigningError'))) throw new MoveStepCancelled();
      }
      throw new MoveStepUnknown(id);
    }
    const handle = await resolved.submitPreparedWithdrawal(client, prepared);
    const transactionId = handle.transactionId ? String(handle.transactionId) : '';

    // The withdrawal is submitted (a transaction id is held, #1060): every
    // later error is MoveStepUnknown(transactionId) — a status-fetch outage
    // must never surface as the money-safe Failed, whose Retry submits a
    // second withdrawal. The relayer's own final failure state stays Failed:
    // the bridge reported a reverted transfer, so nothing moved and Retry
    // may run the leg.
    try {
      for (let poll = 0; poll < POLYMARKET_MAX_POLLS; poll++) {
        await resolved.delay(POLYMARKET_POLL_MS);
        const status = await resolved.fetchWithdrawalTransferStatus(client, transactionId);
        if (status.state === RELAYER_SUCCESS) {
          return { transactionId: status.transactionId || transactionId };
        }
        if (RELAYER_FAILURES.includes(status.state)) {
          console.warn('[move][withdraw] relayer reports', status.state, status.errorMessage);
          throw new MoveStepFailed('withdraw', POLYMARKET_WITHDRAW_FAILED_MESSAGE);
        }
        // STATE_NEW / STATE_EXECUTED / STATE_MINED (and any unnamed state) keep polling.
      }
      throw new MoveStepUnknown(transactionId);
    } catch (err) {
      if (err instanceof MoveStepFailed || err instanceof MoveStepUnknown) throw err;
      console.warn('[move][withdraw] status read failed after submit:', err);
      throw new MoveStepUnknown(transactionId);
    }
  } catch (err) {
    if (err instanceof MoveStepFailed || err instanceof MoveStepUnknown || err instanceof MoveStepCancelled) throw err;
    if (isSignatureRejected(err)) {
      console.warn('[move][withdraw] signature rejected:', err);
      throw new MoveStepCancelled();
    }
    console.warn('[move][withdraw]', err);
    throw new MoveStepFailed('withdraw', withdrawFailureMessage(err));
  }
}

export async function depositSolanaToPolymarket(
  { depositWalletAddress, amountAtomic, balanceAtomic, wallet, connection, beforeBroadcast, protectedMove }: PolymarketDepositLegInput,
  deps: PolymarketLegDeps = {},
): Promise<MovePolymarketDepositResult> {
  const resolved = await resolveDeps(deps);

  let svm = '';
  try {
    const addresses = await resolved.fetchDepositAddresses(depositWalletAddress);
    svm = addresses.svm ?? '';
  } catch (err) {
    console.warn('[move][deposit] deposit addresses unavailable:', err);
  }
  if (!svm) throw new MoveStepFailed('deposit', POLYMARKET_DEPOSITS_UNAVAILABLE);

  const intendedAmount = Number(BigInt(amountAtomic)) / 10 ** USDC_TOKEN_DECIMALS;
  const startedAt = Date.now();
  let baseline: DepositBridgeTransaction[] = [];
  let hasStatusSnapshot = false;
  try {
    baseline = await resolved.fetchDepositStatus(svm, !!protectedMove, recent(protectedMove));
    hasStatusSnapshot = true;
  } catch (err) {
    console.warn('[move][deposit] baseline deposit status unavailable:', err);
  }
  if (protectedMove && !hasStatusSnapshot) throw new MoveStepFailed('deposit', POLYMARKET_DEPOSITS_UNAVAILABLE);
  const evidence: TrackedDepositEvidence = {
    chainId: resolved.solanaChainId,
    tokenAddress: resolved.solanaUsdcMint,
    tokenDecimals: USDC_TOKEN_DECIMALS,
    destinationChainId: resolved.polygonChainId,
    destinationTokenAddress: resolved.polymarketPusd,
    intendedAmount,
    sourceAtomic: amountAtomic,
    baselineTransactionKeys: baseline.map(depositTransactionKey),
    hasStatusSnapshot,
    startedAt,
  };

  const sendResult = await sendUsdcOnSolana({
    fromAddress: wallet.address,
    toAddress: svm,
    amountAtomic,
    balanceAtomic,
    connection,
    signTransaction: wallet.signTransaction,
    beforeBroadcast: ({ signature, lastValidBlockHeight }) => beforeBroadcast(signature, {
      svm, startedAt, amountAtomic, baselineTransactionKeys: evidence.baselineTransactionKeys,
    }, lastValidBlockHeight),
  });
  if (sendResult.status === 'cancelled') throw new MoveStepCancelled();
  if (sendResult.status === 'failed') {
    console.warn('[move][deposit] send failed at', sendResult.step, sendResult.message);
    throw new MoveStepFailed('deposit', POLYMARKET_DEPOSIT_FAILED_MESSAGE);
  }
  // A confirmed or unknown send both carry the signature. An unknown one (the
  // confirm timed out) is polled like a sent transfer; the poll cap decides.
  const { signature } = sendResult;
  if (protectedMove) throw new MoveStepUnknown(signature);

  for (let poll = 0; poll < POLYMARKET_MAX_POLLS; poll++) {
    try {
      await resolved.delay(POLYMARKET_POLL_MS);
      const transactions = await resolved.fetchDepositStatus(svm);
      const matching = matchingDepositTransactions(transactions, evidence);
      if (matching.length !== 1 || !isCompletedDepositEvidence(matching[0])) continue;
      if (sendResult.status === 'confirmed' || (await statusOf(connection, signature)) === 'confirmed') return { signature };
    } catch (err) {
      // The deposit feed blips are transient; the poll cap settles the outcome.
      console.warn('[move][deposit] deposit status fetch failed:', err);
    }
  }
  throw new MoveStepUnknown(signature);
}

/**
 * One-shot status checks for the Move checking state (issue #1050): the tap
 * that re-runs an unknown step calls exactly these, never the leg again. The
 * same relayer states and the same deposit evidence rules as the legs report
 * `confirmed`, keep `pending` (the panel stays in the checking state), or
 * `failed`. Read-only: nothing is signed or sent again.
 */

export type PolymarketCheckOutcome = 'confirmed' | 'pending' | 'failed';

export async function checkPolymarketWithdrawal(
  { client, transactionId, transfer }: { client: SecureClient; transactionId: string; transfer?: Transfer },
  deps: PolymarketLegDeps = {},
): Promise<PolymarketCheckOutcome> {
  if (!transactionId) return 'pending';
  const resolved = await resolveDeps(deps);
  try {
    const status = await resolved.fetchWithdrawalTransferStatus(client, transactionId);
    if (transfer) {
      const tracking = transfer.withdrawal;
      if (!tracking || transactionId !== tracking.transactionId || status.transactionId !== transactionId ||
          (tracking.transactionHash && status.transactionHash && tracking.transactionHash !== status.transactionHash)) {
        return 'pending';
      }
      if (RELAYER_FAILURES.includes(status.state)) return 'failed';
      if (status.state !== RELAYER_SUCCESS) return 'pending';
      transfer.phase = 'bridging';
      const hash = tracking.transactionHash ?? status.transactionHash;
      if (!hash || !transfer.excluded) return 'pending';
      // Require this withdrawal's original route, not a wallet-wide increase,
      // equal amount or a relayer confirmation by itself.
      const matching = (await resolved.fetchDepositStatus(tracking.bridgeAddress, true, recent(transfer))).filter(row =>
        row.txHash?.toLowerCase() === hash.toLowerCase() && row.fromChainId === resolved.polygonChainId &&
        row.fromTokenAddress?.toLowerCase() === resolved.polymarketPusd.toLowerCase() &&
        row.fromAmountBaseUnit === String(Math.round(tracking.amount * 1e6)) &&
        row.toChainId === resolved.solanaChainId && row.toTokenAddress === resolved.solanaUsdcMint &&
        !transfer.excluded!.includes(depositTransactionKey(row)));
      transfer.withdrawal = reconcileWithdrawalTracking(tracking, matching.length === 1 ? matching : [], status);
      if (matching.length === 1 && matching[0].status === 'FAILED' && transfer.withdrawal.status === 'FAILED') {
        transfer.sourceDebitRisk = true;
        return 'failed';
      }
      return transfer.withdrawal.status === 'COMPLETED' ? 'confirmed' : 'pending';
    }
    if (status.state === RELAYER_SUCCESS) return 'confirmed';
    if (RELAYER_FAILURES.includes(status.state)) return 'failed';
    // STATE_NEW / STATE_EXECUTED / STATE_MINED (and unnamed states) keep checking.
    return 'pending';
  } catch (err) {
    console.warn('[move][check] withdrawal status fetch failed:', err);
    return 'pending';
  }
}

export async function checkPolymarketDeposit(
  { depositWalletAddress, intendedAmountUi, startedAt, bridge, signature, connection, owner, lastValidBlockHeight, transfer }: {
    transfer?: Transfer;
    depositWalletAddress: string; intendedAmountUi: number; startedAt: number;
    lastValidBlockHeight?: number; bridge?: MoveRun['bridge']; signature: string; connection: Connection; owner: string;
  },
  deps: PolymarketLegDeps = {},
): Promise<PolymarketCheckOutcome> {
  const resolved = await resolveDeps(deps);
  try {
    const addresses = await resolved.fetchDepositAddresses(depositWalletAddress);
    const svm = addresses.svm ?? '';
    if (!svm || !signature || (bridge && bridge.svm !== svm)) return 'pending';
    const source = lastValidBlockHeight && !transfer
      ? await checkSavedSend(connection, { signature, lastValidBlockHeight })
      : await statusOf(connection, signature);
    if (source === 'failed' && bridge) return 'failed';
    if (source !== 'confirmed') return 'pending';
    if (transfer && transfer.phase === 'sending') transfer.phase = 'accepted';
    const atomic = bridge?.amountAtomic ?? String(Math.round(intendedAmountUi * 1e6));
    // Older records saved only the signature. Prove the original recipient
    // and sender from the checked SPL transfer before trusting the bridge.
    if (!bridge) {
      const tx = await connection.getParsedTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
      if (!tx || tx.meta?.err !== null || !tx.blockTime || !tx.transaction.message.instructions.some(ix => {
        if (!('parsed' in ix) || ix.program !== 'spl-token' || ix.parsed.type !== 'transferChecked') return false;
        const info = ix.parsed.info;
        return info.authority === owner && info.destination === usdcAssociatedTokenAddress(svm).toBase58()
          && info.mint === resolved.solanaUsdcMint && info.tokenAmount.amount === atomic;
      })) return 'pending';
      startedAt = Math.max(startedAt, tx.blockTime * 1000);
    }
    const transactions = await resolved.fetchDepositStatus(svm, !!transfer, recent(transfer));
    const evidence: TrackedDepositEvidence = {
      chainId: resolved.solanaChainId,
      tokenAddress: resolved.solanaUsdcMint,
      tokenDecimals: USDC_TOKEN_DECIMALS,
      destinationChainId: resolved.polygonChainId,
      destinationTokenAddress: resolved.polymarketPusd,
      intendedAmount: intendedAmountUi,
      sourceAtomic: atomic,
      baselineTransactionKeys: bridge?.baselineTransactionKeys ?? [],
      hasStatusSnapshot: !!bridge,
      startedAt: bridge?.startedAt ?? startedAt,
    };
    const matching = matchingDepositTransactions(transactions, evidence)
      .filter(row => !transfer || row.txHash === signature);
    if (transfer && matching.length === 1 && matching[0].status === 'FAILED') {
      transfer.sourceDebitRisk = true;
      return 'failed';
    }
    return matching.length === 1 && isCompletedDepositEvidence(matching[0]) ? 'confirmed' : 'pending';
  } catch (err) {
    console.warn('[move][check] deposit status fetch failed:', err);
    return 'pending';
  }
}
