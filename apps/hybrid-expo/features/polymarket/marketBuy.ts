import { selectedBook, type DepthSelection } from './catalog/selectedDepth';
import { sizeOrder } from './minimumOrderSize';
import { buildExecutableBuyQuote, type ConsumedLevel } from './orderbookQuote';
import { CENT, UNIT, ceilDiv, floorTo, numberOf, units } from './orderUnits';
import type { PolymarketInspectionTarget } from './polymarket.navigation';
import type { BuyExposure } from './position/buyExposure';

export type BuyRates = {
  rate: number; exponent: number; builder: number; maker?: number; builderCode: string; tickSize: number;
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
  schedule?: { sports: boolean; start: number | null; windowEnd: number | null };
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

// Preserve the SDK's decimal rate exactly (including scientific notation).
// There is no published tie-breaking guarantee. Round the *bound* up to a
// venue fee increment of 0.00001 pUSD, never a binary float to nearest.
function rateFraction(n: number) {
  const [base, power] = String(n).split('e');
  const [whole, fraction = ''] = base.split('.');
  return { n: BigInt(whole + fraction), d: 10n ** BigInt(fraction.length - Number(power ?? 0)) };
}

export function feeBound(fees: BuyRates, price: bigint, maker = 0) {
  if (!validFees(fees) || !Number.isFinite(maker) || maker < 0 || maker > 1 ||
      !Number.isInteger(fees.exponent) || fees.exponent > 16 || price <= 0n || price >= UNIT) return null;
  const rate = rateFraction(fees.rate);
  const builder = rateFraction(fees.builder);
  const resting = rateFraction(maker);
  const exponent = BigInt(fees.exponent);
  const curve = (price * (UNIT - price)) ** exponent;
  const scale = (UNIT * UNIT) ** exponent;
  // For any supported integer exponent, platform rate <= 1 and nonnegative
  // builder fee, price + fee per share is nondecreasing up to the limit.
  const taking = rate.n * curve * UNIT * builder.d + price * builder.n * scale * rate.d;
  const denominator = scale * UNIT * rate.d * builder.d;
  const makerNumerator = price * resting.n * scale * rate.d * builder.d;
  const numerator = taking * resting.d > makerNumerator ? taking * resting.d : makerNumerator;
  return (quantity: bigint, principal = false) => {
    const raw = principal ? quantity * UNIT : quantity;
    return ceilDiv(raw * numerator, 10n * denominator * resting.d * (principal ? price : 1n)) * 10n;
  };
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

export function blocked(message: string) {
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

export function checkBuy(context: BuyContext, selection: DepthSelection, amount: number, now: number) {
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
  const cap = units(amount);
  if (!cap || cap % CENT) return blocked('Enter a positive amount with at most two decimals.');
  const available = units(cash);
  if (available == null) return blocked('Available pUSD could not be verified.');
  if (available < cap) return blocked('This amount exceeds your available pUSD.');
  const normalized = { ...book, assetId, minOrderSize: book.minOrderSize, tickSize: book.tickSize,
    stale: false, bids: depth.bids, asks: depth.asks };
  return { ok: true as const, normalized, cap, fees, assetId };
}

export function marketBuy(context: BuyContext, selection: DepthSelection, amount: number, now: number) {
  const checked = checkBuy(context, selection, amount, now);
  if (!checked.ok) return checked;
  const { normalized, cap, fees, assetId } = checked;
  const { cash, target } = context;
  if (!normalized.asks.length) return blocked('No asks available. Try a limit order or refresh.');
  const principal = allowedPrincipal(cap, fees);
  if (principal <= 0n) return blocked('Increase the amount to cover fees.');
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
  const estimate = units(estimatedFee);
  const worst = feeBound(fees, units(size.price)!)?.(principal, true);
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
    amount: size.principal, maxSpend: amount, price: size.price }, normalized.minOrderSize, used);
  if (!snapshot) return blocked('Recheck this outcome and account.');
  const review = Object.freeze({ ...snapshot, protectedShares: size.orderShares,
    protectedGain, totalCost, estimatedFee, average: quote.averagePrice, payout: size.estimatedShares,
    gain });
  return { ok: true as const, mode: 'market' as const, review, used };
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
