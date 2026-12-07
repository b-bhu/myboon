/**
 * The Polymarket withdrawal swap-impact rule (Move and the Withdraw modal).
 *
 * Polymarket's own UI refuses a withdrawal whose pUSD -> USDC swap moves the
 * price by 10bp or more, because the Uniswap pool behind it can run thin. A
 * percentage alone is the wrong test for small amounts though: on $3 the quote
 * reads 0.5% while the cost is about a cent and a half. So the 10bp limit only
 * refuses when the cost is also big in dollars, and a much higher percentage
 * is always refused because that is what a thin pool looks like.
 *
 * Pure module: no React, no network.
 */

/** The limit Polymarket's own UI enforces (10 basis points). */
export const MAX_WITHDRAW_BRIDGE_IMPACT_PERCENT = 0.1;
/** Above the percent limit, an impact still passes while it costs less than this. */
export const MAX_WITHDRAW_BRIDGE_IMPACT_USD = 0.25;
/** Never allowed, whatever it costs in dollars. */
export const HARD_MAX_WITHDRAW_BRIDGE_IMPACT_PERCENT = 1;

/**
 * The refusal text for a quote's swap impact, or null when the withdrawal may
 * go ahead. Every message starts "Bridge swap impact is " — the Move leg passes
 * texts with that start through to the user.
 */
export function withdrawalImpactError(impactPercent: number, amountUsd: number): string | null {
  if (!Number.isFinite(impactPercent) || !Number.isFinite(amountUsd)) {
    return 'Bridge swap impact is unknown; try again.';
  }
  const impactUsd = (amountUsd * impactPercent) / 100;
  const shown = `${impactPercent.toFixed(3)}% (about $${impactUsd.toFixed(2)})`;
  if (impactPercent >= HARD_MAX_WITHDRAW_BRIDGE_IMPACT_PERCENT) {
    return `Bridge swap impact is ${shown}; the pool is too thin right now. Try again later.`;
  }
  if (impactPercent >= MAX_WITHDRAW_BRIDGE_IMPACT_PERCENT && impactUsd >= MAX_WITHDRAW_BRIDGE_IMPACT_USD) {
    return `Bridge swap impact is ${shown}; it must stay below ${MAX_WITHDRAW_BRIDGE_IMPACT_PERCENT.toFixed(2)}% or cost under $${MAX_WITHDRAW_BRIDGE_IMPACT_USD.toFixed(2)}. Try a smaller amount.`;
  }
  return null;
}
