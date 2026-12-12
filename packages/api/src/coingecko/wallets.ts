// #1212: typed CoinGecko wallet endpoint functions (4):
//   GET /onchain/wallets/{address}/pnl
//   GET /onchain/wallets/{address}/balances
//   GET /onchain/networks/{network}/wallets/{address}/trades
//   GET /onchain/networks/{network}/wallets/{address}/transfers
// Returns CoingeckoResult; never throws for an upstream problem. All four are
// Analyst+; pnl and balances take `networks` as a required query and every
// network in one call must belong to the same VM family (mixed families answer
// 400 upstream) — MyBoon callers pass ['solana']. Documented caps and window
// rules are rejected before any upstream call and map to the shared pre-call
// 400 failure, upstream_error: per-page caps (300 pnl/trades/transfers, 100
// balances), an empty network list, and a from/to pair that is one-sided,
// unparseable, inverted or wider than 30 days (omitting both covers the most
// recent 7 days upstream). Trades and transfers paginate by cursor
// (meta.next_cursor, null on the last page; an expired cursor is an upstream
// 400 — restart without cursor). Beta-style tolerance per #1205: every payload
// field is optional, `balance`/`amount` can be null while `balance_raw`/
// `amount_raw` are always present, and empty or partial payloads never throw.
// Native token transfers (SOL on Solana) are not supported upstream yet.
import type { CoingeckoClient, CoingeckoResult } from './client.js'
import { COINGECKO_BATCH_LIMIT_FAILURE, dropUndefined } from './helpers.js'
import {
  COINGECKO_WALLET_BALANCES_POLICY,
  COINGECKO_WALLET_PNL_POLICY,
  COINGECKO_WALLET_TRADES_POLICY,
  COINGECKO_WALLET_TRANSFERS_POLICY,
} from './policies.js'

/** GET /onchain/wallets/{address}/pnl accepts at most 300 rows per page (upstream default 100). */
export const COINGECKO_WALLET_PNL_MAX_PER_PAGE = 300

/** GET /onchain/wallets/{address}/balances accepts at most 100 rows per page (upstream default 50). */
export const COINGECKO_WALLET_BALANCES_MAX_PER_PAGE = 100

/** GET /onchain/.../wallets/{address}/trades accepts at most 300 rows per page (upstream default 100). */
export const COINGECKO_WALLET_TRADES_MAX_PER_PAGE = 300

/** GET /onchain/.../wallets/{address}/transfers accepts at most 300 rows per page (upstream default 100). */
export const COINGECKO_WALLET_TRANSFERS_MAX_PER_PAGE = 300

/** from/to windows span at most 30 days; wider ones are rejected before the call. */
export const COINGECKO_WALLET_MAX_WINDOW_MS = 30 * 24 * 60 * 60 * 1000

// ---- response shapes ----------------------------------------------------------

/**
 * GET /onchain/wallets/{address}/pnl and GET /onchain/wallets/{address}/balances
 * are Analyst+ endpoints: rows may be partial, so every field stays optional
 * and nothing here depends on it. The list endpoints (trades, transfers) get
 * the same tolerance; empty `data` is a normal payload, never an error.
 */

/** Per-network PnL summary inside a wallet PnL response. */
export interface CoingeckoWalletPnlNetworkStats {
  network?: string
  realized_pnl_usd?: string
  unrealized_pnl_usd?: string
  tokens?: number
}

/** Trading stats and PnL for one token inside a wallet PnL response. */
export interface CoingeckoWalletPnlTokenStats {
  network?: string
  address?: string
  name?: string
  symbol?: string
  decimals?: number
  realized_pnl_usd?: string
  unrealized_pnl_usd?: string | null
  average_buy_price_usd?: string
  average_sell_price_usd?: string
  total_buy_count?: number
  total_sell_count?: number
  total_buy_token_amount?: string
  total_sell_token_amount?: string
  total_buy_usd?: string
  total_sell_usd?: string
}

/** Attributes of GET /onchain/wallets/{address}/pnl. */
export interface CoingeckoWalletPnlAttributes {
  wallet_address?: string
  total_realized_pnl_usd?: string
  total_unrealized_pnl_usd?: string
  total_tokens?: number
  networks?: CoingeckoWalletPnlNetworkStats[]
  token_stats?: CoingeckoWalletPnlTokenStats[]
}

/** GET /onchain/wallets/{address}/pnl: all-time and per-token PnL. */
export interface CoingeckoWalletPnlResponse {
  data?: {
    id?: string
    type?: string
    attributes?: CoingeckoWalletPnlAttributes
  }
}

/** Per-network holding summary inside a wallet balances response. */
export interface CoingeckoWalletBalancesNetworkStats {
  network?: string
  value_usd?: string
  holdings?: number
  last_updated_at?: string
}

/** One token holding inside a wallet balances response. */
export interface CoingeckoWalletHolding {
  network?: string
  address?: string
  token_type?: string
  name?: string
  symbol?: string
  decimals?: number
  coingecko_coin_id?: string | null
  /** Always present upstream; the full-precision `balance` can be null. */
  balance_raw?: string
  balance?: string | null
  price_usd?: string | null
  value_usd?: string | null
  h24_price_change_percentage?: string | null
  total_reserve_in_usd?: string | null
}

/** Attributes of GET /onchain/wallets/{address}/balances. */
export interface CoingeckoWalletBalancesAttributes {
  wallet_address?: string
  total_value_usd?: string
  total_holdings?: number
  networks?: CoingeckoWalletBalancesNetworkStats[]
  balances?: CoingeckoWalletHolding[]
}

/** GET /onchain/wallets/{address}/balances: one page of holdings. */
export interface CoingeckoWalletBalancesResponse {
  data?: {
    id?: string
    type?: string
    attributes?: CoingeckoWalletBalancesAttributes
  }
}

/** Attributes of one trade from the wallet trades endpoint. */
export interface CoingeckoWalletTradeAttributes {
  pool_address?: string
  pool_dex?: string
  block_number?: number
  block_timestamp?: string
  tx_hash?: string
  tx_from_address?: string
  kind?: string
  from_token_address?: string
  to_token_address?: string
  from_token_amount?: string
  to_token_amount?: string
  price_from_in_usd?: string
  price_to_in_usd?: string
  price_from_in_currency_token?: string
  price_to_in_currency_token?: string
  volume_in_usd?: string
  is_anomalous?: boolean
}

/** One trade resource from the wallet trades endpoint. */
export interface CoingeckoWalletTrade {
  id?: string
  type?: string
  attributes?: CoingeckoWalletTradeAttributes
}

/** GET /onchain/networks/{network}/wallets/{address}/trades: one page of trades. */
export interface CoingeckoWalletTradesResponse {
  data?: CoingeckoWalletTrade[]
  meta?: { next_cursor?: string | null }
}

/** Attributes of one token transfer from the wallet transfers endpoint. */
export interface CoingeckoWalletTransferAttributes {
  block_number?: number
  tx_hash?: string
  /** `in` when the queried wallet received, `out` when it sent. */
  direction?: string
  token_address?: string
  /** Always present upstream; the full-precision `amount` can be null. */
  amount_raw?: string
  amount?: string | null
  block_timestamp?: string
  from_address?: string
  to_address?: string
  name?: string
  symbol?: string
  decimals?: number
}

/** One transfer resource from the wallet transfers endpoint. */
export interface CoingeckoWalletTransfer {
  id?: string
  type?: string
  attributes?: CoingeckoWalletTransferAttributes
}

/** GET /onchain/networks/{network}/wallets/{address}/transfers: one page of transfers. */
export interface CoingeckoWalletTransfersResponse {
  data?: CoingeckoWalletTransfer[]
  meta?: { next_cursor?: string | null }
}

// ---- query options and functions ---------------------------------------------

export type CoingeckoWalletPnlSort =
  | 'realized_pnl_usd_desc'
  | 'unrealized_pnl_usd_desc'
  | 'total_buy_usd_desc'
  | 'total_sell_usd_desc'

/** Options of GET /onchain/wallets/{address}/pnl. */
export interface CoingeckoWalletPnlOptions {
  sort?: CoingeckoWalletPnlSort
  page?: number
  /** Per-page cap, at most 300; upstream defaults to 100. */
  perPage?: number
}

/** Which field GET /onchain/wallets/{address}/balances ranks by. */
export type CoingeckoWalletBalancesSort = 'value_usd_desc' | 'value_usd_asc'

/** Native-token holding filter for the balances endpoint; native SOL itself is `native`. */
export type CoingeckoWalletTokenType = 'native' | 'non_native'

/** Options of GET /onchain/wallets/{address}/balances. */
export interface CoingeckoWalletBalancesOptions {
  sort?: CoingeckoWalletBalancesSort
  tokenType?: CoingeckoWalletTokenType
  valueUsdMin?: number
  reserveInUsdMin?: number
  page?: number
  /** Per-page cap, at most 100; upstream defaults to 50. */
  perPage?: number
}

/** Which side of a wallet transfer the queried wallet sits on. */
export type CoingeckoWalletTransferDirection = 'in' | 'out'

/** Options of GET /onchain/networks/{network}/wallets/{address}/trades. */
export interface CoingeckoWalletTradesOptions {
  /** Filter to trades involving this token address. */
  token?: string
  /**
   * ISO date string or unix timestamp; required together with `to`, the window
   * between them spans at most 30 days; omitting both covers the most recent
   * 7 days upstream.
   */
  from?: string | number
  to?: string | number
  includeAnomalous?: boolean
  cursor?: string
  /** Per-page cap, at most 300; upstream defaults to 100. */
  perPage?: number
}

/** Options of GET /onchain/networks/{network}/wallets/{address}/transfers. */
export interface CoingeckoWalletTransfersOptions {
  /** Filter to transfers of this token address. */
  token?: string
  /** Same paired-window rule as trades: together with `to`, at most 30 days. */
  from?: string | number
  to?: string | number
  direction?: CoingeckoWalletTransferDirection
  cursor?: string
  /** Per-page cap, at most 300; upstream defaults to 100. */
  perPage?: number
}

/** Comma-joins network ids for the required `networks` query, URL-encoding each id and keeping the commas raw. */
function walletNetworkList(networks: readonly string[]): string {
  return networks.map((network) => encodeURIComponent(network)).join(',')
}

/** ISO-8601 datetime or unix (seconds or milliseconds), or undefined if unreadable. */
function timestampMs(value: string | number): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? (value > 1e12 ? value : value * 1000) : undefined
  }
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  if (/^\d+$/.test(trimmed)) {
    const secondsOrMs = Number(trimmed)
    return secondsOrMs > 1e12 ? secondsOrMs : secondsOrMs * 1000
  }
  const parsed = Date.parse(trimmed)
  return Number.isNaN(parsed) ? undefined : parsed
}

/**
 * from/to validation shared by the trades and transfers endpoints: the pair
 * must come together (exactly one is an upstream 400), parse, keep `from` at
 * or before `to` and span at most 30 days. Omitting both is valid and means
 * the upstream default for trades (the most recent 7 days).
 */
function walletWindowOk(
  from: string | number | undefined,
  to: string | number | undefined,
): boolean {
  if (from === undefined && to === undefined) return true
  if (from === undefined || to === undefined) return false
  const fromMs = timestampMs(from)
  const toMs = timestampMs(to)
  if (fromMs === undefined || toMs === undefined || fromMs > toMs) return false
  return toMs - fromMs <= COINGECKO_WALLET_MAX_WINDOW_MS
}

/** Pre-call cap guard: perPage must sit at or below the endpoint's documented cap. */
function perPageOk(perPage: number | undefined, maxPerPage: number): boolean {
  return perPage === undefined || perPage <= maxPerPage
}

function rejectPreCall(): CoingeckoResult<never> {
  return { ok: false, reason: COINGECKO_BATCH_LIMIT_FAILURE }
}

export async function getWalletPnl(
  client: CoingeckoClient,
  address: string,
  networks: readonly string[],
  options: CoingeckoWalletPnlOptions = {},
): Promise<CoingeckoResult<CoingeckoWalletPnlResponse>> {
  if (networks.length === 0 || !perPageOk(options.perPage, COINGECKO_WALLET_PNL_MAX_PER_PAGE)) {
    return rejectPreCall()
  }
  return client.get(
    `/onchain/wallets/${encodeURIComponent(address)}/pnl`,
    dropUndefined({
      networks: walletNetworkList(networks),
      sort: options.sort,
      page: options.page,
      per_page: options.perPage,
    }),
    COINGECKO_WALLET_PNL_POLICY,
  )
}

export async function getWalletBalances(
  client: CoingeckoClient,
  address: string,
  networks: readonly string[],
  options: CoingeckoWalletBalancesOptions = {},
): Promise<CoingeckoResult<CoingeckoWalletBalancesResponse>> {
  if (networks.length === 0 || !perPageOk(options.perPage, COINGECKO_WALLET_BALANCES_MAX_PER_PAGE)) {
    return rejectPreCall()
  }
  return client.get(
    `/onchain/wallets/${encodeURIComponent(address)}/balances`,
    dropUndefined({
      networks: walletNetworkList(networks),
      sort: options.sort,
      token_type: options.tokenType,
      value_usd_min: options.valueUsdMin,
      reserve_in_usd_min: options.reserveInUsdMin,
      page: options.page,
      per_page: options.perPage,
    }),
    COINGECKO_WALLET_BALANCES_POLICY,
  )
}

export async function getWalletTrades(
  client: CoingeckoClient,
  network: string,
  address: string,
  options: CoingeckoWalletTradesOptions = {},
): Promise<CoingeckoResult<CoingeckoWalletTradesResponse>> {
  if (!walletWindowOk(options.from, options.to) || !perPageOk(options.perPage, COINGECKO_WALLET_TRADES_MAX_PER_PAGE)) {
    return rejectPreCall()
  }
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/wallets/${encodeURIComponent(address)}/trades`,
    dropUndefined({
      token: options.token,
      from: options.from,
      to: options.to,
      include_anomalous: options.includeAnomalous,
      cursor: options.cursor,
      per_page: options.perPage,
    }),
    COINGECKO_WALLET_TRADES_POLICY,
  )
}

export async function getWalletTransfers(
  client: CoingeckoClient,
  network: string,
  address: string,
  options: CoingeckoWalletTransfersOptions = {},
): Promise<CoingeckoResult<CoingeckoWalletTransfersResponse>> {
  if (!walletWindowOk(options.from, options.to) || !perPageOk(options.perPage, COINGECKO_WALLET_TRANSFERS_MAX_PER_PAGE)) {
    return rejectPreCall()
  }
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/wallets/${encodeURIComponent(address)}/transfers`,
    dropUndefined({
      token: options.token,
      from: options.from,
      to: options.to,
      direction: options.direction,
      cursor: options.cursor,
      per_page: options.perPage,
    }),
    COINGECKO_WALLET_TRANSFERS_POLICY,
  )
}
