// Types for the Meteora pool trades (#1186) route served from CoinGecko.
// #1191 removed the discovery list types; the file keeps its name. #1192
// moved the pool safety types to `packages/shared/src/tokens/safety.ts`.

// #1186: the recent trades of one pool, direct from the CoinGecko on-chain
// trades endpoint. Types only — the mapping and service live in
// `packages/api/src/meteora/trades.ts`.

export interface MeteoraPoolTrade {
  paid?: { mint: string; amount: string } | null
  received?: { mint: string; amount: string } | null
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
