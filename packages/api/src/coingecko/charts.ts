// #1211: typed CoinGecko OHLCV, trades, liquidity-event and top-trader
// endpoints (8 functions):
//   GET /onchain/networks/{network}/pools/{pool_address}/ohlcv/{timeframe}
//   GET /onchain/networks/{network}/tokens/{token_address}/ohlcv/{timeframe}
//   GET /onchain/networks/{network}/pools/{pool_address}/trades
//   GET /onchain/networks/{network}/pools/{pool_address}/trades/range
//   GET /onchain/networks/{network}/tokens/{token_address}/trades
//   GET /onchain/networks/{network}/tokens/{token_address}/trades/range
//   GET /onchain/networks/{network}/pools/{pool_address}/liquidity_events
//   GET /onchain/networks/{network}/tokens/{token_address}/top_traders (Beta)
// Returns CoingeckoResult; never throws for an upstream problem. `network`
// stays a parameter (MyBoon callers pass 'solana'). The OHLCV row limit and
// the top_traders count are rejected before any upstream call, and so are the
// /range windows (unparseable bounds, inverted window or wider than 30 days):
// all map to the shared pre-call failure, invalid_input. Each OHLCV call
// covers at most 6 months upstream — page back with
// before_timestamp = oldest timestamp minus 1. Trade and liquidity-event lists
// paginate by cursor (meta.next_cursor, null on the last page). liquidity_events
// only answers for Solana PumpSwap / Meteora DAMM v2 pools (others 400) and
// top_traders is Beta — their payload fields stay optional and empty data never
// throws (empty data for an eventless supported pool is a normal 200).
import type { CoingeckoClient, CoingeckoPolicy, CoingeckoResult } from './client.js'
import { COINGECKO_INVALID_INPUT_FAILURE, dropUndefined, timestampMs } from './helpers.js'
import {
  COINGECKO_LIQUIDITY_EVENTS_POLICY,
  COINGECKO_OHLCV_POLICY,
  COINGECKO_TOP_TRADERS_POLICY,
  COINGECKO_TRADES_POLICY,
  COINGECKO_TRADES_RANGE_CLOSED_POLICY,
  COINGECKO_TRADES_RANGE_OPEN_POLICY,
} from './policies.js'

/** GET /onchain/.../ohlcv accepts at most 1000 rows per request (upstream default 100). */
export const COINGECKO_OHLCV_MAX_ROWS = 1000

/** GET /onchain/.../top_traders accepts at most 50 traders per request (upstream default 10). */
export const COINGECKO_TOP_TRADERS_MAX = 50

/** trades/range windows span at most 30 days; wider ones are rejected before the call. */
export const COINGECKO_TRADES_RANGE_MAX_WINDOW_MS = 30 * 24 * 60 * 60 * 1000

// ---- response shapes ----------------------------------------------------------

/**
 * GET /onchain/networks/{network}/tokens/{token_address}/top_traders is a Beta
 * endpoint: rows may be partial, so every field is optional and nothing here
 * depends on it. GET /onchain/.../liquidity_events is Analyst+ with the same
 * tolerance (unsupported pools answer 400, supported pools without events
 * answer 200 with empty data).
 */

/** One OHLCV row: [timestamp (unix seconds), open, high, low, close, volume]. */
export type CoingeckoOhlcvRow = readonly [number, number, number, number, number, number]

/** Base or quote market summary of an OHLCV response. */
export interface CoingeckoOhlcvMarketMeta {
  address?: string
  coingecko_coin_id?: string | null
  name?: string
  symbol?: string
}

/** GET /onchain/.../ohlcv/{timeframe} (pool and token variants share the shape). */
export interface CoingeckoOhlcvResponse {
  data?: {
    id?: string
    type?: string
    attributes?: { ohlcv_list?: readonly CoingeckoOhlcvRow[] }
  }
  meta?: { base?: CoingeckoOhlcvMarketMeta; quote?: CoingeckoOhlcvMarketMeta }
}

/** Attributes of one trade resource. */
export interface CoingeckoTradeAttributes {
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
  /** Token trades (and token trades/range) only; absent on pool trades. */
  pool_address?: string
  pool_dex?: string
}

/** One trade resource from the trades and trades/range endpoints. */
export interface CoingeckoTrade {
  id?: string
  type?: string
  attributes?: CoingeckoTradeAttributes
}

/** GET /onchain/.../trades and /trades/range: one page of trades. */
export interface CoingeckoTradesResponse {
  data?: CoingeckoTrade[]
  meta?: { next_cursor?: string | null }
}

/** Attributes of one liquidity event (add or remove). */
export interface CoingeckoLiquidityEventAttributes {
  kind?: string
  volume_in_usd?: string
  base_token_amount?: string
  quote_token_amount?: string
  block_timestamp?: string
  tx_hash?: string
  block_number?: number
  tx_from_address?: string
  base_token_address?: string
  quote_token_address?: string
  base_token_price_in_usd?: string
  quote_token_price_in_usd?: string
}

/** One liquidity event resource. */
export interface CoingeckoLiquidityEvent {
  id?: string
  type?: string
  attributes?: CoingeckoLiquidityEventAttributes
}

/** GET /onchain/.../liquidity_events: one page of events. */
export interface CoingeckoLiquidityEventsResponse {
  data?: CoingeckoLiquidityEvent[]
  meta?: { next_cursor?: string | null }
}

/** One top trader: a flat object (no id/type/attributes wrapper). Beta; partial rows are possible. */
export interface CoingeckoTopTrader {
  address?: string
  name?: string | null
  label?: string | null
  type?: string | null
  realized_pnl_usd?: string | null
  unrealized_pnl_usd?: string | null
  token_balance?: string | null
  average_buy_price_usd?: string | null
  average_sell_price_usd?: string | null
  total_buy_count?: number
  total_sell_count?: number
  total_buy_token_amount?: string
  total_sell_token_amount?: string
  total_buy_usd?: string
  total_sell_usd?: string
  explorer_url?: string
}

/** GET /onchain/.../top_traders: `data` is one object, traders under data.attributes.traders. */
export interface CoingeckoTopTradersResponse {
  data?: {
    id?: string
    type?: string // "top_trader"
    attributes?: { traders?: CoingeckoTopTrader[] }
  }
}

// ---- query options and functions ---------------------------------------------

export type CoingeckoOhlcvTimeframe = 'day' | 'hour' | 'minute' | 'second'

/**
 * Valid aggregate buckets per timeframe (upstream): day 1; hour 1, 4, 12;
 * minute 1, 5, 15; second 1, 15, 30. Upstream rejects mismatched combinations.
 */
export type CoingeckoOhlcvAggregate = 1 | 4 | 12 | 5 | 15 | 30

export type CoingeckoOhlcvCurrency = 'usd' | 'token'

/** Which side of the pair currency=token prices (pool OHLCV only). */
export type CoingeckoOhlcvTokenSide = 'base' | 'quote'

/** Options of GET /onchain/.../pools/{pool_address}/ohlcv/{timeframe}. */
export interface CoingeckoPoolOhlcvOptions {
  aggregate?: CoingeckoOhlcvAggregate
  /** Unix seconds; page back with the oldest timestamp of the last page minus 1. */
  beforeTimestamp?: number
  /** Row cap, at most 1000; upstream defaults to 100. */
  limit?: number
  currency?: CoingeckoOhlcvCurrency
  /** Which side of the pair currency=token prices. */
  token?: CoingeckoOhlcvTokenSide
  /** Also emit empty intervals between trades. */
  includeEmptyIntervals?: boolean
}

/** Options of GET /onchain/.../tokens/{token_address}/ohlcv/{timeframe}. */
export interface CoingeckoTokenOhlcvOptions {
  aggregate?: CoingeckoOhlcvAggregate
  /** Unix seconds; page back with the oldest timestamp of the last page minus 1. */
  beforeTimestamp?: number
  /** Row cap, at most 1000; upstream defaults to 100. */
  limit?: number
  currency?: CoingeckoOhlcvCurrency
  includeEmptyIntervals?: boolean
  /** Also serve pools the token is no longer active in. */
  includeInactiveSource?: boolean
}

/** Trading-history window the trades list endpoints rank pages by. */
export type CoingeckoTradesPeriod = '1d' | '7d' | '30d'

/** Options of GET /onchain/.../pools/{pool_address}/trades/range. */
export interface CoingeckoPoolTradesRangeOptions {
  tradeVolumeInUsdGreaterThan?: number
  /** Filter to trades against this token address. */
  token?: string
  includeAnomalous?: boolean
  cursor?: string
  perPage?: number
}

/** Options of GET /onchain/.../pools/{pool_address}/trades. */
export interface CoingeckoPoolTradesOptions extends CoingeckoPoolTradesRangeOptions {
  tradingPeriod?: CoingeckoTradesPeriod
}

/** Options of GET /onchain/.../tokens/{token_address}/trades. */
export interface CoingeckoTokenTradesOptions {
  tradeVolumeInUsdGreaterThan?: number
  tradingPeriod?: CoingeckoTradesPeriod
  includeAnomalous?: boolean
  cursor?: string
  perPage?: number
}

/** Options of GET /onchain/.../tokens/{token_address}/trades/range. */
export interface CoingeckoTokenTradesRangeOptions {
  tradeVolumeInUsdGreaterThan?: number
  includeAnomalous?: boolean
  cursor?: string
  perPage?: number
}

export type CoingeckoLiquidityEventKind = 'add' | 'remove'

/** Options of GET /onchain/.../pools/{pool_address}/liquidity_events. */
export interface CoingeckoPoolLiquidityEventsOptions {
  kind?: CoingeckoLiquidityEventKind
  volumeInUsdGreaterThan?: number
  cursor?: string
  perPage?: number
}

export type CoingeckoTopTradersSort =
  | 'realized_pnl_usd_desc'
  | 'unrealized_pnl_usd_desc'
  | 'total_buy_usd_desc'
  | 'total_sell_usd_desc'
  | 'token_balance_desc'

/** Options of GET /onchain/.../tokens/{token_address}/top_traders (Beta). */
export interface CoingeckoTokenTopTradersOptions {
  /** Trader count, at most 50; upstream defaults to 10. */
  traders?: number
  sort?: CoingeckoTopTradersSort
  includeAddressLabel?: boolean
}

/** Shape every trades-variant options object is queryable against. */
function tradesListQuery(options: {
  tradeVolumeInUsdGreaterThan?: number
  token?: string
  tradingPeriod?: CoingeckoTradesPeriod
  includeAnomalous?: boolean
  cursor?: string
  perPage?: number
}): Record<string, string | number | boolean | undefined> {
  return dropUndefined({
    trade_volume_in_usd_greater_than: options.tradeVolumeInUsdGreaterThan,
    token: options.token,
    trading_period: options.tradingPeriod,
    include_anomalous: options.includeAnomalous,
    cursor: options.cursor,
    per_page: options.perPage,
  })
}

type RangeCheck = { ok: true; policy: CoingeckoPolicy } | { ok: false }

/**
 * Validates from/to before any upstream call and picks the range policy: a
 * window ending at or within one second before now (whole-second inputs
 * cannot express "right now") re-validates quickly with 60s fresh, a closed
 * window is history with 1h fresh / 24h stale. Unparseable bounds, an inverted
 * window or one wider than 30 days reject with the shared pre-call failure,
 * invalid_input.
 */
function tradesRangeCheck(from: string | number, to: string | number, nowMs: number): RangeCheck {
  const fromMs = timestampMs(from)
  const toMs = timestampMs(to)
  if (fromMs === undefined || toMs === undefined || fromMs > toMs) return { ok: false }
  if (toMs - fromMs > COINGECKO_TRADES_RANGE_MAX_WINDOW_MS) return { ok: false }
  return {
    ok: true,
    policy: toMs + 1000 >= nowMs ? COINGECKO_TRADES_RANGE_OPEN_POLICY : COINGECKO_TRADES_RANGE_CLOSED_POLICY,
  }
}

function rejectRange(): CoingeckoResult<never> {
  return { ok: false, reason: COINGECKO_INVALID_INPUT_FAILURE }
}

export async function getPoolOhlcv(
  client: CoingeckoClient,
  network: string,
  poolAddress: string,
  timeframe: CoingeckoOhlcvTimeframe,
  options: CoingeckoPoolOhlcvOptions = {},
): Promise<CoingeckoResult<CoingeckoOhlcvResponse>> {
  if (options.limit !== undefined && options.limit > COINGECKO_OHLCV_MAX_ROWS) {
    return { ok: false, reason: COINGECKO_INVALID_INPUT_FAILURE }
  }
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(poolAddress)}/ohlcv/${encodeURIComponent(timeframe)}`,
    dropUndefined({
      aggregate: options.aggregate,
      before_timestamp: options.beforeTimestamp,
      limit: options.limit,
      currency: options.currency,
      token: options.token,
      include_empty_intervals: options.includeEmptyIntervals,
    }),
    COINGECKO_OHLCV_POLICY,
  )
}

export async function getTokenOhlcv(
  client: CoingeckoClient,
  network: string,
  tokenAddress: string,
  timeframe: CoingeckoOhlcvTimeframe,
  options: CoingeckoTokenOhlcvOptions = {},
): Promise<CoingeckoResult<CoingeckoOhlcvResponse>> {
  if (options.limit !== undefined && options.limit > COINGECKO_OHLCV_MAX_ROWS) {
    return { ok: false, reason: COINGECKO_INVALID_INPUT_FAILURE }
  }
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(tokenAddress)}/ohlcv/${encodeURIComponent(timeframe)}`,
    dropUndefined({
      aggregate: options.aggregate,
      before_timestamp: options.beforeTimestamp,
      limit: options.limit,
      currency: options.currency,
      include_empty_intervals: options.includeEmptyIntervals,
      include_inactive_source: options.includeInactiveSource,
    }),
    COINGECKO_OHLCV_POLICY,
  )
}

export async function getPoolTrades(
  client: CoingeckoClient,
  network: string,
  poolAddress: string,
  options: CoingeckoPoolTradesOptions = {},
): Promise<CoingeckoResult<CoingeckoTradesResponse>> {
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(poolAddress)}/trades`,
    tradesListQuery(options),
    COINGECKO_TRADES_POLICY,
  )
}

export async function getPoolTradesRange(
  client: CoingeckoClient,
  network: string,
  poolAddress: string,
  from: string | number,
  to: string | number,
  options: CoingeckoPoolTradesRangeOptions = {},
): Promise<CoingeckoResult<CoingeckoTradesResponse>> {
  const range = tradesRangeCheck(from, to, Date.now())
  if (!range.ok) return rejectRange()
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(poolAddress)}/trades/range`,
    dropUndefined({ ...tradesListQuery(options), from, to }),
    range.policy,
  )
}

export async function getTokenTrades(
  client: CoingeckoClient,
  network: string,
  tokenAddress: string,
  options: CoingeckoTokenTradesOptions = {},
): Promise<CoingeckoResult<CoingeckoTradesResponse>> {
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(tokenAddress)}/trades`,
    tradesListQuery(options),
    COINGECKO_TRADES_POLICY,
  )
}

export async function getTokenTradesRange(
  client: CoingeckoClient,
  network: string,
  tokenAddress: string,
  from: string | number,
  to: string | number,
  options: CoingeckoTokenTradesRangeOptions = {},
): Promise<CoingeckoResult<CoingeckoTradesResponse>> {
  const range = tradesRangeCheck(from, to, Date.now())
  if (!range.ok) return rejectRange()
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(tokenAddress)}/trades/range`,
    dropUndefined({ ...tradesListQuery(options), from, to }),
    range.policy,
  )
}

export async function getPoolLiquidityEvents(
  client: CoingeckoClient,
  network: string,
  poolAddress: string,
  options: CoingeckoPoolLiquidityEventsOptions = {},
): Promise<CoingeckoResult<CoingeckoLiquidityEventsResponse>> {
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/pools/${encodeURIComponent(poolAddress)}/liquidity_events`,
    dropUndefined({
      kind: options.kind,
      volume_in_usd_greater_than: options.volumeInUsdGreaterThan,
      cursor: options.cursor,
      per_page: options.perPage,
    }),
    COINGECKO_LIQUIDITY_EVENTS_POLICY,
  )
}

export async function getTokenTopTraders(
  client: CoingeckoClient,
  network: string,
  tokenAddress: string,
  options: CoingeckoTokenTopTradersOptions = {},
): Promise<CoingeckoResult<CoingeckoTopTradersResponse>> {
  if (options.traders !== undefined && options.traders > COINGECKO_TOP_TRADERS_MAX) {
    return { ok: false, reason: COINGECKO_INVALID_INPUT_FAILURE }
  }
  return client.get(
    `/onchain/networks/${encodeURIComponent(network)}/tokens/${encodeURIComponent(tokenAddress)}/top_traders`,
    dropUndefined({
      traders: options.traders,
      sort: options.sort,
      include_address_label: options.includeAddressLabel,
    }),
    COINGECKO_TOP_TRADERS_POLICY,
  )
}
