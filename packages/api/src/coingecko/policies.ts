// #1207: named per-endpoint cache policies for the Stage 1 CoinGecko modules.
// One place so Units 2-6 reuse the same policy instead of inlining TTLs.
import type { CoingeckoPolicy } from './client.js'

/** GET /onchain/simple/networks/{network}/token_price/{addresses}: 15s fresh / 5m stale. */
export const COINGECKO_TOKEN_PRICE_POLICY: CoingeckoPolicy = { freshMs: 15_000, staleMs: 300_000 }

/** GET /onchain/search/pools: 60s fresh / 10m stale. */
export const COINGECKO_SEARCH_POOLS_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 600_000 }
