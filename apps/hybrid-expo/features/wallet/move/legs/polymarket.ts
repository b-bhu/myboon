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
import { sendUsdcOnSolana } from '@/features/wallet/send-transfer';
import {
  depositTransactionKey,
  isCompletedDepositEvidence,
  latestDepositTransaction,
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
  /** The client from `usePolymarketWallet()`; opaque to this module. */
  client: SecureClient;
  /** The pUSD amount to move out of Polymarket in human units, e.g. 25 = $25. */
  amountUsd: number;
  solanaAddress: string;
}

export interface PolymarketDepositLegInput {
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
  fetchDepositStatus(depositAddress: string): Promise<DepositBridgeTransaction[]>;
}

const pollDelay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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
  { client, amountUsd, solanaAddress }: PolymarketWithdrawLegInput,
  deps: PolymarketLegDeps = {},
): Promise<MovePolymarketWithdrawResult> {
  const resolved = await resolveDeps(deps);
  try {
    const prepared = await resolved.preparePolymarketWithdrawal(client, { amount: amountUsd, solanaAddress });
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
    if (err instanceof MoveStepFailed || err instanceof MoveStepUnknown) throw err;
    if (isSignatureRejected(err)) {
      console.warn('[move][withdraw] signature rejected:', err);
      throw new MoveStepCancelled();
    }
    console.warn('[move][withdraw]', err);
    throw new MoveStepFailed('withdraw', withdrawFailureMessage(err));
  }
}

export async function depositSolanaToPolymarket(
  { depositWalletAddress, amountAtomic, balanceAtomic, wallet, connection }: PolymarketDepositLegInput,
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
    baseline = await resolved.fetchDepositStatus(svm);
    hasStatusSnapshot = true;
  } catch (err) {
    console.warn('[move][deposit] baseline deposit status unavailable:', err);
  }
  const evidence: TrackedDepositEvidence = {
    chainId: resolved.solanaChainId,
    tokenAddress: resolved.solanaUsdcMint,
    tokenDecimals: USDC_TOKEN_DECIMALS,
    destinationChainId: resolved.polygonChainId,
    destinationTokenAddress: resolved.polymarketPusd,
    intendedAmount,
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
  });
  if (sendResult.status === 'cancelled') throw new MoveStepCancelled();
  if (sendResult.status === 'failed') {
    console.warn('[move][deposit] send failed at', sendResult.step, sendResult.message);
    throw new MoveStepFailed('deposit', POLYMARKET_DEPOSIT_FAILED_MESSAGE);
  }
  // A confirmed or unknown send both carry the signature. An unknown one (the
  // confirm timed out) is polled like a sent transfer; the poll cap decides.
  const { signature } = sendResult;

  for (let poll = 0; poll < POLYMARKET_MAX_POLLS; poll++) {
    await resolved.delay(POLYMARKET_POLL_MS);
    try {
      const transactions = await resolved.fetchDepositStatus(svm);
      const matching = matchingDepositTransactions(transactions, evidence);
      if (isCompletedDepositEvidence(latestDepositTransaction(matching))) return { signature };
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
  { client, transactionId }: { client: SecureClient; transactionId: string },
  deps: PolymarketLegDeps = {},
): Promise<PolymarketCheckOutcome> {
  if (!transactionId) return 'pending';
  const resolved = await resolveDeps(deps);
  try {
    const status = await resolved.fetchWithdrawalTransferStatus(client, transactionId);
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
  { depositWalletAddress, intendedAmountUi, startedAt }: { depositWalletAddress: string; intendedAmountUi: number; startedAt: number },
  deps: PolymarketLegDeps = {},
): Promise<PolymarketCheckOutcome> {
  const resolved = await resolveDeps(deps);
  try {
    const addresses = await resolved.fetchDepositAddresses(depositWalletAddress);
    const svm = addresses.svm ?? '';
    if (!svm) return 'pending';
    const transactions = await resolved.fetchDepositStatus(svm);
    // The baseline transfer keys of the original leg are gone after an app
    // restart, so the record's `startedAt` is the time bound instead: only a
    // bridge transaction created after the move began can be this deposit.
    const evidence: TrackedDepositEvidence = {
      chainId: resolved.solanaChainId,
      tokenAddress: resolved.solanaUsdcMint,
      tokenDecimals: USDC_TOKEN_DECIMALS,
      destinationChainId: resolved.polygonChainId,
      destinationTokenAddress: resolved.polymarketPusd,
      intendedAmount: intendedAmountUi,
      baselineTransactionKeys: [],
      hasStatusSnapshot: true,
      startedAt,
    };
    const matching = matchingDepositTransactions(transactions, evidence);
    return isCompletedDepositEvidence(latestDepositTransaction(matching)) ? 'confirmed' : 'pending';
  } catch (err) {
    console.warn('[move][check] deposit status fetch failed:', err);
    return 'pending';
  }
}
