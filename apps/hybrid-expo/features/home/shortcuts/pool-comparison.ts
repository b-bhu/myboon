import type { EarnResult } from '@myboon/shared/earn';
import type { MeteoraFreshness, MeteoraPoolSummary } from '@myboon/shared/meteora';
import { swapPreview } from './reference';

export const poolVenues = ['meteora', 'orca', 'raydium'] as const;
export type PoolVenue = typeof poolVenues[number];
export type PoolReading = {
  venue: PoolVenue;
  address: string;
  liquidity: number;
  volume: number | null;
  feePct: number | null;
  asOf: number;
};

const { inputMint: sol, outputMint: usdc } = swapPreview;
const matched = (a: string, b: string) => (a === sol && b === usdc) || (a === usdc && b === sol);
const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const decimal = (n: string | null) => n?.trim() && valid(Number(n)) ? Number(n) : null;

// Compare one real pool per venue. In particular, never combine the largest
// pool's TVL with the busiest fee tier's volume.
export function earnPool(venue: 'orca' | 'raydium', data: EarnResult): PoolReading | undefined {
  if (data?.stale !== false || !Array.isArray(data.items) || !valid(data.fetchedAt)) return;
  let best: PoolReading | undefined;
  for (const row of data.items) {
    if (row?.venue !== venue || !row.address || !matched(row.asset?.address, row.quote?.address)
      || !valid(row.liquidityUsd) || (best && row.liquidityUsd <= best.liquidity)) continue;
    best = {
      venue, address: row.address, asOf: data.fetchedAt, liquidity: row.liquidityUsd,
      volume: valid(row.volume24hUsd) ? row.volume24hUsd : null,
      feePct: valid(row.feeRate) ? row.feeRate * 100 : null,
    };
  }
  return best;
}

export function meteoraPool(pool: MeteoraPoolSummary, freshness: MeteoraFreshness): PoolReading | undefined {
  const asOf = Date.parse(freshness.servedAt) - freshness.ageMs;
  const liquidity = decimal(pool.tvlUsd);
  if (!pool.approvedByMeteora || !pool.address || freshness.state === 'stale' || liquidity == null
    || !valid(asOf) || !matched(pool.tokenX.address, pool.tokenY.address)) return;
  return { venue: 'meteora', address: pool.address, liquidity, asOf,
    volume: decimal(pool.volume24hUsd), feePct: decimal(pool.baseFeePct) };
}

export const metrics = ['Liquidity', '24h volume', 'Volume / $1'] as const;
export type Metric = typeof metrics[number];

export function measure(row: PoolReading | undefined, metric: Metric) {
  if (!row) return null;
  if (metric === 'Liquidity') return row.liquidity;
  if (metric === '24h volume') return row.volume;
  const ratio = row.volume != null && row.liquidity > 0 ? row.volume / row.liquidity : null;
  return valid(ratio) ? ratio : null;
}
