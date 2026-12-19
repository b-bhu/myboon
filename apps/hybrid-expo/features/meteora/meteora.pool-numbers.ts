/**
 * Pure pool-detail number logic (#1095): the four-number block's labels and
 * values for the chosen reading window (#1091), the farm line and the
 * block's accessible copy. Plain module — no React Native, no fetching;
 * unit-tested with tsx --test (meteora.pool-numbers.test.ts).
 *
 * Mock: frame `Pool detail > top` (docs/design/meteora.mock.html, commit
 * acc49182) — labels carry their window ("Fees 2h", "Fee/TVL 2h",
 * "Volume 2h"), TVL says "now" because it is not windowed, and the farm
 * line is one neutral line ("Fee 0.04% base, 0.0402% now · no farm").
 */

import { formatFee, formatUsdAccessible, formatUsdCompact } from '@/lib/format';
import { METEORA_LIQUIDITY_FLOOR_DEFAULT } from './meteora.filters';

import type { MeteoraPoolSummary, MeteoraWindow } from '@myboon/shared/meteora';

export interface MeteoraPoolNumberCell {
  label: string;
  value: string;
}

/** Both reserves are human token amounts. Price is token Y per token X. */
export function reserveSplit(x: string | null, y: string | null, price: string | null) {
  if (!x?.trim() || !y?.trim() || !price?.trim()) return null;
  const amountX = Number(x);
  const amountY = Number(y);
  const valueX = amountX * Number(price);
  const total = valueX + amountY;
  if (!(Number(price) > 0) || amountX < 0 || amountY < 0 || !Number.isFinite(total) || total <= 0) return null;
  const shareX = valueX / total;
  return { amountX, amountY, shareX, shareY: amountY / total };
}

export function thinPool(tvl: string | null) {
  return !!tvl?.trim() && Number(tvl) >= 0 && Number(tvl) < METEORA_LIQUIDITY_FLOOR_DEFAULT;
}

export function matchesPosition(pool: string, wallet: string | null, target?: { pool: string; wallet: string }) {
  return !!wallet && target?.pool === pool && target.wallet === wallet;
}

export interface MeteoraPoolNumbersModel {
  cells: readonly MeteoraPoolNumberCell[];
  farmLine: string;
  accessibilityLabel: string;
}

/** Cell labels for the chosen window; TVL is always current ('now'). */
export function meteoraPoolNumberLabels(window: MeteoraWindow): readonly [
  string,
  string,
  string,
  string,
] {
  return [`Fees ${window}`, `Fee/TVL ${window}`, `Volume ${window}`, 'TVL now'];
}

/** One neutral line about the pool's fee and farm (the mock's `.mini` line). */
export function meteoraPoolFarmLine(pool: MeteoraPoolSummary): string {
  const feePart = [
    `Fee ${formatFee(pool.baseFeePct)} base`,
    pool.dynamicFeePct == null ? null : `${formatFee(pool.dynamicFeePct)} now`,
  ]
    .filter((part): part is string => part !== null)
    .join(', ');
  return `${feePart} · ${pool.hasFarm ? 'farm rewards' : 'no farm'}`;
}

/**
 * The four numbers for the chosen window (#1095): fees, fee/TVL and volume
 * from the pool's windowed metrics (#1091), TVL always current. Formatting
 * is the Pools row's own (formatUsdCompact / formatFee), so the same
 * numbers read the same on both screens.
 */
export function buildMeteoraPoolNumbers(
  pool: MeteoraPoolSummary,
  window: MeteoraWindow,
): MeteoraPoolNumbersModel {
  const windowed = pool.windows[window];
  const [feesLabel, feeTvlLabel, volumeLabel, tvlLabel] = meteoraPoolNumberLabels(window);
  const cells: readonly MeteoraPoolNumberCell[] = [
    { label: feesLabel, value: formatUsdCompact(windowed.fees) },
    { label: feeTvlLabel, value: formatFee(windowed.feeTvl) },
    { label: volumeLabel, value: formatUsdCompact(windowed.volume) },
    { label: tvlLabel, value: formatUsdCompact(pool.tvlUsd) },
  ];
  const farmLine = meteoraPoolFarmLine(pool);
  const accessibilityLabel = [
    `Fees in the last ${window}: ${formatUsdAccessible(windowed.fees)}.`,
    windowed.feeTvl === null
      ? null
      : `${formatFee(windowed.feeTvl)} of liquidity earned in fees in the last ${window}.`,
    `Volume in the last ${window}: ${formatUsdAccessible(windowed.volume)}.`,
    `Total liquidity: ${formatUsdAccessible(pool.tvlUsd)}.`,
    `${farmLine}.`,
  ]
    .filter((part): part is string => part !== null)
    .join(' ');
  return { cells, farmLine, accessibilityLabel };
}
