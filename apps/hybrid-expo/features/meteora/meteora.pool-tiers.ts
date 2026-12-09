/**
 * Pure same-pair tier grouping for Meteora pool rows (#1089), extended for
 * #1124's tiers sheet: the display ordering, the 20-row cap and the sheet's
 * row model.
 *
 * Four pools can all be called "SOL / USDC" and differ only by fee %. The
 * ▾ mark on a row means "this pair has other listed fee tiers", which no
 * single pool object can know — it takes the whole loaded list. Grouping
 * keys on the two mint addresses, order-independent (a SOL/USDC pool and a
 * USDC/SOL pool are the same pair), never on the display `pair` string,
 * which two different mints can share.
 *
 * #1124 adds what the tiers sheet needs on top of the grouping: the pair's
 * pools (from the shared `listPoolsForPair` read) arrive in the request's
 * own order, so the sheet's rows are re-sorted here by fee/TVL for the
 * chosen window (highest first, no-fee/TVL pools last) and capped at the
 * shared METEORA_PAIR_TIERS_LIMIT, then composed into the sheet's rows —
 * the tier's fee % and bin step, the windowed Fees, Fee/TVL and volume,
 * the current TVL, the orange position dot, the Data API's `new` tag and
 * the detail screen's "this pool" mark.
 *
 * PURE — no React Native, no fetching; runs in meteora.pool-tiers.test.ts.
 */

import {
  METEORA_PAIR_TIERS_LIMIT,
  type MeteoraPoolSummary,
  type MeteoraWindow,
} from '@myboon/shared/meteora';

import { formatFee, formatUsdCompact } from '@/lib/format';

import { isNewPool } from '@/features/meteora/meteora.rows';

/** A pool's pair identity: its two mints, order-independent. */
export function poolTierKey(pool: MeteoraPoolSummary): string {
  return [pool.tokenX.address, pool.tokenY.address].sort().join(' / ');
}

/** Pools grouped by their pair key, in first-seen order. */
export function poolTierGroups(
  pools: readonly MeteoraPoolSummary[],
): Map<string, MeteoraPoolSummary[]> {
  const groups = new Map<string, MeteoraPoolSummary[]>();
  for (const pool of pools) {
    const key = poolTierKey(pool);
    const group = groups.get(key);
    if (group) {
      group.push(pool);
    } else {
      groups.set(key, [pool]);
    }
  }
  return groups;
}

/** True when this pool's pair has at least one other listed fee tier. */
export function hasOtherFeeTiers(
  pool: MeteoraPoolSummary,
  groups: ReadonlyMap<string, readonly MeteoraPoolSummary[]>,
): boolean {
  return (groups.get(poolTierKey(pool))?.length ?? 0) > 1;
}

/**
 * Numeric fee/TVL for the sort: missing and malformed read as negative
 * infinity, so such pools sink below every real one — the same fallback
 * the Pools screen's favorites sort uses. (Number(null) is 0, not NaN —
 * the null checks are load-bearing.)
 */
function feeTvlSortValue(pool: MeteoraPoolSummary, window: MeteoraWindow): number {
  const feeTvl = pool.windows[window]?.feeTvl;
  if (feeTvl === null || feeTvl === undefined || feeTvl === '') return Number.NEGATIVE_INFINITY;
  const value = Number(feeTvl);
  return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
}

/**
 * The sheet's row order (#1124): by fee/TVL for the chosen window, highest
 * first; pools without that number keep their order at the end. Stable
 * (no input mutation), so ties stay in the read's request order.
 */
export function sortPairTiers(
  pools: readonly MeteoraPoolSummary[],
  window: MeteoraWindow,
): MeteoraPoolSummary[] {
  return pools
    .slice()
    .sort((a, b) => feeTvlSortValue(b, window) - feeTvlSortValue(a, window));
}

/** The shared cap: at most 20 of a pair's rows (#1124). */
export function capPairTiers(
  pools: readonly MeteoraPoolSummary[],
): MeteoraPoolSummary[] {
  return pools.slice(0, METEORA_PAIR_TIERS_LIMIT);
}

/**
 * One tiers-sheet row (#1124): the tier's identity (fee % and bin step),
 * the four numbers the sheet shows, and the two marks — the orange dot
 * where the wallet has money and, pool detail only, "this pool" on the
 * pool the sheet was opened from.
 */
export interface MeteoraPairTierRow {
  /** The pool's address — the row tap opens it. */
  address: string;
  /** "0.03% · bin 2" — the pair's tier, fee % and bin step. */
  tierLabel: string;
  /** Windowed Fees, Fee/TVL, Vol — then the current TVL ("now"). */
  fees: string;
  feeTvl: string;
  volume: string;
  tvl: string;
  /**
   * The Data API tagged the pool `new` — #pools-same-pair's row note
   * (the sheet draws it on the Pools entry, below the "best fee/TVL"
   * note on the top row).
   */
  isNew: boolean;
  /** The orange dot: the wallet has an open position in this pool. */
  hasPosition: boolean;
  /** "this pool" mark — the pool the sheet was opened from (pool detail). */
  isCurrent: boolean;
}

/**
 * The tiers sheet's rows from the pair's pools: fee/TVL order (highest
 * first) and capped at 20 before the map, formatted like the pool list's
 * own cells. The numbers follow the chosen window except TVL, which is
 * always current.
 */
export function pairTiersRows(
  pools: readonly MeteoraPoolSummary[],
  window: MeteoraWindow,
  /** The open pool on pool detail; null (Pools) marks nothing. */
  currentPoolAddress: string | null = null,
  /** The wallet's open-pool addresses — the orange dot. */
  positionPools: ReadonlySet<string> = new Set(),
): MeteoraPairTierRow[] {
  return capPairTiers(sortPairTiers(pools, window)).map((pool) => {
    const windowed = pool.windows[window];
    return {
      address: pool.address,
      tierLabel: `${formatFee(pool.baseFeePct)} · bin ${pool.binStep}`,
      fees: formatUsdCompact(windowed.fees),
      feeTvl: formatFee(windowed.feeTvl),
      volume: formatUsdCompact(windowed.volume),
      tvl: formatUsdCompact(pool.tvlUsd),
      isNew: isNewPool(pool),
      hasPosition: positionPools.has(pool.address),
      isCurrent: pool.address === currentPoolAddress,
    };
  });
}


