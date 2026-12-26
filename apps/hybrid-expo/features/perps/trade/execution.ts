import { Buffer } from 'buffer';
import bs58 from 'bs58';
import { VersionedTransaction, type Connection } from '@solana/web3.js';
import { check } from './draft';
import type { Build, Review, Snapshot } from './review';

export type Sign = (tx: VersionedTransaction) => Promise<VersionedTransaction>;
export type Rpc = Pick<Connection, 'getBlockHeight' | 'sendRawTransaction' | 'getSlot'>;
export type Receipt = {
  signature: string;
  symbol: string;
  index: number;
  lots: number;
  protected: boolean;
  trader?: string;
  requested?: string[];
};
export function decode(build: Build, authority: string) {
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
export async function unexpired(build: Build, rpc: Rpc) {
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
  validate?: () => Promise<void>,
  dispatch?: (receipt: Receipt) => void,
) {
  const tx = decode(build, authority);
  const message = Buffer.from(tx.message.serialize());
  const active = () => check(current(), 'Review closed or expired. Check pending status.');
  await unexpired(build, rpc);
  await validate?.();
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
  await unexpired(build, rpc);
  active();
  const signature = bs58.encode(signed.signatures[0]);
  const raw = signed.serialize();
  const plan = review.plan;
  const receipt = {
    signature,
    symbol,
    index: review.index,
    lots: review.lots,
    protected: plan !== 'none',
    requested: plan === 'none' ? [] : plan.legs.map((l) => l.kind),
    trader: plan === 'none' ? undefined : plan.trader,
  };
  await validate?.();
  await unexpired(build, rpc);
  active();
  const undo = await save(receipt);
  try {
    active();
    // Durable storage may yield long enough for the account or head to move.
    await validate?.();
    await unexpired(build, rpc);
    active();
  } catch (e) {
    await undo?.();
    throw e;
  }
  dispatch?.(receipt);
  try {
    check(
      (await rpc.sendRawTransaction(raw, { maxRetries: 0, preflightCommitment: 'confirmed' })) === signature,
    );
  } catch {
    throw Error('Send outcome unknown. Check original signature before any new trade.');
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
    'Transaction · ' + (s.confirmation ?? 'unknown') + ' · ' + r.signature,
    'Fill unverified · account ' +
      r.index +
      ' · net lots ' +
      (position?.basePositionLots ?? 'unobserved') +
      ' · open orders ' +
      (orders?.orders?.length ?? 'unobserved'),
  ];
  if (!r.protected) return [...result, 'No exits requested'];
  const p = s.protection;
  if (!p) return [...result, 'Protection unknown · missing readback'];
  if (p.status === 'submitted') return [...result, 'Protection submitted · coverage unverified'];
  if (p.status === 'absent') return [...result, 'Protection absent · reason unknown. Check both exits.'];
  if (!p.legs || !validCoverage(p, r))
    return [...result, 'Protection unknown · refresh. Remaining lots may be unprotected.'];
  return [
    ...result,
    'Protection ' +
      p.status +
      ' · ' +
      p.attachment +
      ' · ' +
      p.lots +
      '/' +
      r.lots +
      ' lots · conditional ' +
      p.conditionalId +
      (p.parent ? ' · parent ' + p.parent : ''),
    ...p.legs.map((l) => (l.kind === 'takeProfit' ? 'TP' : 'SL') + ' ' + l.status + ' · ' + l.lots + ' lots'),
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
