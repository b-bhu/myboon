// #1207: typed CoinGecko onchain simple token price:
// GET /onchain/simple/networks/{network}/token_price/{addresses}
// Returns CoingeckoResult; never throws for an upstream problem. The response
// is JSON:API: data.attributes holds address -> decimal-string maps, one per
// requested metric (token_prices always, the others only with their include
// flag). Every field is optional. Unknown addresses are silently dropped upstream.
import type { CoingeckoClient, CoingeckoResult } from './client.js'
import {
  COINGECKO_INVALID_INPUT_FAILURE,
  COINGECKO_DEFAULT_NETWORK,
  CoingeckoAddressLimitError,
  coingeckoAddressList,
  dropUndefined,
} from './helpers.js'
import { COINGECKO_TOKEN_PRICE_POLICY } from './policies.js'

/** Address -> decimal string (USD); parse with parseDecimal. */
export type CoingeckoPriceMap = Record<string, string | null>

/** GET /onchain/simple/networks/{network}/token_price/{addresses} (live shape, 2026-12-13). */
export interface CoingeckoTokenPrices {
  data?: {
    id?: string
    type?: string // "simple_token_price"
    attributes?: {
      token_prices?: CoingeckoPriceMap
      /** Only with include_market_cap. */
      market_cap_usd?: CoingeckoPriceMap
      /** Only with include_24hr_vol. */
      h24_volume_usd?: CoingeckoPriceMap
      /** Only with include_24hr_price_change. */
      h24_price_change_percentage?: CoingeckoPriceMap
      /** Only with include_total_reserve_in_usd. */
      total_reserve_in_usd?: CoingeckoPriceMap
    }
  }
}

export interface CoingeckoTokenPriceOptions {
  /** Onchain network id; omitted keeps COINGECKO_DEFAULT_NETWORK ('solana'). */
  network?: string
  /** include_market_cap: add data.attributes.market_cap_usd. */
  includeMarketCap?: boolean
  /** mcap_fdv_fallback: fall back to FDV where market cap is missing. */
  mcapFdvFallback?: boolean
  /** include_24hr_vol: add data.attributes.h24_volume_usd. */
  include24hrVol?: boolean
  /** include_24hr_price_change: add data.attributes.h24_price_change_percentage. */
  include24hrPriceChange?: boolean
  /** include_total_reserve_in_usd: add data.attributes.total_reserve_in_usd. */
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
    if (error instanceof CoingeckoAddressLimitError) return { ok: false, reason: COINGECKO_INVALID_INPUT_FAILURE }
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
