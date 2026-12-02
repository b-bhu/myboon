/**
 * moveEndCopy — the Move slider's end-of-line copy (issue #818, mock frames
 * "Done (receipt)" and "Failed", group 3, wallet.html at 02f2108c).
 *
 * One pure function turns the last polled status (`useMoveStatus`'s
 * `lastStatus`, #817) plus the quote the move came from into the end state's
 * two lines — anything `pending` or not `final` is the poller's business and
 * returns null:
 *
 * - `state === 'done'` is the green receipt: the small line is "Done · {fees}
 *   fees · took {elapsed}" ({fees} is #815's sum, execution + app + swap in
 *   usd format) and the strong line "+{received} USDC in {destination name}".
 *   `{received}` is the destination leg's base-unit `amount` shown for
 *   display — the launch quote legs are USDC on both chains, 6 decimals, per
 *   the API's own quote fixtures. The receipt pieces the chips line replaces
 *   ride along (`sent`, `got`); the panel adds the wall-clock time.
 * - `state === 'failed'` names the last known step with #817's own mapping:
 *   "Step n of N failed · money is safe" for Relay `refund`, "… · refund
 *   failed" when Relay reports `refundFailReason` — a failed refund never
 *   claims the money is safe (the owner decision). Its tap is the only retry:
 *   `retry: { type: 'fresh-quote' }` — the panel asks for a fresh quote for
 *   the same From / To / amount and the person swipes the new one; the
 *   expired quote is never re-signed.
 *
 * A done end without its quote cannot show fees or a receive amount: null —
 * the panel only shows an end while its own quote is on the slider.
 */

import { formatAtomicAmount } from '@/features/swap/swap.math';
import type { WalletMoveQuote, WalletMoveStatus } from '@myboon/shared/wallet-move';

import { moveStepLabel, moveStepNumbers } from './move-status';
import { moveChainName, moveQuoteFeesTotal } from './move-slider-copy';

/** The destination token on the launch Move routes is USDC on both chains — the mock's unit, 6 decimals. */
const MOVE_USDC_DECIMALS = 6;

/** The done receipt's amount pieces for the one-line receipt above the slider. */
export interface MoveEndReceipt {
  /** The source leg's amount shown for display, e.g. "60". */
  sent: string
  /** What the move delivered, e.g. "59.87 USDC". */
  got: string
}

/** The ended move's two slider lines. */
export interface MoveEndCopy {
  /** Which end it is: the green receipt, or the failed retry track. */
  kind: 'done' | 'failed'
  /** "Done · $0.13 fees · took 2m 07s" or "Step n of N failed · money is safe" / "· refund failed". */
  small: string
  /** "+59.87 USDC in Base" when done; the failed slider's "Tap to retry step n". */
  strong: string
  /** Done only: the receipt pieces; failed carries none. */
  receipt: MoveEndReceipt | null
  /** Failed only: the slider's tap asks for a fresh quote — the same From / To / amount, never a re-sign. */
  retry: { type: 'fresh-quote' } | null
}

/**
 * The receipt's elapsed form: whole minutes over zero-padded seconds, the
 * mock's "2m 07s"; under a minute is "0m 07s". A lost or negative clock
 * bottoms out at "0m 00s".
 */
export function formatMoveTook(elapsedMs: number): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}

/**
 * The ended move's slider copy, or null while the move is still running or
 * the end cannot be rendered (a pending status; a done end without its quote).
 */
export function moveEndCopy(
  status: WalletMoveStatus,
  quote: WalletMoveQuote | null,
  elapsedMs: number,
): MoveEndCopy | null {
  if (!status.final) return null; // polling, not an end
  if (status.state === 'done') {
    if (quote === null) return null; // a receipt without its quote cannot be rendered
    const received = formatAtomicAmount(quote.destination.amount, MOVE_USDC_DECIMALS, MOVE_USDC_DECIMALS);
    return {
      kind: 'done',
      small: `Done · ${moveQuoteFeesTotal(quote)} fees · took ${formatMoveTook(elapsedMs)}`,
      strong: `+${received} USDC in ${moveChainName(quote.destination.chainId)}`,
      receipt: { sent: formatAtomicAmount(quote.source.amount, MOVE_USDC_DECIMALS, MOVE_USDC_DECIMALS), got: `${received} USDC` },
      retry: null,
    };
  }
  if (status.state !== 'failed') return null; // `pending` never ends a move
  // Relay's only final failed shapes are `refund` and a `failure` with
  // `refundFailReason` (#817's mapping); "money is safe" belongs to the first.
  const smallTail = status.refundFailReason !== undefined && status.refundFailReason !== '' ? 'refund failed' : 'money is safe';
  return {
    kind: 'failed',
    small: `${moveStepLabel(status, quote).small} failed · ${smallTail}`,
    strong: `Tap to retry step ${moveStepNumbers(status, quote).n}`,
    receipt: null,
    retry: { type: 'fresh-quote' },
  };
}
