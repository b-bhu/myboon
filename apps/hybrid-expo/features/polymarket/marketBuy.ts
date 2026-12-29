import { selectedBook, type DepthSelection } from './catalog/selectedDepth';
import { sizeOrder } from './minimumOrderSize';
import { buildExecutableBuyQuote, type ConsumedLevel } from './orderbookQuote';
import { CENT, floorTo, numberOf, units } from './orderUnits';
import type { PolymarketInspectionTarget } from './polymarket.navigation';
import type { BuyExposure } from './position/buyExposure';

export type BuyRates = {
  rate: number; exponent: number; builder: number; builderCode: string; tickSize: number;
};
export type BuyContext = {
  target: PolymarketInspectionTarget;
  event: string;
  question: string;
  termsKey: string;
  accountKey: string | null;
  eligible: boolean;
  cash: number | null;
  cutoff: number | null;
  checked: number;
  reference: number | null;
  fees: BuyRates | null;
  exposure: BuyExposure | null;
};

export function validUntil(context: BuyContext) {
  return Math.min(context.cutoff ?? Infinity, context.checked + (context.target.roundSlug ? 15_000 : 30_000));
}

// Same per-pUSD fee function as the SDK's protected BUY adjustment.
// Builder rates supplied by the SDK are fractions, not raw basis points.
export function feeRateAt(fees: BuyRates, p: number) {
  return fees.rate * (p * (1 - p)) ** fees.exponent / p + fees.builder;
}

function validFees(fees: BuyRates | null): fees is BuyRates {
  return !!fees && !!fees.builderCode && [fees.rate, fees.exponent, fees.builder].every(
    n => Number.isFinite(n) && n >= 0) && fees.rate <= 1 && fees.builder <= 1;
}

// A better price can increase the fee per dollar. Bound even price
// improvements down to the smallest tick and the curve's interior peak.
// Keeping a strict cushion at the SDK resizing boundary avoids a floating
// point round-trip that could silently remove a cent from a FOK order.
function allowedPrincipal(cap: bigint, fees: BuyRates) {
  if (!fees.rate && !fees.builder) return cap;
  const e = fees.exponent;
  const peak = e <= 1 ? fees.tickSize : Math.max(fees.tickSize, (e - 1) / (2 * e - 1));
  const ratio = feeRateAt(fees, peak);
  if (!Number.isFinite(ratio)) return 0n;
  const cents = Math.floor(Number(cap - 1n) / (1 + ratio) / Number(CENT));
  return BigInt(cents) * CENT;
}

function blocked(message: string) {
  return { ok: false as const, message };
}

export function winningGain(shares: number, totalCost: number) {
  const gross = units(shares);
  const cost = units(totalCost);
  return gross == null || cost == null ? null : numberOf(gross - cost);
}

// Market and dated limit buys bind the same wallet, selections and terms.
// The order itself contains only venue parameters. Never dispatch a display
// estimate or reuse an approval after a materially different observation.
export function buySnapshot<T extends {
  tokenID: string; side: 'BUY'; price: number; orderType: 'FOK' | 'GTD';
}>(context: BuyContext, order: T, minimum: number, used: ConsumedLevel[]) {
  const { target, accountKey, fees } = context;
  if (!accountKey || !fees || target.assetId !== order.tokenID) return null;
  const signature = JSON.stringify([target, context.event, context.question, accountKey, context.termsKey,
    context.reference, context.cutoff, context.cash, fees, context.exposure, minimum, order,
    used.map(row => [row.price, row.used])]);
  return Object.freeze({ signature, target: Object.freeze({ ...target }), accountKey,
    expires: validUntil(context), builderCode: fees.builderCode, order: Object.freeze({ ...order }) });
}

export function marketBuy(context: BuyContext, selection: DepthSelection, amount: number, now: number) {
  const { target, cash, fees, checked, eligible, reference } = context;
  if (!Number.isFinite(now) || !Number.isFinite(checked) || now < checked || !(now < validUntil(context))) {
    return blocked('Quote expired. Refresh the market and account.');
  }
  if (target.roundSlug && (!context.cutoff || !(reference && Number.isFinite(reference) && reference > 0))) {
    return blocked('The official reference or round end is unavailable.');
  }
  if (!validFees(fees)) return blocked('Fees unavailable. Refresh before reviewing.');
  if (!eligible || !context.accountKey) return blocked('An eligible account is required for a review.');
  const { book, assetId, conditionId } = selection;
  const depth = selectedBook(selection);
  if (assetId !== target.assetId || conditionId !== target.conditionId || !book || depth.issue ||
      !book.tickSize || fees.tickSize !== book.tickSize || !book.minOrderSize) {
    return blocked('Check the selected outcome, current order book and minimum size.');
  }
  if (!depth.bestAsk) return blocked('No asks available. Try a limit order or refresh.');
  const cap = units(amount);
  if (!cap || cap % CENT) return blocked('Enter a positive amount with at most two decimals.');
  const available = units(cash);
  if (available == null) return blocked('Available pUSD could not be verified.');
  if (available < cap) return blocked('This amount exceeds your available pUSD.');
  const principal = allowedPrincipal(cap, fees);
  if (principal <= 0n) return blocked('Increase the amount to cover fees.');
  const normalized = { ...book, assetId, tickSize: book.tickSize, stale: false, bids: depth.bids, asks: depth.asks };
  const size = sizeOrder({ assetId, book: normalized, side: 'BUY', mode: 'market', spend: amount,
    feeCap: numberOf(cap - principal), availableCash: cash });
  if (!size.ok) {
    if (size.reason === 'minimum') return blocked('Minimum ' + size.minimumShares +
      ' shares at the worst price. Increase the amount to cover shares and fees.');
    if (size.reason === 'depth') return blocked('Insufficient liquidity for a full fill. Reduce the amount or choose Limit.');
    return blocked('Cannot meet venue precision or minimum. Edit the amount or refresh.');
  }
  const used: ConsumedLevel[] = [];
  const quote = buildExecutableBuyQuote(normalized, size.principal, used);
  if (!quote.executable || quote.averagePrice == null || quote.limitPrice !== size.price) {
    return blocked('Depth changed. Review this order again.');
  }
  const fee = (raw: number) => Math.round(raw * 100_000) / 100_000;
  const estimatedFee = fee(used.reduce((sum, level) =>
    sum + level.used * level.price * feeRateAt(fees, level.price), 0));
  const worstFee = fee(size.principal * feeRateAt(fees, size.price));
  const estimate = units(estimatedFee);
  const worst = units(worstFee);
  if (estimate == null || worst == null) return blocked('Fees unavailable. Refresh before reviewing.');
  const totalCost = numberOf(principal + estimate);
  const protectedCost = numberOf(principal + worst);
  if (totalCost > amount || protectedCost > amount) return blocked('Fees exceed your spend cap.');
  const protectedGain = winningGain(size.orderShares, protectedCost);
  const gain = winningGain(size.estimatedShares, totalCost);
  if (protectedGain == null || protectedGain <= 0 || gain == null || gain <= 0) {
    return blocked('No net gain. Try a lower limit price or edit your amount.');
  }
  const snapshot = buySnapshot(context, { tokenID: target.assetId, side: 'BUY', orderType: 'FOK',
    amount: size.principal, maxSpend: amount, price: size.price }, book.minOrderSize, used);
  if (!snapshot) return blocked('Recheck this outcome and account.');
  const review = Object.freeze({ ...snapshot, protectedShares: size.orderShares,
    protectedGain, totalCost, estimatedFee, average: quote.averagePrice, payout: size.estimatedShares,
    gain });
  return { ok: true as const, review, used };
}

export type MarketBuyReview = Extract<ReturnType<typeof marketBuy>, { ok: true }>['review'];

export function recheckMarketBuy(prior: MarketBuyReview, fresh: BuyContext, selection: DepthSelection,
  amount: number, now: number) {
  if (now >= prior.expires || amount !== prior.order.maxSpend) return null;
  const candidate = marketBuy(fresh, selection, amount, now);
  return candidate.ok && candidate.review.signature === prior.signature ? candidate.review : null;
}

export function maxCash(cash: number | null) {
  const free = units(cash);
  return !free ? '0' : numberOf(floorTo(free, CENT)).toString();
}
