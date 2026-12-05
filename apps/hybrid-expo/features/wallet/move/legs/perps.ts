/**
 * Move legs for Phoenix and Pacifica (issue #1047): the four step functions
 * the Move screen (#1050) runs, one per direction per app. Each function is
 * one self-contained leg that reuses the existing perps code and reports the
 * three Move outcomes (`../move-errors`): resolved with `{ signature }` (the
 * transaction confirmed on chain), `{ requestedAt }` (Pacifica withdrawal
 * accepted, funds not visible yet), rejected `MoveStepCancelled` (the user
 * backed out of the wallet prompt, nothing changed) or `MoveStepFailed`
 * (the leg ran and failed; the copy tells the user where their money is).
 *
 * Behaviour contract (issue #1047):
 * - `depositToPhoenix` / `withdrawFromPhoenix`: build with `buildPhoenixDeposit`
 *   / `buildPhoenixWithdraw` (`authority = wallet.address`, `amountUsdc =
 *   amountUi`) and send with `sendPhoenixBuiltTransaction`; resolve
 *   `{ signature }` once confirmed.
 * - `depositToPacifica`: one transaction with `buildDepositInstruction`;
 *   resolve `{ signature }` once confirmed.
 * - `withdrawFromPacifica`: read the wallet's Solana USDC balance (baseline),
 *   send `requestWithdrawal`, then poll that balance every 5 s up to 5 min
 *   until it is at least baseline + amountUi − 1 (the $1 fee). Resolves
 *   `{ requestedAt }`; timing out means the funds never became visible —
 *   `MoveStepUnknown` with `signature: ''` (there is no signature).
 * - Balance reads (#1059): a failed baseline read fails the step with
 *   `MoveStepFailed` and `BALANCE_READ_FAILED` — nothing was requested; a
 *   failed poll read skips that poll (the timeout still gives `MoveStepUnknown`).
 * - A Pacifica deposit below $1 (`Pacifica needs at least $1`) or a
 *   withdrawal of $1 or less (`Pacifica charges $1 to withdraw`) is refused
 *   before any wallet prompt.
 * - Once a leg holds a signature, any later error (#1060) is
 *   `MoveStepUnknown(signature)` — a failed confirm is a sent transaction whose
 *   outcome is unknown, never the money-safe `MoveStepFailed` (Retry would
 *   run the leg a second time); before the send, today's rules stay.
 * - Raw errors go to `console.warn` only; the leg surfaces the Move errors.
 *
 * Fixtures recorded live from the Phoenix API sit next to the test
 * (`__fixtures__/phoenix-*.json`) per wallet-move-flow.md §5 lesson 1.
 */

import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { PublicKey, Transaction } from '@solana/web3.js';
import { sendPhoenixBuiltTransaction, type PhoenixSignAndSendTransactionFn } from '@/features/perps/phoenix.execution';
import {
  buildPhoenixDeposit,
  buildPhoenixWithdraw,
} from '@/features/perps/phoenix.api';
import { buildDepositInstruction } from '@/features/perps/perps.deposit-api';
import { requestWithdrawal, type SignMessageFn } from '@/features/perps/perps.signed-api';
import { USDC_MINT } from '@/features/perps/pacific.config';
import { BALANCE_READ_FAILED, MoveStepCancelled, MoveStepFailed, MoveStepUnknown } from '../move-errors';

/** The wallet the legs act with: the funding Solana address plus its signer. */
export interface MovePerpsWallet {
  address: string;
  signAndSendTransaction: PhoenixSignAndSendTransactionFn;
}

/**
 * The connection surface the legs use, kept narrow so tests stub exactly
 * these calls: blockhash (building), confirmation (the step settles) and the
 * token-account read (the Pacifica withdrawal poll).
 */
export interface MoveLegConnection {
  getLatestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }>;
  confirmTransaction(signature: string, options?: { commitment?: string }): Promise<unknown>;
  getTokenAccountBalance(tokenAccount: PublicKey): Promise<{ value: { uiAmount: number | null } | null }>;
}

export interface MovePhoenixLegInput {
  /** The USDC amount in human units, e.g. 10 = $10. */
  amountUi: number;
  wallet: MovePerpsWallet;
  connection: MoveLegConnection;
}

export interface MovePacificaDepositLegInput {
  amountUi: number;
  wallet: MovePerpsWallet;
  connection: MoveLegConnection;
}

export interface MovePacificaWithdrawLegInput {
  amountUi: number;
  wallet: MovePerpsWallet;
  /** Message signer for the Pacifica signed API; `null` wallets fail inside. */
  signMessage: SignMessageFn;
  connection: MoveLegConnection;
}

/** A deposit/withdraw leg that settled on chain. */
export interface MoveLegSignature {
  signature: string;
}

/** A Pacifica withdrawal the app accepted; funds are not visible yet. */
export interface MovePacificaWithdrawResult {
  requestedAt: number;
}

export const PACIFICA_POLL_MS = 5000;
export const PACIFICA_TIMEOUT_MS = 300_000;

/** Pacifica's withdrawal $1 fee and the $1 floors of the issue contract. */
const PACIFICA_WITHDRAWAL_FEE = 1;
const PACIFICA_MIN_DEPOSIT = 1;

const PACIFICA_MIN_DEPOSIT_MESSAGE = 'Pacifica needs at least $1';
const PACIFICA_WITHDRAW_FEE_MESSAGE = 'Pacifica charges $1 to withdraw';
const PHOENIX_DEPOSIT_FAILED_MESSAGE = "Phoenix couldn't take this deposit. Your USDC is still in your Solana wallet.";
const PHOENIX_WITHDRAW_FAILED_MESSAGE = "Phoenix couldn't send the money. It is still in Phoenix.";
const PACIFICA_DEPOSIT_FAILED_MESSAGE = "Pacifica couldn't take this deposit. Your USDC is still in your Solana wallet.";
const PACIFICA_WITHDRAW_FAILED_MESSAGE = "Pacifica couldn't send the money. It is still in Pacifica.";

/** Seams so the fake-clock tests stay deterministic; defaults are production. */
export interface PacificaWithdrawDeps {
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const sleepDefault = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * User-cancel shapes: Solana wallets reuse EIP-1193 code 4001 for a rejected
 * prompt and Privy surfaces a dismissed prompt as cancel/reject text. A wrong
 * Cancelled would misreport "money is safe" as "user backed out", so the
 * match stays narrow and everything else becomes MoveStepFailed.
 */
function isWalletRejection(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { code?: unknown; message?: unknown };
  if (candidate.code === 4001 || candidate.code === '4001') return true;
  const message = typeof candidate.message === 'string' ? candidate.message : '';
  return /cancel|reject|denied|dismiss/i.test(message);
}

function moveLegError(step: 'deposit' | 'withdraw', message: string, err: unknown): Error {
  console.warn(`[move][${step}]`, err);
  if (isWalletRejection(err)) return new MoveStepCancelled();
  return new MoveStepFailed(step, message);
}

export async function depositToPhoenix({ amountUi, wallet, connection }: MovePhoenixLegInput): Promise<MoveLegSignature> {
  try {
    const builtTransaction = await buildPhoenixDeposit({ authority: wallet.address, amountUsdc: amountUi });
    const signature = await sendPhoenixBuiltTransaction({
      connection,
      walletAddress: wallet.address,
      builtTransaction,
      signAndSendTransaction: wallet.signAndSendTransaction,
    });
    // The signature exists: the deposit already went out (#1060). A failing
    // confirm — timeout, RPC down — is an unknown outcome now, never the
    // money-safe Failed, whose Retry would deposit a second time.
    try {
      await connection.confirmTransaction(signature, { commitment: 'confirmed' });
      return { signature };
    } catch (err) {
      console.warn('[move][deposit] confirm failed:', err);
      throw new MoveStepUnknown(signature);
    }
  } catch (err) {
    if (err instanceof MoveStepUnknown) throw err;
    throw moveLegError('deposit', PHOENIX_DEPOSIT_FAILED_MESSAGE, err);
  }
}

export async function withdrawFromPhoenix({ amountUi, wallet, connection }: MovePhoenixLegInput): Promise<MoveLegSignature> {
  try {
    const builtTransaction = await buildPhoenixWithdraw({ authority: wallet.address, amountUsdc: amountUi });
    const signature = await sendPhoenixBuiltTransaction({
      connection,
      walletAddress: wallet.address,
      builtTransaction,
      signAndSendTransaction: wallet.signAndSendTransaction,
    });
    // The signature exists: the withdraw already went out (#1060). A failing
    // confirm is an unknown outcome now, never the money-in-Phoenix Failed,
    // whose Retry would withdraw a second time.
    try {
      await connection.confirmTransaction(signature, { commitment: 'confirmed' });
      return { signature };
    } catch (err) {
      console.warn('[move][withdraw] confirm failed:', err);
      throw new MoveStepUnknown(signature);
    }
  } catch (err) {
    if (err instanceof MoveStepUnknown) throw err;
    throw moveLegError('withdraw', PHOENIX_WITHDRAW_FAILED_MESSAGE, err);
  }
}

export async function depositToPacifica({ amountUi, wallet, connection }: MovePacificaDepositLegInput): Promise<MoveLegSignature> {
  if (amountUi < PACIFICA_MIN_DEPOSIT) {
    throw new MoveStepFailed('deposit', PACIFICA_MIN_DEPOSIT_MESSAGE);
  }

  try {
    const depositor = new PublicKey(wallet.address);
    const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
    const transaction = new Transaction({
      feePayer: depositor,
      blockhash,
      lastValidBlockHeight,
    }).add(buildDepositInstruction(depositor, amountUi));

    const sent = await wallet.signAndSendTransaction(transaction);
    const signature = typeof sent === 'string' ? sent : sent?.signature;
    if (!signature) throw new Error('Pacifica deposit send did not return a signature');
    // The signature exists: the deposit already went out (#1060). A failing
    // confirm is an unknown outcome now, never the money-safe Failed, whose
    // Retry would deposit a second time.
    try {
      await connection.confirmTransaction(signature, { commitment: 'confirmed' });
      return { signature };
    } catch (err) {
      console.warn('[move][deposit] confirm failed:', err);
      throw new MoveStepUnknown(signature);
    }
  } catch (err) {
    if (err instanceof MoveStepUnknown) throw err;
    throw moveLegError('deposit', PACIFICA_DEPOSIT_FAILED_MESSAGE, err);
  }
}

export async function withdrawFromPacifica(
  { amountUi, wallet, signMessage, connection }: MovePacificaWithdrawLegInput,
  deps: PacificaWithdrawDeps = {},
): Promise<MovePacificaWithdrawResult> {
  const sleep = deps.sleep ?? sleepDefault;
  const now = deps.now ?? (() => Date.now());

  if (amountUi <= PACIFICA_WITHDRAWAL_FEE) {
    throw new MoveStepFailed('withdraw', PACIFICA_WITHDRAW_FEE_MESSAGE);
  }

  // The baseline read guards the request (#1059): a failed read fails the
  // step before anything is requested — nothing signed, nothing at risk.
  let baseline: number;
  try {
    baseline = await readWalletUsdc(connection, wallet.address);
  } catch (error) {
    console.warn('[move][withdraw]', error);
    throw new MoveStepFailed('withdraw', BALANCE_READ_FAILED);
  }

  try {
    await requestWithdrawal(amountUi, wallet.address, signMessage);
    const requestedAt = now();

    const target = baseline + amountUi - PACIFICA_WITHDRAWAL_FEE;
    const deadline = now() + PACIFICA_TIMEOUT_MS;
    for (;;) {
      await sleep(PACIFICA_POLL_MS);
      let reached = false;
      try {
        reached = (await readWalletUsdc(connection, wallet.address)) >= target;
      } catch (pollError) {
        // A failed poll read skips that poll: the deadline still ends the
        // wait as unknown, never as a failed withdraw (#1059).
        console.warn('[move][withdraw] poll read failed:', pollError);
      }
      if (reached) return { requestedAt };
      if (now() >= deadline) throw new MoveStepUnknown('');
    }
  } catch (err) {
    if (err instanceof MoveStepUnknown) throw err;
    throw moveLegError('withdraw', PACIFICA_WITHDRAW_FAILED_MESSAGE, err);
  }
}

/**
 * The wallet's Solana USDC: the balance of its USDC token account (#1059). A
 * missing account means the wallet side is empty (a response with no value
 * reads as 0, not an error); any other read failure throws.
 */
async function readWalletUsdc(connection: MoveLegConnection, owner: string): Promise<number> {
  const tokenAccount = getAssociatedTokenAddressSync(new PublicKey(USDC_MINT), new PublicKey(owner));
  const response = await connection.getTokenAccountBalance(tokenAccount);
  return response?.value?.uiAmount ?? 0;
}
