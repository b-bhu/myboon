import { OrderSide } from '@polymarket/client';
import type { Orderbook, PriceHistory } from '../polymarket.types';
import { depthLevels } from '../orderbookQuote';
import { client } from './client';
import { collect } from './model';
import { oddsSamples, type OddsWindow } from './oddsAdapter';

export { fetchCuratedMarketDetail } from './details';
export { fetchSportMarketDetail } from './cricket';

const bucketWidths = { '5m': 300, '1h': 3600, '1d': 86400 } as const;

function price(input: string | null | undefined) {
  const value = input == null || input.trim() === '' ? NaN : Number(input);
  return value >= 0 && value <= 1 ? value : null;
}

export async function fetchPriceHistory(
  assetId: string, interval: keyof typeof bucketWidths = '1h',
): Promise<PriceHistory> {
  // The chart controls sample width within a fixed week, not lookback.
  const end = Math.floor(Date.now() / 1000);
  const points = await collect(client.listPriceHistory({
    assetId, start: end - 7 * 86400, end, bucketSeconds: bucketWidths[interval],
  }));
  return { history: points.flatMap(({ timestamp, price: raw }) => {
    const p = price(raw);
    const t = Math.floor(timestamp / 1000);
    return p === null || !(t > 0) ? [] : [{ t, p }];
  }) };
}

/** SDK bounds and bucket are seconds. SDK observations and V2 are both ms. */
export async function fetchOddsHistory(assetId: string, window: OddsWindow, signal: AbortSignal) {
  if (window.through < window.from) return [];
  const start = Math.floor(window.from / 1000);
  const end = Math.max(start + 1, Math.ceil(window.through / 1000));
  const rows = await collect(client.listPriceHistory({
    assetId, start, end, bucketSeconds: window.bucketMs / 1000,
  }, { signal }));
  return oddsSamples(rows.flatMap(row => {
    const value = price(row.price);
    return value == null ? [] : [{ timeMs: row.timestamp, value }];
  }), window);
}

const distinct = (ids: string[]) => [...new Set(ids.map(id => id.trim()).filter(Boolean))];

export async function fetchLivePrices(tokenIds: string[]): Promise<Record<string, number | null>> {
  const ids = distinct(tokenIds);
  if (!ids.length) return {};
  const quotes: Record<string, string> = await client.fetchMidpoints(ids.map(assetId => ({ assetId })));
  const prices: Record<string, number | null> = {};
  for (const id of ids) prices[id] = price(quotes[id]);
  // A one-sided market may have a buy price but no midpoint. Preserve the
  // existing display fallback. Execution always requires a fresh book.
  const missing = ids.filter(id => prices[id] === null);
  if (missing.length) {
    const buys: Record<string, Partial<Record<OrderSide, string>>> | null = await client.fetchPrices(missing.map(assetId => ({ assetId, side: OrderSide.BUY }))).catch(() => null);
    for (const id of missing) prices[id] = price(buys?.[id]?.[OrderSide.BUY]);
  }
  return prices;
}

type Book = {
  timestamp?: number | null;
  assetId?: string;
  conditionId?: string;
  tickSize?: string | number | null;
  bids: { price: string; size: string }[];
  asks: { price: string; size: string }[];
  minOrderSize?: string | null;
  lastTradePrice?: string | null;
};

export function mapOrderbook(book: Book): Orderbook {
  const levels = (rows: Book['bids']) => rows.map(row => ({
    price: Number(row.price), size: row.size != null && String(row.size).trim() ? Number(row.size) : NaN,
  }));
  const bids = levels(book.bids);
  const asks = levels(book.asks);
  const minimum = Number(book.minOrderSize);
  const tick = Number(book.tickSize);
  const snapshot: Orderbook = {
    ...(book.timestamp != null && Number.isFinite(book.timestamp) && { snapshotTime: book.timestamp }),
    ...(book.assetId && { assetId: book.assetId }),
    ...(book.conditionId && { conditionId: book.conditionId }),
    ...(tick > 0 && tick < 1 && { tickSize: tick }),
    ...(book.tickSize != null && !(tick > 0 && tick < 1) && { invalid: true }),
    bids, asks,
    spread: null,
    minOrderSize: minimum > 0 && Number.isFinite(minimum) ? minimum : null,
    lastPrice: price(book.lastTradePrice),
  };
  const depth = depthLevels(snapshot);
  return {
    ...snapshot, spread: depth.spread,
    ...(depth.issue === 'invalid' && { invalid: true }),
    // Preserve the SDK's best-last ordering for legacy callers.
    asks: depth.asks.reverse().map(({ price, size }) => ({ price, size })),
    bids: depth.bids.reverse().map(({ price, size }) => ({ price, size })),
  };
}

// Deliberately uncached. Order submission requests a fresh snapshot.
export async function fetchOrderbook(assetId: string): Promise<Orderbook> {
  const book = await client.fetchOrderBook({ assetId });
  if (book.assetId !== assetId) throw Error('Order book asset mismatch');
  return mapOrderbook(book);
}

export async function fetchOrderbooks(assetIds: string[], conditionId?: string, signal?: AbortSignal): Promise<Record<string, Orderbook>> {
  const ids = distinct(assetIds);
  if (!ids.length) return {};
  const books = await client.fetchOrderBooks(ids.map(assetId => ({ assetId })), { signal });
  const result: Record<string, Orderbook> = {};
  for (const book of books) {
    if (conditionId && book.conditionId?.toLowerCase() !== conditionId.toLowerCase()) continue;
    if (ids.includes(book.assetId)) result[book.assetId] = mapOrderbook(book);
  }
  return result;
}
