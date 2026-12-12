// #1208: typed CoinGecko token and holder endpoints (7 functions):
//   GET /onchain/networks/{network}/tokens/{address}
//   GET /onchain/networks/{network}/tokens/multi/{addresses}
//   GET /onchain/networks/{network}/tokens/{address}/info
//   GET /onchain/tokens/info_recently_updated
//   GET /onchain/networks/{network}/tokens/{token_address}/pools
//   GET /onchain/networks/{network}/tokens/{address}/top_holders   (Beta)
//   GET /onchain/networks/{network}/tokens/{token_address}/holders_chart (Beta)
// Returns CoingeckoResult; never throws for an upstream problem. `network` stays
// a parameter. The Beta endpoints may return partial or empty payloads: every
// field is optional and nothing here shapes the data, so nothing throws on it.
import type { CoingeckoClient, CoingeckoResult } from './client.js'
import { COINGECKO_BATCH_LIMIT_FAILURE, dropUndefined } from './helpers.js'
import {
  COINGECKO_TOKEN_HOLDERS_CHART_POLICY,
  COINGECKO_TOKEN_INFO_POLICY,
  COINGECKO_TOKEN_POOLS_POLICY,
  COINGECKO_TOKEN_POLICY,
  COINGECKO_TOKEN_RECENTLY_UPDATED_POLICY,
  COINGECKO_TOKEN_TOP_HOLDERS_POLICY,
} from './policies.js'
import type {
  CoingeckoPoolsInclude,
  CoingeckoPool,
  CoingeckoPoolIncluded,
  CoingeckoSearchPoolsMeta,
} from './search.js'

/** GET /onchain/.../tokens/multi accepts at most 50 addresses per request. */
export const COINGECKO_TOKENS_MULTI_MAX_ADDRESSES = 50

/** top_holders caps: CoinGecko accepts at most 40 holders on Solana, 50 elsewhere. */
const TOP_HOLDERS_MAX_SOLANA = 40
const TOP_HOLDERS_MAX_OTHER = 50

// ---- shared resource shapes -------------------------------------------------

/** A JSON:API resource reference, e.g. a related pool. */
export interface CoingeckoResourceIdentifier {
  id?: string
  type?: string
}

/** Image variants carried by the token payloads. */
export interface CoingeckoTokenImage {
  large?: string
  small?: string
  thumb?: string
}

/** Percentage changes per window; empty strings upstream mean "no data". */
export interface CoingeckoTokenPriceChange {
  m5?: string
  m15?: string
  h1?: string
  h6?: string
  h24?: string
}

/** Attributes of GET /onchain/networks/{network}/tokens/{address} (and multi); all optional. */
export interface CoingeckoTokenAttributes {
  address?: string
  name?: string
  symbol?: string
  decimals?: number
  image_url?: CoingeckoTokenImage
  coingecko_coin_id?: string | null
  twitter_handle?: string | null
  telegram_handle?: string | null
  discord_url?: string | null
  website?: string | null
  github_repos?: string[] | null
  description?: string | null
  gt_score?: number | null
  gt_score_updated_at?: string | null
  web_slug?: string | null
  price_usd?: string | null
  price_change_percentage?: CoingeckoTokenPriceChange
  total_reserve_in_usd?: string | null
  mcap_usd?: string | null
  fdv_usd?: string | null
  market_cap_fdv_ratio?: number | null
  volume_usd?: Record<string, string>
  total_supply?: number | null
  circulating_supply?: number | null
  sentiment_votes_up_percentage?: number | null
  sentiment_votes_down_percentage?: number | null
  watchlist_portfolio_users?: number | null
  update_at?: string | null
}

export interface CoingeckoTokenRelationships {
  /** Present when the request used include=top_pools. */
  top_pools?: { data?: CoingeckoResourceIdentifier[] }
}

/** One token resource from the token detail / multi endpoints. */
export interface CoingeckoToken {
  id?: string
  type?: string
  attributes?: CoingeckoTokenAttributes
  relationships?: CoingeckoTokenRelationships
}

export interface CoingeckoTokenMeta {
  base?: CoingeckoResourceIdentifier
}

export interface CoingeckoTokenResponse {
  data?: CoingeckoToken
  included?: CoingeckoPoolIncluded[]
  meta?: CoingeckoTokenMeta
}

export interface CoingeckoTokensMultiResponse {
  data?: CoingeckoToken[]
  included?: CoingeckoPoolIncluded[]
  meta?: CoingeckoTokenMeta
}

/** Attributes of GET /onchain/.../tokens/{address}/info; all optional. */
export interface CoingeckoTokenInfoAttributes {
  address?: string
  name?: string
  symbol?: string
  decimals?: number
  image?: CoingeckoTokenImage
  coingecko_coin_id?: string | null
  twitter_handle?: string | null
  telegram_handle?: string | null
  discord_url?: string | null
  website?: string | null
  github_repos?: string[] | null
  description?: string | null
  gt_score?: number | null
  gt_score_updated_at?: string | null
  watchlist_portfolio_users?: number | null
  sentiment_votes_up_percentage?: number | null
  sentiment_votes_down_percentage?: number | null
  update_at?: string | null
  total_transactions?: number | null
  total_web_users?: number | null
  total_dapps?: number | null
}

export interface CoingeckoTokenInfo {
  id?: string
  type?: string
  attributes?: CoingeckoTokenInfoAttributes
}

export interface CoingeckoTokenInfoResponse {
  data?: CoingeckoTokenInfo
}

export interface CoingeckoTokensInfoRecentlyUpdatedResponse {
  data?: CoingeckoTokenInfo[]
}

/** Pools of one token: the same pool resource shape as searchPools. */
export interface CoingeckoTokenPoolsResponse {
  data?: CoingeckoPool[]
  included?: CoingeckoPoolIncluded[]
  meta?: CoingeckoSearchPoolsMeta
}

// ---- Beta holders payloads: fields optional, shape still evolving upstream ----

/** Per-holder PnL returned when include_pnl_details is set (Beta). */
export interface CoingeckoTokenHolderPnl {
  usd?: number
  usd_pct?: number
  nat_currency?: number
  nat_currency_pct?: number
  nat_currency_symbol?: string
}

export interface CoingeckoTokenTopHolder {
  address?: string
  rank?: number
  share_percentage?: number
  share_percentage_str?: string
  timestamp?: string | number
  pnl?: CoingeckoTokenHolderPnl
}

export interface CoingeckoTokenTopHoldersResponse {
  data?: CoingeckoTokenTopHolder[]
}

export interface CoingeckoTokenHoldersChartPoint {
  timestamp?: string | number
  /** Point value: the upstream field name is still evolving (Beta), so both spellings stay optional. */
  holders?: number
  holder_count?: number
}

export interface CoingeckoTokenHoldersChartResponse {
  data?: CoingeckoTokenHoldersChartPoint[]
}

// ---- query options and functions -------------------------------------------

/** Valid `include` value for the token detail / multi endpoints. */
export type CoingeckoTokenInclude = 'top_pools'

export interface CoingeckoTokenOptions {
  /** include=top_pools also embeds the token's top pools. */
  include?: CoingeckoTokenInclude
  /** include_composition; only valid together with include=top_pools. */
  includeComposition?: boolean
  /** include_inactive_source: also return pools on paused sources. */
  includeInactiveSource?: boolean
}

export async function getToken(
  client: CoingeckoClient,
  network: string,
  address: string,
  options: CoingeckoTokenOptions = {},
): Promise<CoingeckoResult<CoingeckoTokenResponse>> {
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(address)}`,
    dropUndefined({
      include: options.include,
      include_composition: options.includeComposition,
      include_inactive_source: options.includeInactiveSource,
    }),
    COINGECKO_TOKEN_POLICY,
  )
}

export async function getTokensMulti(
  client: CoingeckoClient,
  network: string,
  addresses: readonly string[],
  options: CoingeckoTokenOptions = {},
): Promise<CoingeckoResult<CoingeckoTokensMultiResponse>> {
  if (addresses.length > COINGECKO_TOKENS_MULTI_MAX_ADDRESSES) {
    return { ok: false, reason: COINGECKO_BATCH_LIMIT_FAILURE }
  }
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/tokens/multi/${addresses
      .map((address) => encodeURIComponent(address))
      .join(',')}`,
    dropUndefined({
      include: options.include,
      include_composition: options.includeComposition,
      include_inactive_source: options.includeInactiveSource,
    }),
    COINGECKO_TOKEN_POLICY,
  )
}

/** No query parameters; the info payload (already called by token-safety) sits behind 1h/24h. */
export async function getTokenInfo(
  client: CoingeckoClient,
  network: string,
  address: string,
): Promise<CoingeckoResult<CoingeckoTokenInfoResponse>> {
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(address)}/info`,
    {},
    COINGECKO_TOKEN_INFO_POLICY,
  )
}

/** Valid `include` value for info_recently_updated. */
export type CoingeckoTokensInfoInclude = 'network'

export interface CoingeckoTokensInfoRecentlyUpdatedOptions {
  /** include=network also embeds the related network resources. */
  include?: CoingeckoTokensInfoInclude
  /** network: filter the recently updated tokens to one network. */
  network?: string
}

/** Returns the 100 most recently updated tokens (Demo plan). */
export async function getTokensInfoRecentlyUpdated(
  client: CoingeckoClient,
  options: CoingeckoTokensInfoRecentlyUpdatedOptions = {},
): Promise<CoingeckoResult<CoingeckoTokensInfoRecentlyUpdatedResponse>> {
  return client.get(
    '/onchain/tokens/info_recently_updated',
    dropUndefined({ include: options.include, network: options.network }),
    COINGECKO_TOKEN_RECENTLY_UPDATED_POLICY,
  )
}

export type CoingeckoTokenPoolsSort =
  | 'h24_volume_usd_liquidity_desc'
  | 'h24_tx_count_desc'
  | 'h24_volume_usd_desc'

export interface CoingeckoTokenPoolsOptions {
  /** Which related resources the response should include. */
  include?: readonly CoingeckoPoolsInclude[]
  includeInactiveSource?: boolean
  /** 1-based page; passed through uncapped. */
  page?: number
  sort?: CoingeckoTokenPoolsSort
  includeGtCommunityData?: boolean
}

export async function getTokenPools(
  client: CoingeckoClient,
  network: string,
  address: string,
  options: CoingeckoTokenPoolsOptions = {},
): Promise<CoingeckoResult<CoingeckoTokenPoolsResponse>> {
  const { include } = options
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(address)}/pools`,
    dropUndefined({
      include: include && include.length > 0 ? include.join(',') : undefined,
      include_inactive_source: options.includeInactiveSource,
      page: options.page,
      sort: options.sort,
      include_gt_community_data: options.includeGtCommunityData,
    }),
    COINGECKO_TOKEN_POOLS_POLICY,
  )
}

export interface CoingeckoTokenTopHoldersOptions {
  /**
   * holders: how many top holders to return. Capped at 40 on Solana and 50
   * elsewhere; a larger value is rejected here, before any upstream call
   * (CoinGecko would answer HTTP 400 for it).
   */
  holders?: number
  includePnlDetails?: boolean
}

export async function getTokenTopHolders(
  client: CoingeckoClient,
  network: string,
  address: string,
  options: CoingeckoTokenTopHoldersOptions = {},
): Promise<CoingeckoResult<CoingeckoTokenTopHoldersResponse>> {
  const { holders } = options
  const maxHolders = network === 'solana' ? TOP_HOLDERS_MAX_SOLANA : TOP_HOLDERS_MAX_OTHER
  if (holders !== undefined && holders > maxHolders) {
    return { ok: false, reason: COINGECKO_BATCH_LIMIT_FAILURE }
  }
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(address)}/top_holders`,
    dropUndefined({ holders, include_pnl_details: options.includePnlDetails }),
    COINGECKO_TOKEN_TOP_HOLDERS_POLICY,
  )
}

export type CoingeckoTokenHoldersChartDays = '7' | '30' | 'max'

export interface CoingeckoTokenHoldersChartOptions {
  days?: CoingeckoTokenHoldersChartDays
}

export async function getTokenHoldersChart(
  client: CoingeckoClient,
  network: string,
  address: string,
  options: CoingeckoTokenHoldersChartOptions = {},
): Promise<CoingeckoResult<CoingeckoTokenHoldersChartResponse>> {
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(address)}/holders_chart`,
    dropUndefined({ days: options.days }),
    COINGECKO_TOKEN_HOLDERS_CHART_POLICY,
  )
}
