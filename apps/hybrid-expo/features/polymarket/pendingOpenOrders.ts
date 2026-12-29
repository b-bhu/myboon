import type { OpenOrder, PlaceBetResult, PortfolioPosition, RecentAccountTrade } from '@/features/polymarket/polymarket.api';
import type { PolymarketActivityItem } from '@/features/polymarket/polymarketActivityState';

interface PendingOpenOrderParams {
  id?: string;
  slug: string;
  tokenID: string;
  outcome: string;
  price: number;
  size: number;
  side?: 'BUY' | 'SELL';
  orderType: 'FOK' | 'GTC' | 'GTD';
  expiration?: number;
  matched?: number;
}

export function makePendingOpenOrder(params: PendingOpenOrderParams): OpenOrder {
  return {
    id: params.id ?? `pending-${params.tokenID}-${Date.now()}`,
    status: 'local-pending',
    market: params.slug,
    asset_id: params.tokenID,
    side: params.side ?? 'BUY',
    original_size: String(params.size),
    size_matched: String(params.matched ?? 0),
    price: String(params.price),
    outcome: params.outcome,
    created_at: Date.now(),
    order_type: params.orderType,
    ...(params.orderType === 'GTD' ? { expiration: params.expiration } : {}),
  };
}

export function isCanceledOrder(status: string) {
  return /^CANCEL(?:L)?ED(?:_|$)/i.test(status);
}

export function isOutstanding(order: OpenOrder) {
  return !isCanceledOrder(order.status) && !/^(?:INVALID|EXPIRED)$/i.test(order.status) &&
    (order.order_type === 'GTD' || order.order_type === 'GTC' || order.status.toUpperCase() !== 'MATCHED') &&
    Number(order.original_size) > Number(order.size_matched);
}

function sameDatedOrder(order: OpenOrder, row: OpenOrder) {
  return order.order_type === 'GTD' && row.order_type === 'GTD' && row.id === order.id &&
    row.asset_id === order.asset_id && row.side === order.side;
}

function validOrderSize(row: OpenOrder) {
  return Number(row.original_size) > 0 && !!row.size_matched?.trim() &&
    Number(row.size_matched) >= 0 && Number(row.size_matched) <= Number(row.original_size);
}

export function verifiesDatedOrder(order: OpenOrder, row: OpenOrder) {
  return sameDatedOrder(order, row) && validOrderSize(row) && Number(row.original_size) === Number(order.original_size);
}

function validExpiry(value?: number) {
  return value != null && Number.isSafeInteger(value) && value > 0 && value <= 253402300799;
}

// REST may omit expiresAt. Carry the last known date and cumulative matched
// count forward only for the same dated order. A venue date takes precedence.
export function datedUpdate(row: OpenOrder, previous?: OpenOrder): OpenOrder {
  if (!previous || !sameDatedOrder(previous, row)) return row;
  return {
    ...row,
    expiration: validExpiry(row.expiration) ? row.expiration : previous.expiration,
    size_matched: Number(previous.size_matched) > Number(row.size_matched) ? previous.size_matched : row.size_matched,
  };
}

function datedSnapshot(rows: OpenOrder[], previous: OpenOrder[]) {
  const known = new Map(previous.filter(o => o.order_type === 'GTD').map(o => [o.id, o]));
  return rows.map(row => datedUpdate(row, known.get(row.id)));
}

function keepDatedRemainder(order: OpenOrder, fetched: OpenOrder | undefined) {
  if (!isOutstanding(order)) return false;
  if (!fetched || !verifiesDatedOrder(order, fetched)) return true;
  // A slow REST snapshot may predate an already observed partial fill.
  return isOutstanding(fetched) && Number(fetched.size_matched) < Number(order.size_matched);
}

// A GTD can fill or cancel before it ever appears in listOpenOrders. Rotate
// a small batch through the existing refresh, never infer a fill from absence.
async function readMissingDated(
  pending: OpenOrder[], listed: OpenOrder[], read: (id: string) => Promise<OpenOrder>, offset: number,
) {
  const missing = pending.filter(order => order.order_type === 'GTD' && !!order.id && isOutstanding(order) &&
    !listed.some(row => verifiesDatedOrder(order, row)));
  if (!missing.length) return;
  const checks = new Map<string, OpenOrder>();
  const batch = Array.from({ length: Math.min(3, missing.length) }, (_, i) => missing[(offset + i) % missing.length]);
  await Promise.all(batch.map(async order => {
    try {
      const row = await read(order.id);
      if (verifiesDatedOrder(order, row)) checks.set(order.id, row);
    } catch {
      // The venue may not have indexed this ID yet. Keep its reservation.
    }
  }));
  return checks;
}

// One reader per mounted detail. A later refresh or stream event supersedes
// the entire list, including exact order reads still in flight.
export function createOrderPoll() {
  let version = 0;
  let offset = 0;
  // Order IDs cannot be reopened. Keep terminal evidence for this owner
  // even after the underlying row has left both pending and listed state.
  const terminal = new Set<string>();
  const visible = (order: OpenOrder) => !terminal.has(order.id);
  const observe = (row: OpenOrder) => {
    if (row.order_type === 'GTD' && validOrderSize(row) && !isOutstanding(row)) terminal.add(row.id);
  };
  return {
    visible,
    invalidate(ids: string[] = []) {
      version++;
      for (const id of ids) terminal.add(id);
    },
    reset() { version++; terminal.clear(); },
    cancelled(id: string) { version++; terminal.add(id); },
    placed(result: PlaceBetResult) {
      // placeBet attaches only the exact SDK read for the submitted side.
      if (result.success && result.datedOrder && result.orderID === result.datedOrder.id) {
        version++;
        observe(result.datedOrder);
      }
    },
    begin() {
      const request = ++version;
      return async (pending: OpenOrder[], listed: OpenOrder[], read: (id: string) => Promise<OpenOrder>) => {
        if (request !== version) return;
        const checks = await readMissingDated(pending.filter(visible), listed, read, offset++);
        if (request !== version) return;
        checks?.forEach(observe);
        const rows = listed.filter(visible);
        return {
          current: () => request === version,
          snapshot: (previous: OpenOrder[]) => datedSnapshot(datedSnapshot(rows, previous), pending),
          pending: (orders: OpenOrder[]) => orders.filter(visible).map(order => {
            const row = checks?.get(order.id);
            if (!row || !sameDatedOrder(order, row)) return order;
            const update = datedUpdate(row, order);
            return { ...order, size_matched: update.size_matched, expiration: update.expiration };
          }),
        };
      };
    },
  };
}

export function pendingLimit(result: PlaceBetResult,
  params: Omit<PendingOpenOrderParams, 'orderType' | 'expiration' | 'matched'> & { expiration: number }) {
  if (!result.success || result.status === 'filled') return null;
  const row = result.datedOrder;
  const confirmed = row && row.id === result.orderID && row.asset_id === params.tokenID &&
    row.side === (params.side ?? 'BUY') ? row : null;
  if (confirmed && !isOutstanding(confirmed)) return null;
  const matched = Math.max(Number(confirmed?.size_matched ?? 0), result.shares ?? 0);
  if (matched >= params.size) return null;
  return makePendingOpenOrder({ ...params, id: result.orderID ?? result.operationId,
    expiration: validExpiry(confirmed?.expiration) ? confirmed?.expiration : params.expiration,
    orderType: 'GTD', matched: Number.isFinite(matched) ? matched : 0 });
}

export function prunePendingOpenOrders(
  pending: OpenOrder[],
  fetchedOrders: OpenOrder[],
  _positions: PortfolioPosition[],
  recentTrades: RecentAccountTrade[] = [],
): OpenOrder[] {
  const listed = new Map(fetchedOrders.map(order => [order.id, order]));
  return pending.filter(order => {
    const row = listed.get(order.id);
    if (order.order_type === 'GTD') return keepDatedRemainder(order, row);
    if (row && row.asset_id === order.asset_id && row.side === order.side &&
        Number(row.size_matched) >= Number(order.size_matched)) return false;
    // A resting order may have traded only part of its size. A holding or
    // another order on the token provides no information about this ID.
    return order.order_type !== 'FOK' || !recentTrades.some(trade =>
      trade.takerOrderId === order.id && trade.tokenId === order.asset_id && trade.side === order.side &&
      /^(?:TRADE_STATUS_)?CONFIRMED$/.test(trade.status));
  });
}

export function mergeOpenOrders(pending: OpenOrder[], fetched: OpenOrder[]): OpenOrder[] {
  const rows = new Map<string, OpenOrder>();
  const visible = prunePendingOpenOrders(pending, fetched, []);
  for (const item of [...visible, ...datedSnapshot(fetched, pending)]) {
    const before = rows.get(item.id);
    if (!before || (before.asset_id === item.asset_id && before.side === item.side &&
        Number(item.size_matched) > Number(before.size_matched))) rows.set(item.id, item);
  }
  return [...rows.values()].filter(row => isOutstanding(row));
}

export interface PendingPolymarketAction {
  id: string;
  type: 'buy' | 'sell' | 'cancel' | 'redeem';
  tokenId: string | null;
  orderId?: string;
  marketSlug: string;
  outcome: string;
  amount: number;
  shares: number | null;
  createdAt: number;
}

export function reconcilePendingActions(
  pending: PendingPolymarketAction[],
  remoteItems: PolymarketActivityItem[],
): PendingPolymarketAction[] {
  const remoteOrderIds = new Set(remoteItems.map(item => item.orderId).filter(Boolean));
  const remoteIds = new Set(remoteItems.map(item => item.id));
  return pending.filter(action => !remoteIds.has(action.id) &&
    !(action.orderId && remoteOrderIds.has(action.orderId)));
}
