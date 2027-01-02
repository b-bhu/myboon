import { allowsEntry } from '@/lib/app-availability';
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
import type { Holding, WalletHoldings } from '@myboon/shared/wallet-summary';
import type { SwapToken } from '@/features/swap/swap.types';

/** Exact identity of a holding opened from the wallet. Mint alone is not
 * enough: native SOL and wrapped SOL share a mint. */
export interface WalletTokenPrefill {
  source: 'solana';
  assetKey: string;
  kind: Holding['kind'];
  mint: string;
  quantityRaw: string;
  decimals: number;
}

/** The optional prefill input: Move opened with From or To already set. */
export interface MovePrefill {
  /** In-memory callback for the fresh transfer authorized in this opening. */
  onCredit?: (run: import('./move/move-plan').MoveRun) => void;
  onComplete?: () => void;
  from?: MoveAppKey;
  fromWalletToken?: WalletTokenPrefill;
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
  return { from: prefilledSide(prefill?.from), to: prefill?.to && allowsEntry(prefill.to) ? prefilledSide(prefill.to) : null };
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

/** Planner rows include zero-balance SOL/USDC placeholders. A prefill requires actual units. */
export function heldMoveSource<T extends { address: string; balanceAtomic?: string }>(
  rows: readonly T[], mint?: string,
): T | undefined {
  return rows.find(row => row.address === mint && /^\d+$/.test(row.balanceAtomic ?? '') &&
    BigInt(row.balanceAtomic ?? '0') > 0n);
}

/** Resolve the exact wallet identity against current holdings and Move's
 * balance feed. A missing or duplicate match stays unavailable. */
export function resolveWalletTokenPrefill(
  prefill: WalletTokenPrefill,
  holdings: WalletHoldings | null | undefined,
  rows: readonly SwapToken[],
): SwapToken | null {
  const identity = holdings?.items.filter((item) =>
    item.assetKey === prefill.assetKey && item.kind === prefill.kind && item.mint === prefill.mint &&
    item.quantityRaw === prefill.quantityRaw && item.decimals === prefill.decimals,
  ) ?? [];
  if (identity.length !== 1) return null;
  const holding = identity[0];
  // Move's source rows are mint keyed. They cannot distinguish native SOL
  // from wrapped SOL, so a same-mint collision is unavailable until the
  // source model carries the asset identity through the quote path.
  if (holdings?.items.some((item) => item.mint === holding.mint && item.assetKey !== holding.assetKey)) return null;
  if (holding.kind === 'spl' && holding.mint === 'So11111111111111111111111111111111111111112') return null;
  const matches = rows.filter((row) => row.address === holding.mint && row.balanceAtomic === holding.quantityRaw &&
    row.decimals === holding.decimals);
  return matches.length === 1 ? matches[0] : null;
}
