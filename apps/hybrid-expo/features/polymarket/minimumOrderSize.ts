import type { Orderbook } from './polymarket.types';
import { buildExecutableBuyQuote, buildExecutableSellQuote } from './orderbookQuote';
import { CENT, UNIT, ceilDiv, floorTo, marketShareStep, numberOf, units } from './orderUnits';

export interface MinimumOrderGuardrail {
  blocking: true;
  title: string;
  message: string;
}

function formatShares(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

function formatRequiredSpend(minimum: number, price: number): string | null {
  // Never understate the amount needed because the composer only accepts cents.
  const size = units(minimum);
  const step = units(price);
  if (!size || !step) return null;
  return `$${numberOf(ceilDiv(size * step, UNIT * CENT) * CENT).toFixed(2)}`;
}

/**
 * Polymarket expresses its market minimum in outcome shares, not dollars.
 * The minimum is market metadata and must never be invented by the client.
 */
export function getMinimumOrderGuardrail(params: {
  orderSize: number | null;
  minimumOrderSize: number | null | undefined;
  executionPrice: number | null;
}): MinimumOrderGuardrail | null {
  const { orderSize, minimumOrderSize, executionPrice } = params;
  if (orderSize === null || !Number.isFinite(orderSize) || orderSize < 0) return null;
  if (
    minimumOrderSize === null
    || minimumOrderSize === undefined
    || !Number.isFinite(minimumOrderSize)
    || !units(minimumOrderSize)
  ) {
    return { blocking: true, title: 'Minimum unavailable', message: 'Refresh the order book to verify the minimum size.' };
  }
  if (orderSize >= minimumOrderSize) return null;

  const sharesLabel = `${formatShares(minimumOrderSize)} ${minimumOrderSize === 1 ? 'share' : 'shares'}`;
  const requiredSpend = executionPrice !== null
    && Number.isFinite(executionPrice)
    && executionPrice > 0
    && executionPrice < 1
    ? formatRequiredSpend(minimumOrderSize, executionPrice)
    : null;

  return {
    blocking: true,
    title: 'Below market minimum',
    message: requiredSpend
      ? `This market requires at least ${sharesLabel} (about ${requiredSpend} at this price).`
      : `This market requires at least ${sharesLabel}.`,
  };
}

// Legacy tickets also check the same rounded limit quantity they submit.
export function limitBuyShares(spend: number, price: number): number {
  const amount = units(spend);
  const rate = units(price);
  return amount && rate ? numberOf(floorTo(amount * UNIT / rate, CENT)) : 0;
}

/** The book reader owns freshness and the token that produced the snapshot. */
export interface SizingBook extends Orderbook {
  assetId: string;
  tickSize: number;
  stale: boolean;
}

type SizeInput = {
  assetId: string;
  book: SizingBook | null;
  // Upper bound on costs for this exact quote, supplied by the fee adapter.
  // Zero means verified free. Missing never means free.
  feeCap: number | null;
} & (
  | { side: 'BUY'; spend: number; availableCash: number | null }
  | { side: 'SELL'; shares: number; freeShares: number | null }
) & ({ mode: 'limit'; price: number } | { mode: 'market' });

type SizingResult =
  | { ok: false; reason: 'unavailable' | 'invalid' | 'depth' | 'balance' | 'precision' }
  | { ok: false; reason: 'minimum'; minimumShares: number; minimumPrincipal: number | null }
  | {
    ok: true;
    price: number;
    // For market buys, orderShares is the protected SDK quantity at maxPrice.
    // The actual expected fill across the ask ladder may be larger.
    orderShares: number;
    estimatedShares: number;
    principal: number;
    feeCap: number;
    totalDebit: number;
  };

/** Validate a displayed ticket or its fresh pre-submit snapshot. No signing,
 * order creation, fallback price, automatic resizing or retry. */
export function sizeOrder(input: SizeInput): SizingResult {
  return calculateSize(input);
}

type DepthSize = { book: SizingBook | null; assetId: string } &
  ({ side: 'BUY'; spend: number } | { side: 'SELL'; shares: number }) &
  ({ mode: 'limit'; price: number } | { mode: 'market' });

/** Validate principal against depth and venue rules only. The returned value
 * never attests to funding or fees and cannot be used to submit an order. */
export function sizeDepth(input: DepthSize) {
  const result = calculateSize(input, true);
  return result.ok ? { ok: true as const, orderShares: result.orderShares } : result;
}

function calculateSize(input: SizeInput | DepthSize, beforeFees = false): SizingResult {
  const { book, assetId } = input;
  const fee = beforeFees ? 0n : 'feeCap' in input ? units(input.feeCap) : null;
  const minimum = units(book?.minOrderSize);
  const tick = units(book?.tickSize);
  const shareStep = tick && marketShareStep(tick);
  if (!book || book.invalid || book.stale !== false || !assetId.trim() || book.assetId !== assetId
    || !minimum || !tick || !shareStep || fee === null) return { ok: false, reason: 'unavailable' };

  const onGrid = (p: bigint | null): p is bigint =>
    p !== null && p >= tick && p <= UNIT - tick && p % tick === 0n;
  if (!Array.isArray(book.asks) || !Array.isArray(book.bids)) return { ok: false, reason: 'unavailable' };
  let bestAsk = 1;
  let bestBid = 0;
  for (const side of [book.asks, book.bids]) {
    for (const level of side) {
      if (!level || !onGrid(units(level.price)) || !units(level.size)) return { ok: false, reason: 'unavailable' };
      if (side === book.asks) bestAsk = Math.min(bestAsk, level.price);
      else bestBid = Math.max(bestBid, level.price);
    }
  }
  if (bestBid >= bestAsk) return { ok: false, reason: 'unavailable' };

  const buy = input.side === 'BUY';
  const available = units('availableCash' in input ? input.availableCash : 'freeShares' in input ? input.freeShares : null);
  const requested = units(buy ? input.spend : input.shares);
  if (!beforeFees && available === null) return { ok: false, reason: 'unavailable' };
  if (!requested || requested % CENT !== 0n) return { ok: false, reason: 'invalid' };
  if (!beforeFees && available != null && requested > available) return { ok: false, reason: 'balance' };
  if (buy && fee >= requested) return { ok: false, reason: 'balance' };

  const market = input.mode === 'market';
  // Market buys offer whole cents. A limit buy offers the exact price x
  // share quantity, which can include sub-cent amounts.
  const budget = buy ? requested - fee : 0n;
  const offered = floorTo(budget, CENT);
  if (buy && market && !offered) return { ok: false, reason: 'precision' };
  const quote = market ? (buy
    ? buildExecutableBuyQuote(book, numberOf(offered))
    : buildExecutableSellQuote(book, numberOf(requested))) : null;
  if (quote && !quote.executable) return { ok: false, reason: 'depth' };
  const price = units(input.mode === 'limit' ? input.price : quote?.limitPrice);
  if (!onGrid(price)) return { ok: false, reason: 'invalid' };

  const quantityStep = buy && market ? shareStep : CENT;
  const shares = buy
    ? floorTo((market ? offered : budget) * UNIT / price, quantityStep)
    : requested;
  if (shares < minimum) {
    const required = ceilDiv(minimum, quantityStep) * quantityStep;
    const principal = ceilDiv(required * price, UNIT * CENT) * CENT;
    // A different price level or a larger fee changes the required spend.
    // Never extrapolate a total from a weighted average.
    const enough = !market || book.asks.reduce((sum, level) =>
      level.price <= numberOf(price) ? sum + units(level.price)! * units(level.size)! : sum, 0n) >= principal * UNIT;
    const protectedSize = floorTo(principal * UNIT / price, quantityStep);
    const protectedPrice = !market || principal * UNIT < protectedSize * (price + 100n);
    return {
      ok: false, reason: 'minimum', minimumShares: numberOf(minimum),
      minimumPrincipal: buy && enough && protectedPrice && !fee ? numberOf(principal) : null,
    };
  }
  // Same protected-bid boundary as the SDK: rounding down requested shares
  // must never let the encoded order cross the next supported price.
  if (buy && market && offered * UNIT >= shares * (price + 100n)) {
    return { ok: false, reason: 'precision' };
  }
  const principal = buy && market ? offered : shares * price / UNIT;
  if (!buy && fee >= principal) return { ok: false, reason: 'balance' };
  return {
    ok: true, price: numberOf(price), orderShares: numberOf(shares),
    estimatedShares: quote && 'estimatedShares' in quote ? quote.estimatedShares : numberOf(shares),
    principal: numberOf(principal), feeCap: numberOf(fee),
    totalDebit: buy ? numberOf(principal + fee) : 0,
  };
}
