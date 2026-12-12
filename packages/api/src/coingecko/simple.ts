// #1207: typed CoinGecko onchain simple token price:
// GET /onchain/simple/networks/{network}/token_price/{addresses}
// Returns CoingeckoResult; never throws for an upstream problem. The Beta
// response is keyed by address, empty when nothing matched, and partial: every
// field is optional. Unknown addresses are silently dropped upstream.
import type { CoingeckoClient, CoingeckoResult } from './client.js'
import {
  COINGECKO_BATCH_LIMIT_FAILURE,
  COINGECKO_DEFAULT_NETWORK,
  CoingeckoAddressLimitError,
  coingeckoAddressList,
  dropUndefined,
} from './helpers.js'
import { COINGECKO_TOKEN_PRICE_POLICY } from './policies.js'

/** One token's price fields (USD); optional because the Beta payload is partial per token. */
export interface CoingeckoTokenPrice {
  usd?: number
  usd_market_cap?: number
  usd_fdv?: number
  usd_24h_vol?: number
  usd_24h_change?: number
  usd_total_reserve?: number
  last_updated?: string
}

/** Address -> price fields; `{}` when no address has price data. */
export type CoingeckoTokenPrices = Record<string, CoingeckoTokenPrice>

export interface CoingeckoTokenPriceOptions {
  /** Onchain network id; omitted keeps COINGECKO_DEFAULT_NETWORK ('solana'). */
  network?: string
  /** include_market_cap: add usd_market_cap to each token. */
  includeMarketCap?: boolean
  /** mcap_fdv_fallback: fall back to FDV where market cap is missing. */
  mcapFdvFallback?: boolean
  /** include_24hr_vol: add usd_24h_vol. */
  include24hrVol?: boolean
  /** include_24hr_price_change: add usd_24h_change. */
  include24hrPriceChange?: boolean
  /** include_total_reserve_in_usd: add usd_total_reserve. */
  includeTotalReserveInUsd?: boolean
  /** include_inactive_source: also return prices for tokens on paused sources. */
  includeInactiveSource?: boolean
}

/**
 * Batch price lookup, Demo plan, up to COINGECKO_MAX_ADDRESSES (100) addresses
 * per request on the Analyst plan. A longer list is rejected with
 * ok: false before any upstream call: CoinGecko would answer HTTP 400 for it.
 */
export async function getTokenPrices(
  client: CoingeckoClient,
  addresses: readonly string[],
  options: CoingeckoTokenPriceOptions = {},
): Promise<CoingeckoResult<CoingeckoTokenPrices>> {
  const network = options.network ?? COINGECKO_DEFAULT_NETWORK
  let path: string
  try {
    path = `/onchain/simple/networks/${encodeURIComponent(network)}/token_price/${coingeckoAddressList(addresses)}`
  } catch (error) {
    if (error instanceof CoingeckoAddressLimitError) return { ok: false, reason: COINGECKO_BATCH_LIMIT_FAILURE }
    throw error
  }
  const query = dropUndefined({
    include_market_cap: options.includeMarketCap,
    mcap_fdv_fallback: options.mcapFdvFallback,
    include_24hr_vol: options.include24hrVol,
    include_24hr_price_change: options.include24hrPriceChange,
    include_total_reserve_in_usd: options.includeTotalReserveInUsd,
    include_inactive_source: options.includeInactiveSource,
  })
  return client.get(path, query, COINGECKO_TOKEN_PRICE_POLICY)
}
