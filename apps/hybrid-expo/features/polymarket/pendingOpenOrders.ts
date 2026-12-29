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

export function isOutstanding(order: OpenOrder) {
  return !/^(?:CANCEL(?:L)?ED(?:_|$)|MATCHED$|INVALID$|EXPIRED$)/i.test(order.status) &&
    Number(order.original_size) > Number(order.size_matched);
}

function keepDatedRemainder(order: OpenOrder, fetched: OpenOrder | undefined) {
  if (!isOutstanding(order)) return false;
  if (!fetched || order.asset_id !== fetched.asset_id || order.side !== fetched.side) return true;
  // A slow REST snapshot may predate an already observed partial fill.
  return isOutstanding(fetched) && Number(fetched.size_matched) < Number(order.size_matched);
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
    orderType: 'GTD', matched: Number.isFinite(matched) ? matched : 0 });
}

export function prunePendingOpenOrders(
  pending: OpenOrder[],
  fetchedOrders: OpenOrder[],
  positions: PortfolioPosition[],
  recentTrades: RecentAccountTrade[] = [],
): OpenOrder[] {
  const pendingIds = new Set(pending.map((order) => order.id).filter(Boolean));
  const fetchedById = new Map(fetchedOrders.map(order => [order.id, order]));
  const tradedOrderIds = new Set(recentTrades.flatMap((trade) => [trade.takerOrderId, ...trade.makerOrderIds]));
  const remoteAssetCounts = new Map<string, number>();

  for (const order of fetchedOrders) {
    if (pendingIds.has(order.id)) continue;
    const assetId = order.asset_id?.toLowerCase();
    if (assetId) remoteAssetCounts.set(assetId, (remoteAssetCounts.get(assetId) ?? 0) + 1);
  }
  for (const position of positions) {
    const assetId = position.asset?.toLowerCase();
    if (assetId) remoteAssetCounts.set(assetId, (remoteAssetCounts.get(assetId) ?? 0) + 1);
  }

  return pending.filter((order) => {
    const assetId = order.asset_id?.toLowerCase();
    if (!assetId) return false;
    // A partial trade, another order for this asset or an existing holding
    // does not prove a dated remainder was filled or cancelled.
    if (order.order_type === 'GTD') return keepDatedRemainder(order, fetchedById.get(order.id));
    if (fetchedById.has(order.id)) return false;
    if (tradedOrderIds.has(order.id)) return false;

    const remoteCount = remoteAssetCounts.get(assetId) ?? 0;
    if (remoteCount > 0) {
      remoteAssetCounts.set(assetId, remoteCount - 1);
      return false;
    }

    return true;
  });
}

export function mergeOpenOrders(pending: OpenOrder[], fetched: OpenOrder[]): OpenOrder[] {
  const pendingIds = new Set(pending.map((order) => order.id).filter(Boolean));
  const fetchedById = new Map(fetched.map(order => [order.id, order]));
  const fetchedAssetCounts = new Map<string, number>();
  for (const order of fetched) {
    if (pendingIds.has(order.id)) continue;
    const assetId = order.asset_id?.toLowerCase();
    if (assetId) fetchedAssetCounts.set(assetId, (fetchedAssetCounts.get(assetId) ?? 0) + 1);
  }

  const visiblePending = pending.filter((order) => {
    if (order.order_type === 'GTD') return keepDatedRemainder(order, fetchedById.get(order.id));
    if (fetchedById.has(order.id)) return false;
    const assetId = order.asset_id?.toLowerCase();
    const remoteCount = assetId ? fetchedAssetCounts.get(assetId) ?? 0 : 0;
    if (assetId && remoteCount > 0) {
      fetchedAssetCounts.set(assetId, remoteCount - 1);
      return false;
    }
    return true;
  });

  const retained = new Set(visiblePending.map(row => row.id));
  return [...visiblePending, ...fetched.filter(row =>
    !retained.has(row.id) && (row.order_type !== 'GTD' || isOutstanding(row)))];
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
  const pendingOrderIds = new Set(pending.map((action) => action.orderId).filter(Boolean));
  const remoteOrderIds = new Set(remoteItems.map((item) => item.orderId).filter(Boolean));
  const remoteTokenCounts = new Map<string, number>();
  for (const item of remoteItems) {
    if (item.orderId && pendingOrderIds.has(item.orderId)) continue;
    if (item.tokenId) remoteTokenCounts.set(item.tokenId, (remoteTokenCounts.get(item.tokenId) ?? 0) + 1);
  }

  return pending.filter((action) => {
    if (action.orderId && remoteOrderIds.has(action.orderId)) return false;
    if (action.tokenId !== null) {
      const remoteCount = remoteTokenCounts.get(action.tokenId) ?? 0;
      if (remoteCount > 0) {
        remoteTokenCounts.set(action.tokenId, remoteCount - 1);
        return false;
      }
    }
    return true;
  });
}
