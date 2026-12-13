// #1207: typed CoinGecko onchain pool search:
// GET /onchain/search/pools
// Returns CoingeckoResult; never throws for an upstream problem. Beta
// responses may be empty or partial: every field is optional and absent `data`
// is fine. `page` passes through uncapped (past page 10 is an Analyst-plan
// concern upstream).
import type { CoingeckoClient, CoingeckoResult } from './client.js'
import { dropUndefined } from './helpers.js'
import { COINGECKO_SEARCH_POOLS_POLICY } from './policies.js'

/** Buy/sell counters for one time window. */
export interface CoingeckoPoolTransactions {
  buys?: number
  sells?: number
  buyers?: number
  sellers?: number
  unique_traders?: number
}

/** Percentage changes per time window; empty strings upstream mean "no data". */
export interface CoingeckoPoolPriceChange {
  m5?: string
  m15?: string
  m30?: string
  h1?: string
  h6?: string
  h24?: string
}

/** A JSON:API resource reference, e.g. a pool's base token or dex. */
export interface CoingeckoResourceIdentifier {
  id?: string
  type?: string
}

/** Relationships of a pool resource (base/quote token, dex, and network on cross-network lists). */
export interface CoingeckoPoolRelationships {
  base_token?: { data?: CoingeckoResourceIdentifier }
  quote_token?: { data?: CoingeckoResourceIdentifier }
  dex?: { data?: CoingeckoResourceIdentifier }
  network?: { data?: CoingeckoResourceIdentifier }
}

export interface CoingeckoPoolAttributes {
  address?: string
  name?: string
  base_token_price_usd?: string
  quote_token_price_usd?: string
  /** null seen live on brand-new pools (new_pools lists, 2026-12-13). */
  base_token_price_native_currency?: string | null
  quote_token_price_native_currency?: string | null
  base_token_price_quote_token?: string
  quote_token_price_base_token?: string | null
  pool_created_at?: string
  fdv_usd?: string | null
  market_cap_usd?: string | null
  price_change_percentage?: CoingeckoPoolPriceChange
  transactions?: Record<string, CoingeckoPoolTransactions>
  volume_usd?: Record<string, string>
  /** null seen live on young pools in the network and cross-network new-pools lists. */
  reserve_in_usd?: string | null
}

export interface CoingeckoPool {
  id?: string
  type?: string
  attributes?: CoingeckoPoolAttributes
  relationships?: CoingeckoPoolRelationships
}

/**
 * Shapes of the `included` array: tokens, dexes (`name` only) and networks
 * (`name`, `coingecko_asset_platform_id`); token-only fields are absent on
 * dex and network resources.
 */
export interface CoingeckoPoolIncludedAttributes {
  address?: string
  name?: string
  symbol?: string
  decimals?: number
  coingecko_coin_id?: string | null
  image_url?: string | null
  coingecko_asset_platform_id?: string
}

export interface CoingeckoPoolIncluded {
  id?: string
  type?: string
  attributes?: CoingeckoPoolIncludedAttributes
}

export interface CoingeckoSearchPoolsMeta {
  base?: string
  total?: number
  n_pages?: number
  page?: number
}

export interface CoingeckoSearchPoolsResponse {
  data?: CoingeckoPool[]
  included?: CoingeckoPoolIncluded[]
  meta?: CoingeckoSearchPoolsMeta
}

/** Valid `include` values; joined into the comma-separated query param. */
export type CoingeckoPoolsInclude = 'base_token' | 'quote_token' | 'dex'

export interface CoingeckoSearchPoolsOptions {
  /** Free-text pool search string. */
  query?: string
  /** Onchain network filter; omitted searches across networks. */
  network?: string
  /** Which related resources the response should include. */
  include?: readonly CoingeckoPoolsInclude[]
  /** 1-based page; passed through uncapped, past page 10 needs the Analyst plan upstream. */
  page?: number
}

export async function searchPools(
  client: CoingeckoClient,
  options: CoingeckoSearchPoolsOptions = {},
): Promise<CoingeckoResult<CoingeckoSearchPoolsResponse>> {
  const { query, network, include, page } = options
  return client.get(
    '/onchain/search/pools',
    dropUndefined({
      query,
      network,
      include: include && include.length > 0 ? include.join(',') : undefined,
      page,
    }),
    COINGECKO_SEARCH_POOLS_POLICY,
  )
}
