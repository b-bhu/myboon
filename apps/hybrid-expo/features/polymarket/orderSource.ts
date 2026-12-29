import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SecureClient } from '@polymarket/client';
import { operations } from './OperationConfirm';
import { operationKey, orderRevision } from './operationGuard';
import { matchesOwner } from './operationRecovery';
import { mergeOrderHints, orderSignals, reconcileOrders, type OrderHint, type OrderSnapshot } from './orderLifecycle';
import type { OpenOrder } from './polymarket.api';

// Persist source rows only. Cash and shares are always projected by
// accountOverview from a newly sampled account and its open remainder.
const writers = new Map<string, Promise<unknown>>();
const published = new Map<string, object>();

// A second reader can see an external fill even if this device never
// received a socket event. Retire previous reads only when terms, progress
// or coverage changed. Reordered pages and decimal padding are immaterial.
function projection(rows: OpenOrder[], incomplete = false) {
  return JSON.stringify([incomplete, rows.map(r => JSON.stringify([
    r.id, r.market, r.asset_id, r.side, r.order_type, r.status, Number(r.original_size), Number(r.size_matched),
    Number(r.price), r.expiration, !!r.unverified, !!r.cancelPending,
  ])).sort()]);
}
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
    const previous: { rows: OpenOrder[]; hints: [string, OrderHint][]; incomplete?: boolean } =
      raw ? JSON.parse(raw) : { rows: [], hints: [] };
    if (!Array.isArray(previous.rows) || !Array.isArray(previous.hints)) throw Error('Could not verify saved orders');
    const hints = new Map(previous.hints);
    signals?.forEach((value, id) => {
      hints.set(id, mergeOrderHints(hints.get(id), value));
    });
    // Save unknown venue IDs before the network read. An offline restart
    // must not turn an unresolved private placement into an empty snapshot.
    // Omit ambiguous counterparty legs until a wallet row or placement
    // establishes ownership. These are never a reason to fetch a new ID.
    const owned = new Set(previous.rows.map(order => order.id));
    const staged = JSON.stringify({ ...previous, hints: [...hints].filter(([id, hint]) => !hint.knownOnly || owned.has(id)) });
    if (signals?.size && staged !== raw) await AsyncStorage.setItem(key, staged);
    check();
    const [rows, attempts] = await Promise.all([list(owner.wallet), operations.list(owner)]);
    check();
    const result = await reconcileOrders(previous.rows, rows, attempts, exact, hints);
    check();
    const all = [...result, ...result.closedOrders ?? []];
    if (projection(previous.rows, previous.incomplete) !== projection(all, result.incomplete)) published.delete(key);
    const next = JSON.stringify({ rows: all, hints: [...hints], incomplete: result.incomplete });
    if (next !== (signals?.size ? staged : raw)) await AsyncStorage.setItem(key, next);
    check();
    signals?.clear();
    const epoch = published.get(key) ?? {};
    published.set(key, epoch);
    Object.defineProperty(result, 'current', { value: () => current() && published.get(key) === epoch });
    return result;
  };
  const promise = (writers.get(key) ?? Promise.resolve()).then(read, read).catch(error => {
    // A truncated page or failed lookup cannot preserve prior buying power.
    published.delete(key);
    throw error;
  });
  writers.set(key, promise);
  try { return await promise; }
  finally {
    if (writers.get(key) === promise) writers.delete(key);
  }
}
