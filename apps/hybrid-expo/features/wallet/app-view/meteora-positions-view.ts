/**
 * Meteora positions view — the pure pieces behind MeteoraPositionsTab
 * (issue #1156; mock docs/design/meteora.mock.html, frame
 * `Your Meteora > with positions`, commit 6f2fb95c).
 *
 * The list is grouped by `poolAddress` in list order: one `.grow` header row
 * per pool, then its `.prw` position rows. The helpers here produce the
 * texts and the bar geometry; the tab draws them.
 *
 * - `groupPositionsByPool` — the groups, first-seen order preserved.
 * - `poolMetaLine` — the header's dim line: "{fee tier} · {n} pos · now
 *   {price}". Meta comes from `meteoraClient.getPool` (useMeteoraPoolsMeta):
 *   while a pool's answer is loading or has failed the line is only
 *   "{n} pos".
 * - `rangeLabel` — line one's "{min}–{max}", each price through
 *   `meteoraPoolRangePriceLabel`, an unknown price the no-data glyph.
 * - `rangeBarGeometry` — the bar's fill and price marker percents. The
 *   scale runs from min − ½(max−min) to max + ½(max−min); fill and marker
 *   clamp into that window, and a null range or price draws nothing.
 * - `rangeWhyLine` — the out-of-range sentence with the price and the
 *   token the position is left holding; null unless the flag, the price
 *   and both symbols are known.
 * - `rangeYieldText` — "{feeTvl24hPct}% / 24h" at one decimal, the words
 *   "no fees" instead when the position is out of range, nothing when the
 *   yield itself is unknown.
 *
 * Plain module: no React, no fetch — unit-tested with tsx --test
 * (meteora-positions-view.test.ts).
 */

import { NO_DATA, formatFee } from '@/lib/format';
import { meteoraPoolRangePriceLabel } from '@/features/meteora/meteora.pool-positions';

import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';

export type PositionTarget = {
  walletAddress: string;
  poolAddress: string;
  poolName: string;
  address?: string;
  confirmed?: boolean;
};

export function selectPosition(target: PositionTarget, wallet: string | null, rows: WalletMeteoraPosition[]) {
  if (!wallet || wallet !== target.walletAddress) return { state: 'disconnected' } as const;
  const matching = rows.filter(row => row.poolAddress === target.poolAddress && row.address);
  if (!target.address) return { state: 'picker', rows: matching } as const;
  const position = matching.find(row => row.address === target.address);
  if (position) return { state: 'selected', position } as const;
  return { state: target.confirmed ? 'indexing' : 'missing' } as const;
}

export function positionFacts(row: WalletMeteoraPosition) {
  const { lowerBinId, upperBinId, activeBinId, activePrice } = row;
  const bins = Number.isInteger(lowerBinId) && Number.isInteger(upperBinId) && upperBinId >= lowerBinId
    ? upperBinId - lowerBinId + 1 : null;
  const price = activePrice && Number.isFinite(activePrice) && activePrice > 0 ? activePrice : null;
  const status = !bins || price === null || activeBinId == null || !Number.isInteger(activeBinId)
    ? 'Unknown' : activeBinId >= lowerBinId && activeBinId <= upperBinId ? 'In range' : 'Out of range';
  function distance(edge: number | null) {
    if (!edge || edge <= 0 || !price) return null;
    const pct = (edge / price - 1) * 100;
    return Number.isFinite(pct) ? pct : null;
  }
  return { bins, price, status, lower: distance(row.minPrice), upper: distance(row.maxPrice) };
}

export function shortPosition(address: string) {
  return address.length > 12 ? address.slice(0, 5) + '…' + address.slice(-5) : address;
}

/** One pool's positions, in list order; `poolName` is the first position's. */
export interface MeteoraPositionsGroup {
  /** Positions grouped by this address, first-seen order across the list. */
  poolAddress: string;
  poolName: string;
  positions: WalletMeteoraPosition[];
}

/** Group by `poolAddress`, keeping the order the list came in. */
export function groupPositionsByPool(
  positions: readonly WalletMeteoraPosition[],
): MeteoraPositionsGroup[] {
  const groups: MeteoraPositionsGroup[] = [];
  const index = new Map<string, MeteoraPositionsGroup>();
  for (const position of positions) {
    const known = index.get(position.poolAddress);
    if (known) {
      known.positions.push(position);
      continue;
    }
    const group: MeteoraPositionsGroup = {
      poolAddress: position.poolAddress,
      poolName: position.poolName,
      positions: [position],
    };
    groups.push(group);
    index.set(position.poolAddress, group);
  }
  return groups;
}

/** The pool facts the header line and the rows need (useMeteoraPoolsMeta). */
export interface MeteoraPoolMeta {
  base?: string;
  baseDecimals?: number;
  quoteDecimals?: number;
  quote?: string;
  /** The pool's base fee percent, as Meteora sent it; null when absent. */
  baseFeePct: string | null;
  /** The pool's current price, as Meteora sent it; null when absent. */
  currentPrice: string | null;
  /** tokenX symbol — the range's low side, held when the price is below. */
  tokenXSymbol: string | null;
  /** tokenY symbol — the range's high side, held when the price is above. */
  tokenYSymbol: string | null;
}

/** The header's dim mono line: "{fee tier} · {n} pos · now {price}" — for
 * example "0.04% · 2 pos · now 59.88", "1 pos" for one. Unknown segments
 * drop out, so a pool without meta (still loading, failed) reads only
 * "{n} pos". */
export function poolMetaLine(meta: MeteoraPoolMeta | null, count: number): string {
  const segments: string[] = [];
  if (meta?.baseFeePct != null) segments.push(formatFee(meta.baseFeePct));
  segments.push(`${count} pos`);
  if (meta?.currentPrice != null) segments.push(`now ${meteoraPoolRangePriceLabel(meta.currentPrice)}`);
  return segments.join(' · ');
}

/** "{min}–{max}" for line one, no spaces around the en dash; a null price
 * shows the one no-data glyph. 0.00082–0.00094 and 59.66–61.31 both read
 * through `meteoraPoolRangePriceLabel`. */
export function rangeLabel(min: number | null, max: number | null): string {
  const low = min === null ? NO_DATA : meteoraPoolRangePriceLabel(String(min));
  const high = max === null ? NO_DATA : meteoraPoolRangePriceLabel(String(max));
  return `${low}–${high}`;
}

/** Fill and marker percents of the range bar. Null when the bar cannot be
 * drawn — the range itself is unknown or collapsed; a null price leaves the
 * marker out. */
export interface RangeBarGeometry {
  /** Fill start as a percent of the track (0–100). */
  fillLeft: number;
  /** Fill length as a percent of the track (0–100). */
  fillWidth: number;
  /** Marker left edge as a percent of the track (0–100); null when the
   * price is unknown. */
  markerLeft: number | null;
}

/** The mock's `rbar`: the scale runs from min − ½(max−min) to
 * max + ½(max−min); the fill spans min→max inside it and both fill and
 * marker clamp to the window — a price far outside sits at the end. */
export function rangeBarGeometry(
  min: number | null,
  max: number | null,
  price: number | null,
): RangeBarGeometry | null {
  if (min === null || max === null || !Number.isFinite(min) || !Number.isFinite(max)) return null;
  const width = max - min;
  if (!(width > 0)) return null;
  const low = min - width / 2;
  const high = max + width / 2;
  const pc = (value: number) => Math.max(0, Math.min(100, ((value - low) / (high - low)) * 100));
  const fillLeft = pc(min);
  return {
    fillLeft,
    fillWidth: pc(max) - fillLeft,
    markerLeft: price === null || !Number.isFinite(price) ? null : pc(price),
  };
}

/** "known price" for the marker and the why line — the same parse
 * `meteoraPoolRangePriceLabel` applies to the current price string: blank,
 * unparseable or non-positive reads unknown, exactly when the label would
 * fall back to the no-data glyph. */
export function rangeCurrentPrice(price: string | null): number | null {
  const text = price?.trim() ?? '';
  if (text === '') return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** The out-of-range sentence under the bar: "Price {price} is above your
 * range: you hold only {Y} and earn no fees." when the price sits above
 * max, or the below-min twin ("you hold only {X}"). Null unless the
 * position is known out of range and the price and both token symbols are
 * known — while the pool's meta is loading or failed there is no line. */
export function rangeWhyLine(
  position: Pick<WalletMeteoraPosition, 'minPrice' | 'maxPrice' | 'outOfRange'>,
  price: number | null,
  tokenXSymbol: string | null,
  tokenYSymbol: string | null,
): string | null {
  if (position.outOfRange !== true) return null;
  if (price === null || !Number.isFinite(price)) return null;
  if (!tokenXSymbol || !tokenYSymbol) return null;
  const label = meteoraPoolRangePriceLabel(String(price));
  if (position.maxPrice !== null && price > position.maxPrice) {
    return `Price ${label} is above your range: you hold only ${tokenYSymbol} and earn no fees.`;
  }
  if (position.minPrice !== null && price < position.minPrice) {
    return `Price ${label} is below your range: you hold only ${tokenXSymbol} and earn no fees.`;
  }
  return null;
}

/** Line one's far-right words: "{feeTvl24hPct}% / 24h" at one decimal,
 * "no fees" instead when the position is out of range, nothing at all when
 * the yield is unknown. */
export function rangeYieldText(
  position: Pick<WalletMeteoraPosition, 'outOfRange' | 'feeTvl24hPct'>,
): string | null {
  if (position.outOfRange === true) return 'no fees';
  const pct = position.feeTvl24hPct;
  if (pct === null || !Number.isFinite(pct)) return null;
  return `${pct.toFixed(1)}% / 24h`;
}

export function portfolioTotal(rows: WalletMeteoraPosition[], field: 'balances' | 'unclaimedFees') {
  let total = 0;
  for (const row of rows) {
    const value = row[field]?.totalUsd;
    if (value == null || !Number.isFinite(value)) return null;
    total += value;
  }
  return total;
}
