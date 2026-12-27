import {
  HARD_MAX_WITHDRAW_BRIDGE_IMPACT_PERCENT,
  MAX_WITHDRAW_BRIDGE_IMPACT_PERCENT,
  MAX_WITHDRAW_BRIDGE_IMPACT_USD,
} from '../../polymarket/withdraw-impact';
import { uiAmountToAtomicFloor } from './move-amount';
import { moveReceiptDecimals } from './move-token-rows';
import type { MovePlan, MoveStep } from './move-plan';
import type { MoveQuote } from './move-quote';

export function authorization(step: MoveStep): string {
  if (step.kind === 'withdraw') {
    if (step.app === 'polymarket') return 'Authorize a pUSD transfer with your Polymarket wallet';
    if (step.app === 'pacifica') return 'Sign a Pacifica withdrawal message';
  }
  return 'Sign a Solana transaction';
}

// A positive estimate must project at least one real settlement unit. JS writes
// one lamport as 1e-9, so shift the decimal scale before flooring the mantissa.
export function receiptAtomic(quote: MoveQuote): string | null {
  const decimals = moveReceiptDecimals(quote.receiveSymbol);
  if (decimals === undefined || !Number.isFinite(quote.receiveUi) || quote.receiveUi <= 0) return null;
  const [mantissa, exponent = '0'] = String(quote.receiveUi).split('e-');
  const units = uiAmountToAtomicFloor(Number(mantissa), decimals - Number(exponent));
  return units === '0' ? null : units;
}

// Validate before replacing a last-good estimate. App destinations settle through USDC,
// including a Polymarket deposit whose displayed destination is pUSD.
export function usableQuote(plan: MovePlan, quote: MoveQuote | null): quote is MoveQuote {
  const last = plan.ok && plan.steps.at(-1);
  if (!last || !quote?.fees || quote.receiveSymbol !== (last.kind === 'swap' ? last.toSymbol : 'USDC')) return false;
  const { networkUsd, appUsd, swapUsd, totalUsd } = quote.fees;
  const components = [networkUsd, appUsd, swapUsd, totalUsd];
  if (!components.every((fee) => Number.isFinite(fee) && fee >= 0)) return false;
  const sum = networkUsd + appUsd + swapUsd;
  return receiptAtomic(quote) !== null &&
    Number.isSafeInteger(quote.timeSeconds) && quote.timeSeconds > 0 &&
    Number.isFinite(sum) &&
    Math.abs(sum - totalUsd) <= 2 * Number.EPSILON * Math.max(sum, totalUsd);
}

// Only the withdrawal adapter's complete, known refusals can supply display copy.
// Never pass a provider message (or its free-form suffix) through to the user.
export function quoteFailure(plan: MovePlan, error: string | null, amount: number): string {
  const fallback = 'Quote unavailable';
  const first = plan.ok && plan.steps[0];
  if (!error || !first || first.kind !== 'withdraw' || first.app !== 'polymarket') return fallback;

  const minimum = /^Minimum withdrawal is \$((?:0|[1-9]\d{0,12})\.\d{2}) USDC\.$/.exec(error);
  if (minimum && Number.isFinite(amount) && amount > 0 && Number(minimum[1]) > amount) {
    return 'Increase to the $' + minimum[1] + ' USDC minimum';
  }

  if (error === 'Bridge swap impact is unknown; try again.') return 'Bridge impact unknown · Try again later';
  const impact = /^Bridge swap impact is ((?:0|[1-9]\d{0,12})\.\d{3})% \(about \$((?:0|[1-9]\d{0,12})\.\d{2})\); (.*)$/.exec(error);
  if (!impact) return fallback;
  const percent = Number(impact[1]);
  if (impact[3] === 'the pool is too thin right now. Try again later.' &&
      percent >= HARD_MAX_WITHDRAW_BRIDGE_IMPACT_PERCENT) return 'High bridge impact · Try again later';
  const limit = MAX_WITHDRAW_BRIDGE_IMPACT_PERCENT.toFixed(2) + '% or cost under $' + MAX_WITHDRAW_BRIDGE_IMPACT_USD.toFixed(2);
  if (impact[3] === 'it must stay below ' + limit + '. Try a smaller amount.' &&
      percent >= MAX_WITHDRAW_BRIDGE_IMPACT_PERCENT && percent <= HARD_MAX_WITHDRAW_BRIDGE_IMPACT_PERCENT &&
      Number(impact[2]) >= MAX_WITHDRAW_BRIDGE_IMPACT_USD) return 'High bridge impact · Reduce the amount';
  return fallback;
}
