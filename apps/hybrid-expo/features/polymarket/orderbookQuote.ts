import { CENT, floorTo, marketShareStep, numberOf, UNIT, units } from './orderUnits';
import type { Orderbook, OrderbookLevel } from '@/features/polymarket/polymarket.types';

export interface ExecutableBuyQuote {
  executable: boolean;
  amount: number;
  /** Legacy display estimate, truncated to two decimals. */
  shares: number;
  /** Depth estimate before display rounding, in outcome units. */
  estimatedShares: number;
  averagePrice: number | null;
  limitPrice: number | null;
  bestAsk: number | null;
  estimatedCost: number;
  unfilledAmount: number;
}

export interface ExecutableSellQuote {
  executable: boolean;
  requestedShares: number;
  filledShares: number;
  averagePrice: number | null;
  limitPrice: number | null;
  bestBid: number | null;
  estimatedProceeds: number;
  unfilledShares: number;
}

export type ConsumedLevel = OrderbookLevel & { used: number };

/** Both the screen and the quote walker use the same price levels. A
 * duplicate price contributes size once per row. A WS delta replaces it. */
export function depthLevels(book: Orderbook | null) {
  const tick = units(book?.tickSize);
  let invalid = !!book?.invalid || (book?.tickSize != null && (!tick || !marketShareStep(tick)));
  const merge = (rows: OrderbookLevel[] | undefined, direction: number) => {
    const sizes = new Map<number, bigint>();
    if (!Array.isArray(rows)) invalid = true;
    else for (const row of rows) {
      const price = units(row?.price);
      const size = units(row?.size);
      if (size === 0n) continue;
      if (!price || price >= UNIT || !size || (tick && price % tick !== 0n)) {
        invalid = true;
        continue;
      }
      const total = (sizes.get(row.price) ?? 0n) + size;
      if (units(numberOf(total)) !== total) invalid = true;
      sizes.set(row.price, total);
    }
    let total = 0n;
    return [...sizes].sort(([a], [b]) => direction * (a - b)).map(([price, size]) => {
      total += size;
      return { price, size: numberOf(size), cumulative: numberOf(total) };
    });
  };
  const asks = merge(book?.asks, 1);
  const bids = merge(book?.bids, -1);
  const bestAsk = asks[0]?.price ?? null;
  const bestBid = bids[0]?.price ?? null;
  const crossed = bestBid != null && bestAsk != null && bestBid >= bestAsk;
  const issue = !book ? 'missing' : book.stale ? 'stale' : invalid ? 'invalid' : crossed ? 'crossed' : null;
  const spread = !issue && bestBid != null && bestAsk != null ? numberOf(units(bestAsk)! - units(bestBid)!) : null;
  return { asks, bids, issue, spread, bestBid, bestAsk } as const;
}

export function getBestAsk(book: Orderbook | null): number | null {
  const depth = depthLevels(book);
  return depth.issue ? null : depth.bestAsk;
}

export function getBestBid(book: Orderbook | null): number | null {
  const depth = depthLevels(book);
  return depth.issue ? null : depth.bestBid;
}

export function buildExecutableBuyQuote(book: Orderbook | null, amount: number, used?: ConsumedLevel[]): ExecutableBuyQuote {
  const depth = depthLevels(book);
  const asks = depth.issue ? [] : depth.asks;
  const bestAsk = asks[0]?.price ?? null;
  const spend = units(amount);
  // A partial last level can have more precision than the displayed shares.
  // Evaluate capacity in microdollars x UNIT. No tolerance for missing depth.
  let remaining = (spend ?? 0n) * UNIT;
  let shares = 0n;
  let limitPrice: number | null = null;
  for (const ask of asks) {
    if (!remaining) break;
    const price = units(ask.price)!;
    const capacity = units(ask.size)! * price;
    const consumed = remaining < capacity ? remaining : capacity;
    used?.push({ price: ask.price, size: ask.size, used: numberOf(consumed / price) });
    shares += consumed / price;
    remaining -= consumed;
    limitPrice = ask.price;
  }
  const cost = (spend ?? 0n) * UNIT - remaining;
  const displayed = floorTo(shares, CENT);
  return {
    executable: !!spend && spend % CENT === 0n && displayed > 0n && remaining === 0n,
    amount,
    shares: numberOf(displayed),
    estimatedShares: numberOf(shares),
    averagePrice: shares ? bestAsk === limitPrice ? bestAsk : Number(cost) / Number(shares * UNIT) : null,
    limitPrice,
    bestAsk,
    estimatedCost: numberOf(cost / UNIT),
    unfilledAmount: Number(remaining) / Number(UNIT * UNIT),
  };
}

export function buildExecutableSellQuote(book: Orderbook | null, sharesToSell: number, used?: ConsumedLevel[]): ExecutableSellQuote {
  const depth = depthLevels(book);
  const bids = depth.issue ? [] : depth.bids;
  const requested = units(sharesToSell);
  let remaining = requested ?? 0n;
  let proceeds = 0n;
  let limitPrice: number | null = null;
  for (const bid of bids) {
    if (!remaining) break;
    const size = units(bid.size)!;
    const filled = remaining < size ? remaining : size;
    used?.push({ price: bid.price, size: bid.size, used: numberOf(filled) });
    proceeds += filled * units(bid.price)!;
    remaining -= filled;
    limitPrice = bid.price;
  }
  const filled = (requested ?? 0n) - remaining;
  return {
    executable: !!requested && requested % CENT === 0n && remaining === 0n,
    requestedShares: sharesToSell,
    filledShares: numberOf(filled),
    averagePrice: filled ? Number(proceeds) / Number(filled * UNIT) : null,
    limitPrice,
    bestBid: bids[0]?.price ?? null,
    estimatedProceeds: numberOf(proceeds / UNIT),
    unfilledShares: numberOf(remaining),
  };
}
