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
  if (status === 'INVALID' || status === 'REJECTED') return Number(row.size_matched) === 0 ? 'Rejected' : 'Unverified';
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

// A confirmed allocation is a lower bound, never additive to a cumulative
// order update. Persist IDs to deduplicate delivery across reconnects.
type LegIdentity = { condition: string; asset: string; side: string };
export type OrderHint = {
  matched: number; closed: boolean; rejected?: boolean; fills?: [string, number][];
  // Without an explicit role and address, the private event can describe
  // either participant. It may constrain an owned order, never introduce one.
  knownOnly?: LegIdentity;
};
export function mergeOrderHints(before: OrderHint | undefined, hint: OrderHint): OrderHint {
  const fills = new Map(before?.fills);
  for (const [id, size] of hint.fills ?? []) fills.set(id, Math.max(fills.get(id) ?? 0, size));
  let total = 0n;
  for (const size of fills.values()) total += units(size) ?? 0n;
  return {
    matched: Math.max(before?.matched ?? 0, hint.matched, numberOf(total)),
    closed: !!before?.closed || hint.closed, rejected: !!before?.rejected || !!hint.rejected,
    ...(fills.size && { fills: [...fills] }),
    ...((!before || before.knownOnly) && hint.knownOnly && { knownOnly: hint.knownOnly }),
  };
}

function agrees(row: OpenOrder, hint: OrderHint) {
  const leg = hint.knownOnly;
  return (!leg || (row.asset_id === leg.asset && row.side === leg.side && row.market.toLowerCase() === leg.condition)) &&
    Number(row.size_matched) >= hint.matched && (!hint.closed || terminal(row)) &&
    (!hint.rejected || disposition(row) === 'Rejected');
}

function observeFills(client: SecureClient, hints: Map<string, OrderHint>, p: Record<string, unknown>) {
  const trade = p.id;
  if (typeof trade !== 'string' || !trade || !/^(?:TRADE_STATUS_)?CONFIRMED$/.test(String(p.status))) return;
  let wallet: string;
  try { wallet = client.account.wallet.toLowerCase(); } catch { return; }
  const record = (leg: Record<string, unknown>, id: unknown, amount: unknown) => {
    if (!wallet || typeof id !== 'string' || !id || !units(Number(amount)) ||
        (leg.makerAddress != null && String(leg.makerAddress).toLowerCase() !== wallet)) return;
    let knownOnly: LegIdentity | undefined;
    if (p.traderSide == null || leg.makerAddress == null) {
      if (typeof p.conditionId !== 'string' || !p.conditionId || typeof leg.assetId !== 'string' ||
          !leg.assetId || (leg.side !== 'BUY' && leg.side !== 'SELL')) return;
      knownOnly = { condition: p.conditionId.toLowerCase(), asset: leg.assetId, side: leg.side };
    }
    hints.set(id, mergeOrderHints(hints.get(id), { matched: 0, closed: false, fills: [[trade, Number(amount)]], knownOnly }));
  };
  if (p.traderSide === 'TAKER' || p.traderSide == null) record(p, p.takerOrderId, p.size);
  if ((p.traderSide === 'MAKER' || p.traderSide == null) && Array.isArray(p.makerOrders)) {
    for (const maker of p.makerOrders) {
      if (maker && typeof maker === 'object') record(maker, maker.orderId, maker.matchedAmount);
    }
  }
}

const changes = new WeakMap<SecureClient, Map<string, OrderHint>>();
export function noteOrderChange(client: SecureClient, event: unknown) {
  const e = event as { type?: string; payload?: Record<string, unknown> } | null;
  const p = e?.payload;
  if (!p || (e.type !== 'order' && e.type !== 'trade')) return;
  const hints = new Map(changes.get(client));
  if (e.type === 'order' && typeof p.id === 'string' && !['FOK', 'FAK'].includes(String(p.orderType))) {
    const matched = Number(p.sizeMatched) || 0;
    const status = String(p.status).toUpperCase();
    const rejected = status === 'INVALID' || status === 'REJECTED';
    hints.set(p.id, mergeOrderHints(hints.get(p.id), {
      matched, rejected, closed: rejected || p.orderEventType === 'CANCELLATION' || isCanceledOrder(status) ||
        status === 'EXPIRED' || (matched > 0 && matched === Number(p.originalSize)),
    }));
  } else if (e.type === 'trade') observeFills(client, hints, p);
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
      if (id && !rows.has(id)) hints.delete(id);
      continue;
    }
    if (!id) { incomplete = true; continue; }
    if (attempt.state === 'pending') pending.add(id);
    placements.set(id, attempt);
    if (!rows.has(id)) lookup.add(id);
  }
  for (const [id, hint] of hints) {
    const row = rows.get(id);
    if (hint.knownOnly && !row && !placements.has(id) && !pending.has(id)) {
      hints.delete(id);
      continue;
    }
    if (!row || !agrees(row, hint)) lookup.add(id);
    else if (!hint.fills) hints.delete(id);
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
        if (hint && !agrees(next, hint)) {
          throw Error('Waiting for venue update');
        }
        rows.set(id, next);
        if (!hint?.fills) hints.delete(id);
      } catch {
        incomplete = true;
        if (prior) rows.set(id, { ...prior, status: terminal(prior) ? 'unverified' : prior.status, unverified: true });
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
