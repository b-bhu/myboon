import type { OperationAttempt, OperationOwner } from './operationGuard';
import { UNIT, ceilDiv, numberOf, units } from './orderUnits';
import { isCanceledOrder } from './pendingOpenOrders';

type Identity = { makerAddress: string; assetId: string; side: string };
type OrderRow = Identity & {
  id: string; conditionId: string; status: string; orderType: string; outcome: string;
  originalSize: string; sizeMatched: string; price: string; createdAt: string; expiresAt?: string;
  associateTrades?: string[];
};
type Trade = Identity & {
  id: string; conditionId: string; traderSide: 'MAKER' | 'TAKER'; takerOrderId: string;
  status: string; price: string; size: string; matchedAt: string; transactionHash?: string;
  makerOrders: (Identity & { orderId: string; price: string; matchedAmount: string })[];
};

export type OrderEvidence = {
  order: OrderRow | null;
  trades: Trade[];
  complete: boolean;
  market?: { title: string; outcome: string };
};
export type ReceiptStatus = 'submitted' | 'pending' | 'resting' | 'partial' | 'filled' |
  'canceled' | 'expired' | 'rejected' | 'not_filled' | 'not_submitted';
export type OrderReceipt = {
  status: ReceiptStatus;
  remainder?: 'resting' | 'canceled' | 'expired';
  orderType?: string;
  placedAt?: number;
  expiresAt?: number;
  price?: number;
  outcome?: string;
  filled?: number;
  average?: number;
  gross?: number;
  unfilled?: number;
  reserved?: number;
  released?: number;
  // CLOB supplies fee rates, not an attributed fee amount. Never derive
  // settled debits or credits from a rate, a quote or a position change.
  fees?: number;
  net?: number;
  fills: { id: string; shares: number; price: number; at?: number; hash?: string }[];
};

export function orderMatches(row: Identity, owner: OperationOwner, attempt: OperationAttempt) {
  return row.makerAddress?.toLowerCase() === owner.wallet.toLowerCase() &&
    row.assetId === attempt.target?.assetId && row.side === attempt.kind.toUpperCase();
}

function amount(raw?: string) {
  return raw && /^\d+(?:\.\d{1,6}0*)?$/.test(raw) ? units(Number(raw)) : null;
}

function timestamp(raw?: string) {
  const value = Date.parse(raw ?? '');
  return Number.isFinite(value) ? value : undefined;
}

/** IDs identify a trade group. An order in that group contributes only its
 * own leg. In a mint or merge the outer asset and price can be the other side. */
function allocation(trade: Trade, id: string) {
  const makers = trade.makerOrders.filter(m => m.orderId === id);
  if (trade.traderSide === 'TAKER' && trade.takerOrderId === id && !makers.length) {
    return { row: trade, shares: amount(trade.size) };
  }
  if (trade.traderSide === 'MAKER' && makers.length === 1 && trade.takerOrderId !== id) {
    return { row: makers[0], shares: amount(makers[0].matchedAmount) };
  }
  return null;
}

type Allocation = {
  shares: bigint; price: bigint; confirmed: boolean; at?: number; hash?: string;
};
function allocations(attempt: OperationAttempt, owner: OperationOwner, trades: Trade[]) {
  const seen = new Map<string, Allocation>();
  const expected = new Set(attempt.tradeIds);
  for (const trade of trades) {
    const id = attempt.orderId!;
    if (trade.takerOrderId !== id && !trade.makerOrders.some(row => row.orderId === id)) continue;
    const part = allocation(trade, id);
    const price = amount(part?.row.price);
    if (!trade.id?.trim() || !part?.shares || !price || price >= UNIT ||
        trade.conditionId?.toLowerCase() !== attempt.target!.conditionId.toLowerCase() ||
        !orderMatches(part.row, owner, attempt)) return null;
    const prior = seen.get(trade.id);
    const hash = trade.transactionHash;
    const at = timestamp(trade.matchedAt);
    const state = trade.status.replace(/^TRADE_STATUS_/, '');
    if (state === 'FAILED' || (prior && (prior.price !== price || prior.shares !== part.shares ||
        (hash && prior.hash && hash !== prior.hash) || (at && prior.at && at !== prior.at)))) return null;
    seen.set(trade.id, { price, shares: part.shares, confirmed: prior?.confirmed || state === 'CONFIRMED',
      hash: hash ?? prior?.hash, at: at ?? prior?.at });
    expected.delete(trade.id);
  }
  if (expected.size || [...seen.values()].some(fill => !fill.confirmed)) return null;
  return seen;
}

/** Compute one receipt from one complete read. A placement acknowledgement,
 * aggregate holding or disappearing order alone is never proof of execution. */
export function orderReceipt(attempt: OperationAttempt, owner: OperationOwner, evidence?: OrderEvidence): OrderReceipt {
  const { orderId, target, orderType } = attempt;
  const pending: OrderReceipt = { status: 'pending', orderType, fills: [] };
  if (!target || !['buy', 'sell'].includes(attempt.kind) ||
      attempt.subject !== target.conditionId.toLowerCase() + ':' + target.assetId) return pending;
  if (!orderId) {
    if (attempt.refusal) return { ...pending, status: attempt.refusal, filled: 0 };
    return attempt.state === 'failed' ? { ...pending, status: 'not_submitted' } : pending;
  }
  if (!evidence) return { ...pending, status: 'submitted' };
  const { order, complete, trades } = evidence;
  if (!complete || attempt.refusal || (order && (order.id !== orderId || !orderMatches(order, owner, attempt) ||
    order.conditionId.toLowerCase() !== target.conditionId.toLowerCase() ||
    (orderType && order.orderType !== orderType)))) return pending;
  const matches = allocations(attempt, owner, trades);
  // A venue may omit this deprecated list entirely. Never use it to count
  // fills, but do not release a reserve while a listed trade is unverified.
  if (!matches || order?.associateTrades?.some(id => !matches.has(id))) return pending;
  let quantity = 0n;
  let gross = 0n;
  const fills = [...matches].map(([id, fill]) => {
    quantity += fill.shares;
    gross += fill.shares * fill.price;
    return { id, shares: numberOf(fill.shares), price: numberOf(fill.price), at: fill.at, hash: fill.hash };
  });
  const execution = quantity ? {
    fills, filled: numberOf(quantity), average: Number(gross) / Number(quantity * UNIT),
    gross: Number(gross) / Number(UNIT * UNIT),
  } : {};
  if (!order) return { ...pending, ...execution };
  const original = amount(order.originalSize);
  const matched = amount(order.sizeMatched);
  const price = amount(order.price);
  const market = order.orderType === 'FOK';
  const buy = attempt.kind === 'buy';
  if (!original || !price || price >= UNIT || matched !== quantity ||
      !['GTC', 'GTD', 'FOK'].includes(order.orderType) ||
      fills.some(fill => buy ? fill.price > numberOf(price) : fill.price < numberOf(price))) return pending;
  const entry = { ...pending, ...execution, price: numberOf(price), outcome: order.outcome,
    orderType: order.orderType, placedAt: timestamp(order.createdAt), expiresAt: timestamp(order.expiresAt) };
  const state = order.status.toUpperCase();
  const canceled = isCanceledOrder(state);
  const expired = state === 'EXPIRED';
  const live = state === 'LIVE' || state === 'OPEN';
  if (!quantity && (state === 'INVALID' || state === 'REJECTED')) return { ...entry, status: 'rejected', filled: 0 };
  if (!quantity && state === 'UNMATCHED') return { ...entry, status: 'submitted' };
  if (!live && !expired && !canceled && state !== 'MATCHED') return entry;
  if (market) {
    // On a spend-based FOK buy, price improvement can deliver more than
    // the minimum protected quantity. It cannot leave a resting remainder.
    if (!quantity && (expired || canceled)) return { ...entry, status: 'not_filled', filled: 0 };
    return state === 'MATCHED' && (buy ? quantity >= original && gross <= original * price : quantity === original)
      ? { ...entry, status: 'filled', unfilled: 0 } : pending;
  }
  if (quantity > original || (quantity === original && state !== 'MATCHED')) return pending;
  if (quantity === original) return { ...entry, status: 'filled', unfilled: 0, reserved: 0 };
  const rest = original - quantity;
  const value = numberOf(buy ? ceilDiv(rest * price, UNIT) : rest);
  // Only an explicitly live, canceled or expired row establishes the fate
  // of an unfilled remainder. Never infer release from a local deadline.
  const remainder = live ? 'resting' : expired ? 'expired' : canceled ? 'canceled' : undefined;
  if (!remainder) return entry;
  return { ...entry, status: quantity ? 'partial' : remainder, remainder, filled: numberOf(quantity),
    unfilled: numberOf(rest), reserved: live ? value : 0, released: live ? undefined : value };
}

/** One open receipt. A private update can invalidate a slow read, never
 * establish an execution on its own. Terminal signals survive reconnects. */
export function receiptProgress() {
  type Leg = Partial<Pick<OrderReceipt['fills'][number], 'shares' | 'price' | 'hash'>>;
  const legs = new Map<string, Leg>();
  let matched = 0;
  let canceled = false;
  let rejected = false;
  let conflict = false;
  let needsFill = false;
  function disagrees(id: string, leg: Leg) {
    const prior = legs.get(id);
    return (prior?.shares != null && leg.shares != null && prior.shares !== leg.shares) ||
      (prior?.price != null && leg.price != null && prior.price !== leg.price) ||
      (prior?.hash && leg.hash && prior.hash !== leg.hash);
  }
  function remember(id: string, leg: Leg) {
    const prior = legs.get(id);
    if (disagrees(id, leg)) conflict = true;
    legs.set(id, { price: leg.price ?? prior?.price, shares: leg.shares ?? prior?.shares, hash: leg.hash ?? prior?.hash });
  }
  function observe(raw: unknown, attempt: OperationAttempt, owner: OperationOwner) {
    const event = raw as { type?: string; payload?: Record<string, unknown> };
    const p = event?.payload;
    const id = attempt.orderId;
    if (!id || !p) return false;
    const status = String(p.status).toUpperCase();
    let leg = p;
    if (event.type === 'order' && p.id === id) {
      if (status === 'INVALID' || status === 'REJECTED') rejected = true;
      else if (p.orderEventType === 'CANCELLATION' || isCanceledOrder(status) || status === 'EXPIRED') canceled = true;
      if (status === 'MATCHED') needsFill = true;
      if (Number(p.sizeMatched) > matched) matched = Number(p.sizeMatched);
      if (Array.isArray(p.associateTrades)) {
        for (const trade of p.associateTrades) if (typeof trade === 'string') remember(trade, {});
      }
    } else if (event.type === 'trade') {
      const makers = Array.isArray(p.makerOrders) ? p.makerOrders.filter(m => m?.orderId === id) : [];
      const taker = p.takerOrderId === id;
      if (!taker && !makers.length) return false;
      if (!p.id || typeof p.id !== 'string' || (taker ? makers.length !== 0 : makers.length !== 1) ||
          status === 'TRADE_STATUS_FAILED' || status === 'FAILED') {
        conflict = true;
        return true;
      }
      if (!taker) leg = makers[0];
      const size = taker ? p.size : leg.matchedAmount;
      remember(p.id, { shares: size == null ? undefined : Number(size),
        price: leg.price == null ? undefined : Number(leg.price),
        hash: typeof p.transactionHash === 'string' ? p.transactionHash : undefined });
    } else return false;
    if ((leg.assetId != null && leg.assetId !== attempt.target?.assetId) ||
        (leg.makerAddress && String(leg.makerAddress).toLowerCase() !== owner.wallet.toLowerCase()) ||
        (leg.side != null && leg.side !== attempt.kind.toUpperCase()) ||
        (p.conditionId != null && String(p.conditionId).toLowerCase() !== attempt.target?.conditionId.toLowerCase())) {
      conflict = true;
    }
    return true;
  }
  function reconcile(attempt: OperationAttempt, owner: OperationOwner, evidence: OrderEvidence): OrderReceipt {
    const next = orderReceipt(attempt, owner, evidence);
    const verified = new Set(next.fills.map(fill => fill.id));
    const stopped = next.remainder === 'canceled' || next.remainder === 'expired' || next.status === 'not_filled';
    if (conflict || (rejected && next.status !== 'rejected') || (canceled && !stopped) ||
        (needsFill && !next.filled) || (matched > (next.filled ?? 0)) || [...legs.keys()].some(id => !verified.has(id)) ||
        next.fills.some(fill => disagrees(fill.id, fill))) {
      return { status: 'pending', orderType: attempt.orderType, fills: [] };
    }
    for (const fill of next.fills) remember(fill.id, fill);
    if (stopped) canceled = true;
    if (next.status === 'rejected') rejected = true;
    matched = Math.max(matched, next.filled ?? 0);
    return next;
  }
  return { observe, reconcile };
}
