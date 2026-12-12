// #1207: named per-endpoint cache policies for the Stage 1 CoinGecko modules.
// One place so Units 2-6 reuse the same policy instead of inlining TTLs.
import type { CoingeckoPolicy } from './client.js'

/** GET /onchain/simple/networks/{network}/token_price/{addresses}: 15s fresh / 5m stale. */
export const COINGECKO_TOKEN_PRICE_POLICY: CoingeckoPolicy = { freshMs: 15_000, staleMs: 300_000 }

/** GET /onchain/search/pools: 60s fresh / 10m stale. */
export const COINGECKO_SEARCH_POOLS_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 600_000 }

/** GET /onchain/networks/{network}/tokens/{address} and /tokens/multi/{addresses}: 30s fresh / 10m stale. */
export const COINGECKO_TOKEN_POLICY: CoingeckoPolicy = { freshMs: 30_000, staleMs: 600_000 }

/** GET /onchain/networks/{network}/tokens/{address}/info: 1h fresh / 24h stale. */
export const COINGECKO_TOKEN_INFO_POLICY: CoingeckoPolicy = { freshMs: 3_600_000, staleMs: 86_400_000 }

/** GET /onchain/tokens/info_recently_updated: 5m fresh / 1h stale. */
export const COINGECKO_TOKEN_RECENTLY_UPDATED_POLICY: CoingeckoPolicy = { freshMs: 300_000, staleMs: 3_600_000 }

/** GET /onchain/networks/{network}/tokens/{token_address}/pools: 60s fresh / 10m stale. */
export const COINGECKO_TOKEN_POOLS_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 600_000 }

/** GET /onchain/networks/{network}/tokens/{address}/top_holders: 5m fresh / 1h stale. */
export const COINGECKO_TOKEN_TOP_HOLDERS_POLICY: CoingeckoPolicy = { freshMs: 300_000, staleMs: 3_600_000 }

/** GET /onchain/networks/{network}/tokens/{token_address}/holders_chart: 1h fresh / 24h stale. */
export const COINGECKO_TOKEN_HOLDERS_CHART_POLICY: CoingeckoPolicy = { freshMs: 3_600_000, staleMs: 86_400_000 }

/** GET /onchain/networks/{network}/pools/{address} and /pools/multi/{addresses}: 30s fresh / 10m stale. */
export const COINGECKO_POOL_POLICY: CoingeckoPolicy = { freshMs: 30_000, staleMs: 600_000 }

/** GET /onchain/networks/{network}/pools/{pool_address}/info: 1h fresh / 24h stale. */
export const COINGECKO_POOL_INFO_POLICY: CoingeckoPolicy = { freshMs: 3_600_000, staleMs: 86_400_000 }

/** GET /onchain/networks/{network}/pools: 60s fresh / 10m stale. */
export const COINGECKO_NETWORK_POOLS_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 600_000 }

/** GET /onchain/networks/{network}/dexes/{dex}/pools: 60s fresh / 10m stale. */
export const COINGECKO_DEX_POOLS_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 600_000 }

/** GET /onchain/pools/megafilter (Analyst+): 60s fresh / 10m stale. */
export const COINGECKO_MEGAFILTER_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 600_000 }

/** GET /onchain/networks/{network}/new_pools and /onchain/networks/new_pools: 30s fresh / 5m stale. */
export const COINGECKO_NEW_POOLS_POLICY: CoingeckoPolicy = { freshMs: 30_000, staleMs: 300_000 }

/** GET /onchain/networks/{network}/trending_pools and /onchain/networks/trending_pools: 60s fresh / 10m stale. */
export const COINGECKO_TRENDING_POOLS_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 600_000 }

/** GET /onchain/pools/trending_search (Analyst+): 60s fresh / 10m stale. */
export const COINGECKO_TRENDING_SEARCH_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 600_000 }

/** GET /onchain/categories (Analyst+): 10m fresh / 6h stale. */
export const COINGECKO_CATEGORIES_POLICY: CoingeckoPolicy = { freshMs: 600_000, staleMs: 21_600_000 }

/** GET /onchain/categories/{category_id}/pools (Analyst+): 5m fresh / 1h stale. */
export const COINGECKO_CATEGORY_POOLS_POLICY: CoingeckoPolicy = { freshMs: 300_000, staleMs: 3_600_000 }

/** GET /onchain/.../ohlcv/{timeframe} (pool and token): 60s fresh / 1h stale. */
export const COINGECKO_OHLCV_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 3_600_000 }

/** GET /onchain/.../trades (pool and token): 15s fresh / 5m stale. */
export const COINGECKO_TRADES_POLICY: CoingeckoPolicy = { freshMs: 15_000, staleMs: 300_000 }

/** GET /onchain/.../trades/range, closed window (ends before now): 1h fresh / 24h stale. */
export const COINGECKO_TRADES_RANGE_CLOSED_POLICY: CoingeckoPolicy = { freshMs: 3_600_000, staleMs: 86_400_000 }

/** GET /onchain/.../trades/range, window ending at now or later (1s tolerance for whole-second inputs): 60s fresh / 5m stale. */
export const COINGECKO_TRADES_RANGE_OPEN_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 300_000 }

/** GET /onchain/.../liquidity_events: 60s fresh / 10m stale. */
export const COINGECKO_LIQUIDITY_EVENTS_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 600_000 }

/** GET /onchain/networks/{network}/tokens/{token_address}/top_traders: 5m fresh / 1h stale. */
export const COINGECKO_TOP_TRADERS_POLICY: CoingeckoPolicy = { freshMs: 300_000, staleMs: 3_600_000 }

/** GET /onchain/wallets/{address}/pnl (Analyst+): 5m fresh / 1h stale. */
export const COINGECKO_WALLET_PNL_POLICY: CoingeckoPolicy = { freshMs: 300_000, staleMs: 3_600_000 }

/** GET /onchain/wallets/{address}/balances (Analyst+): 60s fresh / 10m stale. */
export const COINGECKO_WALLET_BALANCES_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 600_000 }

/** GET /onchain/networks/{network}/wallets/{address}/trades (Analyst+): 60s fresh / 10m stale. */
export const COINGECKO_WALLET_TRADES_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 600_000 }

/** GET /onchain/networks/{network}/wallets/{address}/transfers (Analyst+): 60s fresh / 10m stale. */
export const COINGECKO_WALLET_TRANSFERS_POLICY: CoingeckoPolicy = { freshMs: 60_000, staleMs: 600_000 }
