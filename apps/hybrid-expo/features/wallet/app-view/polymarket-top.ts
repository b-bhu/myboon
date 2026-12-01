/**
 * Polymarket app view — top-block display figures (issue #772, design
 * wallet.html frame "Polymarket · Positions", "Top block" / AppStats).
 *
 * Reads the Polymarket slot off the wallet summary (#745) and returns the
 * three display strings the top block shows:
 *
 * - "Cash available"  ← summary.apps.polymarket.summary.cashUsd
 * - "Open positions"  ← summary.apps.polymarket.summary.openPositionsValueUsd
 * - "Total P&L"       ← summary.apps.polymarket.summary.totalPnlUsd, signed
 *
 * Formats follow the design helpers exactly — the same ones
 * meteora-top.ts implements: `usd` = '$' + en-US money at 2 decimals
 * ("$1,250.50"), and the signed P&L is the design's `sg` = sign + that
 * amount ("+$18.40", "−$5.96"; zero shows "+$0.00"). A `null` value is
 * unknown, not zero, and shows the one no-data glyph NO_DATA
 * (lib/format.ts).
 *
 * Plain module: no React, no fetch — unit-tested with tsx --test
 * (polymarket-top.test.ts).
 */

import { NO_DATA } from '@/lib/format';
import type { WalletSummary } from '@myboon/shared/wallet-summary';

export interface PolymarketTopFigures {
  /** "Cash available" cell. */
  cashAvailable: string;
  /** "Open positions" cell. */
  openPositions: string;
  /** "Total P&L" cell, signed: "+$18.40", "−$5.96", "+$0.00". */
  totalPnl: string;
}

/** Design `usd`: '$' + en-US money, 2 decimals, grouped ("$1,250.50"). */
export function usd(value: number): string {
  return (
    '$' +
    Math.abs(value).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

/** Design `sg` (the P&L cell): sign then `usd`, zero reads positive ("+$0.00"). */
export function signedUsd(value: number): string {
  return (value < 0 ? '−' : '+') + usd(value);
}

/**
 * The three top-block display strings. Returns null only when there is no
 * summary at all (the caller shows a skeleton or the failure banner then);
 * a Polymarket slot without figures carries NO_DATA cells instead.
 */
export function polymarketTopFigures(
  summary: WalletSummary | null,
): PolymarketTopFigures | null {
  const poly = summary?.apps.polymarket;
  if (!poly) return null;
  const cash = poly.summary?.cashUsd ?? null;
  const open = poly.summary?.openPositionsValueUsd ?? null;
  const pnl = poly.summary?.totalPnlUsd ?? null;
  return {
    cashAvailable: cash === null ? NO_DATA : usd(cash),
    openPositions: open === null ? NO_DATA : usd(open),
    totalPnl: pnl === null ? NO_DATA : signedUsd(pnl),
  };
}
