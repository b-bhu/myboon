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

// #1185: safety summary for one pool's long-tail token, built from CoinGecko
// token info. Types only — the rule table lives in
// `packages/api/src/meteora/safety.ts`.

export type MeteoraRiskLevel = 'low' | 'medium' | 'high' | 'unknown'
export interface MeteoraSafetyFlag { code: string; severity: 'warn' | 'danger'; label: string }
export interface MeteoraPoolSafety {
  poolAddress: string
  token: MeteoraDiscoveryToken            // the assessed token
  risk: MeteoraRiskLevel
  flags: MeteoraSafetyFlag[]
  facts: {
    holderCount: number | null
    top10HoldersPct: number | null
    mintAuthority: boolean | null          // true = present (not renounced)
    freezeAuthority: boolean | null
    isHoneypot: 'yes' | 'no' | 'unknown'
    gtScore: number | null
    developerHoldingPct: number | null
    hasWebsite: boolean
    hasTwitter: boolean
    hasTelegram: boolean
  }
}
export type MeteoraPoolSafetyResponse =
  | { status: 'ok'; fetchedAt: number; stale: boolean; safety: MeteoraPoolSafety }
  | { status: 'not_found' }
  | { status: 'unavailable'; reason: 'not_configured' | 'rate_limited' | 'plan_required' | 'upstream_error' | 'timeout' }

// #1186: the recent trades of one pool, direct from the CoinGecko on-chain
// trades endpoint. Types only — the mapping and service live in
// `packages/api/src/meteora/trades.ts`.

export interface MeteoraPoolTrade {
  txHash: string
  at: string
  side: 'buy' | 'sell'          // relative to the pool's base token
  baseAmount: number | null
  quoteAmount: number | null
  priceUsd: number | null
  valueUsd: number | null
  trader: string
}
export type MeteoraPoolTradesResponse =
  | { status: 'ok'; fetchedAt: number; stale: boolean; trades: MeteoraPoolTrade[] }
  | { status: 'not_found' }
  | { status: 'unavailable'; reason: 'not_configured' | 'rate_limited' | 'plan_required' | 'upstream_error' | 'timeout' }
