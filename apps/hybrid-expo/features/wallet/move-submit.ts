/**
 * Move sign and submit — issue #816.
 *
 * `submitMoveQuote` is the pure, testable submit function: the quote's
 * untouched step (`quote.step`, Relay's whole steps array passed through by
 * the API) goes to the injected `sign`, and the Relay request id leaves this
 * function only on a confirmed send — a cancelled or failed attempt returns
 * without one for the caller to keep. The caller (#817's poller) keeps the id.
 *
 * `signMoveStep` is the production signer: the signing path recorded on #812
 * — Relay's standard v0 build, signed with the session's sign-only Solana
 * signer (Privy's embedded wallet records the path, `usePrivyWallet.ts`;
 * external MWA wallets resolve through the same `useWallet()` seam) — and a
 * send to Solana. Everything networky arrives as deps (send-transfer.ts's
 * seam pattern): the `Connection`, the signer and the session's Solana
 * address, so nothing is signed or sent outside a confirmed swipe (the panel
 * owns that gate).
 *
 * The #812 condition is enforced in code: the step must compile with Relay's
 * own address-lookup tables into a v0 message that actually carries them. A
 * static build (fewer than one resolved lookup) breaks 1232 bytes on JUP and
 * WETH routes and never goes on the wire — refused before any prompt.
 * A Base (EVM-origin) quote has no authorized signing path yet: its steps
 * carry EVM fields, parse to no Solana step, and the move fails without
 * sending or prompting.
 */

import {
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  type AddressLookupTableAccount,
  type Connection,
} from '@solana/web3.js';
import type { WalletMoveQuote } from '@myboon/shared/wallet-move';

/** What the wallet prompt produced: signed, or the person turned it down. */
export type MoveSignOutcome = { ok: true } | { ok: false; reason: 'cancelled' };

/** The phone-side signer for one quote's untouched step (the #812 path). */
export type MoveStepSigner = (step: unknown) => Promise<MoveSignOutcome>;

export type MoveSubmitResult =
  | { ok: true; requestId: string }
  | { ok: false; reason: 'cancelled' | 'failed' };

/**
 * Pure submit function (issue #816): run the quote's step through `sign`.
 * Only a confirmed send hands the quote's Relay request id back for the
 * caller to keep; a cancel or failure never carries one.
 */
export async function submitMoveQuote(quote: WalletMoveQuote, sign: MoveStepSigner): Promise<MoveSubmitResult> {
  try {
    const outcome = await sign(quote.step);
    return outcome.ok ? { ok: true, requestId: quote.requestId } : { ok: false, reason: 'cancelled' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/** One Relay instruction as the step carries it: full account keys, hex data. */
interface RelayStepInstruction {
  programId: string
  data: string
  keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[]
}

/** A Solana step item: Relay's instruction set plus its lookup-table keys. */
interface SolanaStepData {
  instructions: RelayStepInstruction[]
  addressLookupTableAddresses: string[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const HEX = /^[0-9a-fA-F]*$/;

/**
 * The one Solana signing step inside the quote's untouched steps array. A
 * Solana-origin quote has exactly one item whose data carries Relay's
 * instruction set and the lookup tables it built from; zero or several items
 * (an EVM-origin quote has none) parse to null — the phone must guess
 * nothing. Malformed content of the found step throws at build time.
 */
export function findSolanaStepData(step: unknown): SolanaStepData | null {
  if (!Array.isArray(step)) return null;
  let found: SolanaStepData | null = null;
  for (const entry of step) {
    if (!isRecord(entry) || !Array.isArray(entry.items)) continue;
    for (const item of entry.items) {
      const data = isRecord(item) && isRecord(item.data) ? item.data : null;
      if (!data || !Array.isArray(data.instructions) || data.instructions.length === 0) continue;
      if (!Array.isArray(data.addressLookupTableAddresses)) continue;
      if (found) return null;
      const instructions: RelayStepInstruction[] = data.instructions.map((raw) => {
        if (!isRecord(raw) || !isString(raw.programId) || !Array.isArray(raw.keys) || raw.keys.length === 0) {
          throw new Error('The quote step carries a malformed instruction.');
        }
        if (!isString(raw.data) || !HEX.test(raw.data) || raw.data.length % 2 !== 0) {
          throw new Error('The quote step carries a malformed instruction payload.');
        }
        return {
          programId: raw.programId,
          data: raw.data,
          keys: raw.keys.map((key) => {
            if (!isRecord(key) || !isString(key.pubkey)) {
              throw new Error('The quote step carries a malformed instruction account.');
            }
            // Relay's build facts come as `isWritable` (live quotes); `writable`
            // is the schema's other documented spelling for the same fact.
            return {
              pubkey: key.pubkey,
              isSigner: key.isSigner === true,
              isWritable: key.isWritable === true || key.writable === true,
            };
          }),
        };
      });
      const tables = data.addressLookupTableAddresses.map((address) => {
        if (!isString(address)) throw new Error('The quote step carries a malformed lookup-table address.');
        return address;
      });
      found = { instructions, addressLookupTableAddresses: tables };
    }
  }
  return found;
}

function buildStepTransaction(
  stepData: SolanaStepData,
  payer: PublicKey,
  blockhash: string,
  tables: AddressLookupTableAccount[],
): VersionedTransaction {
  const instructions = stepData.instructions.map((instruction) => new TransactionInstruction({
    programId: new PublicKey(instruction.programId),
    data: Buffer.from(instruction.data, 'hex'),
    keys: instruction.keys.map(({ pubkey, isSigner, isWritable }) => ({
      pubkey: new PublicKey(pubkey),
      isSigner,
      isWritable,
    })),
  }));
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions });
  return new VersionedTransaction(message.compileToV0Message(tables));
}

export interface MoveStepSignDeps {
  /** Resolves Relay's lookup tables and the blockhash, and sends the signed transaction. */
  connection: Connection;
  /**
   * The session's sign-only Solana signer (the #812 path; `useWallet()` hands
   * Privy's or the MWA wallet's). Null signs nothing — the move fails before
   * any prompt.
   */
  signTransaction: ((transaction: VersionedTransaction) => Promise<VersionedTransaction>) | null;
  /** The Solana address this session signs and pays from. */
  userAddress: string;
}

/**
 * The production signer: build the quote's Solana step as Relay's standard v0
 * transaction (compressed with Relay's lookup tables), sign it with the
 * session's signer and send it. A thrown error maps to the failed state; a
 * prompt the person turned down maps to cancelled — nothing is sent either
 * way (send-transfer.ts's seam rule at this same call).
 */
export function signMoveStep({ connection, signTransaction, userAddress }: MoveStepSignDeps): MoveStepSigner {
  return async (step) => {
    if (!signTransaction) throw new Error('This session has no Solana signer to sign the move.');

    const stepData = findSolanaStepData(step);
    if (stepData === null) throw new Error('The quote carries no Solana signing step.');

    const payer = new PublicKey(userAddress);
    // Every required signature must be this session's: the phone can add only
    // the payer's, so Relay's build must require nobody else to sign.
    const signers = new Set<string>();
    for (const instruction of stepData.instructions) {
      for (const key of instruction.keys) {
        if (key.isSigner) signers.add(key.pubkey);
      }
    }
    if (signers.size !== 1 || !signers.has(payer.toBase58())) {
      throw new Error('The quote step asks for a signature this session cannot add.');
    }

    const tables = (await Promise.all(
      stepData.addressLookupTableAddresses.map(async (address) => {
        const result = await connection.getAddressLookupTable(new PublicKey(address));
        const table = result && 'value' in result ? result.value : result;
        if (!table) throw new Error(`Relay's lookup table did not resolve: ${address}`);
        return table;
      }),
    )) as AddressLookupTableAccount[];

    const { blockhash } = await connection.getLatestBlockhash();
    const transaction = buildStepTransaction(stepData, payer, blockhash, tables);
    // The #812 spike condition: only the build Relay's own tables compress
    // goes on the wire. A static message (no address-table lookups) breaks
    // 1232 bytes on JUP and WETH routes — refused before any prompt.
    if (transaction.message.addressTableLookups.length === 0) {
      throw new Error('The quote build came out static; Relay\u2019s lookup tables compressed nothing.');
    }

    let signed: VersionedTransaction;
    try {
      signed = await signTransaction(transaction);
    } catch {
      // The person turned the prompt down (or the signer refused): nothing is
      // sent and the quote stays, exactly as a signature cancellation should.
      return { ok: false, reason: 'cancelled' };
    }
    if (signed === null || signed === undefined) {
      throw new Error('The signer returned nothing.');
    }

    await connection.sendRawTransaction(signed.serialize());
    return { ok: true };
  };
}
