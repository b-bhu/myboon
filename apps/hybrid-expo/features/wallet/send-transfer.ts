/**
 * Solana USDC transfer: build, sign, send, confirm — issue #824.
 *
 * Phone-side only: no MyBoon server call. The `Connection` and the sign-only
 * `signTransaction` are passed in by the caller (this file imports no Privy
 * code; nothing is signed without a confirmed swipe — the caller, #825, owns
 * that gate).
 *
 * A recipient with no USDC token account gets it created by the same
 * transaction and the sender pays the rent (owner decision, Nov 24/25).
 * `planSendUsdc` reports that cost so #825 can show it before the slider.
 *
 * A send whose result is not known (the confirm timed out, or the RPC failed
 * after the send went out) is kept as unresolved, with its signature and last
 * valid block height, for each (sender, recipient, amount). While one is
 * saved, a call with the same inputs never builds or sends again: it only asks
 * the chain (`checkUnresolvedSend`). The record clears when the chain confirms
 * the send, or when Solana rejected it, or when the blockhash has expired and
 * the chain has no record. A failure before the network accepted the send is
 * a plain failure, and a repeat runs the transfer again from the start (#1122).
 *
 * Amounts are atomic strings at SEND_USDC_DECIMALS (6). Developer-facing
 * messages only; user copy is #825's.
 */

import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { PublicKey, SendTransactionError, Transaction, type Connection, type SignatureStatus } from '@solana/web3.js';
import bs58 from 'bs58';
import { SEND_USDC_DECIMALS, SEND_USDC_MINT } from './send-panel.state';

const USDC_MINT = new PublicKey(SEND_USDC_MINT);

/** SPL token accounts (TOKEN_PROGRAM_ID) are 165 bytes of data. */
export const SPL_TOKEN_ACCOUNT_SIZE = 165;

/** Sign-only: the caller's wallet signs the built transaction, never sends. */
export type SendUsdcSignTransaction = (transaction: Transaction) => Promise<Transaction>;

export type SendResultStep = 'build' | 'sign' | 'send' | 'confirm';

/**
 * `unknown` (#1122): the network may already have the transfer, so it is
 * neither done nor failed. Only `checkUnresolvedSend` resolves it.
 */
export type SendResult =
  | { status: 'confirmed'; signature: string }
  | { status: 'cancelled' }
  | { status: 'unknown'; signature: string }
  | { status: 'failed'; step: SendResultStep; message: string; signature?: string };

export interface UsdcTransferInput {
  fromAddress: string;
  toAddress: string;
  amountAtomic: string;
  balanceAtomic: string;
  connection: Connection;
}

export interface SendUsdcPlan {
  needsRecipientAccount: boolean;
  rentLamports: number;
}

/** The sender's or recipient's USDC associated token account. */
export function usdcAssociatedTokenAddress(ownerAddress: string): PublicKey {
  return getAssociatedTokenAddressSync(
    USDC_MINT,
    new PublicKey(ownerAddress),
    false,
    TOKEN_PROGRAM_ID,
    ASSOCIATED_TOKEN_PROGRAM_ID,
  );
}

/** Atomic amounts are digit strings; anything else is a caller bug. */
function parseAtomic(label: string, atomic: string): bigint {
  if (!/^\d+$/.test(atomic)) {
    throw new Error(`${label} is not an atomic unsigned-integer string: ${JSON.stringify(atomic)}`);
  }
  return BigInt(atomic);
}

function failAt(step: SendResultStep, error: unknown, signature?: string): SendResult {
  const message = error instanceof Error ? error.message : String(error);
  return signature === undefined
    ? { status: 'failed', step, message }
    : { status: 'failed', step, message, signature };
}

/**
 * Pre-slider planning for #825: does the recipient need a USDC token account
 * created, and what would its rent cost? Amounts are parsed to reject a
 * malformed shape early; the over-balance rule is the send's, not the plan's.
 */
export async function planSendUsdc({
  toAddress,
  amountAtomic,
  balanceAtomic,
  connection,
}: UsdcTransferInput): Promise<SendUsdcPlan> {
  parseAtomic('amountAtomic', amountAtomic);
  parseAtomic('balanceAtomic', balanceAtomic);

  const recipientTokenAccount = usdcAssociatedTokenAddress(toAddress);
  if ((await connection.getAccountInfo(recipientTokenAccount)) !== null) {
    return { needsRecipientAccount: false, rentLamports: 0 };
  }
  const rentLamports = await connection.getMinimumBalanceForRentExemption(SPL_TOKEN_ACCOUNT_SIZE);
  return { needsRecipientAccount: true, rentLamports };
}

/** A send handed to the network whose result is not known yet (#1122). */
export interface UnresolvedSend {
  signature: string;
  /** Past this block height the send can no longer land. */
  lastValidBlockHeight: number;
}

/** Unresolved sends per `sender|recipient|amount`. Kept in memory only. */
const unresolvedSends = new Map<string, UnresolvedSend>();

export type SavedSendVerdict = 'confirmed' | 'failed' | 'unknown';

/** The signed transaction's first signature as base58, or null when the signer gives none. */
function firstSignatureText(signed: Transaction): string | null {
  try {
    const first = signed.signature;
    return first ? bs58.encode(first) : null;
  } catch {
    return null;
  }
}

function sendKey(fromAddress: string, toAddress: string, amountAtomic: string): string {
  return `${fromAddress}|${toAddress}|${amountAtomic}`;
}

/**
 * Asks the chain about one unresolved send. It never builds, signs or sends.
 * The block height is read first: a "not found" after that is final once the
 * height is past the send's last valid height. Any lookup error is 'unknown'.
 */
export async function checkSavedSend(connection: Connection, record: UnresolvedSend): Promise<SavedSendVerdict> {
  let height: number;
  try {
    height = await connection.getBlockHeight('confirmed');
  } catch {
    return 'unknown';
  }
  let status: SignatureStatus | null;
  try {
    [status] = (await connection.getSignatureStatuses([record.signature], { searchTransactionHistory: true })).value;
  } catch {
    return 'unknown';
  }
  if (status) {
    // Solana finished the transfer with an error: it did not move money.
    if (status.err !== null) return 'failed';
    // Only a confirmed or finalized success counts; a processed one is still unknown.
    return status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized'
      ? 'confirmed'
      : 'unknown';
  }
  return height > record.lastValidBlockHeight ? 'failed' : 'unknown';
}

/**
 * Resolves the unresolved send for these inputs, if one is saved. Confirmed
 * or failed clears the record; unknown keeps it. Null when none is saved.
 */
export async function checkUnresolvedSend({
  fromAddress,
  toAddress,
  amountAtomic,
  connection,
}: Pick<UsdcTransferInput, 'fromAddress' | 'toAddress' | 'amountAtomic' | 'connection'>): Promise<SendResult | null> {
  const key = sendKey(fromAddress, toAddress, amountAtomic);
  const record = unresolvedSends.get(key);
  if (!record) return null;
  const verdict = await checkSavedSend(connection, record);
  if (verdict === 'unknown') return { status: 'unknown', signature: record.signature };
  unresolvedSends.delete(key);
  return verdict === 'confirmed'
    ? { status: 'confirmed', signature: record.signature }
    : failAt('confirm', new Error('Solana did not complete the transfer.'), record.signature);
}

/**
 * Build, sign, send once and confirm one USDC transfer. Each failure step is
 * reported in the result; only a failure at `confirm` leaves a signature the
 * next same-input call must check before it sends again.
 */
export async function sendUsdcOnSolana({
  fromAddress,
  toAddress,
  amountAtomic,
  balanceAtomic,
  connection,
  signTransaction,
}: UsdcTransferInput & { signTransaction: SendUsdcSignTransaction }): Promise<SendResult> {
  const retryKey = sendKey(fromAddress, toAddress, amountAtomic);

  // An unresolved send for these inputs is checked, never rebuilt (#1122).
  // The chain answers; nothing is built, signed or sent on this call. The
  // check comes first: if that send landed, the balance has already dropped
  // and the over-balance rule below would wrongly fail the retry.
  if (unresolvedSends.has(retryKey)) {
    const checked = await checkUnresolvedSend({ fromAddress, toAddress, amountAtomic, connection });
    if (checked) return checked;
  }

  // Build, part 1: parse and the over-balance rule happen before any signer
  // or network use.
  let amount: bigint;
  try {
    amount = parseAtomic('amountAtomic', amountAtomic);
    const balance = parseAtomic('balanceAtomic', balanceAtomic);
    if (amount > balance) {
      throw new Error(`Send amount ${amountAtomic} exceeds the USDC balance ${balanceAtomic}.`);
    }
  } catch (error) {
    return failAt('build', error);
  }

  // Build, part 2: token accounts, instructions and a recent blockhash.
  let unsigned: Transaction;
  let blockhash: string;
  let lastValidBlockHeight: number;
  try {
    const { needsRecipientAccount } = await planSendUsdc({
      fromAddress,
      toAddress,
      amountAtomic,
      balanceAtomic,
      connection,
    });
    const sender = new PublicKey(fromAddress);
    const recipient = new PublicKey(toAddress);
    unsigned = new Transaction({ feePayer: sender });
    // Rent for the new account moves with the same transaction; the sender
    // is its fee payer, i.e. the rent payer.
    if (needsRecipientAccount) {
      unsigned.add(
        createAssociatedTokenAccountInstruction(
          sender,
          usdcAssociatedTokenAddress(toAddress),
          recipient,
          USDC_MINT,
          TOKEN_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID,
        ),
      );
    }
    unsigned.add(
      createTransferCheckedInstruction(
        usdcAssociatedTokenAddress(fromAddress),
        USDC_MINT,
        usdcAssociatedTokenAddress(toAddress),
        sender,
        amount,
        SEND_USDC_DECIMALS,
        undefined,
        TOKEN_PROGRAM_ID,
      ),
    );
    ({ blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash());
    unsigned.recentBlockhash = blockhash;
  } catch (error) {
    return failAt('build', error);
  }

  let signed: Transaction;
  try {
    signed = await signTransaction(unsigned);
  } catch {
    // A rejection, a cancel or any signer failure: nothing is sent.
    return { status: 'cancelled' };
  }

  let wire: Uint8Array;
  try {
    wire = signed.serialize();
  } catch (error) {
    return failAt('sign', error);
  }
  // The first signature names the transaction, when the signer gives one. It
  // is known before the network is asked; without it there is nothing to check.
  const expectedSignature = firstSignatureText(signed);

  let signature: string;
  try {
    // Exactly one send attempt per call; a retried send is a new call.
    signature = await connection.sendRawTransaction(wire);
  } catch (error) {
    // The RPC refused it outright, so it was never accepted and cannot land.
    if (error instanceof SendTransactionError) return failAt('send', error);
    // No signature to check later: a plain failure, as before.
    if (expectedSignature === null) return failAt('send', error);
    // Anything else (a timeout, a dropped connection) may still have reached
    // the network: the outcome is unknown, so it is checked, never sent again.
    unresolvedSends.set(retryKey, { signature: expectedSignature, lastValidBlockHeight });
    return { status: 'unknown', signature: expectedSignature };
  }

  try {
    const confirmed = await connection.confirmTransaction(
      { blockhash, lastValidBlockHeight, signature },
      'confirmed',
    );
    if (confirmed.value.err) {
      // Solana finished the transfer with an error: final, and nothing moved.
      return failAt(
        'confirm',
        new Error(`Solana rejected the transfer: ${JSON.stringify(confirmed.value.err)}`),
        signature,
      );
    }
  } catch {
    // Confirmation did not arrive: the send may still land, so it is checked
    // on chain (never sent again) until the chain resolves it.
    unresolvedSends.set(retryKey, { signature, lastValidBlockHeight });
    return { status: 'unknown', signature };
  }

  return { status: 'confirmed', signature };
}
