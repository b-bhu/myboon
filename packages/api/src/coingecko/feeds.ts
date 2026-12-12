// #1210: typed CoinGecko new/trending pool feed and category endpoints (7
// functions):
//   GET /onchain/networks/{network}/new_pools (Demo)
//   GET /onchain/networks/new_pools (Demo)
//   GET /onchain/networks/{network}/trending_pools (Demo)
//   GET /onchain/networks/trending_pools (Demo)
//   GET /onchain/pools/trending_search (Analyst+; at most 10 pools, default 4)
//   GET /onchain/categories (Analyst+; 50 categories per page)
//   GET /onchain/categories/{category_id}/pools (Analyst+; up to 20 pools per page)
// Returns CoingeckoResult; never throws for an upstream problem. `network`
// stays a parameter (MyBoon callers pass 'solana'). The new-pools endpoints
// cover pools created in the past 48 hours. trending_search's pool count is
// rejected before any upstream call when it exceeds 10. The categories
// payloads are Beta/partial: every attribute field is optional and nothing
// here shapes the data, so empty results and missing fields never throw.
import type { CoingeckoClient, CoingeckoResult } from './client.js'
import { COINGECKO_BATCH_LIMIT_FAILURE, dropUndefined } from './helpers.js'
import {
  COINGECKO_CATEGORIES_POLICY,
  COINGECKO_CATEGORY_POOLS_POLICY,
  COINGECKO_NEW_POOLS_POLICY,
  COINGECKO_TRENDING_POOLS_POLICY,
  COINGECKO_TRENDING_SEARCH_POLICY,
} from './policies.js'
import type { CoingeckoPoolsListResponse } from './pools.js'
import type { CoingeckoPoolsInclude } from './search.js'

/** GET /onchain/pools/trending_search accepts at most 10 pools per request. */
export const COINGECKO_TRENDING_SEARCH_MAX_POOLS = 10

// ---- response shapes ----------------------------------------------------------

/** GET /onchain/networks/{network}/new_pools and /onchain/networks/new_pools. */
export type CoingeckoNewPoolsResponse = CoingeckoPoolsListResponse

/** GET /onchain/networks/{network}/trending_pools and /onchain/networks/trending_pools. */
export type CoingeckoTrendingPoolsResponse = CoingeckoPoolsListResponse

/** GET /onchain/pools/trending_search. */
export type CoingeckoTrendingSearchResponse = CoingeckoPoolsListResponse

/** GET /onchain/categories/{category_id}/pools. */
export type CoingeckoCategoryPoolsResponse = CoingeckoPoolsListResponse

/**
 * Attributes of a /onchain/categories resource: USD amounts and percentages as
 * strings (matching the other onchain resources), traffic counters as numbers.
 */
export interface CoingeckoCategoryAttributes {
  id_gecko_id?: string
  rank?: number
  name?: string
  subcategories?: string[]
  market_cap_usd?: string
  market_cap_change_percentage_24h_usd?: string
  h1_volume_usd?: string
  h6_volume_usd?: string
  h12_volume_usd?: string
  h24_volume_usd?: string
  h1_price_change_percentage_usd?: string
  h6_price_change_percentage_usd?: string
  h12_price_change_percentage_usd?: string
  h24_price_change_percentage_usd?: string
  h1_tx_count?: number
  h6_tx_count?: number
  h12_tx_count?: number
  h24_tx_count?: number
  fdv_usd?: string
  reserve_in_usd?: string
  dexes_count?: number
}

/** One category resource from GET /onchain/categories. */
export interface CoingeckoCategory {
  id?: string
  type?: string
  attributes?: CoingeckoCategoryAttributes
}

/** GET /onchain/categories: one page of up to 50 category resources. */
export interface CoingeckoCategoriesResponse {
  data?: CoingeckoCategory[]
}

// ---- query options and functions ---------------------------------------------

/** Options of GET /onchain/networks/{network}/new_pools and /onchain/networks/new_pools. */
export interface CoingeckoNewPoolsOptions {
  /** Which related resources the response should include. */
  include?: readonly CoingeckoPoolsInclude[]
  /** 1-based page; passed through uncapped. */
  page?: number
  /** include_gt_community_data: also carry GeckoTerminal community data. */
  includeGtCommunityData?: boolean
}

/** Time window the trending ranking is based on. */
export type CoingeckoTrendingPoolsDuration = '5m' | '1h' | '6h' | '24h'

/** Options of GET /onchain/networks/{network}/trending_pools and /onchain/networks/trending_pools. */
export interface CoingeckoTrendingPoolsOptions {
  /** Which related resources the response should include. */
  include?: readonly CoingeckoPoolsInclude[]
  /** 1-based page; passed through uncapped. */
  page?: number
  /** Ranking window; defaults upstream to 24h. */
  duration?: CoingeckoTrendingPoolsDuration
  /** include_gt_community_data: also carry GeckoTerminal community data. */
  includeGtCommunityData?: boolean
}

/** Options of GET /onchain/pools/trending_search. */
export interface CoingeckoTrendingSearchOptions {
  /** Which related resources the response should include. */
  include?: readonly CoingeckoPoolsInclude[]
  /** Number of pools, at most 10; upstream defaults to 4 when omitted. */
  pools?: number
}

/** Sort values of GET /onchain/categories. */
export type CoingeckoCategoriesSort =
  | 'h1_volume_percentage_desc'
  | 'h6_volume_percentage_desc'
  | 'h12_volume_percentage_desc'
  | 'h24_tx_count_desc'
  | 'h24_volume_usd_desc'
  | 'fdv_usd_desc'
  | 'reserve_in_usd_desc'

/** Options of GET /onchain/categories. */
export interface CoingeckoCategoriesOptions {
  /** 1-based page; upstream returns 50 categories per page. */
  page?: number
  sort?: CoingeckoCategoriesSort
}

/** Sort values of GET /onchain/categories/{category_id}/pools. */
export type CoingeckoCategoryPoolsSort =
  | 'm5_trending'
  | 'h1_trending'
  | 'h6_trending'
  | 'h24_trending'
  | 'h24_tx_count_desc'
  | 'h24_volume_usd_desc'
  | 'pool_created_at_desc'
  | 'h24_price_change_percentage_desc'

/** Options of GET /onchain/categories/{category_id}/pools. */
export interface CoingeckoCategoryPoolsOptions {
  /** Which related resources the response should include. */
  include?: readonly CoingeckoPoolsInclude[]
  /** 1-based page; upstream returns at most 20 pools per page. */
  page?: number
  sort?: CoingeckoCategoryPoolsSort
}

/** Comma-joins a list param, dropping it entirely when empty or undefined. */
function joinList(values: readonly string[] | undefined): string | undefined {
  return values && values.length > 0 ? values.join(',') : undefined
}

export async function getNetworkNewPools(
  client: CoingeckoClient,
  network: string,
  options: CoingeckoNewPoolsOptions = {},
): Promise<CoingeckoResult<CoingeckoNewPoolsResponse>> {
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/new_pools`,
    dropUndefined({
      include: joinList(options.include),
      page: options.page,
      include_gt_community_data: options.includeGtCommunityData,
    }),
    COINGECKO_NEW_POOLS_POLICY,
  )
}

export async function getNewPools(
  client: CoingeckoClient,
  options: CoingeckoNewPoolsOptions = {},
): Promise<CoingeckoResult<CoingeckoNewPoolsResponse>> {
  return client.get(
    '/onchain/networks/new_pools',
    dropUndefined({
      include: joinList(options.include),
      page: options.page,
      include_gt_community_data: options.includeGtCommunityData,
    }),
    COINGECKO_NEW_POOLS_POLICY,
  )
}

export async function getNetworkTrendingPools(
  client: CoingeckoClient,
  network: string,
  options: CoingeckoTrendingPoolsOptions = {},
): Promise<CoingeckoResult<CoingeckoTrendingPoolsResponse>> {
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/trending_pools`,
    dropUndefined({
      include: joinList(options.include),
      page: options.page,
      duration: options.duration,
      include_gt_community_data: options.includeGtCommunityData,
    }),
    COINGECKO_TRENDING_POOLS_POLICY,
  )
}

export async function getTrendingPools(
  client: CoingeckoClient,
  options: CoingeckoTrendingPoolsOptions = {},
): Promise<CoingeckoResult<CoingeckoTrendingPoolsResponse>> {
  return client.get(
    '/onchain/networks/trending_pools',
    dropUndefined({
      include: joinList(options.include),
      page: options.page,
      duration: options.duration,
      include_gt_community_data: options.includeGtCommunityData,
    }),
    COINGECKO_TRENDING_POOLS_POLICY,
  )
}

export async function getTrendingPoolSearch(
  client: CoingeckoClient,
  options: CoingeckoTrendingSearchOptions = {},
): Promise<CoingeckoResult<CoingeckoTrendingSearchResponse>> {
  if (options.pools !== undefined && options.pools > COINGECKO_TRENDING_SEARCH_MAX_POOLS) {
    return { ok: false, reason: COINGECKO_BATCH_LIMIT_FAILURE }
  }
  return client.get(
    '/onchain/pools/trending_search',
    dropUndefined({
      include: joinList(options.include),
      pools: options.pools,
    }),
    COINGECKO_TRENDING_SEARCH_POLICY,
  )
}

export async function getCategories(
  client: CoingeckoClient,
  options: CoingeckoCategoriesOptions = {},
): Promise<CoingeckoResult<CoingeckoCategoriesResponse>> {
  return client.get(
    '/onchain/categories',
    dropUndefined({
      page: options.page,
      sort: options.sort,
    }),
    COINGECKO_CATEGORIES_POLICY,
  )
}

export async function getCategoryPools(
  client: CoingeckoClient,
  categoryId: string,
  options: CoingeckoCategoryPoolsOptions = {},
): Promise<CoingeckoResult<CoingeckoCategoryPoolsResponse>> {
  return client.get(
    `/onchain/categories/${encodeURIComponent(categoryId)}/pools`,
    dropUndefined({
      include: joinList(options.include),
      page: options.page,
      sort: options.sort,
    }),
    COINGECKO_CATEGORY_POOLS_POLICY,
  )
}
