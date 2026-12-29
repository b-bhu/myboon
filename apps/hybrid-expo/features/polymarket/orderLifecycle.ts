import type { SecureClient } from '@polymarket/client';
import type { DispatchContext, OperationAttempt, OperationOwner, OperationResult } from './operationGuard';
import type { OpenOrder } from './polymarket.api';
import { isCanceledOrder } from './pendingOpenOrders';
import { numberOf, units } from './orderUnits';

export type OrderSnapshot = OpenOrder[] & { incomplete?: boolean; closedOrders?: OpenOrder[]; current?(): boolean };
type Lookup = (id: string) => Promise<OpenOrder>;

function valid(row: OpenOrder) {
  const size = units(Number(row.original_size));
  const filled = units(Number(row.size_matched));
  return !!row.id && !!row.market && !!row.asset_id && ['BUY', 'SELL'].includes(row.side) &&
    ['GTD', 'GTC'].includes(row.order_type) && !!size && !!row.size_matched.trim() &&
    filled !== null && filled <= size && !!units(Number(row.price)) && Number(row.price) < 1;
}

export function remaining(row: OpenOrder) {
  const size = units(Number(row.original_size));
  const filled = units(Number(row.size_matched));
  return size && filled != null && filled <= size ? numberOf(size - filled) : null;
}

export function sameOrder(a: OpenOrder, b: OpenOrder) {
  return a.id === b.id && a.market.toLowerCase() === b.market.toLowerCase() &&
    a.asset_id === b.asset_id && a.side === b.side && a.order_type === b.order_type &&
    Number(a.original_size) === Number(b.original_size) && Number(a.price) === Number(b.price);
}

export function disposition(row: OpenOrder) {
  if (!valid(row)) return 'Unverified';
  const status = row.status.toUpperCase();
  const left = remaining(row);
  if (left === 0) return status === 'MATCHED' ? 'Filled' : 'Unverified';
  if (isCanceledOrder(status)) return 'Canceled';
  if (status === 'EXPIRED') return 'Expired';
  if (status === 'INVALID' || status === 'REJECTED') return 'Rejected';
  if (status === 'LIVE' || status === 'OPEN') return 'Open';
  return 'Unverified';
}

export function terminal(row: OpenOrder) {
  const state = disposition(row);
  return state !== 'Open' && state !== 'Unverified';
}

export function executable(row: OpenOrder, now = Date.now()) {
  return disposition(row) === 'Open' && !row.unverified &&
    (row.order_type === 'GTC' || (Number.isSafeInteger(row.expiration) && now < (row.expiration! - 60) * 1000));
}

function combine(previous: OpenOrder | undefined, row: OpenOrder): OpenOrder {
  if (!valid(row) || (previous && !sameOrder(previous, row))) throw Error('Inconsistent order identity');
  if (!previous) return row;
  // The same ID cannot reopen. A delayed page also cannot revoke a fill.
  if (terminal(previous) && !terminal(row)) return previous;
  if (Number(row.size_matched) < Number(previous.size_matched)) return { ...previous, unverified: true };
  return { ...row, expiration: row.expiration ?? previous.expiration };
}

// A stream event retires reads started before the event. Only a private
// order event (not a counterparty allocation) may introduce an unknown ID.
export type OrderHint = { matched: number; closed: boolean };
const changes = new WeakMap<SecureClient, Map<string, OrderHint>>();
export function noteOrderChange(client: SecureClient, event: unknown) {
  const e = event as { type?: string; payload?: Record<string, unknown> } | null;
  const p = e?.payload;
  if (!p || (e.type !== 'order' && e.type !== 'trade')) return;
  const hints = new Map(changes.get(client));
  if (e.type === 'order' && typeof p.id === 'string' && !['FOK', 'FAK'].includes(String(p.orderType))) {
    const old = hints.get(p.id);
    const matched = Number(p.sizeMatched) || 0;
    hints.set(p.id, {
      matched: Math.max(matched, old?.matched ?? 0),
      closed: !!old?.closed || p.orderEventType === 'CANCELLATION' || isCanceledOrder(String(p.status)) ||
        p.status === 'EXPIRED' || (matched > 0 && matched === Number(p.originalSize)),
    });
  }
  changes.set(client, hints);
}

export function orderSignals(client: SecureClient) {
  return changes.get(client);
}

// Reconcile an entire venue snapshot. Never subtract a trade from both a
// cumulative matched count and the original remainder. Absence prompts an
// exact read, including orders accepted before the first list refresh.
export async function reconcileOrders(
  previous: OpenOrder[], listed: OpenOrder[], attempts: OperationAttempt[], exact: Lookup,
  hints = new Map<string, OrderHint>(), now = Date.now(),
): Promise<OrderSnapshot> {
  const rows = new Map<string, OpenOrder>();
  const lookup = new Set<string>();
  const pending = new Set<string>();
  const placements = new Map<string, OperationAttempt>();
  let incomplete = false;
  for (const row of previous) {
    rows.set(row.id, combine(rows.get(row.id), row));
    if (!terminal(row)) lookup.add(row.id);
  }
  for (const row of listed) {
    const update = combine(rows.get(row.id), row);
    rows.set(row.id, update);
    if (executable(update, now) || terminal(update)) lookup.delete(row.id);
    else lookup.add(row.id);
  }
  for (const attempt of attempts) {
    const id = attempt.orderId;
    if (attempt.kind === 'cancel' && id && (attempt.state === 'pending' || attempt.state === 'completed')) {
      if (!rows.has(id) || !terminal(rows.get(id)!)) { pending.add(id); lookup.add(id); }
    }
    if ((attempt.kind !== 'buy' && attempt.kind !== 'sell') ||
        attempt.state === 'failed' || attempt.state === 'prepared') continue;
    if (attempt.orderType === 'FOK') {
      // No resting remainder, but a lost ACK can hide a debit or sale.
      if (attempt.state === 'pending') incomplete = true;
      continue;
    }
    if (!id) { incomplete = true; continue; }
    placements.set(id, attempt);
    if (!rows.has(id)) lookup.add(id);
  }
  for (const [id, hint] of hints) {
    const row = rows.get(id);
    if (!row || hint.matched > Number(row.size_matched) || (hint.closed && !terminal(row))) lookup.add(id);
    else hints.delete(id);
  }
  const ids = [...lookup];
  for (let i = 0; i < ids.length; i += 3) {
    await Promise.all(ids.slice(i, i + 3).map(async id => {
      const prior = rows.get(id);
      try {
        const row = await exact(id);
        if (row.id !== id) throw Error('Wrong order');
        if (!prior && ['FOK', 'FAK'].includes(row.order_type) && !placements.has(id)) {
          hints.delete(id);
          return;
        }
        const next = combine(prior, row);
        const hint = hints.get(id);
        if (hint && (Number(next.size_matched) < hint.matched || (hint.closed && !terminal(next)))) {
          throw Error('Waiting for venue update');
        }
        rows.set(id, next);
        hints.delete(id);
      } catch {
        incomplete = true;
        if (prior) rows.set(id, { ...prior, unverified: true });
      }
    }));
  }
  const active: OrderSnapshot = [];
  const closed: OpenOrder[] = [];
  for (const row of rows.values()) {
    const attempt = placements.get(row.id);
    if (attempt && (attempt.target?.assetId !== row.asset_id ||
        attempt.target.conditionId.toLowerCase() !== row.market.toLowerCase() ||
        attempt.kind.toUpperCase() !== row.side || (attempt.orderType && row.order_type !== attempt.orderType))) {
      throw Error('Order does not match submission');
    }
    if (terminal(row)) { closed.push(row); continue; }
    const unverified = !executable(row, now) || pending.has(row.id);
    if (unverified) incomplete = true;
    active.push({ ...row, unverified, cancelPending: pending.has(row.id) });
  }
  active.closedOrders = closed;
  active.incomplete = incomplete;
  return active;
}

export function cancelIntent(owner: OperationOwner, orderId: string) {
  return { owner, subject: orderId, kind: 'cancel' as const };
}

type CancelContext = {
  reviewed: OpenOrder; current(): boolean; exact: Lookup;
  cancel(id: string): Promise<{ ok: boolean; rejected?: boolean }>;
};

export async function checkCancel(attempt: OperationAttempt, context: Omit<CancelContext, 'cancel'>): Promise<OperationResult> {
  const { reviewed, current, exact } = context;
  if (!current() || attempt.kind !== 'cancel' || attempt.orderId !== reviewed.id ||
      attempt.subject !== reviewed.id) return 'pending';
  const row = await exact(reviewed.id);
  return current() && sameOrder(reviewed, row) && terminal(row) &&
    Number(row.size_matched) >= Number(reviewed.size_matched) ? 'completed' : 'pending';
}

// The CLOB cancels the unfilled remainder of one ID. A smaller remainder
// means a fill raced review. An increase or changed terms requires a new hold.
export async function dispatchCancel(attempt: DispatchContext, context: CancelContext): Promise<OperationResult> {
  const { reviewed, exact, current, cancel } = context;
  const valid = () => attempt.current() && current() && executable(reviewed);
  if (!valid()) return 'failed';
  const exactRow = await exact(reviewed.id);
  if (!valid() || !sameOrder(reviewed, exactRow) ||
      Number(exactRow.size_matched) < Number(reviewed.size_matched)) return 'failed';
  const fresh = combine(reviewed, exactRow);
  if (!executable(fresh)) return 'failed';
  await attempt.beforeDispatch({ orderId: reviewed.id });
  if (!valid() || !executable(fresh)) return 'failed';
  const result = await cancel(fresh.id);
  if (!current()) return 'pending';
  const next = await exact(fresh.id);
  if (!current() || !sameOrder(fresh, next) || Number(next.size_matched) < Number(fresh.size_matched)) return 'pending';
  if (terminal(next)) return 'completed';
  return result.rejected && executable(next) ? 'failed' : 'pending';
}
