import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SecureClient } from '@polymarket/client';
import { operations } from './OperationConfirm';
import { operationKey, orderRevision } from './operationGuard';
import { matchesOwner } from './operationRecovery';
import { orderSignals, reconcileOrders, type OrderHint, type OrderSnapshot } from './orderLifecycle';
import type { OpenOrder } from './polymarket.api';

// Persist source rows only. Cash and shares are always projected by
// accountOverview from a newly sampled account and its open remainder.
const writers = new Map<string, Promise<unknown>>();
export async function readOrderSnapshot(
  client: SecureClient, list: (wallet: string) => Promise<OpenOrder[]>, exact: (id: string) => Promise<OpenOrder>,
): Promise<OrderSnapshot> {
  const owner = { wallet: client.account.wallet.toLowerCase(), signer: client.account.signer.toLowerCase() };
  const key = operationKey(owner) + ':orders';
  const signals = orderSignals(client);
  const revision = orderRevision(owner);
  const current = () => revision === orderRevision(owner) && matchesOwner(client, owner) && signals === orderSignals(client);
  const check = () => { if (!current()) throw Error('Orders changed'); };
  // Serialize writes across replacement SDK sessions of the same account.
  const read = async () => {
    check();
    const raw = await AsyncStorage.getItem(key);
    check();
    const previous: { rows: OpenOrder[]; hints: [string, OrderHint][] } = raw ? JSON.parse(raw) : { rows: [], hints: [] };
    if (!Array.isArray(previous.rows) || !Array.isArray(previous.hints)) throw Error('Could not verify saved orders');
    const hints = new Map(previous.hints);
    signals?.forEach((value, id) => {
      const before = hints.get(id);
      hints.set(id, { matched: Math.max(before?.matched ?? 0, value.matched), closed: !!before?.closed || value.closed });
    });
    // Save unknown venue IDs before the network read. An offline restart
    // must not turn an unresolved private placement into an empty snapshot.
    const staged = JSON.stringify({ rows: previous.rows, hints: [...hints] });
    if (signals?.size && staged !== raw) await AsyncStorage.setItem(key, staged);
    check();
    const [rows, attempts] = await Promise.all([list(owner.wallet), operations.list(owner)]);
    check();
    const result = await reconcileOrders(previous.rows, rows, attempts, exact, hints);
    check();
    const next = JSON.stringify({ rows: [...result, ...result.closedOrders ?? []], hints: [...hints] });
    if (next !== (signals?.size ? staged : raw)) await AsyncStorage.setItem(key, next);
    check();
    signals?.clear();
    Object.defineProperty(result, 'current', { value: current });
    return result;
  };
  const promise = (writers.get(key) ?? Promise.resolve()).then(read, read);
  writers.set(key, promise);
  try { return await promise; }
  finally {
    if (writers.get(key) === promise) writers.delete(key);
  }
}
