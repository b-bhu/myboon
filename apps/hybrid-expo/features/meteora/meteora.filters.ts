/**
 * Pure filter state for the Pools screen (#1092): the minimum-liquidity
 * floor, the fee tiers and the farm-only switch. Plain module — no React
 * Native, no fetching — unit-tested with tsx --test
 * (meteora.filters.test.ts) and listed in test:markets.
 *
 * The applied state is the screen's; it is remembered in memory while the
 * app stays open and resets on a cold start (a plain useState seed, the
 * same contract as the reading window #1091). The sheet's draft and the
 * badge count live on top of it; active filters are never rendered as
 * chips outside the sheet (mock #pools-filters).
 *
 * Decided 8 Dec 2026 (Bibhu): the default liquidity floor is $100k, kept
 * as ONE constant below; "All sizes" removes the floor and the default
 * floor applies to every segment. Fee tier is a multi-select among the
 * tiers present among the pools (the base-fee percents the rows carry,
 * e.g. 0.01%, 0.04%, 0.1%); farm-only is a boolean.
 */

import type { MeteoraPoolQuery, MeteoraPoolSummary } from '@myboon/shared/meteora';

/** The default minimum-liquidity floor in USD — the one constant (8 Dec 2026). */
export const METEORA_LIQUIDITY_FLOOR_DEFAULT = 100_000;

/** One liquidity choice: the floor it sets, or null for "All sizes" (no floor). */
export interface MeteoraLiquidityChoice {
  floor: number | null;
  /** The chip's copy, as drawn in the mock frame ($10k, $50k, $100k, All sizes). */
  label: string;
}

/**
 * The liquidity chips in mock order (#pools-filters). "All sizes" removes
 * the floor; picking a floor other than the default also counts as an
 * active filter.
 */
export const METEORA_LIQUIDITY_CHOICES: readonly MeteoraLiquidityChoice[] = [
  { floor: 10_000, label: '$10k' },
  { floor: 50_000, label: '$50k' },
  { floor: METEORA_LIQUIDITY_FLOOR_DEFAULT, label: '$100k' },
  { floor: null, label: 'All sizes' },
];

/** The filter state the Pools screen keeps in memory. */
export interface MeteoraFilters {
  /** Minimum liquidity floor in USD; null = "All sizes" (no floor). */
  minTvlUsd: number | null;
  /** The selected fee tiers (base-fee percent strings, e.g. '0.01'); empty = every tier. */
  feeTiers: string[];
  /** Only pools with farm rewards. */
  farmOnly: boolean;
}

/** The default state: the $100k floor, every tier, every pool. */
export function meteoraDefaultFilters(): MeteoraFilters {
  return {
    minTvlUsd: METEORA_LIQUIDITY_FLOOR_DEFAULT,
    feeTiers: [],
    farmOnly: false,
  };
}

/**
 * How many filters deviate from the default — the badge count on the
 * filter button (no badge at the default; the mock shows one number per
 * active filter group). A liquidity floor that is not the default counts
 * once, so "All sizes" alone reads 1; the fee tiers count once whatever
 * the selection; farm-only counts once.
 */
export function meteoraFilterCount(filters: MeteoraFilters): number {
  let count = 0;
  if (filters.minTvlUsd !== METEORA_LIQUIDITY_FLOOR_DEFAULT) count += 1;
  if (filters.feeTiers.length > 0) count += 1;
  if (filters.farmOnly) count += 1;
  return count;
}

/**
 * The fee tiers present among the loaded pools — the sheet's chip choices:
 * the distinct, readable base-fee percents, ascending. A pool whose tier
 * the API did not offer offers no tier.
 */
export function meteoraPoolsFeeTiers(pools: readonly MeteoraPoolSummary[]): string[] {
  const tiers = new Set<string>();
  for (const pool of pools) {
    const tier = pool.baseFeePct;
    if (tier === null || !Number.isFinite(Number(tier))) continue;
    tiers.add(String(Number(tier)));
  }
  return [...tiers].sort((a, b) => Number(a) - Number(b));
}

/** True when the pool sits under the default floor — a "Small" pool (All sizes only). */
export function meteoraIsSmallPool(
  pool: MeteoraPoolSummary,
  floor: number = METEORA_LIQUIDITY_FLOOR_DEFAULT,
): boolean {
  // A pool the API gave no TVL for says nothing — no "Small" word on it.
  // (Number(null) is 0, so the null check comes first.)
  if (pool.tvlUsd === null) return false;
  const tvl = Number(pool.tvlUsd);
  return Number.isFinite(tvl) && tvl < floor;
}

/**
 * The three filters as `listPools` call options. The default floor is a
 * real request option (it applies to every segment), fee tiers ride in as
 * the tiers' percent strings and farm-only is the boolean. Never returns
 * an empty feeTiers array — absent means every tier.
 */
export function meteoraFilterQueryOptions(filters: MeteoraFilters): Pick<
  MeteoraPoolQuery,
  'minTvlUsd' | 'feeTiers' | 'farmOnly'
> {
  return {
    minTvlUsd: filters.minTvlUsd === null ? undefined : String(filters.minTvlUsd),
    feeTiers: filters.feeTiers.length > 0 ? filters.feeTiers : undefined,
    farmOnly: filters.farmOnly,
  };
}
