/**
 * moveSliderCopy — the Move slider's copy from a quote (issue #815, mock
 * frames "Move" and "Fee split").
 *
 * One pure function turns `useMoveQuote`'s status and quote into the slider's
 * two lines: idle-and-quoted shows `{from} → {to} · {fees} fees · ~N s` (just
 * the chain name when both legs share a chain) over
 * `Swipe to move {amount} → ≈{received}`; loading shows "Getting a quote";
 * a failed request shows "Quote failed" and asks for a new quote on tap.
 * The verb is "move" until a prefill from an app (#820) makes it deposit or
 * withdraw.
 *
 * Fees are `executionUsd` + `appUsd` (when the quote set one) + `swapUsd`,
 * formatted as usd (2 decimals, grouped). The fee-split parts behind the
 * slider's i button pass straight into `SwapSliderCopyInput.feeSplit`, so the
 * flip itself stays Swap's (`Exec … · App … · Swap …`).
 *
 * The strong line renders the legs' `amountUsd` with a $ sign: a quote's
 * base-unit `amount` has no decimals field to humanize it with, so USD is the
 * one faithful formatting the leg carries. A quote-less status (`idle`,
 * `route_not_supported`) shows Swap's neutral fallback line; route copy is
 * #819's unit.
 */

import type { WalletMoveQuote } from '@myboon/shared/wallet-move';

/**
 * The old Move shapes this module only ever read: the two launch chains and
 * the quote request's status. Their modules (#1049 deleted move-panel-lists
 * and useMoveQuote) lived in the rewrite; these local stand-ins keep the
 * #818 receipt helpers (`moveChainName`, `moveQuoteFeesTotal`) intact.
 */
type MovePanelChain = 'solana' | 'base';
type UseMoveQuoteStatus = 'idle' | 'loading' | 'quoted' | 'route_not_supported' | 'error';

/**
 * Relay chain ids for the launch chains (shared wallet-move: Solana
 * `792703809`, Base `8453`). The Move panel builds its quote legs from the
 * dials with these.
 */
export const MOVE_RELAY_CHAIN_IDS: Record<MovePanelChain, number> = {
  solana: 792703809,
  base: 8453,
};

const LAUNCH_CHAIN_NAMES: Record<number, string> = {
  [MOVE_RELAY_CHAIN_IDS.solana]: 'Solana',
  [MOVE_RELAY_CHAIN_IDS.base]: 'Base',
};

/** The dial chain's display name on the slider; launch chains only have names. */
export function moveChainName(chainId: number): string {
  return LAUNCH_CHAIN_NAMES[chainId] ?? `Chain ${chainId}`;
}

/** The verb on the strong line: "move" until an app prefill renames it (#820). */
export type MoveVerb = 'move' | 'deposit' | 'withdraw';

/** Fee split behind the i button, already formatted as usd parts. */
export interface MoveSliderFeeSplit {
  execution: string;
  app: string;
  swap: string;
}

export interface MoveSliderCopy {
  /** Route, fees and time, e.g. "Solana → Base · $0.13 fees · ~12 s". */
  small: string;
  /** The action, e.g. "Swipe to move $60.00 → ≈$59.87"; empty while nothing can be said. */
  strong: string;
  /** Parts for the i toggle, or null when there is nothing to disclose. */
  feeSplit: MoveSliderFeeSplit | null;
  /** Swiping is allowed only while a live quote is on the slider. */
  off: boolean;
  /** An off slider asks for the quote again when tapped (the request failed). */
  retryOnTap: boolean;
}

const usdAmount = (value: string | undefined): number => {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
};

/** A usd amount: 2 decimals, grouped, e.g. "$0.13". */
const usd = (amount: number): string =>
  `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * #815's fee total on the small line: execution + app + swap, usd format.
 * The done receipt's "Done · {fees} fees" (#818) sums the same three.
 */
export function moveQuoteFeesTotal(quote: Pick<WalletMoveQuote, 'fees'>): string {
  return usd(usdAmount(quote.fees.executionUsd) + usdAmount(quote.fees.appUsd) + usdAmount(quote.fees.swapUsd));
}

/**
 * Nothing to quote (`idle`, or `route_not_supported`, whose plain answer is
 * #819's): the slider is off and stays quiet about a price it never got.
 */
const NO_QUOTE_COPY: MoveSliderCopy = {
  small: 'Route and fees update with the quote',
  strong: 'Swipe to move',
  feeSplit: null,
  off: true,
  retryOnTap: false,
};

export function moveSliderCopy(
  status: UseMoveQuoteStatus,
  quote: WalletMoveQuote | null,
  verb: MoveVerb = 'move',
): MoveSliderCopy {
  if (status === 'loading') {
    return { small: 'Getting a quote', strong: '', feeSplit: null, off: true, retryOnTap: false };
  }
  if (status === 'error') {
    return { small: 'Quote failed', strong: '', feeSplit: null, off: true, retryOnTap: true };
  }
  if (status !== 'quoted' || quote === null) return NO_QUOTE_COPY;

  const source = moveChainName(quote.source.chainId);
  const destination = moveChainName(quote.destination.chainId);
  const route = source === destination ? source : `${source} → ${destination}`;
  const execution = usd(usdAmount(quote.fees.executionUsd));
  const app = usd(usdAmount(quote.fees.appUsd));
  const swap = usd(usdAmount(quote.fees.swapUsd));
  return {
    small: `${route} · ${moveQuoteFeesTotal(quote)} fees · ~${quote.timeEstimateSeconds} s`,
    strong: `Swipe to ${verb} ${usd(usdAmount(quote.source.amountUsd))} → ≈${usd(usdAmount(quote.destination.amountUsd))}`,
    feeSplit: { execution, app, swap },
    off: false,
    retryOnTap: false,
  };
}
