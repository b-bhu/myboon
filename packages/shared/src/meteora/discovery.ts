// #1184: types for the Meteora pool discovery lists (CoinGecko megafilter).
// Types only — the mapping, enrichment and service cache live in
// `packages/api/src/meteora/discovery.ts`.

export type MeteoraDiscoveryDex =
  | 'meteora'
  | 'meteora-dlmm-pro'
  | 'meteora-damm-v2'
  | 'meteora-dbc'

export interface MeteoraDiscoveryToken {
  address: string
  symbol: string | null
  name: string | null
  imageUrl: string | null
}

export interface MeteoraDiscoveryPool {
  address: string
  /** CoinGecko pool name, e.g. "AURA / SOL". */
  name: string
  dex: MeteoraDiscoveryDex
  /** CoinGecko's `pool_created_at` as given (ISO string). */
  createdAt: string
  baseToken: MeteoraDiscoveryToken
  quoteToken: MeteoraDiscoveryToken
  /** Base token price. */
  priceUsd: number | null
  reserveUsd: number | null
  volume24hUsd: number | null
  priceChange1hPct: number | null
  priceChange24hPct: number | null
  buys24h: number | null
  sells24h: number | null
  fdvUsd: number | null
  inApp: boolean
  feeTierPct: number | null
  binStep: number | null
}

export type MeteoraDiscoveryResponse =
  | {
      status: 'ok'
      list: 'trending' | 'new'
      fetchedAt: number
      stale: boolean
      pools: MeteoraDiscoveryPool[]
    }
  | {
      status: 'unavailable'
      reason: 'not_configured' | 'rate_limited' | 'plan_required' | 'upstream_error' | 'timeout'
    }
