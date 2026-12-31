import type { MeteoraDataApiClient, MeteoraPoolBinLiquidity, MeteoraPoolSummary } from '@myboon/shared/meteora';
import { getMeteoraPoolLiquidityDistribution } from '@/features/meteora/meteora.liquidity-distribution';
import { meteoraPool, type PoolReading } from './pool-comparison';
import { formatFee, formatUsdCompact } from '@/lib/format';

const SOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const USDT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const LIMIT = 6;
export const BIN_RADIUS = 15;

function pairKey(pool: MeteoraPoolSummary) {
  return [pool.tokenX.address, pool.tokenY.address].sort().join('/');
}

const primary = [SOL, USDC].sort().join('/');
const stable = [USDT, USDC].sort().join('/');

function compactUsd(value: string | null) {
  return value?.trim() && Number(value) === 0 ? '$0' : formatUsdCompact(value);
}

function toShortcut(pool: MeteoraPoolSummary) {
  // The largest stable tier can be quoted in the reverse order. The chart
  // must follow the displayed quote even though the SDK reads canonical bins.
  const inverted = pool.tokenX.address === USDC && [SOL, USDT].includes(pool.tokenY.address);
  const [x, y] = inverted ? [pool.tokenY, pool.tokenX] : [pool.tokenX, pool.tokenY];
  return {
    id: 'meteora:' + pool.address,
    label: x.symbol + ' / ' + y.symbol,
    href: { pathname: '/markets/meteora/[poolAddress]' as const, params: { poolAddress: pool.address } },
    pool, x, y, inverted,
    liquidity: compactUsd(pool.tvlUsd),
    volume: compactUsd(pool.volume24hUsd),
    fee: formatFee(pool.baseFeePct),
  };
}

export type PoolShortcut = ReturnType<typeof toShortcut>;

export async function loadPools(
  client: Pick<MeteoraDataApiClient, 'listPools' | 'getPool'>,
  ids: readonly string[],
  signal?: AbortSignal,
  deferSaved = false,
) {
  // Symbol searches are fuzzy. Use exact mint pairs, never the first
  // matching label. Bound the browse list and both pair searches to a page.
  const pages = await Promise.allSettled([undefined, 'SOL/USDC', 'USDT/USDC'].map(query =>
    client.listPools({ page: 1, pageSize: query ? 10 : 20, query, sortBy: 'tvl:desc', window: '24h' }),
  ));
  const byAddress = new Map<string, MeteoraPoolSummary>();
  const samples = new Map<string, PoolReading>();
  let stale = false;
  for (const page of pages) {
    if (page.status === 'rejected') continue;
    stale ||= page.value.freshness.state === 'stale';
    for (const pool of page.value.data.items) {
      if (pool.approvedByMeteora && pool.address) {
        const sample = meteoraPool(pool, page.value.freshness);
        const previous = samples.get(pool.address);
        // Keep the individual pin and comparison on the same fresh observation.
        if (previous && (!sample || previous.asOf >= sample.asOf)) continue;
        byAddress.set(pool.address, pool);
        if (sample) samples.set(pool.address, sample);
      }
    }
  }

  const ranked = [...byAddress.values()].sort((a, b) => Number(b.tvlUsd) - Number(a.tvlUsd));
  const pairs = new Map<string, MeteoraPoolSummary>();
  for (const pool of ranked) {
    const key = pairKey(pool);
    if (!pairs.has(key)) pairs.set(key, pool);
  }
  const featured = [primary, stable, ...pairs.keys()];
  const picks = new Map<string, MeteoraPoolSummary>();
  for (const key of featured) {
    const pool = pairs.get(key);
    if (pool) picks.set(pool.address, pool);
    if (picks.size === LIMIT) break;
  }

  // A saved tier may fall out of the rankings. Never silently replace it
  // with another tier for the same pair.
  const saved = [...new Set(ids.filter(id => id.startsWith('meteora:')).map(id => id.slice('meteora:'.length)))];
  const missing = saved.filter(address => !byAddress.has(address)).slice(0, LIMIT);
  function snapshot() {
    for (const address of saved) {
      const pool = byAddress.get(address);
      if (pool) picks.set(address, pool);
    }
    const rows = [...picks.values()].map(toShortcut);
    const defaultPool = pairs.get(primary);
    const defaults = defaultPool ? ['meteora:' + defaultPool.address] : [];
    const error = !rows.length ? 'Pools unavailable'
      : !defaultPool ? 'SOL / USDC unavailable'
      : stale ? 'Pool data may be outdated'
      : pages.some(page => page.status === 'rejected') ? 'Some pools unavailable' : undefined;
    // A stale search page may duplicate a fresh address or include a larger, outdated tier.
    const comparison = [...samples.values()].sort((a, b) => b.liquidity - a.liquidity).at(0);
    return { rows, defaults, error, comparison };
  }

  async function completeSaved(signal?: AbortSignal) {
    await Promise.all(missing.map(async address => {
      if (signal?.aborted) return;
      try {
        const result = await client.getPool(address);
        if (result.data.approvedByMeteora && result.data.address === address) {
          byAddress.set(address, result.data);
          stale ||= result.freshness.state === 'stale';
        }
      } catch {
        // The frame keeps unavailable IDs removable and offers retry.
      }
    }));
    return snapshot();
  }

  // The comparison can be read immediately. A hidden saved tier should
  // neither delay that result nor start an additional address lookup.
  if (deferSaved && missing.length) return { ...snapshot(), completeSaved };
  return { ...await completeSaved(signal), completeSaved: undefined };
}

export function poolBars(
  { pool, inverted }: PoolShortcut,
  { activeBinId, bins }: { activeBinId: number; bins: MeteoraPoolBinLiquidity[] },
) {
  const bars = getMeteoraPoolLiquidityDistribution({
    bins,
    minBinId: activeBinId - BIN_RADIUS,
    maxBinId: activeBinId + BIN_RADIUS,
    barCount: BIN_RADIUS * 2 + 1,
    currentPrice: bins.find(bin => bin.binId === activeBinId)?.price ?? pool.currentPrice ?? '',
    tokenXDecimals: pool.tokenX.decimals,
    tokenYDecimals: pool.tokenY.decimals,
    inverted,
  });
  return bars.some(value => value > 0) ? bars : null;
}
