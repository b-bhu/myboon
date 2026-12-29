import { allowsAction, type VenueAccess } from '../accessReturn';
import { selectedBook, depthMessages } from '../catalog/selectedDepth';
import { blocked, feeBound, type BuyRates } from '../marketBuy';
import { sizeOrder } from '../minimumOrderSize';
import { buildExecutableSellQuote, type ConsumedLevel } from '../orderbookQuote';
import { CENT, UNIT, floorTo, numberOf, units } from '../orderUnits';
import type { PolymarketInspectionTarget } from '../polymarket.navigation';
import type { Orderbook } from '../polymarket.types';
import type { PermissionScope } from '../tradePermissions';

export type SaleSnapshot = {
  target: PolymarketInspectionTarget;
  question: string; label: string;
  account: string; checked: number; cutoff: number | null;
  reference: number | null; terms: string;
  scope: PermissionScope; venue: VenueAccess; approved: boolean;
  fees: BuyRates | null;
  inventory: { free: number; locked: number } | null;
  ordersCurrent?(): boolean;
  book: Orderbook | null;
};

export type SaleInput = { shares: string; mode: 'market' | 'limit'; cents: string };

export function saleSize(free: number, percent: number) {
  const balance = units(free);
  if (!balance || !Number.isInteger(percent) || percent < 0 || percent > 100) return '0';
  return String(numberOf(floorTo(balance * BigInt(percent) / 100n, CENT)));
}

export function salePercent(free: number, shares: string) {
  const size = units(Number(shares));
  const max = units(Number(saleSize(free, 100)));
  if (!size || !max || size > max) return 0;
  if (size === max) return 100;
  return Math.min(99, Math.max(1, Math.round(Number(size * 100n) / Number(max))));
}

function decimal(value: string) {
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(value)) return null;
  const valueUnits = units(Number(value));
  return valueUnits && valueUnits % CENT === 0n ? valueUnits : null;
}

export function saleExpiry(row: SaleSnapshot) {
  return Math.min(row.checked + 15_000, row.cutoff ?? Infinity);
}

/** One review for every source. Price improvement is an estimate. Only
 * the explicit floor and the selected quantity may leave the client. */
export function reviewSale(row: SaleSnapshot, input: SaleInput, now: number) {
  const { target, inventory, book, fees } = row;
  const expires = saleExpiry(row);
  if (!Number.isFinite(now) || !Number.isFinite(expires) || now < row.checked || now >= expires || row.ordersCurrent?.() === false ||
      (target.roundSlug && (!row.cutoff || !row.reference || !(row.reference > 0)))) {
    return blocked('Quote expired. Refresh the market and account.');
  }
  if (!row.account || !allowsAction(row.venue, 'sell', row.approved)) return blocked('Trading access unavailable.');
  if (!inventory || units(inventory.free) == null || units(inventory.locked) == null) {
    return blocked('Free shares unavailable. Check open orders.');
  }
  if (!inventory.free) return blocked('Open orders lock all your shares.');
  if (inventory.free < .01) return blocked('Less than 0.01 free shares. This remainder cannot be sold.');
  const requested = decimal(input.shares);
  if (!requested) return blocked('Enter shares with up to two decimal places.');
  const shares = numberOf(requested);
  if (shares > inventory.free) return blocked('Amount exceeds free shares. Edit the quantity.');
  const levels = selectedBook({ book, assetId: target.assetId, conditionId: target.conditionId });
  if (levels.issue) return blocked(depthMessages[levels.issue]);
  if (!book?.tickSize || !book.minOrderSize) return blocked(depthMessages.unavailable);
  const market = input.mode === 'market';
  if (!fees || fees.tickSize !== book.tickSize || (!market && (fees.maker == null ||
      !Number.isFinite(fees.maker) || fees.maker < 0 || fees.maker > 1))) {
    return blocked('Fees or price increment unavailable. Refresh to check.');
  }
  const priceCents = market ? null : decimal(input.cents);
  const limit = priceCents ? numberOf(priceCents / 100n) : null;
  if (!market && !limit) return blocked('Enter a minimum price in cents.');
  const normalized = { ...book, tickSize: book.tickSize, assetId: target.assetId, stale: false,
    bids: levels.bids, asks: levels.asks };
  const used: ConsumedLevel[] = [];
  const quote = buildExecutableSellQuote(limit == null ? normalized :
    { ...normalized, bids: levels.bids.filter(bid => bid.price >= limit) }, shares, used);
  if (market && !quote.executable) {
    return blocked('Only ' + quote.filledShares + ' shares have bids. Edit the size or choose Limit.');
  }
  const price = units(limit ?? quote.limitPrice);
  if (!price) return blocked('Check the minimum price.');
  let fee = 0n;
  for (const level of used) {
    const bound = feeBound(fees, units(level.price)!);
    if (!bound) return blocked('Sale fees unavailable.');
    fee += bound(units(level.used)!);
  }
  const resting = units(quote.unfilledShares)!;
  if (resting) {
    const maker = feeBound({ ...fees, rate: 0, builder: fees.maker! }, price);
    if (!maker) return blocked('Resting fees unavailable.');
    fee += maker(resting);
  }
  const size = sizeOrder({ side: 'SELL', shares, freeShares: inventory.free, assetId: target.assetId,
    book: normalized, feeCap: numberOf(fee), ...(market ? { mode: 'market' } : { mode: 'limit', price: limit! }) });
  if (!size.ok) {
    if (size.reason === 'minimum') return blocked('Minimum ' + size.minimumShares + ' shares.');
    if (size.reason === 'invalid') return blocked('Use price increments of ' + Number((book.tickSize * 100).toFixed(4)) + '¢.');
    return blocked(depthMessages[size.reason]);
  }
  const gross = units(quote.estimatedProceeds)! + resting * price / UNIT;
  if (fee >= gross || size.orderShares !== shares || units(size.price) !== price) return blocked('Check sale value and fees.');
  const order = Object.freeze({ tokenID: target.assetId, side: 'SELL' as const,
    orderType: market ? 'FOK' as const : 'GTC' as const, size: shares, price: size.price });
  const signature = JSON.stringify([row.account, target, row.question, row.label, row.terms, row.scope,
    row.venue, row.reference, row.cutoff, inventory, fees, book.minOrderSize, order, used.map(l => [l.price, l.used])]);
  return { ok: true as const, review: {
    account: row.account, signature, target, expires, order, builder: fees.builderCode,
    maker: requested, taker: units(size.principal)!, fee: numberOf(fee), net: numberOf(gross - fee),
    average: quote.averagePrice, impact: quote.averagePrice && levels.bestBid
      ? Math.max(0, levels.bestBid - quote.averagePrice) : null,
    resting: quote.unfilledShares, immediately: quote.filledShares,
    remaining: numberOf(units(inventory.free)! + units(inventory.locked)! - requested),
  } };
}

export type SaleReview = Extract<ReturnType<typeof reviewSale>, { ok: true }>['review'];
