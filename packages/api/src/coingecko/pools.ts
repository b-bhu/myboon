// #1209: typed CoinGecko pool and megafilter endpoints (6 functions):
//   GET /onchain/networks/{network}/pools/{address}
//   GET /onchain/networks/{network}/pools/multi/{addresses} (50 addresses max)
//   GET /onchain/networks/{network}/pools/{pool_address}/info
//   GET /onchain/networks/{network}/pools
//   GET /onchain/networks/{network}/dexes/{dex}/pools
//   GET /onchain/pools/megafilter (Analyst+; 20 pools per page, 50 quote tokens max)
// Returns CoingeckoResult; never throws for an upstream problem. `network`
// stays a parameter (MyBoon callers pass 'solana'). Batch limits are rejected
// before any upstream call. The info endpoint's Beta payload may be partial:
// every field is optional and nothing here shapes the data, so nothing throws.
import type { CoingeckoClient, CoingeckoResult } from './client.js'
import { COINGECKO_INVALID_INPUT_FAILURE, dropUndefined, joinList } from './helpers.js'
import {
  COINGECKO_DEX_POOLS_POLICY,
  COINGECKO_MEGAFILTER_POLICY,
  COINGECKO_NETWORK_POOLS_POLICY,
  COINGECKO_POOL_INFO_POLICY,
  COINGECKO_POOL_POLICY,
} from './policies.js'
import type {
  CoingeckoPoolAttributes,
  CoingeckoPoolIncluded,
  CoingeckoPoolPriceChange,
  CoingeckoPoolRelationships,
  CoingeckoPoolsInclude,
  CoingeckoPoolTransactions,
  CoingeckoSearchPoolsMeta,
} from './search.js'
import type { CoingeckoTokenInfo } from './tokens.js'

/** GET /onchain/.../pools/multi accepts at most 50 pool addresses per request. */
export const COINGECKO_POOLS_MULTI_MAX_ADDRESSES = 50

/** megafilter quote_token_addresses accepts at most 50 addresses. */
export const COINGECKO_MEGAFILTER_MAX_QUOTE_TOKEN_ADDRESSES = 50

// ---- shared pool resource shapes --------------------------------------------

/** Alias kept for callers: the base search shape already carries m30 (live on every pool list). */
export type CoingeckoOnchainPoolPriceChange = CoingeckoPoolPriceChange

/** Alias kept for callers: the base search shape already carries unique_traders. */
export type CoingeckoOnchainPoolTransactions = CoingeckoPoolTransactions

/** Launchpad progress reported for pump.fun-style pools. */
export interface CoingeckoPoolLaunchpadDetails {
  graduation_percentage?: number
  completed?: boolean
  completed_at?: string | null
  migrated_destination_pool_address?: string | null
}

/**
 * Attributes of the on-chain pool resource carried by pool detail / multi /
 * per-network / per-dex / megafilter: the search-pools shape plus the detail
 * fields (balances, pool_name, launchpad details and the volume breakdown that
 * include_volume_breakdown adds), plus the per-endpoint extras seen live:
 * token_price_usd (token pools), h24_volume_usd / h24_tx_count (category pools,
 * which carry no transactions / volume_usd maps) and trending_rank (trending
 * search, which returns a reduced pool). All optional.
 */
export interface CoingeckoOnchainPoolAttributes extends CoingeckoPoolAttributes {
  base_token_balance?: string
  base_token_liquidity_usd?: string
  quote_token_balance?: string
  quote_token_liquidity_usd?: string
  pool_name?: string
  pool_fee_percentage?: string | null
  net_buy_volume_usd?: Record<string, string>
  buy_volume_usd?: Record<string, string>
  sell_volume_usd?: Record<string, string>
  locked_liquidity_percentage?: string | null
  launchpad_details?: CoingeckoPoolLaunchpadDetails
  token_price_usd?: string | null
  h24_volume_usd?: string | null
  h24_tx_count?: number
  trending_rank?: number
}

/** One on-chain pool resource from every Unit 3 pools endpoint. */
export interface CoingeckoOnchainPool {
  id?: string
  type?: string
  attributes?: CoingeckoOnchainPoolAttributes
  relationships?: CoingeckoPoolRelationships
}

/** GET /onchain/networks/{network}/pools/{address}: one pool plus included resources. */
export interface CoingeckoPoolResponse {
  data?: CoingeckoOnchainPool
  included?: CoingeckoPoolIncluded[]
}

/** GET /onchain/networks/{network}/pools/multi/{addresses}. */
export interface CoingeckoPoolsMultiResponse {
  data?: CoingeckoOnchainPool[]
  included?: CoingeckoPoolIncluded[]
}

/** List shape shared by the per-network, per-dex and megafilter pools endpoints. */
export interface CoingeckoPoolsListResponse {
  data?: CoingeckoOnchainPool[]
  included?: CoingeckoPoolIncluded[]
  meta?: CoingeckoSearchPoolsMeta
}

/** The `type: "pool"` resource GET .../pools/{pool_address}/info embeds with include=pool. */
export interface CoingeckoPoolInfoIncludedPool {
  id?: string
  type?: string
  attributes?: {
    base_token_address?: string
    quote_token_address?: string
    sentiment_vote_positive_percentage?: number
    sentiment_vote_negative_percentage?: number
    community_sus_report?: number
  }
}

/**
 * GET /onchain/.../pools/{pool_address}/info: `data` is the pool's two tokens
 * (token-info resources, each with relationships.pool); include=pool adds the
 * pool resource to `included`.
 */
export interface CoingeckoPoolInfoResponse {
  data?: CoingeckoTokenInfo[]
  included?: CoingeckoPoolInfoIncludedPool[]
}

// ---- query options and functions --------------------------------------------

/** Expands a range into the upstream `<field>_min` / `<field>_max` params (undefined dropped later). */
function rangeParams(
  field: string,
  range: CoingeckoMegafilterRange | undefined,
): Record<string, number | undefined> {
  if (!range) return {}
  return { [`${field}_min`]: range.min, [`${field}_max`]: range.max }
}

/** Options of GET /onchain/networks/{network}/pools/{address} and /pools/multi/{addresses}. */
export interface CoingeckoPoolOptions {
  /** Which related resources the response should include. */
  include?: readonly CoingeckoPoolsInclude[]
  /** include_volume_breakdown: also carry the per-window buy/sell/net volume fields. */
  includeVolumeBreakdown?: boolean
  /** include_composition: also carry the pool composition in the included resources. */
  includeComposition?: boolean
}

export async function getPool(
  client: CoingeckoClient,
  network: string,
  address: string,
  options: CoingeckoPoolOptions = {},
): Promise<CoingeckoResult<CoingeckoPoolResponse>> {
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(address)}`,
    dropUndefined({
      include: joinList(options.include),
      include_volume_breakdown: options.includeVolumeBreakdown,
      include_composition: options.includeComposition,
    }),
    COINGECKO_POOL_POLICY,
  )
}

export async function getPoolsMulti(
  client: CoingeckoClient,
  network: string,
  addresses: readonly string[],
  options: CoingeckoPoolOptions = {},
): Promise<CoingeckoResult<CoingeckoPoolsMultiResponse>> {
  if (addresses.length > COINGECKO_POOLS_MULTI_MAX_ADDRESSES) {
    return { ok: false, reason: COINGECKO_INVALID_INPUT_FAILURE }
  }
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/pools/multi/${addresses
      .map((address) => encodeURIComponent(address))
      .join(',')}`,
    dropUndefined({
      include: joinList(options.include),
      include_volume_breakdown: options.includeVolumeBreakdown,
      include_composition: options.includeComposition,
    }),
    COINGECKO_POOL_POLICY,
  )
}

/** Valid `include` value for the pool info endpoint. */
export type CoingeckoPoolInfoInclude = 'pool'

export interface CoingeckoPoolInfoOptions {
  /** include=pool also embeds the pool resource itself. */
  include?: CoingeckoPoolInfoInclude
}

export async function getPoolInfo(
  client: CoingeckoClient,
  network: string,
  poolAddress: string,
  options: CoingeckoPoolInfoOptions = {},
): Promise<CoingeckoResult<CoingeckoPoolInfoResponse>> {
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(poolAddress)}/info`,
    dropUndefined({ include: options.include }),
    COINGECKO_POOL_INFO_POLICY,
  )
}

export type CoingeckoNetworkPoolsSort = 'h24_tx_count_desc' | 'h24_volume_usd_desc'

export interface CoingeckoNetworkPoolsOptions {
  /** Which related resources the response should include. */
  include?: readonly CoingeckoPoolsInclude[]
  /** 1-based page; passed through uncapped. */
  page?: number
  sort?: CoingeckoNetworkPoolsSort
  /** include_gt_community_data: also carry GeckoTerminal community data. */
  includeGtCommunityData?: boolean
}

export async function getNetworkPools(
  client: CoingeckoClient,
  network: string,
  options: CoingeckoNetworkPoolsOptions = {},
): Promise<CoingeckoResult<CoingeckoPoolsListResponse>> {
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/pools`,
    dropUndefined({
      include: joinList(options.include),
      page: options.page,
      sort: options.sort,
      include_gt_community_data: options.includeGtCommunityData,
    }),
    COINGECKO_NETWORK_POOLS_POLICY,
  )
}

export async function getDexPools(
  client: CoingeckoClient,
  network: string,
  dex: string,
  options: CoingeckoNetworkPoolsOptions = {},
): Promise<CoingeckoResult<CoingeckoPoolsListResponse>> {
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/dexes/${encodeURIComponent(dex)}/pools`,
    dropUndefined({
      include: joinList(options.include),
      page: options.page,
      sort: options.sort,
      include_gt_community_data: options.includeGtCommunityData,
    }),
    COINGECKO_DEX_POOLS_POLICY,
  )
}

export type CoingeckoMegafilterSort =
  | 'm5_trending'
  | 'h1_trending'
  | 'h6_trending'
  | 'h24_trending'
  | 'h24_tx_count_desc'
  | 'h24_tx_count_asc'
  | 'h24_volume_usd_desc'
  | 'h24_volume_usd_asc'
  | 'm5_price_change_percentage_asc'
  | 'h1_price_change_percentage_asc'
  | 'h6_price_change_percentage_asc'
  | 'h24_price_change_percentage_asc'
  | 'm5_price_change_percentage_desc'
  | 'h1_price_change_percentage_desc'
  | 'h6_price_change_percentage_desc'
  | 'h24_price_change_percentage_desc'
  | 'fdv_usd_asc'
  | 'fdv_usd_desc'
  | 'reserve_in_usd_asc'
  | 'reserve_in_usd_desc'
  | 'price_asc'
  | 'price_desc'
  | 'pool_created_at_desc'

/** Time window for the tx_count / buys / sells / price_change_percentage metrics. */
export type CoingeckoMegafilterDuration = '5m' | '1h' | '6h' | '24h'

/** Filter options for the checks param, comma-joined upstream. */
export type CoingeckoMegafilterCheck = 'no_honeypot' | 'good_gt_score' | 'on_coingecko' | 'has_social'

/** `include` values of the megafilter endpoint (it also supports network). */
export type CoingeckoMegafilterInclude = 'base_token' | 'quote_token' | 'dex' | 'network'

/** Preset group of the quote token (rwa_stock today). */
export type CoingeckoMegafilterQuoteTokenPreset = 'rwa_stock'

/** Inclusive numeric bounds for one megafilter metric; passed as `<field>_min` / `<field>_max`. */
export interface CoingeckoMegafilterRange {
  min?: number
  max?: number
}

export interface CoingeckoMegafilterOptions {
  /** Network slugs to screen, comma-joined upstream. */
  networks?: readonly string[]
  /** DEX slugs; documented upstream against a single network only (rejected here with more than one). */
  dexes?: readonly string[]
  /** Quote token addresses to filter by, at most 50. */
  quoteTokenAddresses?: readonly string[]
  /** Quote-token preset group. */
  quoteTokenPreset?: CoingeckoMegafilterQuoteTokenPreset
  include?: readonly CoingeckoMegafilterInclude[]
  /** 1-based page; upstream returns at most 20 pools per page. */
  page?: number
  /** Defaults upstream to h6_trending. */
  sort?: CoingeckoMegafilterSort
  fdvUsd?: CoingeckoMegafilterRange
  reserveInUsd?: CoingeckoMegafilterRange
  h24VolumeUsd?: CoingeckoMegafilterRange
  /** Pool age in hours. */
  poolCreatedHour?: CoingeckoMegafilterRange
  txCount?: CoingeckoMegafilterRange
  txCountDuration?: CoingeckoMegafilterDuration
  buys?: CoingeckoMegafilterRange
  buysDuration?: CoingeckoMegafilterDuration
  sells?: CoingeckoMegafilterRange
  sellsDuration?: CoingeckoMegafilterDuration
  priceChangePercentage?: CoingeckoMegafilterRange
  priceChangePercentageDuration?: CoingeckoMegafilterDuration
  buyTaxPercentage?: CoingeckoMegafilterRange
  sellTaxPercentage?: CoingeckoMegafilterRange
  holderCount?: CoingeckoMegafilterRange
  top10HoldersPercentage?: CoingeckoMegafilterRange
  checks?: readonly CoingeckoMegafilterCheck[]
  /** With checks incl. no_honeypot: also include unknown honeypot tokens (no_honeypot is unsupported on Solana upstream). */
  includeUnknownHoneypotTokens?: boolean
}

function megafilterQuery(
  options: CoingeckoMegafilterOptions,
): Record<string, string | number | boolean | undefined> {
  return dropUndefined({
    networks: joinList(options.networks),
    dexes: joinList(options.dexes),
    quote_token_addresses: joinList(options.quoteTokenAddresses),
    quote_token_preset: options.quoteTokenPreset,
    include: joinList(options.include),
    page: options.page,
    sort: options.sort,
    ...rangeParams('fdv_usd', options.fdvUsd),
    ...rangeParams('reserve_in_usd', options.reserveInUsd),
    ...rangeParams('h24_volume_usd', options.h24VolumeUsd),
    ...rangeParams('pool_created_hour', options.poolCreatedHour),
    ...rangeParams('tx_count', options.txCount),
    tx_count_duration: options.txCountDuration,
    ...rangeParams('buys', options.buys),
    buys_duration: options.buysDuration,
    ...rangeParams('sells', options.sells),
    sells_duration: options.sellsDuration,
    ...rangeParams('price_change_percentage', options.priceChangePercentage),
    price_change_percentage_duration: options.priceChangePercentageDuration,
    ...rangeParams('buy_tax_percentage', options.buyTaxPercentage),
    ...rangeParams('sell_tax_percentage', options.sellTaxPercentage),
    ...rangeParams('holder_count', options.holderCount),
    ...rangeParams('top_10_holders_percentage', options.top10HoldersPercentage),
    checks: joinList(options.checks),
    include_unknown_honeypot_tokens: options.includeUnknownHoneypotTokens,
  })
}

export async function getMegafilterPools(
  client: CoingeckoClient,
  options: CoingeckoMegafilterOptions = {},
): Promise<CoingeckoResult<CoingeckoPoolsListResponse>> {
  if (
    options.quoteTokenAddresses !== undefined
    && options.quoteTokenAddresses.length > COINGECKO_MEGAFILTER_MAX_QUOTE_TOKEN_ADDRESSES
  ) {
    return { ok: false, reason: COINGECKO_INVALID_INPUT_FAILURE }
  }
  // dexes slugs are per-network: only a single network can use them.
  if (
    options.dexes !== undefined
    && options.dexes.length > 0
    && options.networks !== undefined
    && options.networks.length > 1
  ) {
    return { ok: false, reason: COINGECKO_INVALID_INPUT_FAILURE }
  }
  return client.get('/onchain/pools/megafilter', megafilterQuery(options), COINGECKO_MEGAFILTER_POLICY)
}
