import { formatAtomicAmount } from '@/features/swap/swap.math';
import { formatTokenAtomic, formatTokenNumber } from '@/features/swap/swap.format';
import type { SwapOrderResponse, SwapToken } from '@/features/swap/swap.types';

/** Fee split shown behind the slider's "i" button: execution, app and swap cost. */
export interface SwapSliderFeeSplit {
  execution: string;
  app: string;
  swap: string;
}

export interface SwapSliderCopy {
  small: string;
  strong: string;
  /** Fee-split line for the "i" button, or null when there is nothing to disclose. */
  feeSplit: string | null;
}

export type SwapSliderCopyInput =
  | {
      state: 'idle';
      /** Route summary, e.g. 'Jupiter' or 'Solana → Base'. */
      route?: string | null;
      /** Same-chain rate line, e.g. '1 SOL = 142.3 USDC'. Takes precedence over fees/time. */
      rate?: string | null;
      /** Preformatted total fees, e.g. '$0.02'. Rendered as '$0.02 fees'. */
      fees?: string | null;
      /** Preformatted time estimate, e.g. '~2 min'. */
      time?: string | null;
      /** Strong line: the action, e.g. 'Swipe to swap 1 SOL → 142.3 USDC'. */
      action: string;
      feeSplit?: SwapSliderFeeSplit | null;
    }
  | { state: 'pending'; step: number; stepCount: number; stepLabel: string }
  | { state: 'done'; fees: string; time: string; received: string }
  | { state: 'failed'; step: number; stepCount: number }
  | { state: 'no-route'; reason: string; suggestion?: string | null };

function formatFeeSplit(split?: SwapSliderFeeSplit | null): string | null {
  if (!split) return null;
  return `Exec ${split.execution} · App ${split.app} · Swap ${split.swap}`;
}

/**
 * Two-line copy for the swap slider, per the wiki status table:
 * idle shows route, fees and time (or the rate for a same-chain swap) plus the
 * action; pending and failed name the step; done shows fees and time; no route
 * shows the reason.
 */
export function swapSliderCopy(input: SwapSliderCopyInput): SwapSliderCopy {
  switch (input.state) {
    case 'idle': {
      const parts = [input.route?.trim() || null];
      if (input.rate) {
        parts.push(input.rate);
      } else {
        if (input.fees) parts.push(`${input.fees} fees`);
        if (input.time) parts.push(input.time);
      }
      const small = parts.filter(Boolean).join(' · ') || 'Route and fees update with the quote';
      return { small, strong: input.action, feeSplit: formatFeeSplit(input.feeSplit) };
    }
    case 'pending':
      return {
        small: `Step ${input.step} of ${input.stepCount}`,
        strong: input.stepLabel,
        feeSplit: null,
      };
    case 'done':
      return {
        small: `Done · ${input.fees} fees · took ${input.time}`,
        strong: `+${input.received} received`,
        feeSplit: null,
      };
    case 'failed':
      return {
        small: `Step ${input.step} of ${input.stepCount} failed · money is safe`,
        strong: `Tap to retry step ${input.step}`,
        feeSplit: null,
      };
    case 'no-route':
      return {
        small: `No route · ${input.reason}`,
        strong: input.suggestion ? `Tap to use ${input.suggestion}` : 'Tap to switch to a supported chain',
        feeSplit: null,
      };
  }
}

/** One-line receipt shown in place of the facts row after a Swap completes. */
export function swapReceiptLine(input: { sent: string; got: string; time?: string }): string {
  return `Receipt: sent ${input.sent} · got ${input.got}${input.time ? ` · ${input.time}` : ''}`;
}

/** "4s" under a minute, "1m 5s" above; "—" when the start was not seen. */
export function formatTook(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '—';
  const seconds = Math.max(1, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function exchangeRate(
  order: SwapOrderResponse | null,
  input: SwapToken,
  output: SwapToken,
): string {
  if (!order || order.inputMint !== input.address || order.outputMint !== output.address)
    return '—';
  const rate = exchangeRateValue(order, input, output);
  return rate !== null
    ? `1 ${input.symbol} = ${formatTokenNumber(rate)} ${output.symbol}`
    : 'Unavailable';
}

/** Jupiter's default Auto tolerance, used only when a quote carries no slippage at all. */
const AUTO_FALLBACK_SLIPPAGE_BPS = 50;

/**
 * The "Min received" number. Keyless quotes can come back with no slippage
 * margin (minimum equals the full output), so the minimum is worked out from
 * the quote's slippage: shown as-is when that is set, or as "≈" with the
 * 0.5% Auto default when the quote has none. Returns the number only; the
 * caller adds the symbol. "—" when there is no quote.
 */
export function minimumReceivedLabel(order: SwapOrderResponse | null, decimals: number): string {
  if (!order) return '—';
  if (order.minimumOutAmountAtomic !== order.outAmountAtomic) {
    return formatTokenAtomic(order.minimumOutAmountAtomic, decimals);
  }
  if (!/^\d+$/.test(order.outAmountAtomic)) return '—';
  const hasSlippage = order.slippageBps > 0 && order.slippageBps < 10_000;
  const bps = hasSlippage ? order.slippageBps : AUTO_FALLBACK_SLIPPAGE_BPS;
  const floored = (BigInt(order.outAmountAtomic) * BigInt(10_000 - bps)) / 10_000n;
  const number = formatTokenAtomic(floored.toString(), decimals);
  return hasSlippage ? number : `≈ ${number}`;
}

/** Returns the pair rate for numeric consumers such as compact inline metrics. */
export function exchangeRateValue(
  order: SwapOrderResponse | null,
  input: SwapToken,
  output: SwapToken,
): number | null {
  if (!order || order.inputMint !== input.address || order.outputMint !== output.address) return null;
  const pay = Number(formatAtomicAmount(order.inAmountAtomic, input.decimals, input.decimals));
  const receive = Number(
    formatAtomicAmount(order.outAmountAtomic, output.decimals, output.decimals),
  );
  const rate = receive / pay;
  return pay > 0 && Number.isFinite(rate) ? rate : null;
}

/**
 * Font size for an amount, so a long one shrinks instead of clipping on the
 * left. Up to six characters keep the full 34px; each extra character takes a
 * little off, down to 16px.
 */
export function amountFontSize(text: string): number {
  const length = text.length;
  if (length <= 6) return 34;
  return Math.max(16, Math.floor(34 - (length - 6) * 2.4));
}

/** A balance in the shared number format; atomic strings are read exactly, never through Number. */
export function formatBalance(value: string | undefined, decimals: number): string {
  return formatTokenAtomic(value, decimals);
}

export function providerFee(order: SwapOrderResponse, input: SwapToken, output: SwapToken, exact = false): string {
  const { providerFeeAtomic: fee, providerFeeMint: mint } = order.fees;
  if (fee === null) return 'Unavailable';
  if (/^0+$/.test(fee)) return '0';
  const asset = [input, output].find((token) => token.address === mint);
  return asset
    ? `${formatAtomicAmount(fee, asset.decimals, exact ? asset.decimals : 8)} ${asset.symbol}`
    : `${fee} atomic units · ${mint ?? 'mint unavailable'}`;
}

/** The provider amount and rate are separate disclosures, even when only one is known. */
export function walletProviderFee(order: SwapOrderResponse, input: SwapToken, output: SwapToken): string {
  const { providerFeeAtomic, providerFeeMint, providerFeeBps } = order.fees;
  const amount = providerFee(order, input, output, true);
  const side = input.symbol === output.symbol && BigInt(providerFeeAtomic ?? '0') > 0n
    ? providerFeeMint === input.address ? ' (Pay)' : providerFeeMint === output.address ? ' (Receive)' : ''
    : '';
  const rate = providerFeeBps === null ? '' : ` (${formatAtomicAmount(String(providerFeeBps), 2, 2)}%)`;
  return amount + side + rate;
}
