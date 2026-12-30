import type { ClosedPortfolioPosition, HistoryCursor, OpenOrder, PortfolioPosition } from '@/features/polymarket/polymarket.api';
import { formatPolymarketTitle } from '@/features/polymarket/formatPolymarketTitle';
import { portfolioPositionCost } from '@/features/polymarket/formatPolymarketMoney';
import { getPositionSellQuote, type PositionSellQuoteMap } from '@/features/polymarket/positionSellQuotes';
import type { PolymarketActivityStatus } from '@/features/polymarket/polymarketActivityStatus';
import type { OperationAttempt } from './operationGuard';
import type { ReceiptStatus } from './orderReceipt';

export const receiptTitles: Record<ReceiptStatus, string> = {
  submitted: 'Order submitted', pending: 'Pending confirmation', resting: 'Order resting',
  partial: 'Partially filled', filled: 'Order filled', canceled: 'Order canceled',
  expired: 'Order expired', rejected: 'Order rejected', not_filled: 'Not filled', not_submitted: 'Not submitted',
};

/** Receipts are per attempt/order. A later purchase cannot change an earlier row. */
export function receiptAttempts(rows: OperationAttempt[]) {
  return rows.filter(row => !!row.target && (row.kind === 'buy' || row.kind === 'sell') &&
    row.state !== 'prepared' && (row.state !== 'failed' || !!row.refusal));
}

type HistoryPage<T> = { items: T[]; hasMore: boolean; nextCursor?: HistoryCursor; limitReached?: boolean };
type HistoryRead<T> = {
  items: T[]; status: 'initial' | 'loading' | 'ready' | 'failed'; more: boolean; capped: boolean;
};

/** One SDK cursor per source. A failed continuation keeps its cursor. Refresh
 * re-walks the loaded depth, without splicing a new head onto an old cursor. */
export function historySource<T>(
  read: (cursor: HistoryCursor | undefined, signal: AbortSignal) => Promise<HistoryPage<T>>,
  key: (item: T) => string,
  merge?: (prior: T, next: T) => T,
) {
  let value: HistoryRead<T> = { items: [], status: 'initial', more: false, capped: false };
  const listeners = new Set<() => void>();
  let cursors: HistoryCursor[] = [];
  let pending: AbortController | undefined;
  let retryMore = false;
  function publish(next: HistoryRead<T>) {
    value = next;
    listeners.forEach(fn => fn());
  }
  async function load(more = false) {
    if (pending || (more && !value.more)) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending = controller;
    retryMore = more;
    publish({ ...value, status: 'loading' });
    const path = more ? [...cursors] : [];
    const depth = more ? 1 : Math.max(1, cursors.length + (value.more ? 0 : 1));
    const items = new Map(value.items.map(item => [key(item), item]));
    const seen = new Set<string>();
    try {
      for (let i = 0; i < depth; i++) {
        const page = await read(path.at(-1), signal);
        if (signal.aborted) return;
        for (const item of page.items) {
          const id = key(item);
          const prior = items.get(id);
          if (!seen.has(id) && (!more || !prior)) items.set(id, prior && merge ? merge(prior, item) : item);
          seen.add(id);
        }
        const next = page.hasMore && !page.limitReached ? page.nextCursor : undefined;
        if (page.hasMore && !page.limitReached && (!next || path.includes(next))) {
          // Retain this verified page but retry from the last valid boundary.
          publish({ ...value, items: [...items.values()], status: 'failed' });
          return;
        }
        if (next) path.push(next);
        if (!next || i === depth - 1) {
          cursors = path;
          publish({ items: [...items.values()], more: !!next, capped: !!page.limitReached, status: 'ready' });
          return;
        }
      }
    } catch {
      if (!signal.aborted) publish({ ...value, status: 'failed' });
    } finally {
      if (pending === controller) pending = undefined;
    }
  }
  return {
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    snapshot: () => value, refresh: () => load(), retry: () => load(retryMore), more: () => load(true),
    stop() { pending?.abort(); pending = undefined; },
  };
}

export { getPolymarketActivityStatusLabel } from '@/features/polymarket/polymarketActivityStatus';
export type { PolymarketActivityStatus } from '@/features/polymarket/polymarketActivityStatus';

export type PolymarketActivityScope = 'market' | 'all';
export type PolymarketActivitySource = 'pending' | 'order' | 'position' | 'redeemable' | 'closed';

export interface PolymarketActivityItem {
  id: string;
  status: PolymarketActivityStatus;
  marketSlug: string | null;
  eventSlug: string | null;
  marketTitle: string;
  outcome: string;
  tokenId: string | null;
  conditionId: string | null;
  orderId?: string;
  putIn: number;
  currentValue: number | null;
  pnl: number | null;
  shares: number | null;
  avgPrice: number | null;
  currentPrice: number | null;
  quoteExecutable?: boolean;
  quoteLoading?: boolean;
  quoteError?: string | null;
  createdAt: number | null;
  source: PolymarketActivitySource;
  rawPosition?: PortfolioPosition;
  rawClosedPosition?: ClosedPortfolioPosition;
  rawOrder?: OpenOrder;
}

export interface PolymarketActivityMarketFilter {
  slug: string;
  eventSlug?: string | null;
  tokenIds?: readonly string[];
  conditionIds?: readonly string[];
}

export interface PolymarketDataFreshness {
  lastUpdatedAt: number | null;
  loading: boolean;
  stale: boolean;
  error: string | null;
  syncing?: boolean;
}

export interface PolymarketOrderGuardrail {
  blocking: boolean;
  title: string;
  message: string;
}

export interface BuildPolymarketActivityItemsInput {
  positions: PortfolioPosition[];
  redeemablePositions: PortfolioPosition[];
  openOrders: OpenOrder[];
  closedPositions: ClosedPortfolioPosition[];
  sellQuotes?: PositionSellQuoteMap;
}

function normalizeTs(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return value < 10_000_000_000 ? value * 1000 : value;
}

function normalizeDate(value: string | null | undefined): number | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function formatOutcome(label: string | null | undefined): string {
  if (!label) return 'Yes';
  return label.toLowerCase().includes('draw') ? 'Draw' : label;
}

function marketTitleFromPosition(position: PortfolioPosition | ClosedPortfolioPosition): string {
  return formatPolymarketTitle({
    title: position.title,
    slug: position.slug || position.eventSlug,
    outcomes: 'oppositeOutcome' in position ? [position.outcome, position.oppositeOutcome] : [],
  });
}

function orderCost(order: OpenOrder): number {
  const size = Number.parseFloat(order.original_size) || 0;
  const price = Number.parseFloat(order.price) || 0;
  return size * price;
}

function remainingOrderShares(order: OpenOrder): number {
  const size = Number.parseFloat(order.original_size) || 0;
  const matched = Number.parseFloat(order.size_matched) || 0;
  return Math.max(size - matched, 0);
}

function orderMarketTitle(order: OpenOrder): string {
  if (!order.market) return 'Polymarket';
  return formatPolymarketTitle({ title: order.market, slug: order.market });
}

function closedStatus(position: ClosedPortfolioPosition): 'closed_won' | 'closed_lost' {
  const payout = Math.max((Number.isFinite(position.totalBought) ? position.totalBought : 0) + (position.realizedPnl ?? 0), 0);
  const won = payout > 0 && (position.curPrice >= 0.99 || (position.realizedPnl ?? 0) > 0);
  return won ? 'closed_won' : 'closed_lost';
}

export function buildPolymarketActivityItems({
  positions,
  redeemablePositions,
  openOrders,
  closedPositions,
  sellQuotes,
}: BuildPolymarketActivityItemsInput): PolymarketActivityItem[] {
  const active = positions.map((position, index): PolymarketActivityItem => {
    const putIn = portfolioPositionCost(position);
    const quote = getPositionSellQuote(sellQuotes, position);
    const currentValue = quote?.estimatedProceeds ?? null;
    return {
      id: `position-${position.conditionId}-${position.outcomeIndex}-${position.asset}-${index}`,
      status: 'active',
      marketSlug: position.slug || null,
      eventSlug: position.eventSlug || null,
      marketTitle: marketTitleFromPosition(position),
      outcome: formatOutcome(position.outcome),
      tokenId: position.asset || null,
      conditionId: position.conditionId || null,
      putIn,
      currentValue,
      pnl: quote?.cashPnl ?? null,
      shares: position.size,
      avgPrice: position.avgPrice,
      currentPrice: quote?.averagePrice ?? quote?.bestBid ?? null,
      quoteExecutable: quote?.executable ?? false,
      quoteLoading: quote?.loading ?? false,
      quoteError: quote?.error ?? null,
      createdAt: null,
      source: 'position',
      rawPosition: position,
    };
  });

  const ready = redeemablePositions.map((position, index): PolymarketActivityItem => {
    const putIn = portfolioPositionCost(position);
    const currentValue = position.currentValue ?? null;
    return {
      id: `redeemable-${position.conditionId}-${position.outcomeIndex}-${position.asset}-${index}`,
      status: 'ready_to_collect',
      marketSlug: position.slug || null,
      eventSlug: position.eventSlug || null,
      marketTitle: marketTitleFromPosition(position),
      outcome: formatOutcome(position.outcome),
      tokenId: position.asset || null,
      conditionId: position.conditionId || null,
      putIn,
      currentValue,
      pnl: currentValue === null ? null : currentValue - putIn,
      shares: position.size,
      avgPrice: position.avgPrice,
      currentPrice: position.curPrice,
      createdAt: normalizeDate(position.endDate),
      source: 'redeemable',
      rawPosition: position,
    };
  });

  const orders = openOrders.map((order): PolymarketActivityItem => {
    const price = Number.parseFloat(order.price) || 0;
    const putIn = orderCost(order);
    const pending = order.status === 'local-pending' || order.id.startsWith('pending-');
    const cancelRequested = order.status === 'cancel_requested';
    const pendingValue = pending ? putIn : null;
    return {
      id: `${pending ? 'pending' : 'order'}-${order.id}`,
      status: pending ? 'syncing' : cancelRequested ? 'cancel_requested' : 'waiting_to_match',
      marketSlug: order.market || null,
      eventSlug: null,
      marketTitle: orderMarketTitle(order),
      outcome: formatOutcome(order.outcome),
      tokenId: order.asset_id || null,
      conditionId: null,
      orderId: order.id,
      putIn,
      currentValue: pendingValue,
      pnl: pendingValue === null ? null : pendingValue - putIn,
      shares: remainingOrderShares(order),
      avgPrice: price || null,
      currentPrice: price || null,
      createdAt: normalizeTs(order.created_at),
      source: pending ? 'pending' : 'order',
      rawOrder: order,
    };
  });

  const closed = closedPositions.map((position, index): PolymarketActivityItem => {
    const putIn = Number.isFinite(position.totalBought) ? position.totalBought : 0;
    const pnl = Number.isFinite(position.realizedPnl) ? position.realizedPnl : 0;
    return {
      id: `closed-${position.conditionId}-${position.outcomeIndex}-${position.timestamp}-${index}`,
      status: closedStatus(position),
      marketSlug: position.slug || null,
      eventSlug: position.eventSlug || null,
      marketTitle: marketTitleFromPosition(position),
      outcome: formatOutcome(position.outcome),
      tokenId: position.asset || null,
      conditionId: position.conditionId || null,
      putIn,
      currentValue: Math.max(putIn + pnl, 0),
      pnl,
      shares: null,
      avgPrice: position.avgPrice,
      currentPrice: position.curPrice,
      createdAt: normalizeTs(position.timestamp) ?? normalizeDate(position.endDate),
      source: 'closed',
      rawClosedPosition: position,
    };
  });

  return sortPolymarketActivityItems([...orders, ...active, ...ready, ...closed]);
}

export function filterActivityByScope(
  items: PolymarketActivityItem[],
  scope: PolymarketActivityScope,
  market: PolymarketActivityMarketFilter,
): PolymarketActivityItem[] {
  if (scope === 'all') return items;
  const slug = market.slug.toLowerCase();
  const eventSlug = market.eventSlug?.toLowerCase() ?? null;
  const tokenIds = new Set((market.tokenIds ?? []).map((id) => id.toLowerCase()));
  const conditionIds = new Set((market.conditionIds ?? []).map((id) => id.toLowerCase()));

  return items.filter((item) => {
    const itemSlug = item.marketSlug?.toLowerCase() ?? null;
    const itemEventSlug = item.eventSlug?.toLowerCase() ?? null;
    const tokenId = item.tokenId?.toLowerCase() ?? null;
    const conditionId = item.conditionId?.toLowerCase() ?? null;
    return itemSlug === slug
      || itemEventSlug === slug
      || (!!eventSlug && (itemSlug === eventSlug || itemEventSlug === eventSlug))
      || (!!tokenId && tokenIds.has(tokenId))
      || (!!conditionId && conditionIds.has(conditionId));
  });
}

export function sortPolymarketActivityItems(items: PolymarketActivityItem[]): PolymarketActivityItem[] {
  const openRank: Partial<Record<PolymarketActivityStatus, number>> = {
    syncing: 0,
    waiting_to_match: 1,
    cancel_requested: 2,
    active: 3,
    collecting: 4,
  };
  const fallbackRank: Record<PolymarketActivityStatus, number> = {
    ready_to_collect: 0,
    closed_won: 1,
    closed_lost: 2,
    failed: 3,
    syncing: 4,
    waiting_to_match: 5,
    cancel_requested: 6,
    active: 7,
    collecting: 8,
  };
  return [...items].sort((a, b) => {
    const aOpenRank = openRank[a.status];
    const bOpenRank = openRank[b.status];
    const aOpen = aOpenRank !== undefined;
    const bOpen = bOpenRank !== undefined;

    if (aOpen !== bOpen) return aOpen ? -1 : 1;
    if (aOpen && bOpen && aOpenRank !== bOpenRank) return aOpenRank - bOpenRank;

    const dateDelta = (b.createdAt ?? 0) - (a.createdAt ?? 0);
    if (dateDelta !== 0) return dateDelta;

    return fallbackRank[a.status] - fallbackRank[b.status];
  });
}

export function formatPolymarketFreshness(freshness: PolymarketDataFreshness): string {
  if (freshness.syncing) return 'Syncing with market';
  if (freshness.loading && freshness.lastUpdatedAt === null) return 'Loading activity';
  if (freshness.error) return freshness.lastUpdatedAt === null ? 'Could not refresh' : 'Could not refresh';
  if (freshness.lastUpdatedAt === null) return 'Not updated yet';
  const seconds = Math.max(0, Math.round((Date.now() - freshness.lastUpdatedAt) / 1000));
  if (seconds < 5) return 'Updated just now';
  if (seconds < 60) return `Updated ${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  return `Updated ${minutes}m ago`;
}

export function getPolymarketOrderGuardrail(params: {
  amount: number;
  availableCash: number | null;
  selectedPrice: number | null;
  latestPrice: number | null;
  marketActive: boolean | null;
  submitting: boolean;
  walletReady?: boolean;
}): PolymarketOrderGuardrail | null {
  if (params.submitting) {
    return { blocking: true, title: 'Order in progress', message: 'Placing your pick now.' };
  }
  if (params.marketActive === false) {
    return { blocking: true, title: 'Market closed', message: 'This market is no longer accepting new picks.' };
  }
  if (params.walletReady === false) {
    return { blocking: true, title: 'Wallet session needed', message: 'Reconnect your Polymarket wallet to place a pick.' };
  }
  if (!Number.isFinite(params.amount) || params.amount <= 0) {
    return { blocking: true, title: 'Enter an amount', message: 'Choose how much cash to put in.' };
  }
  if (params.availableCash !== null && params.amount > params.availableCash + 0.000001) {
    return { blocking: true, title: 'Not enough cash', message: `Cash available ${formatUsd(params.availableCash)}.` };
  }
  if (!params.latestPrice || !Number.isFinite(params.latestPrice) || params.latestPrice <= 0 || params.latestPrice >= 1) {
    return { blocking: true, title: 'Price unavailable', message: 'Refresh the market price before placing this pick.' };
  }
  if (
    params.selectedPrice !== null
    && params.latestPrice !== null
    && Math.abs(params.selectedPrice - params.latestPrice) >= 0.01
  ) {
    return {
      blocking: false,
      title: 'Price moved',
      message: `Price moved from ${formatPercent(params.selectedPrice)} to ${formatPercent(params.latestPrice)}.`,
    };
  }
  return null;
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function formatUsd(value: number): string {
  return `$${value.toFixed(2)}`;
}
