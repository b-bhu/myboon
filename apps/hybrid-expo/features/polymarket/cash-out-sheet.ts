/**
 * Polymarket cash-out sheet lines (issue #846, design wallet.html frame
 * "8. App views > Polymarket · Cash out sheet" at d39cd349).
 *
 * Pure mapping from the open position and its sell quote to the sheet's
 * display lines. The frame's figures are the worked example: 120 sh · avg
 * 52¢ at a 61¢ bid sells at market for $73.20; proceeds $72.84 give a fee of
 * −$0.36 and you receive ≈ $72.84, with the swipe reading "$72.84 from
 * Lakers win". Live quotes differ; nothing here is hard-coded.
 *
 * Number rules (Behavior contract):
 * - money: the design `usd` from #772 (wallet app view `polymarket-top`):
 *   '$' + en-US money at 2 decimals, grouped. Unknown numbers show the one
 *   no-data glyph NO_DATA (lib/format).
 * - position: "{n} sh · avg {c}¢", the same share/¢ format the market
 *   strip builds (market-strip.ts, #866); a missing part shows NO_DATA and a
 *   position with both parts missing shows NO_DATA for the whole line.
 * - sell at market: `bestBid × requestedShares` (position.size when the
 *   requested shares are unknown), falling back to position.currentValue.
 * - fee and slippage: sell at market − proceeds, compared in cents so a
 *   sub-cent float residue still reads as zero ("$0.00").
 * - swipe gate: off while the quote loads, on a quote error, when the quote
 *   is not executable and when proceeds are unknown. `canConfirm` and the
 *   hook's trade gating stay the modal's / hook's source of truth on top.
 */

import type { PortfolioPosition } from '@/features/polymarket/polymarket.api';
import type { PositionSellQuote } from '@/features/polymarket/positionSellQuoteMap';
import { NO_DATA } from '@/lib/format';
import { signedUsd, usd } from '@/features/wallet/app-view/polymarket-top';

/** The sheet reads only these fields, so tests can pass just the slice. */
export type CashOutSheetPosition = Pick<
  PortfolioPosition,
  'title' | 'outcome' | 'size' | 'avgPrice' | 'currentValue'
>;

export interface CashOutSheetLines {
  title: string;
  /** "{market question} · {outcome}" — the sub under the title. */
  sub: string;
  /** "{n} sh · avg {c}¢", or the no-data glyph when a part is missing. */
  position: string;
  sellAtMarket: string;
  feeAndSlippage: string;
  /** "≈ $72.84"; the no-data glyph when proceeds are unknown. */
  youReceive: string;
  /** True when proceeds are known; the sheet tints the amount with the up colour. */
  youReceiveUp: boolean;
  note: string;
  swipeCaption: string;
  /** "$72.84 from Lakers win", or "Waiting for a quote" without proceeds. */
  swipeStrong: string;
  /** Quote-level swipe gate: loading, quote error, not executable or unknown proceeds. */
  swipeEnabled: boolean;
  /** The quote error the sheet shows under the rows with Retry; null when none. */
  quoteError: string | null;
}

export const CASH_OUT_NOTE = 'Goes to your Polymarket cash. The price can move before it fills.';
export const CASH_OUT_SWIPE_CAPTION = 'Swipe to cash out';
const WAITING_FOR_A_QUOTE = 'Waiting for a quote';

const isFiniteNumber = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** Same share rule as market-strip.ts (#866): whole numbers plain, else up to two decimals. */
function sharesText(size: number): string {
  if (Number.isInteger(size)) return String(size);
  return size.toFixed(2).replace(/\.?0+$/, '');
}

function positionLine(position: CashOutSheetPosition): string {
  const hasSize = isFiniteNumber(position.size);
  const hasAvg = isFiniteNumber(position.avgPrice);
  if (!hasSize && !hasAvg) return NO_DATA;
  const sizePart = hasSize ? `${sharesText(position.size)} sh` : NO_DATA;
  const avgPart = hasAvg ? `${Math.round(position.avgPrice * 100)}¢` : NO_DATA;
  return `${sizePart} · avg ${avgPart}`;
}

function sellAtMarketValue(position: CashOutSheetPosition, quote: PositionSellQuote | null): number | null {
  const requestedShares =
    quote !== null && isFiniteNumber(quote.requestedShares) ? quote.requestedShares : position.size;
  if (quote !== null && isFiniteNumber(quote.bestBid) && isFiniteNumber(requestedShares)) {
    return quote.bestBid * requestedShares;
  }
  if (isFiniteNumber(position.currentValue)) return position.currentValue;
  return null;
}

/** USD at the design's money format; negative only for the anomalous fee branch below. */
function feeAndSlippageText(market: number | null, proceeds: number | null): string {
  if (market === null || proceeds === null) return NO_DATA;
  const diffCents = Math.round((market - proceeds) * 100);
  if (diffCents === 0) return '$0.00';
  if (diffCents > 0) return `−${usd(diffCents / 100)}`;
  // Proceeds above market value cannot be a fee; a credit reads with its own sign.
  return signedUsd(diffCents / 100);
}

export function cashOutSheetLines(
  position: CashOutSheetPosition,
  quote: PositionSellQuote | null,
): CashOutSheetLines {
  const proceeds =
    quote !== null && isFiniteNumber(quote.estimatedProceeds) ? quote.estimatedProceeds : null;
  const market = sellAtMarketValue(position, quote);

  return {
    title: 'Cash out',
    sub: `${position.title} · ${position.outcome}`,
    position: positionLine(position),
    sellAtMarket: market === null ? NO_DATA : usd(market),
    feeAndSlippage: feeAndSlippageText(market, proceeds),
    youReceive: proceeds === null ? NO_DATA : `≈ ${usd(proceeds)}`,
    youReceiveUp: proceeds !== null,
    note: CASH_OUT_NOTE,
    swipeCaption: CASH_OUT_SWIPE_CAPTION,
    swipeStrong: proceeds === null ? WAITING_FOR_A_QUOTE : `${usd(proceeds)} from ${position.outcome}`,
    swipeEnabled:
      quote !== null &&
      !quote.loading &&
      quote.error === null &&
      quote.executable &&
      proceeds !== null,
    quoteError: quote?.error ?? null,
  };
}
