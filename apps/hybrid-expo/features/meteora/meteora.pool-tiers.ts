/**
 * Pure same-pair tier grouping for Meteora pool rows (#1089).
 *
 * Four pools can all be called "SOL / USDC" and differ only by fee %. The
 * ▾ mark on a row means "this pair has other listed fee tiers", which no
 * single pool object can know — it takes the whole loaded list. Grouping
 * keys on the two mint addresses, order-independent (a SOL/USDC pool and a
 * USDC/SOL pool are the same pair), never on the display `pair` string,
 * which two different mints can share.
 *
 * PURE — no React Native, no fetching; runs in meteora.pool-tiers.test.ts.
 */

import type { MeteoraPoolSummary } from '@myboon/shared/meteora';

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
