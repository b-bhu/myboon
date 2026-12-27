import type { Account } from './contract';
import { existing, levels, type request } from './exits';
import { rows, type Markets } from './model';
import {
  DeliveryUnknown,
  finalizedUpdates,
  signAndDispatch,
  type Rpc,
  type Sign,
  type Envelope,
} from '../trade/execution';
import { fresh, type Snapshot } from '../trade/review';

type Target = { symbol: string; subaccountIndex: number } & (
  | { kind: 'cancel'; orderSequenceNumber: string }
  | {
      kind: 'exits';
      tick: string;
      sequence: string;
      positionLots: string;
      after: ReturnType<typeof request>['after'];
    }
);
type Pending = Target & { signature: string; expiry: number; owner: string };
type Storage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

// Profile actions share the backend's single pending intent per wallet. Only the signature
// and expected effect are durable. A recovery never signs or rebroadcasts a transaction.
export function profileReceipts(storage: Storage, owner: string) {
  const key = 'phoenix:v2:profile:' + owner;
  async function load(): Promise<Pending | null> {
    const raw = await storage.getItem(key);
    if (!raw) return null;
    const r = JSON.parse(raw);
    if (
      r?.owner !== owner ||
      !['exits', 'cancel'].includes(r.kind) ||
      !r.symbol ||
      !Number.isSafeInteger(r.subaccountIndex) ||
      !Number.isSafeInteger(r.expiry) ||
      r.expiry <= 0 ||
      !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(r.signature)
    )
      throw Error('Unable to read the pending Phoenix request.');
    return r;
  }
  async function clear(signature: string) {
    if ((await load())?.signature === signature) await storage.removeItem(key);
  }
  async function ready() {
    if (await load()) throw Error('Checking your last Phoenix request. Refresh Profile before trying again.');
  }
  return {
    load,
    clear,
    ready,
    async save(receipt: Pending) {
      if (receipt.owner !== owner) throw Error('Wallet changed.');
      await ready();
      await storage.setItem(key, JSON.stringify(receipt));
      return () => clear(receipt.signature);
    },
  };
}

export function effectObserved(receipt: Pending, account: Account, markets: Markets) {
  if (account.authority !== receipt.owner || account.traderPdaIndex !== 0) return false;
  const children = account.accounts?.filter((c) => c.subaccountIndex === receipt.subaccountIndex);
  if (children?.length !== 1 || account.status !== 'ready') return false;
  const child = children[0];
  if (!Array.isArray(child.orders) || !Array.isArray(child.positions)) return false;
  const { orders, positions } = rows(children, markets);
  if (receipt.kind === 'cancel')
    return !orders.some(
      (o) => !o.exit && o.symbol === receipt.symbol && o.id === receipt.orderSequenceNumber,
    );
  const selected = positions.filter((p) => p.symbol === receipt.symbol);
  const p = selected[0];
  if (
    selected.length !== 1 ||
    p.sequence !== receipt.sequence ||
    p.positionLots !== receipt.positionLots ||
    p.tick?.toString() !== receipt.tick ||
    p.left.ambiguous ||
    p.right.ambiguous ||
    p.left.legacy ||
    p.right.legacy
  )
    return false;
  // An unrelated fixed-lot exit at the same price does not verify whole-position coverage.
  if (!Array.isArray(child.triggers)) return false;
  for (const group of [...child.positions, ...child.triggers]) {
    if (group.symbol !== receipt.symbol) continue;
    if (!Array.isArray(group.conditionalTakeProfitTriggers) || !Array.isArray(group.conditionalStopLossTriggers))
      return false;
    for (const leg of [...group.conditionalTakeProfitTriggers, ...group.conditionalStopLossTriggers]) {
      if (leg.status === 'active' && (!leg.trigger.usePercent || leg.trigger.percent !== 100)) return false;
    }
  }
  const observed = levels(existing(p));
  return observed.tp === receipt.after.tp && observed.sl === receipt.after.sl;
}

type Recovery = {
  owner: string;
  rpc: Rpc;
  active: () => boolean;
  read: (signature: string) => Promise<Snapshot>;
  markets: () => Markets;
  store: ReturnType<typeof profileReceipts>;
};
export async function reconcileProfileAction(context: Recovery, receipt: Pending) {
  const { owner, rpc, active, read, markets, store } = context;
  if (receipt.owner !== owner) throw Error('Wallet changed.');
  const exits = receipt.kind === 'exits';
  const label = exits ? 'TP/SL update' : 'Cancellation';
  let expired = false;
  let observed = 0;
  const lookup = async () => {
    const s = await read(receipt.signature);
    if (s.authority !== owner || s.version !== 1 || s.traderPdaIndex !== 0) throw Error('Wallet changed.');
    fresh(s.slot, s.head);
    return s;
  };
  async function finish(message: string) {
    await store.clear(receipt.signature);
    return message;
  }
  for await (const state of finalizedUpdates(rpc, receipt.expiry, lookup, active, () => {
    expired = true;
  })) {
    if (state.confirmation === 'failed') return finish(label + ' failed. Check your account.');
    // The signed transaction can finalize before the indexer exposes its effect.
    if (effectObserved(receipt, state as unknown as Account, markets()))
      return finish(exits ? 'TP/SL updated' : 'Order no longer open. Check History for any fills.');
    if (++observed === 3)
      return finish(
        exits
          ? 'Transaction confirmed. Check your current TP/SL.'
          : 'Transaction confirmed. Check the remaining order and any fills.',
      );
  }
  if (expired) return finish(label + ' expired without confirmation. Check your account.');
  return label + ' not confirmed. Refresh Profile to check again.';
}

const sending = new Set<string>();
export async function submitProfileAction(
  context: Recovery,
  target: Target,
  prepare: () => Promise<Envelope>,
  sign: Sign,
  submitted: () => void,
) {
  const { owner, store, rpc, active } = context;
  if (sending.has(owner)) throw Error('Another Phoenix request is in progress.');
  sending.add(owner);
  try {
    await store.ready();
    if (!active()) throw Error('Wallet changed.');
    const built = await prepare();
    let receipt: Pending;
    await signAndDispatch(
      built,
      owner,
      rpc,
      sign,
      active,
      async (signature) => {
        receipt = { ...target, owner, signature, expiry: built.expiry };
        return store.save(receipt);
      },
      submitted,
    ).catch((error) => {
      if (!(error instanceof DeliveryUnknown)) throw error;
    });
    return await reconcileProfileAction(context, receipt!);
  } finally {
    sending.delete(owner);
  }
}
