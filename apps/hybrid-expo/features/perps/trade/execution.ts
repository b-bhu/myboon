import { Buffer } from 'buffer';
import bs58 from 'bs58';
import { SendTransactionError, VersionedTransaction, type Connection } from '@solana/web3.js';
import { check } from './draft';
import type { Build, Review, Snapshot } from './review';

export type Sign = (tx: VersionedTransaction) => Promise<VersionedTransaction>;
export type Rpc = Pick<Connection, 'getBlockHeight' | 'sendRawTransaction' | 'getSlot'>;
export type Receipt = {
  signature: string;
  expiry?: number;
  symbol: string;
  index: number;
  lots: number;
  protected: boolean;
  trader?: string;
  requested?: string[];
};
export type Envelope = Pick<Build, 'requiredSigners' | 'expiry' | 'unsignedTransaction'>;
export function decode(build: Envelope, authority: string) {
  try {
    const bytes = Buffer.from(build.unsignedTransaction, 'base64');
    const tx = VersionedTransaction.deserialize(bytes);
    const m = tx.message;
    check(
      bytes.length <= 1232 &&
        Buffer.from(tx.serialize()).toString('base64') === build.unsignedTransaction &&
        m.version === 0 &&
        m.header.numRequiredSignatures === 1 &&
        m.header.numReadonlySignedAccounts === 0 &&
        m.staticAccountKeys[0].toBase58() === authority &&
        m.compiledInstructions.length > 0 &&
        tx.signatures.length === 1 &&
        !tx.signatures[0].some(Boolean) &&
        build.requiredSigners.length === 1 &&
        build.requiredSigners[0] === authority &&
        Number.isSafeInteger(build.expiry) &&
        build.expiry > 0,
    );
    return tx;
  } catch {
    throw Error('Invalid unsigned order or wallet signer. Refresh account.');
  }
}
export async function unexpired(build: Envelope, rpc: Rpc) {
  const height = await rpc.getBlockHeight('confirmed');
  check(Number.isSafeInteger(height) && height < build.expiry, 'Order expired. Check pending status.');
}
export async function authorize(
  build: Build,
  review: Review,
  symbol: string,
  authority: string,
  rpc: Rpc,
  sign: Sign,
  current: () => boolean,
  save: (receipt: Receipt) => Promise<void | (() => Promise<void>)>,
  dispatch?: (receipt: Receipt) => void,
) {
  let receipt: Receipt;
  await signAndDispatch(
    build,
    authority,
    rpc,
    sign,
    current,
    async (signature) => {
      const plan = review.plan;
      receipt = {
        signature,
        expiry: build.expiry,
        symbol,
        index: review.index,
        lots: review.lots,
        protected: plan !== 'none',
        requested: plan === 'none' ? [] : plan.legs.map((l) => l.kind),
        trader: plan === 'none' ? undefined : plan.trader,
      };
      return save(receipt);
    },
    () => dispatch?.(receipt),
  );
}

export async function signAndDispatch(
  build: Envelope,
  authority: string,
  rpc: Rpc,
  sign: Sign,
  current: () => boolean,
  save: (signature: string) => Promise<void | (() => Promise<void>)>,
  dispatch: (signature: string) => void,
) {
  const tx = decode(build, authority);
  const message = Buffer.from(tx.message.serialize());
  const active = () => check(current(), 'Order closed. Check pending status.');
  await unexpired(build, rpc);
  active();
  let signed: VersionedTransaction;
  try {
    signed = await sign(tx);
  } catch {
    throw Error('Wallet declined or unavailable. Nothing sent.');
  }
  check(
    message.equals(Buffer.from(signed.message.serialize())) &&
      signed.signatures.length === 1 &&
      signed.signatures[0]?.length === 64 &&
      signed.signatures[0].some(Boolean),
    'Wallet did not sign the reviewed message',
  );
  active();
  const signature = bs58.encode(signed.signatures[0]);
  const raw = signed.serialize();
  const undo = await save(signature);
  try {
    active();
    // The wallet or durable receipt write can outlive the transaction blockhash.
    await unexpired(build, rpc);
    active();
  } catch (e) {
    await undo?.();
    throw e;
  }
  // Persist the signature first for crash recovery. Only report dispatch after the RPC responds.
  try {
    // Omit maxRetries so the validator can relay the same signed bytes until expiry.
    const accepted = await rpc.sendRawTransaction(raw, { preflightCommitment: 'confirmed' });
    check(accepted === signature, 'RPC returned a different transaction signature');
  } catch (cause) {
    const reason = cause instanceof SendTransactionError ? cause.transactionError.message : '';
    // A preflight rejection did not broadcast. A timeout or lost response may have.
    if (/transaction simulation failed|blockhash not found|signature verification fail/i.test(reason)) {
      await undo?.();
      const message = /blockhash/i.test(reason)
        ? 'Transaction expired before sending. Try again.'
        : /insufficient funds|insufficient lamports/i.test(reason)
          ? 'Insufficient SOL for this transaction.'
          : 'Transaction failed before sending. Check your position.';
      throw new PreflightRejected(message, { cause });
    }
    dispatch(signature);
    throw new DeliveryUnknown('Send outcome unknown. Check original signature before any new trade.', {
      cause,
    });
  }
  dispatch(signature);
}
export class PreflightRejected extends Error {}
export class DeliveryUnknown extends Error {}
export async function pastExpiry(rpc: Rpc, expiry: number | undefined) {
  if (!expiry) return false;
  const height = await rpc.getBlockHeight('finalized').catch(() => null);
  return height !== null && Number.isSafeInteger(height) && height > expiry;
}
// Transport timeouts are ambiguous. Reconcile the original signature without resending.
export async function* finalizedUpdates(
  rpc: Rpc,
  expiry: number,
  read: () => Promise<Snapshot>,
  active: () => boolean,
  onExpired?: () => void,
) {
  let expired = false;
  for (let n = 0; n < 75 && active(); n++) {
    if (n % 3 === 0 && !expired) expired = await pastExpiry(rpc, expiry);
    if (!active()) return;
    const state = await read().catch(() => null);
    if (!active()) return;
    if (state) {
      if (expired && !state.confirmation && !state.pending) {
        onExpired?.();
        return;
      }
      if (state.confirmation === 'failed' || (state.confirmation === 'finalized' && !state.pending))
        yield state;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
export function verifiedExits(s: Snapshot, r: Receipt) {
  const p = s.protection;
  return !!(r.protected && p && p.status === 'confirmed' && validCoverage(p, r));
}
export function readback(s: Snapshot, r: Receipt) {
  const row = s.accounts?.find((a) => a.subaccountIndex === r.index);
  const position = row?.positions?.find((p) => p.symbol === r.symbol);
  const orders = row?.orders?.find((o) => o.symbol === r.symbol);
  const result = [
    'Transaction ' + (s.confirmation ?? 'unknown') + ' (' + r.signature + ')',
    'Fill unverified for account ' +
      r.index +
      '. Net lots ' +
      (position?.basePositionLots ?? 'unobserved') +
      '. Open orders ' +
      (orders?.orders?.length ?? 'unobserved'),
  ];
  if (!r.protected) return [...result, 'No exits requested'];
  const p = s.protection;
  if (!p) return [...result, 'Protection unknown. No update received.'];
  if (p.status === 'submitted') return [...result, 'Protection submitted. Coverage is unverified.'];
  if (p.status === 'absent') return [...result, 'Protection absent for an unknown reason. Check both exits.'];
  if (!p.legs || !validCoverage(p, r))
    return [...result, 'Protection unknown. Refresh to check the remaining lots. They may be unprotected.'];
  return [
    ...result,
    'Protection ' +
      p.status +
      ' (' +
      p.attachment +
      ') for ' +
      p.lots +
      '/' +
      r.lots +
      ' lots. Conditional order ' +
      p.conditionalId +
      (p.parent ? ', parent order ' + p.parent : ''),
    ...p.legs.map(
      (l) => (l.kind === 'takeProfit' ? 'TP' : 'SL') + ' ' + l.status + ' for ' + l.lots + ' lots',
    ),
    'Coverage can change. Verify after fills and cancellations.',
  ];
}

function validCoverage(p: NonNullable<Snapshot['protection']>, r: Receipt) {
  return !(
    !['confirmed', 'incomplete'].includes(p.status) ||
    p.trader !== r.trader ||
    p.symbol !== r.symbol ||
    p.lots == null ||
    !Number.isSafeInteger(p.lots) ||
    p.lots < 0 ||
    p.lots > r.lots ||
    !p.conditionalId ||
    !['resting', 'partial', 'detached'].includes(p.attachment ?? '') ||
    (p.attachment === 'resting' && p.lots !== 0) ||
    (p.attachment === 'partial' && (p.lots === 0 || p.lots === r.lots)) ||
    !p.legs?.length ||
    (r.requested &&
      (r.requested.length !== p.legs.length ||
        !r.requested.every((k) => p.legs!.some((l) => l.kind === k)))) ||
    p.legs.some((l) =>
      l.status === 'confirmed' ? l.lots !== p.lots : l.status !== 'absent' || l.lots !== 0,
    ) ||
    (p.status === 'confirmed' && p.legs.some((l) => l.status !== 'confirmed'))
  );
}
