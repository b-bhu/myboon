/**
 * Move progress labels — issue #817, mock frame "In progress" (group 3,
 * wallet.html at 02f2108c: "Slider shows Step 2 of 3 and the step").
 *
 * `moveStepLabel` turns the polled `WalletMoveStatus` plus the quote the
 * request id came from into the in-progress slider's two lines. "Step n of N"
 * sits on the small line; the step name — the `relayStatus` in sentence case
 * — sits on the strong line. N is the number of entries in the quote's Relay
 * `steps` (the passed-through `quote.step`); a missing or not-a-list step
 * defaults N to 2 (#817 decision). `waiting` and `depositing` are step 1;
 * `pending`, `submitted` and `unknown` are step 2 — or N when N is 1 — and n
 * never exceeds N.
 *
 * The cap is polling's (#817 decision): stop after `MOVE_POLL_CAP_MS` without
 * a final status, including a stream of `notFound: true`. Past the cap the
 * slider stays in progress with the plain "Still running" line — the step
 * line stays, the step name gives way — and polling does not resume by
 * itself. The label does not know the clock: the poller passes how long the
 * move has been running.
 */

import type { WalletMoveQuote, WalletMoveStatus } from '@myboon/shared/wallet-move';

/** The poll cadence: `GET /wallet/move/status/:requestId` every 3 seconds. */
export const MOVE_POLL_INTERVAL_MS = 3_000;
/** The poll cap: 10 minutes without `final`, including `notFound` and `unknown`. */
export const MOVE_POLL_CAP_MS = 10 * 60_000;
/** How many 3 s ticks make up the cap (kept whole by construction: 200). */
export const MOVE_POLL_CAP_TICKS = MOVE_POLL_CAP_MS / MOVE_POLL_INTERVAL_MS;

/** "Still running" replaces the step name once the cap stopped the poll. */
export const MOVE_STILL_RUNNING = 'Still running';

/** The in-progress slider's two lines. */
export interface MoveProgressLabel {
  /** "Step n of N". */
  small: string
  /** The step name in sentence case, or "Still running" after the cap. */
  strong: string
}

/** The statuses that are step 1: Relay is waiting for, or taking, the deposit. */
const STEP_ONE_STATUSES: ReadonlySet<WalletMoveStatus['relayStatus']> = new Set(['waiting', 'depositing']);

/**
 * The #817 mapping's numbers on their own: the step the move is on (n, never
 * above N) and the step count (N, the quote's steps or 2). The failed copy
 * (#818) reuses them for its step line and tap line.
 */
export function moveStepNumbers(status: WalletMoveStatus, quote: Pick<WalletMoveQuote, 'step'> | null): { n: number; of: number } {
  const steps = quote?.step;
  const of = Array.isArray(steps) ? steps.length : 2;
  const baseStep = STEP_ONE_STATUSES.has(status.relayStatus) ? 1 : 2;
  return { n: Math.min(baseStep, of), of };
}

/**
 * The in-progress slider's lines: "Step n of N" over the step name in
 * sentence case, or "Still running" on the strong line once the cap passed.
 * A quote-less call (the kept id outlives its quote) counts as missing steps,
 * so N is 2.
 */
export function moveStepLabel(
  status: WalletMoveStatus,
  quote: Pick<WalletMoveQuote, 'step'> | null,
  elapsedMs = 0,
): MoveProgressLabel {
  const { n, of } = moveStepNumbers(status, quote);
  return {
    small: `Step ${n} of ${of}`,
    strong: elapsedMs >= MOVE_POLL_CAP_MS ? MOVE_STILL_RUNNING : sentenceCase(status.relayStatus),
  };
}

const sentenceCase = (relayStatus: WalletMoveStatus['relayStatus']): string =>
  relayStatus.charAt(0).toUpperCase() + relayStatus.slice(1);
