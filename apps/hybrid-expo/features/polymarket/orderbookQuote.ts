import { CENT, floorTo, numberOf, UNIT, units } from './orderUnits';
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

function validLevel(level: OrderbookLevel): boolean {
  const price = units(level.price);
  const size = units(level.size);
  return !!price && price < UNIT && !!size;
}

function sortedAsks(book: Orderbook | null): OrderbookLevel[] {
  return [...(book?.asks ?? [])]
    .filter(validLevel)
    .sort((a, b) => a.price - b.price);
}

function sortedBids(book: Orderbook | null): OrderbookLevel[] {
  return [...(book?.bids ?? [])]
    .filter(validLevel)
    .sort((a, b) => b.price - a.price);
}

export function getBestAsk(book: Orderbook | null): number | null {
  const asks = sortedAsks(book);
  return asks[0]?.price ?? null;
}

export function getBestBid(book: Orderbook | null): number | null {
  const bids = sortedBids(book);
  return bids[0]?.price ?? null;
}

export function buildExecutableBuyQuote(book: Orderbook | null, amount: number): ExecutableBuyQuote {
  const asks = sortedAsks(book);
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

export function buildExecutableSellQuote(book: Orderbook | null, sharesToSell: number): ExecutableSellQuote {
  const bids = sortedBids(book);
  const requested = units(sharesToSell);
  let remaining = requested ?? 0n;
  let proceeds = 0n;
  let limitPrice: number | null = null;
  for (const bid of bids) {
    if (!remaining) break;
    const size = units(bid.size)!;
    const filled = remaining < size ? remaining : size;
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
