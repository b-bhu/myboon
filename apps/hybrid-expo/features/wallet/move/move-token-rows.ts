/**
 * Move's own Solana-wallet token rule (issue #1063; mock frames
 * "1. Action panel: four modes, one height" > "Move" — the SOLANA WALLET
 * groups): the groups list SOL, USDC, and held tokens worth $0.01 or more,
 * biggest USD value first. Spam, dust and unpriced tokens are not listed (the
 * "Other token…" search is gone from Move's To list; a move ends only in an
 * app, SOL or USDC). Swap's held-token list (`heldTokensFromBalances`) keeps
 * its behaviour — this rule runs on top of its output and is Move's alone.
 *
 * Pure module, no React, no network. SOL and USDC are listed even when the
 * balances feed has no entry for them (a wallet with neither still shows the
 * two, dimmed on the From side by the panel's zero-balance rule), taking the
 * held entry's shape when one exists.
 */

import type { SwapToken } from '@/features/swap/swap.types';

/** Native SOL, the mint the swap controller pins as `SOL.address`. */
const SOL_MINT = 'So11111111111111111111111111111111111111112';
/** USDC, the mint the swap controller pins as `USDC.address`. */
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
/** A held token is listed at $0.01 of value or more. */
const MIN_LISTED_USD = 0.01;

/** SOL's placeholder shape when the balances feed has no entry for it. */
const SOL_ROW: SwapToken = { address: SOL_MINT, symbol: 'SOL', name: 'Solana', decimals: 9 };
/** USDC's placeholder shape when the balances feed has no entry for it. */
const USDC_ROW: SwapToken = { address: USDC_MINT, symbol: 'USDC', name: 'USD Coin', decimals: 6 };

/** The two featured rows, in the held feed's shape when it has one. */
const FEATURED_ROWS: readonly SwapToken[] = [SOL_ROW, USDC_ROW];

export function moveReceiptDecimals(symbol: string) {
  return FEATURED_ROWS.find((token) => token.symbol === symbol)?.decimals;
}

/**
 * The SOLANA WALLET rows' tokens: SOL, USDC and every held token worth
 * $0.01 or more, sorted by USD value highest first (a value-less token --
 * the two featured rows without a balance entry -- sorts last, with the
 * held feed's own symbol tie-break).
 */
/**
 * The wallet's SOL for the planner's fee check, in SOL. `null` only while the
 * balances are still loading. Once they are loaded, a wallet that holds no SOL
 * has no SOL entry in the feed, and that is 0 — not "unknown": reading it as
 * unknown skipped the check, so a move needing a Solana fee could start with
 * nothing to pay it and fail halfway. An entry that cannot be read also counts
 * as 0, so the check refuses rather than passes.
 */
export function walletSolBalanceUi(heldTokens: SwapToken[] | null): number | null {
  if (heldTokens === null) return null;
  const sol = heldTokens.find((token) => token.address === SOL_MINT);
  if (sol === undefined || sol.balanceAtomic === undefined || !/^\d+$/.test(sol.balanceAtomic)) return 0;
  return Number(BigInt(sol.balanceAtomic)) / 10 ** sol.decimals;
}

export function moveTokenRows(heldTokens: SwapToken[]): SwapToken[] {
  const listed = heldTokens.filter(
    (token) =>
      token.address === SOL_MINT ||
      token.address === USDC_MINT ||
      (token.usdValue != null && token.usdValue >= MIN_LISTED_USD),
  );
  const featured = FEATURED_ROWS.map((row) => listed.find((token) => token.address === row.address) ?? row);
  const rest = listed.filter((token) => FEATURED_ROWS.every((row) => row.address !== token.address));
  return [...featured, ...rest].sort(
    (left, right) => (right.usdValue ?? -1) - (left.usdValue ?? -1) || left.symbol.localeCompare(right.symbol),
  );
}
