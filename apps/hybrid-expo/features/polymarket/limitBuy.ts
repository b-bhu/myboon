import type { DepthSelection } from './catalog/selectedDepth';
import type { ConsumedLevel } from './orderbookQuote';
import { deadlineSeconds, gtdTimes, validGtd } from './datedOrder';
import { blocked, buySnapshot, checkBuy, feeBound, feeRateAt, winningGain, type BuyContext } from './marketBuy';
import { sizeOrder } from './minimumOrderSize';
import { CENT, UNIT, ceilDiv, numberOf, units } from './orderUnits';

export function limitExpiration(context: BuyContext) {
  const { schedule, target, cutoff } = context;
  const required = target.roundSlug ? schedule?.windowEnd : schedule?.sports ? schedule.start : cutoff;
  return deadlineSeconds(required, cutoff);
}

// Tick prices are in pUSD. Drafts are expressed in cents, so even the
// smallest supported 0.0001 tick needs only two fractional digits here.
export function parseLimitInput(text: string) {
  const parts = /^(\d{1,2})(?:\.(\d{0,2}))?$/.exec(text);
  if (!parts) return null;
  const price = (Number(parts[1]) * 100 + Number((parts[2] ?? '').padEnd(2, '0'))) / 10_000;
  return price > 0 && price < 1 ? price : null;
}

function sizeAtCap(cap: bigint, tickPrice: bigint, fee: (shares: bigint) => bigint) {
  let low = 0n;
  let high = cap * UNIT / (CENT * tickPrice);
  while (low < high) {
    const mid = (low + high + 1n) / 2n;
    const shares = mid * CENT;
    if (shares * tickPrice / UNIT + fee(shares) <= cap) low = mid;
    else high = mid - 1n;
  }
  return { shares: low * CENT, fee: fee(low * CENT) };
}

export function limitBuy(context: BuyContext, selection: DepthSelection, amount: number, input: string, now: number) {
  const checked = checkBuy(context, selection, amount, now);
  if (!checked.ok) return checked;
  const { cap, fees, normalized: book, assetId } = checked;
  const expiration = limitExpiration(context);
  if (!expiration) return blocked('A verified trading deadline is required for Limit.');
  if (!validGtd(expiration, now)) return blocked('Limit orders need a stated expiry at least 3 minutes away.');
  if (context.target.roundSlug && (!context.schedule?.start || context.schedule.start > now)) {
    return blocked('This price window is not active.');
  }
  const maker = fees.maker;
  if (maker == null || !Number.isFinite(maker) || maker < 0 || maker > 1) return blocked('Maker fees unavailable. Refresh the review.');
  const price = parseLimitInput(input);
  const limit = units(price);
  const tick = units(book.tickSize);
  if (!price || !limit || !tick || limit % tick || limit < tick || limit > UNIT - tick) {
    return blocked('Enter a price in steps of ' + Number((book.tickSize * 100).toFixed(2)) + '¢.');
  }
  const worst = feeBound(fees, limit, maker);
  if (!worst) return blocked('Cannot verify fees at the selected limit.');
  const { shares, fee } = sizeAtCap(cap, limit, worst);
  const principal = shares * limit / UNIT;
  // Leave sub-step change uncommitted. The shared venue validator must
  // reproduce exactly the same protected quantity after SDK rounding.
  const size = sizeOrder({ side: 'BUY', mode: 'limit', spend: amount, availableCash: context.cash,
    price, assetId, book, feeCap: numberOf(cap - principal) });
  if (!size.ok || units(size.orderShares) !== shares || units(size.principal) !== principal) {
    return blocked(!shares || (!size.ok && size.reason === 'minimum')
      ? 'Minimum ' + book.minOrderSize + ' shares. Increase the cap or lower the price.'
      : 'Cannot verify the limit size. Refresh the book or edit the price.');
  }
  const totalCost = numberOf(principal + fee);
  const gain = winningGain(size.orderShares, totalCost);
  if (gain == null || gain <= 0) return blocked('No net gain. Lower the limit price or edit the amount.');
  const used: ConsumedLevel[] = [];
  let remaining = shares;
  let immediateCost = 0;
  for (const ask of book.asks) {
    if (!remaining || ask.price > price) break;
    const available = units(ask.size)!;
    const match = available < remaining ? available : remaining;
    remaining -= match;
    immediateCost += numberOf(match) * ask.price * (1 + feeRateAt(fees, ask.price));
    used.push({ price: ask.price, size: ask.size, used: numberOf(match) });
  }
  const snapshot = buySnapshot(context, { tokenID: assetId, side: 'BUY', orderType: 'GTD',
    price, size: size.orderShares, expiration }, book.minOrderSize, used);
  if (!snapshot) return blocked('Recheck this outcome and account.');
  const { lastEntry, effective } = gtdTimes(expiration);
  const review = Object.freeze({ ...snapshot, expires: Math.min(lastEntry + 1, snapshot.expires),
    effective, cap: amount, totalCost, gain, principal: size.principal, fee: numberOf(fee),
    immediate: numberOf(shares - remaining), immediateCost,
    // Same remaining principal and precision as the account projection.
    // The fee allowance above covers both taker and maker fills.
    resting: numberOf(remaining), reservation: numberOf(ceilDiv(remaining * limit, UNIT)) });
  return { ok: true as const, mode: 'limit' as const, review, used };
}

export type LimitReview = Extract<ReturnType<typeof limitBuy>, { ok: true }>['review'];
export function recheckLimitBuy(prior: LimitReview, fresh: BuyContext, selection: DepthSelection,
  amount: number, input: string, now: number) {
  if (now >= prior.expires || prior.cap !== amount) return null;
  const next = limitBuy(fresh, selection, amount, input, now);
  return next.ok && prior.signature === next.review.signature ? next.review : null;
}
