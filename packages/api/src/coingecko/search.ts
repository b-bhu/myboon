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
}

/** Percentage changes per time window; empty strings upstream mean "no data". */
export interface CoingeckoPoolPriceChange {
  m5?: string
  m15?: string
  h1?: string
  h6?: string
  h24?: string
}

export interface CoingeckoPoolAttributes {
  address?: string
  name?: string
  base_token_price_usd?: string
  quote_token_price_usd?: string
  base_token_price_nat_currency?: string
  quote_token_price_nat_currency?: string
  base_token_price_quote_token?: string
  quote_token_price_base_token?: string
  pool_created_at?: string
  fdv_usd?: string
  market_cap_usd?: string
  price_change_percentage?: CoingeckoPoolPriceChange
  transactions?: Record<string, CoingeckoPoolTransactions>
  volume_usd?: Record<string, string>
  reserve_in_usd?: string
}

export interface CoingeckoPool {
  id?: string
  type?: string
  attributes?: CoingeckoPoolAttributes
}

/** Shapes of the `included` array: tokens (and dexes, via `name`). */
export interface CoingeckoPoolIncludedAttributes {
  address?: string
  name?: string
  symbol?: string
  coingecko_coin_id?: string | null
  image_url?: string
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
