/**
 * The Create position sheet's result view model (#1163). After the swipe on
 * the Review step, the sheet shows the execution's result in place instead of
 * the old Complete / Needs attention notices: one neutral strip (the Manage
 * sheet's #1159 pattern), a success range line with its In range / Out of
 * range tag, and the buttons. Pure text mapping, tested by
 * meteora.create-result.test.ts; the look lives in
 * components/MeteoraCreateResult.tsx.
 *
 * The strip words are the contract, in the same neutral type for every state
 * — no red: a failure is "Could not finish" or "Nothing changed", never an
 * error banner. The success copy names the executed deposits ("2.00 USDC" /
 * "0.10 SOL + 6.18 USDC") and the pair; failures carry the adapter's
 * (or the thrown error's) message untouched. A running action has no strip:
 * the Review view's swipe carries the progress (#1162).
 */

/** The result kinds the sheet can show; from the execution's final
 * `MeteoraExecuteResult` state (confirmed reads success) or from a thrown
 * error (reads error). */
export type MeteoraCreateResultKind =
  | 'success'
  | 'cancelled'
  | 'error'
  | 'partial'
  | 'syncing'
  | 'submitted';

/** The In range / Out of range tag over the success range line. */
export interface MeteoraCreateResultRangeTag {
  label: 'In range' | 'Out of range';
  /** up colour for In range, down colour for Out of range. */
  tone: 'up' | 'down';
}

/**
 * The buttons under the strip:
 *
 * - `'view-position'`: gold-outline "View position" above a hairline "Back
 *   to pool" (success).
 * - `'retry'`: gold-outline "Retry" beside a hairline "Close" (cancelled,
 *   error) — the only buttons that can start a new submit; Retry returns to
 *   the Review view while the same preview is still current, else to the form.
 * - `'close-and-check'`: one hairline "Close and check the position" (partial,
 *   syncing, submitted) — no Retry, so no second submit.
 */
export type MeteoraCreateResultButtons = 'view-position' | 'retry' | 'close-and-check';

export interface MeteoraCreateResultView {
  /** The strip's bold title line. */
  title: string;
  /** The strip's dim message line. */
  message: string;
  /** The buttons under the strip (and the range line). */
  buttons: MeteoraCreateResultButtons;
  /** The success range line's tag; null without a known range or a known
   * pool price. */
  rangeTag: MeteoraCreateResultRangeTag | null;
}

/** The executed range: the numeric bounds for the tag and the bar, plus the
 * range text exactly as the Review view (#1162) shows it. */
export interface MeteoraCreateResultRange {
  min: number;
  max: number;
  text: string;
}

export interface MeteoraCreateResultViewInput {
  kind: MeteoraCreateResultKind;
  canViewConfirmedPosition?: boolean;
  /** The adapter's (or the thrown error's) message, shown for every
   * non-success state. */
  message: string;
  /** The executed deposits with an amount above zero, X then Y, each
   * "2.00 USDC". */
  amounts: readonly string[];
  /** The pool's pair as the strip names it, e.g. "SOL / USDC". */
  pair: string;
  /** The executed range; null leaves the range line out. */
  range: MeteoraCreateResultRange | null;
  /** The pool's current price in numbers; null when unknown (no tag). */
  price: number | null;
  /** Adding liquidity to an existing position, instead of creating one. */
  addMode: boolean;
}

const CANCELLED_COPY = 'You cancelled in your wallet. Your money is safe.';

/**
 * Maps one result kind onto the strip, the buttons and the range tag. The
 * joined amounts text ("2.00 USDC", "0.10 SOL + 6.18 USDC") feeds the success
 * copy; the cancelled words are fixed and the other failures carry the given
 * message — same pattern as manageStrip (#1159). In range is the pool price
 * at or within the executed range: min at or below price and price at or
 * below max.
 */
export function createResultView({
  kind,
  canViewConfirmedPosition,
  message,
  amounts,
  pair,
  range,
  price,
  addMode,
}: MeteoraCreateResultViewInput): MeteoraCreateResultView {
  const amountsText = amounts.join(' + ');
  switch (kind) {
    case 'success':
      return {
        title: addMode ? 'Liquidity added' : 'Position created',
        message: addMode
          ? `${amountsText} added to your position in ${pair}`
          : `${amountsText} in ${pair}, live now`,
        buttons: 'view-position',
        rangeTag: createResultRangeTag(range, price),
      };
    case 'cancelled':
      return {
        title: 'Nothing changed',
        message: CANCELLED_COPY,
        buttons: 'retry',
        rangeTag: null,
      };
    case 'error':
      return { title: 'Could not finish', message, buttons: 'retry', rangeTag: null };
    case 'partial':
      return { title: 'Partly done', message, buttons: 'close-and-check', rangeTag: null };
    case 'syncing':
      return {
        title: 'Confirmed on Solana',
        message: canViewConfirmedPosition ? `${amountsText} in ${pair} · Updating position…` : message,
        buttons: canViewConfirmedPosition ? 'view-position' : 'close-and-check',
        rangeTag: null,
      };
    case 'submitted':
      return { title: 'Sent, not confirmed yet', message, buttons: 'close-and-check', rangeTag: null };
  }
}

/** In range when both the range and the price are known and the price sits
 * inside it (inclusive at both edges); otherwise no tag at all. */
function createResultRangeTag(
  range: MeteoraCreateResultRange | null,
  price: number | null,
): MeteoraCreateResultRangeTag | null {
  if (range === null || price === null) return null;
  if (!Number.isFinite(range.min) || !Number.isFinite(range.max) || !Number.isFinite(price)) return null;
  const inRange = range.min <= price && price <= range.max;
  return inRange ? { label: 'In range', tone: 'up' } : { label: 'Out of range', tone: 'down' };
}
