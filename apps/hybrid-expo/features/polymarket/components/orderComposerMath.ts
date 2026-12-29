import { numberOf, UNIT, units } from '../orderUnits';
import { marketBuy, type BuyContext } from '../marketBuy';
import { limitBuy } from '../limitBuy';
import type { DepthSelection } from '../catalog/selectedDepth';
export { limitExpiration } from '../limitBuy';
export { expiryText, gtdTimes, validGtd } from '../datedOrder';
export { maxCash } from '../marketBuy';

// The preview composer owns one review at a time. The legacy order path
// cannot take this as executable input, and changing mode discards it.
export function reviewComposerBuy(buy: BuyContext | null, selection: DepthSelection | undefined,
  amount: string, mode: 'market' | 'limit', now: number, limitInput?: string) {
  if (!buy || !selection || !amount || amount === '0') return null;
  if (!/^\d*\.?\d{0,2}$/.test(amount) || !Number(amount)) {
    return { ok: false as const, message: 'Enter a positive amount with at most two decimals.' };
  }
  return mode === 'limit' ? (limitInput == null ? null : limitBuy(buy, selection, Number(amount), limitInput, now))
    : marketBuy(buy, selection, Number(amount), now);
}

export function initialLimitInput(ask: number | null) {
  const scaled = units(ask);
  return scaled && scaled < UNIT && scaled % 100n === 0n ? String(Number(scaled) / 10_000) : '';
}

/**
 * Pure math for the shared OrderComposerSheet (Polymarket redesign PRD §6).
 *
 * Kept free of React Native imports so node-based tests can exercise it
 * directly (`pnpm --filter hybrid-expo test:polymarket`).
 */

export interface ComposerReviewInput {
  /** pUSD amount the user is spending. */
  amount: number;
  /**
   * Expected execution price per share (0–1). Market mode: the book's
   * executable average from `buildExecutableBuyQuote`. Limit mode: the
   * resting limit price.
   */
  executionPrice: number | null;
}

export interface ComposerReview {
  /** pUSD paid out of pocket. Null when the amount is not a valid spend. */
  youPay: number | null;
  /** Execution price in contract cents (e.g. 57 for 57¢). */
  averagePriceCents: number | null;
  /** Estimated shares bought (each pays $1.00 if right). */
  shares: number | null;
  /** "If you're right" payout: shares × $1.00. */
  payoutIfRight: number | null;
  /** Most that can be lost — the full spend. */
  maximumLoss: number | null;
}

export function buildComposerReview({ amount, executionPrice }: ComposerReviewInput): ComposerReview {
  const spendValid = Number.isFinite(amount) && amount > 0;
  const priceValid =
    executionPrice !== null && Number.isFinite(executionPrice) && executionPrice > 0 && executionPrice < 1;

  if (!spendValid || !priceValid) {
    return {
      youPay: spendValid ? amount : null,
      averagePriceCents: priceValid ? Math.round((executionPrice as number) * 100) : null,
      shares: null,
      payoutIfRight: null,
      maximumLoss: spendValid ? amount : null,
    };
  }

  const spend = units(amount);
  const price = units(executionPrice);
  // Weighted averages can carry extra decimals. They are display estimates,
  // never the protected price used to validate the SDK order.
  const shares = spend && price ? numberOf(spend * UNIT / price) : amount / (executionPrice as number);
  return {
    youPay: amount,
    averagePriceCents: Math.round((executionPrice as number) * 100),
    shares,
    payoutIfRight: shares,
    maximumLoss: amount,
  };
}

/** Polymarket share prices trade between 1¢ and 99¢. Clamp to that band on 1¢ steps. */
export function clampLimitPrice(priceCents: number): number {
  if (!Number.isFinite(priceCents)) return 50;
  return Math.min(99, Math.max(1, Math.round(priceCents)));
}

export function limitPriceToDollars(priceCents: number): number {
  return clampLimitPrice(priceCents) / 100;
}
