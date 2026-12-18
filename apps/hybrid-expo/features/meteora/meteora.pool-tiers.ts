import {
  METEORA_PAIR_TIERS_LIMIT,
  type MeteoraPoolSummary,

} from '@myboon/shared/meteora';

import { formatFee, formatUsdCompact } from '@/lib/format';

import { METEORA_LIQUIDITY_FLOOR_DEFAULT } from './meteora.filters';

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


function observation(value: string | null | undefined) {
  if (!value?.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function compareTiers(pair: MeteoraPoolSummary, pools: readonly MeteoraPoolSummary[], floor: number | null) {
  const key = poolTierKey(pair);
  const matches = new Map(pools.filter(p => poolTierKey(p) === key).map(p => [p.address, p]));
  const rows = [...matches.values()].map(pool => {
    const liquidity = observation(pool.tvlUsd);
    const fees = observation(pool.windows['24h']?.fees);
    const volume = observation(pool.windows['24h']?.volume);
    return {
      address: pool.address,
      label: `${formatFee(observation(pool.baseFeePct))} base · Bin ${pool.binStep}`,
      liquidity, tvl: formatUsdCompact(liquidity), fees: formatUsdCompact(fees),
      volume: formatUsdCompact(volume),
      ratio: formatFee(fees !== null && liquidity ? fees / liquidity * 100 : null),
      thin: liquidity !== null && liquidity < METEORA_LIQUIDITY_FLOOR_DEFAULT,
    };
  }).filter(row => floor === null || (row.liquidity !== null && row.liquidity >= floor))
    .sort((a, b) => (b.liquidity ?? -1) - (a.liquidity ?? -1) ||
      (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));
  return { rows, loaded: matches.size, capped: pools.length >= METEORA_PAIR_TIERS_LIMIT };
}

export type ComparisonRead = {
  key: string;
  pools?: MeteoraPoolSummary[];
  failed?: boolean;
  stale?: boolean;
};

// A response can only replace the request that started it, including a retry of the same pair.
export function finishComparison(current: ComparisonRead | undefined, request: ComparisonRead,
  result?: { data: MeteoraPoolSummary[]; freshness: { state: string } }): ComparisonRead | undefined {
  if (current !== request) return current;
  if (!result) return { ...request, failed: true, stale: !!request.pools };
  return { key: request.key, pools: result.data, stale: result.freshness.state === 'stale' };
}
