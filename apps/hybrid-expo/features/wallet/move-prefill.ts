/**
 * The Move panel's prefill input (issue #1049; the #820 launch-chain shape
 * died with the chain dials).
 *
 * Move can open with one side already set — Deposit fills To, Withdraw fills
 * From (app views keep their own modals until #1051 proves Move). A prefill
 * names one of the three Move apps; the panel picks that app's row, tags it
 * "Prefilled" with a lock, and keeps it until the user picks another row on
 * that side. The other side keeps its own default (the panel's pick logic:
 * From = the highest-USD From option, To = Solana USDC / Phoenix). Names
 * outside the three apps are out of scope and fall back to the side default.
 * Plain module, no React: unit-tested with tsx --test (move-prefill.test.ts).
 */

import { MOVE_APPS, type MoveAppKey, type MoveAppPlace } from './move/move-plan';

/** The optional prefill input: Move opened with From or To already set. */
export interface MovePrefill {
  from?: MoveAppKey;
  to?: MoveAppKey;
}

/** One side's prefill pick: the app's place and whether it is still the
 * prefill (a user pick clears the flag, not the pick). */
export interface MovePrefillSide {
  place: MoveAppPlace;
  prefilled: boolean;
}

/** The starting From/To prefill picks; null means "keep the side default". */
export interface MovePrefillState {
  from: MovePrefillSide | null;
  to: MovePrefillSide | null;
}

/**
 * The prefill's app rows, keyed per side and tagged. An out-of-scope name
 * (`meteora`, `polygon`, anything unlisted) leaves the side at its default,
 * so a bad caller string can never select an app row.
 */
export function applyMovePrefill(prefill: MovePrefill | undefined): MovePrefillState {
  return { from: prefilledSide(prefill?.from), to: prefill?.to === 'pacifica' ? null : prefilledSide(prefill?.to) };
}

function prefilledSide(app: string | undefined): MovePrefillSide | null {
  if (app === undefined || !(MOVE_APPS as readonly string[]).includes(app)) return null;
  const place: MoveAppPlace = { kind: 'app', app: app as MoveAppKey };
  return { place, prefilled: true };
}

/**
 * The verb on the strong line (issue contract): `deposit` when To is
 * prefilled, `withdraw` when From is prefilled, else `move` — mock frames
 * "Deposit to Polymarket" and "Withdraw from Phoenix"; both prefilled is
 * To's turn, in the mock's own order. Takes just the `prefilled` flags, so
 * the panel passes its live side state and the verb follows the flags, not
 * the launch prop.
 */
export function movePrefillVerb(state: {
  from: { prefilled: boolean } | null;
  to: { prefilled: boolean } | null;
}): 'deposit' | 'withdraw' | 'move' {
  if (state.to?.prefilled) return 'deposit';
  if (state.from?.prefilled) return 'withdraw';
  return 'move';
}
