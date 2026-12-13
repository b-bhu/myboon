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
import { COINGECKO_INVALID_INPUT_FAILURE, dropUndefined } from './helpers.js'
import {
  COINGECKO_TOKEN_HOLDERS_CHART_POLICY,
  COINGECKO_TOKEN_INFO_POLICY,
  COINGECKO_TOKEN_POOLS_POLICY,
  COINGECKO_TOKEN_POLICY,
  COINGECKO_TOKEN_RECENTLY_UPDATED_POLICY,
  COINGECKO_TOKEN_TOP_HOLDERS_POLICY,
} from './policies.js'
import type { CoingeckoOnchainPool } from './pools.js'
import type {
  CoingeckoPoolsInclude,
  CoingeckoPool,
  CoingeckoPoolIncluded,
  CoingeckoResourceIdentifier,
  CoingeckoSearchPoolsMeta,
} from './search.js'

/** GET /onchain/.../tokens/multi accepts at most 50 addresses per request. */
export const COINGECKO_TOKENS_MULTI_MAX_ADDRESSES = 50

/** top_holders caps: CoinGecko accepts at most 40 holders on Solana, 50 elsewhere. */
const TOP_HOLDERS_MAX_SOLANA = 40
const TOP_HOLDERS_MAX_OTHER = 50

// ---- shared resource shapes -------------------------------------------------

/** Image variants carried by the token info payloads (`image`). */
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
  image_url?: string | null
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
  total_supply?: string | null
  normalized_total_supply?: string | null
  market_cap_usd?: string | null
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

/** With include=top_pools, `included` holds pool resources (not tokens). */
export interface CoingeckoTokenResponse {
  data?: CoingeckoToken
  included?: CoingeckoOnchainPool[]
  meta?: CoingeckoTokenMeta
}

export interface CoingeckoTokensMultiResponse {
  data?: CoingeckoToken[]
  included?: CoingeckoOnchainPool[]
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
  image_url?: string | null
  banner_image_url?: string | null
  websites?: string[]
  farcaster_url?: string | null
  zora_url?: string | null
  gt_score_details?: { pool?: number; transaction?: number; creation?: number; info?: number; holders?: number }
  gt_verified?: boolean
  categories?: string[]
  gt_category_ids?: string[]
  holders?: CoingeckoTokenHolders
  /** e.g. "no"; read by token-safety. */
  mint_authority?: string | null
  /** e.g. "no"; read by token-safety. */
  freeze_authority?: string | null
  /** A string such as "unknown", not a boolean. */
  is_honeypot?: string | null
  is_nsfw?: boolean
  developer_address?: string | null
  developer_holding_percentage?: string | null
  /** Seen on info_recently_updated. */
  metadata_updated_at?: string
}

/** Holder count and distribution on token info; percentages are decimal strings. */
export interface CoingeckoTokenHolders {
  count?: number
  distribution_percentage?: { top_10?: string; '11_20'?: string; '21_40'?: string; rest?: string }
  last_updated?: string
}

/** relationships.pool on pool info tokens, relationships.network on info_recently_updated. */
export interface CoingeckoTokenInfoRelationships {
  pool?: { data?: CoingeckoResourceIdentifier }
  network?: { data?: CoingeckoResourceIdentifier }
}

export interface CoingeckoTokenInfo {
  id?: string
  type?: string
  attributes?: CoingeckoTokenInfoAttributes
  relationships?: CoingeckoTokenInfoRelationships
}

export interface CoingeckoTokenInfoResponse {
  data?: CoingeckoTokenInfo
}

/** A `type: "network"` resource embedded by info_recently_updated with include=network. */
export interface CoingeckoNetworkIncluded {
  id?: string
  type?: string
  attributes?: { name?: string; coingecko_asset_platform_id?: string }
}

export interface CoingeckoTokensInfoRecentlyUpdatedResponse {
  data?: CoingeckoTokenInfo[]
  included?: CoingeckoNetworkIncluded[]
}

/** Pools of one token: the same pool resource shape as searchPools. */
export interface CoingeckoTokenPoolsResponse {
  data?: CoingeckoPool[]
  included?: CoingeckoPoolIncluded[]
  meta?: CoingeckoSearchPoolsMeta
}

// ---- Beta holders payloads (live shapes, 2026-12-13); every field optional ----

/**
 * One top holder. The PnL fields and buy/sell counts were null for every
 * holder in the live BONK and JUP samples, so only their nullability is verified.
 */
export interface CoingeckoTopHolder {
  rank?: number
  address?: string
  label?: string | null
  amount?: string
  percentage?: string
  value?: string
  average_buy_price_usd?: string | null
  total_buy_count?: number | null
  total_sell_count?: number | null
  unrealized_pnl_usd?: string | null
  unrealized_pnl_percentage?: string | null
  realized_pnl_usd?: string | null
  realized_pnl_percentage?: string | null
  explorer_url?: string
}

/** `data` is one object; the holders sit under data.attributes.holders. */
export interface CoingeckoTokenTopHoldersResponse {
  data?: {
    id?: string
    type?: string // "top_holder"
    attributes?: { last_updated_at?: string; holders?: CoingeckoTopHolder[] }
  }
}

/** data.attributes.token_holders_list: [ISO timestamp, holder count] pairs. */
export interface CoingeckoTokenHoldersChartResponse {
  data?: {
    id?: string
    type?: string // "token_holders_snapshot"
    attributes?: { token_holders_list?: readonly (readonly [string, number])[] }
  }
  meta?: { token?: { name?: string; symbol?: string; coingecko_coin_id?: string | null; address?: string } }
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
    return { ok: false, reason: COINGECKO_INVALID_INPUT_FAILURE }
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
    return { ok: false, reason: COINGECKO_INVALID_INPUT_FAILURE }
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
