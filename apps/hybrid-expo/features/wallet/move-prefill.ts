/**
 * applyMovePrefill — the Move panel's starting state from a prefill (#820).
 *
 * One pure function answers "how does a side of Move start when it is opened
 * with From or To already set" (Deposit fills To, Withdraw fills From; the
 * app view's buttons are a later issue). A launch-scope target sets the
 * side's chain and — for a Solana app — its selected Apps row; the side is
 * tagged so MovePanel marks the selected row "Prefilled". Polymarket /
 * Polygon and unknown names are out of launch scope: that side keeps the
 * #813 default (From = Solana, To = Base, nothing selected or tagged) and
 * Polygon never appears in a dial. Plain module, no React: unit-tested with
 * tsx --test (move-prefill.test.ts).
 */

import { SOLANA_APPS, type MovePanelChain } from './move-panel-lists';

/** A prefill target: a launch chain or a Solana app (#820). Polymarket and
 * Polygon are out of launch scope and cannot be named here. */
export type PrefillTarget = MovePanelChain | (typeof SOLANA_APPS)[number];

/** The optional prefill input: Move opened with From or To already set. */
export interface MovePrefill {
  from?: PrefillTarget;
  to?: PrefillTarget;
}

/** Where one side starts: its chain, the selected row (a Solana app key, or
 * null — a chain prefill and the #813 default have no row) and whether the
 * "Prefilled" tag still applies (false once the person changes that side). */
export interface MovePrefillSideState {
  chain: MovePanelChain;
  selectedRow: string | null;
  prefilled: boolean;
}

/** The starting From/To state MovePanel renders from. */
export interface MovePrefillState {
  from: MovePrefillSideState;
  to: MovePrefillSideState;
}

/** The #813 default body: From = Solana, To = Base, nothing selected. */
const DEFAULT_STATE: MovePrefillState = {
  from: { chain: 'solana', selectedRow: null, prefilled: false },
  to: { chain: 'base', selectedRow: null, prefilled: false },
};

function isSolanaApp(target: PrefillTarget | undefined): target is (typeof SOLANA_APPS)[number] {
  // A string check against the list, not a type check: the prefill comes from
  // callers and an out-of-scope name must keep the default, not reach the app rows.
  return target !== undefined && (SOLANA_APPS as readonly string[]).includes(target);
}

function sideState(target: PrefillTarget | undefined, fallback: MovePrefillSideState): MovePrefillSideState {
  // A launch-chain prefill names the dial only (Base shows empty rows, as in #813).
  if (target === 'solana' || target === 'base') return { chain: target, selectedRow: null, prefilled: true };
  // An app prefill sets the side's chain to Solana and its app row.
  if (isSolanaApp(target)) return { chain: 'solana', selectedRow: target, prefilled: true };
  // undefined, Polymarket, Polygon and unknown names keep the #813 default.
  return fallback;
}

/** The Move panel's starting From/To chain, selected row and tag flags. */
export function applyMovePrefill(prefill: MovePrefill | undefined): MovePrefillState {
  return {
    from: sideState(prefill?.from, DEFAULT_STATE.from),
    to: sideState(prefill?.to, DEFAULT_STATE.to),
  };
}

/** The person changed a side (dial or row): its "Prefilled" tag goes away and
 * the selection follows the person (#820). What they picked stays. */
export function clearMovePrefillSide(side: MovePrefillSideState): MovePrefillSideState {
  return { ...side, prefilled: false };
}
