/**
 * Pure row mapping for the pool detail block "Your positions here" (issue
 * #1098; frame `Pool detail > top` in docs/design/meteora.mock.html, commit
 * acc49182): the wallet's open positions in one pool become the mock's
 * `.lrow` rows — one 60 px row per position.
 *
 * A row shows the range in prices (never the bin ids), the word
 * "In range" or "Out of range" (dropped when Meteora gives no flag, the
 * rule the Positions tab already uses), and the position's P&L only when
 * it is available. The 8 Dec 2026 product decision: Meteora sends value
 * and unclaimed fees per pool, not per position, so a row carries no
 * value and no fee — the WalletMeteoraPosition lift keeps
 * `poolUnclaimedFeesUsd` null instead of inventing a per-position number.
 *
 * Plain module: no React, no fetch — unit-tested with tsx --test
 * (meteora.pool-positions.test.ts).
 */

import { NO_DATA } from '@/lib/format';
import { signedUsd } from '@/features/wallet/app-view/meteora-top';

import type { MeteoraPosition } from '@myboon/shared/meteora';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';

/** One mock `.lrow` "your positions" row on the pool detail screen. */
export interface MeteoraPoolPositionRow {
  /** The position's address (what Manage opens). */
  address: string;
  /** The range in prices ("59.66 – 61.31"); never the bin ids. */
  rangePrice: string;
  /** The range word; null when Meteora gives no in-range flag (no tag). */
  rangeWord: 'In range' | 'Out of range' | null;
  /** The signed P&L ("+$8.11"); null when it is not available (no cell). */
  pnl: string | null;
  /** The P&L direction; up covers zero (zero reads positive, the `sg` rule). */
  pnlTone: 'up' | 'down' | null;
}

/** "59.66" or "0.00082": 2 decimals from $1 up, 4 significant digits below;
 * missing or non-positive prices read as the one no-data glyph. */
export function meteoraPoolRangePriceLabel(price: string): string {
  const parsed = parseNumber(price);
  if (parsed === null || parsed <= 0) return NO_DATA;
  if (parsed >= 1) {
    return parsed.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return parsed.toLocaleString('en-US', { maximumSignificantDigits: 4 });
}

/** The range word for the flag; a null flag is unknown — no word at all. */
export function meteoraPoolRangeWord(
  isOutOfRange: boolean | null,
): 'In range' | 'Out of range' | null {
  if (isOutOfRange === null) return null;
  return isOutOfRange ? 'Out of range' : 'In range';
}

/** One row per open position, in the order the read returned them.
 * Closed positions do not render even if a read leaked them in. */
export function meteoraPoolPositionRows(
  positions: readonly MeteoraPosition[],
): MeteoraPoolPositionRow[] {
  return positions
    .filter((position) => !position.isClosed)
    .map((position) => {
      const pnl = parseNumber(position.pnlUsd);
      return {
        address: position.address,
        rangePrice: `${meteoraPoolRangePriceLabel(position.minPrice)} – ${meteoraPoolRangePriceLabel(position.maxPrice)}`,
        rangeWord: meteoraPoolRangeWord(position.isOutOfRange),
        pnl: pnl === null ? null : signedUsd(pnl),
        pnlTone: pnl === null ? null : pnl < 0 ? 'down' : 'up',
      };
    });
}

/**
 * Lift one read position into the `WalletMeteoraPosition` the existing
 * Manage sheet takes (its props must not change, #903). `poolUnclaimedFeesUsd`
 * stays null — Meteora reports fees per pool, and the sheet shows the
 * no-data glyph rather than a fabricated per-position figure.
 */
export function meteoraPoolPositionToWallet(
  position: MeteoraPosition,
  poolAddress: string,
  poolName: string,
): WalletMeteoraPosition {
  return {
    address: position.address,
    activeBinId: position.activeBinId,
    activePrice: position.activePrice === null ? null : parseNumber(position.activePrice),
    balances: position.balances,
    unclaimedFees: position.unclaimedFees,
    poolAddress,
    poolName,
    minPrice: parseNumber(position.minPrice),
    maxPrice: parseNumber(position.maxPrice),
    lowerBinId: position.lowerBinId,
    upperBinId: position.upperBinId,
    outOfRange: position.isOutOfRange,
    pnlUsd: parseNumber(position.pnlUsd),
    pnlPct: parseNumber(position.pnlPct),
    feeTvl24hPct: parseNumber(position.feeTvl24hPct),
    poolUnclaimedFeesUsd: null,
  };
}

/** A number string, or null when it is absent or not parseable. An empty
 * string is absence, never zero (`Number('')` would read 0). */
function parseNumber(value: string): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
