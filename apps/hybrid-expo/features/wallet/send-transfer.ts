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
import { PublicKey, SendTransactionError, Transaction, type Connection } from '@solana/web3.js';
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

export interface SendStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

type SendIdentity = Pick<UsdcTransferInput, 'fromAddress' | 'toAddress' | 'amountAtomic'>;
type SendInput = UsdcTransferInput & { signTransaction: SendUsdcSignTransaction } & (
  | { storage: SendStorage; onRecovery?: () => void; beforeBroadcast?: never }
  | { storage?: never; beforeBroadcast: (record: UnresolvedSend) => Promise<void> }
);

function sendKey({ fromAddress, toAddress, amountAtomic }: SendIdentity): string {
  return `wallet.send.v1|${fromAddress}|${toAddress}|${amountAtomic.replace(/^0+(?=\d)/, '')}`;
}

export async function readSavedSend(input: SendIdentity & { storage: SendStorage }): Promise<UnresolvedSend | null> {
  const raw = await input.storage.getItem(sendKey(input));
  if (raw === null) return null;
  const record = JSON.parse(raw);
  if (typeof record?.signature !== 'string' || bs58.decode(record.signature).length !== 64 ||
      !Number.isSafeInteger(record.lastValidBlockHeight) || record.lastValidBlockHeight <= 0) {
    throw new Error('Cannot read saved transfer');
  }
  return record;
}

export type SavedSendVerdict = 'confirmed' | 'failed' | 'unknown';
type StatusReader = Pick<Connection, 'getSignatureStatuses'>;

export async function statusOf(connection: StatusReader, signature: string): Promise<SavedSendVerdict | 'missing'> {
  const [status] = (await boundedSolanaRpc(connection.getSignatureStatuses([signature], { searchTransactionHistory: true }))).value;
  if (status === null) return 'missing';
  if (status?.confirmationStatus !== 'confirmed' && status?.confirmationStatus !== 'finalized') return 'unknown';
  if (status.err === undefined) return 'unknown';
  return status.err === null ? 'confirmed' : 'failed';
}

export async function boundedSolanaRpc<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([read, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error('Solana RPC timeout')), 15_000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

const pause = () => new Promise<void>(resolve => setTimeout(resolve, 1500));

/** HTTP only. An error or a missing transaction inside its validity window proves nothing. */
export async function checkSavedSend(connection: Connection, record: UnresolvedSend): Promise<SavedSendVerdict> {
  try {
    const result = await statusOf(connection, record.signature);
    if (result !== 'missing') return result;
    if (!(await boundedSolanaRpc(connection.getBlockHeight('confirmed')) > record.lastValidBlockHeight)) return 'unknown';
    for (let i = 0; i < 2; i++) {
      await pause();
      const recheck = await statusOf(connection, record.signature);
      if (recheck !== 'missing') return recheck;
    }
    return 'failed';
  } catch {
    return 'unknown';
  }
}

export async function pollSignature(connection: StatusReader, signature: string): Promise<SavedSendVerdict> {
  try {
    for (let i = 0; i < 20; i++) {
      if (i) await pause();
      const result = await statusOf(connection, signature);
      if (result === 'failed' || result === 'confirmed') return result;
    }
  } catch {
    return 'unknown';
  }
  return 'unknown';
}

async function clearRecord(storage: SendStorage, key: string) {
  // A failed cleanup leaves a check-only record for the next visit.
  try { await storage.removeItem(key); } catch { /* keep the guard */ }
}

type CheckInput = SendIdentity & { storage: SendStorage; connection: Connection };

async function checkRecord(input: CheckInput): Promise<SendResult | null> {
  const record = await readSavedSend(input);
  if (!record) return null;
  const verdict = await checkSavedSend(input.connection, record);
  if (verdict === 'unknown') return { status: 'unknown', signature: record.signature };
  await clearRecord(input.storage, sendKey(input));
  return verdict === 'confirmed'
    ? { status: 'confirmed', signature: record.signature }
    : failAt('confirm', new Error('Solana did not complete the transfer.'), record.signature);
}

// Coalesce simultaneous swipes, including a remount during signing.
const active = new Map<string, Promise<SendResult | null>>();

export async function checkUnresolvedSend(input: CheckInput): Promise<SendResult | null> {
  const key = sendKey(input);
  const busy = active.get(key);
  if (busy) return busy;
  const checking = checkRecord(input).finally(() => active.delete(key));
  active.set(key, checking);
  return checking;
}

export async function sendUsdcOnSolana(input: SendInput): Promise<SendResult> {
  const key = sendKey(input);
  const busy = active.get(key);
  if (busy) return await busy ?? failAt('build', 'Transfer check in progress');
  const sending = sendOnce(input).finally(() => active.delete(key));
  active.set(key, sending);
  return sending;
}

async function sendOnce(input: SendInput): Promise<SendResult> {
  const { fromAddress, toAddress, amountAtomic, balanceAtomic, connection, signTransaction, storage } = input;
  const key = sendKey(input);
  if (storage) {
    const checked = await checkRecord({ ...input, storage });
    if (checked) {
      input.onRecovery?.();
      return checked;
    }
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
  const bytes = signed.signature;
  if (!bytes || bytes.length !== 64) return failAt('sign', 'Missing transaction signature');
  const signature = bs58.encode(bytes);
  const record = { signature, lastValidBlockHeight };
  // Save before broadcast, including when the process dies during the RPC.
  if (storage) await storage.setItem(key, JSON.stringify(record));
  else await input.beforeBroadcast(record);

  try {
    await boundedSolanaRpc(connection.sendRawTransaction(wire));
  } catch (error) {
    if (!(error instanceof SendTransactionError) || !/simulation failed/i.test(error.message) ||
        /already processed/i.test(error.message)) return { status: 'unknown', signature };
    if (storage) await clearRecord(storage, key);
    return failAt('send', error);
  }

  const verdict = await pollSignature(connection, signature);
  if (verdict === 'unknown') return { status: 'unknown', signature };
  if (storage) await clearRecord(storage, key);
  return verdict === 'confirmed'
    ? { status: 'confirmed', signature }
    : failAt('confirm', 'Solana rejected the transfer', signature);
}
