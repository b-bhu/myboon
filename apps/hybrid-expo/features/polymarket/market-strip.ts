/**
 * The market screen's "Your position here" strip (issue #866): the pure
 * mapping from a portfolio position to the strip's text, plus the strip's
 * position pick. The market screen already holds its positions
 * (`marketPositions`); this adds no request, no route and no wallet-summary
 * dependency.
 *
 * Number rules (Behavior contract, with the frame's figures as examples):
 * - shares: a whole number shows with no decimals ("120"), otherwise up to
 *   two decimals ("10.52").
 * - avg: `avgPrice` times 100 rounded to a whole number ("52¢").
 * - value: `currentValue` with `$` and two decimals ("$73.20").
 * - cash P&L: sign, `$` and two decimals ("+$10.80", "-$4.20"); zero shows
 *   "$0.00".
 * - percent: `cashPnl` divided by (`currentValue` minus `cashPnl`), times
 *   100, one decimal, with its sign ("+17.3%"). A base of 0 or less — or a
 *   zero P&L — shows "0.0%"; no NaN or Infinity.
 */

import type { PortfolioPosition } from './polymarket.api';

export type MarketStripTone = 'gain' | 'loss' | 'neutral';

export type MarketStripData = {
  outcome: string;
  /** "{shares} sh · avg {cents}¢" */
  sharesLine: string;
  valueText: string;
  /** "{cash P&L} · {percent}" */
  pnlText: string;
  pnlTone: MarketStripTone;
};

/** The strip reads only these fields, so tests can pass just the strip's slice. */
export type MarketStripSource = Pick<
  PortfolioPosition,
  'outcome' | 'size' | 'avgPrice' | 'currentValue' | 'cashPnl'
>;

function sharesText(size: number): string {
  if (Number.isInteger(size)) return String(size);
  return size.toFixed(2).replace(/\.?0+$/, '');
}

function percentText(pnl: number, currentValue: number): string {
  const base = currentValue - pnl;
  if (base <= 0 || pnl === 0) return '0.0%';
  const percent = Math.round((pnl / base) * 1000) / 10;
  return `${percent > 0 ? '+' : '-'}${Math.abs(percent).toFixed(1)}%`;
}

export function marketStripData(position: MarketStripSource): MarketStripData {
  const cents = Math.round(position.avgPrice * 100);
  const pnl = position.cashPnl;
  const pnlAmount = pnl === 0 ? '$0.00' : `${pnl > 0 ? '+' : '-'}$${Math.abs(pnl).toFixed(2)}`;
  return {
    outcome: position.outcome,
    sharesLine: `${sharesText(position.size)} sh · avg ${cents}¢`,
    valueText: `$${position.currentValue.toFixed(2)}`,
    pnlText: `${pnlAmount} · ${percentText(pnl, position.currentValue)}`,
    // The P&L tone follows the screen's "Your pick" P&L: green for a gain,
    // red for a loss, neutral for zero.
    pnlTone: pnl > 0 ? 'gain' : pnl < 0 ? 'loss' : 'neutral',
  };
}

/** The strip shows the largest held outcome by current value; none, no strip. */
export function marketStripDataForPositions(
  positions: readonly MarketStripSource[],
): MarketStripData | null {
  const largest = [...positions].sort((a, b) => b.currentValue - a.currentValue)[0];
  return largest ? marketStripData(largest) : null;
}
