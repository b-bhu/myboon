import { retryAfterMs } from './retry-after.js'
import Decimal from 'decimal.js'
import { METEORA_CACHE_POLICY, METEORA_DATA_API_URL, METEORA_MAX_PAGE_SIZE } from './config.js'
import { assertSolanaAddress } from './data-validation.js'
import { MeteoraClientError } from './errors.js'
import type {
  MeteoraClientConfig,
  MeteoraFreshness,
  MeteoraLimitOrderPool,
  MeteoraLimitOrderSummary,
  MeteoraOhlcvQuery,
  MeteoraOhlcvSeries,
  MeteoraVolumeBucket,
  MeteoraPage,
  MeteoraPairPoolsQuery,
  MeteoraPoolDetail,
  MeteoraPoolQuery,
  MeteoraPoolSummary,
  MeteoraPoolWindowMetrics,
  MeteoraProtocolMetrics,
  MeteoraPortfolio,
  MeteoraPortfolioQuery,
  MeteoraPosition,
  MeteoraPositionEvent,
  PositionLedger, LedgerEventKind,
  MeteoraPositionQuery,
  MeteoraResult,
  MeteoraTokenRef,
  MeteoraTokenSummary,
  MeteoraWindow,
} from './types.js'

/**
 * The same-pair tiers sheet's row cap (#1124): at most 20 of the pair's
 * pools come back from `listPoolsForPair` — and, in the app, at most 20
 * rows render in the sheet. The search's bounded pages and this cap keep a
 * pair with hundreds of listed tiers from walking the whole list.
 */
export const METEORA_PAIR_TIERS_LIMIT = 20

interface CachePolicy {
  freshMs: number
  staleMs: number
}

interface PendingRead {
  controller: AbortController
  readers: number
  promise: Promise<unknown>
}

// A disconnected wallet must leave a shared read without cancelling callers
// still waiting on the same URL. Also interrupt backoff between retries.
function untilAborted<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error('Meteora read cancelled'))
    const done = () => signal.removeEventListener('abort', abort)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    work.then(value => { done(); resolve(value) }, error => { done(); reject(error) })
  })
}

interface CacheEntry {
  value: unknown
  fetchedAt: number
  expiresAt: number
  staleUntil: number
}

interface RawPage<T> {
  total: number
  pages: number
  current_page: number
  page_size: number
  data: T[]
}

interface RawToken {
  address?: string
  symbol?: string
  name?: string
  decimals?: number
  icon?: string
  is_verified?: boolean
}

interface RawPool {
  address: string
  name: string
  token_x: RawToken
  token_y: RawToken
  reserve_x: string
  reserve_y: string
  token_x_amount: number
  token_y_amount: number
  created_at: number
  reward_mint_x: string
  reward_mint_y: string
  pool_config: {
    bin_step: number
    base_fee_pct: number
    max_fee_pct: number
    protocol_fee_pct: number
    collect_fee_mode: number
  }
  dynamic_fee_pct: number
  tvl: number
  current_price: number
  apr: number
  apy: number
  /** The farm's reward rate; absent when the pool has no farm (#1123). */
  farm_apr?: number
  farm_apy?: number
  has_farm: boolean
  volume?: Record<string, number>
  fees?: Record<string, number>
  fee_tvl_ratio?: Record<string, number>
  is_blacklisted: boolean
  tags?: string[]
}

const HOUR_SEC = 3600

function usd(value: unknown): string | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? String(value) : null
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) return null
  return value
}

function volumeBuckets(rows: unknown[], first: number): MeteoraVolumeBucket[] {
  const buckets: MeteoraVolumeBucket[] = Array.from({ length: 24 }, (_, i) => ({
    startSec: first + i * HOUR_SEC, feesUsd: null, volumeUsd: null,
  }))
  const seen = new Set<number>()
  for (const row of rows) {
    if (!row || typeof row !== 'object' || !('timestamp' in row) || typeof row.timestamp !== 'number') continue
    const index = (row.timestamp - first) / HOUR_SEC
    const bucket = buckets[index]
    if (!bucket) continue
    const fees = usd('fees' in row ? row.fees : null)
    const volume = usd('volume' in row ? row.volume : null)
    if (seen.has(index) && (fees !== bucket.feesUsd || volume !== bucket.volumeUsd)) {
      bucket.feesUsd = bucket.volumeUsd = null
    } else {
      bucket.feesUsd = fees
      bucket.volumeUsd = volume
    }
    seen.add(index)
  }
  return buckets
}

interface RawOhlcv {
  timeframe?: string | null
  start_time: number
  end_time: number
  data: Array<{
    timestamp: number
    timestamp_str: string
    open: number
    high: number
    low: number
    close: number
    volume: number
  }>
}

interface RawProtocolMetrics {
  total_tvl: number
  volume_24h: number
  fee_24h: number
  total_volume: number
  total_fees: number
  total_pools: number
}

interface RawPortfolio {
  page: number
  pageSize: number
  hasNext: boolean
  totalCount: number
  totalPositions: number
  solPrice?: string | null
  total?: Record<string, unknown> | null
  pools: Array<Record<string, unknown>>
}

interface RawPositions {
  totalCount: number
  page: number
  pageSize: number
  hasNext: boolean
  positions: Array<Record<string, unknown>>
}

interface RawPositionHistory {
  complete?: boolean
  hasNext?: boolean
  events: Array<Record<string, unknown>>
}

interface RawLimitOrderSummary {
  open_orders: number
  closed_orders: number
  total_deposit_usd: string
  total_deposit_sol: string
  total_bonus_usd: string
  total_bonus_sol: string
}

const numberString = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null
  try {
    return new Decimal(value as Decimal.Value).toString()
  } catch {
    return null
  }
}

const stringValue = (record: Record<string, unknown>, key: string, fallback = ''): string => {
  const value = record[key]
  return typeof value === 'string' ? value : fallback
}

function decimalString(value: unknown): string | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? String(value) : null
  if (typeof value !== 'string' || !/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) return null
  const n = Number(value)
  if (!Number.isFinite(n) || (n === 0 && /[1-9]/.test(value.split(/[eE]/)[0]!))) return null
  return value
}

function positionAmounts(pnl: unknown, prefix: 'balanceToken' | 'unclaimedFeeToken') {
  function leg(side: 'X' | 'Y') {
    const raw = (pnl as Record<string, unknown> | null)?.[prefix + side] as Record<string, unknown> | null
    const usd = decimalString(raw?.usd)
    return { amount: decimalString(raw?.amount), usd: usd === null ? null : Number(usd) }
  }
  const x = leg('X')
  const y = leg('Y')
  const sum = x.usd === null || y.usd === null ? null : x.usd + y.usd
  return { x, y, totalUsd: Number.isFinite(sum) ? sum : null }
}

const nullableString = (record: Record<string, unknown>, key: string): string | null => {
  const value = record[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

const numberValue = (record: Record<string, unknown>, key: string, fallback = 0): number => {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

const booleanValue = (record: Record<string, unknown>, key: string): boolean | null => {
  const value = record[key]
  return typeof value === 'boolean' ? value : null
}

function normalizeToken(raw: RawToken, fallbackSymbol = ''): MeteoraTokenSummary {
  return {
    address: raw.address ?? '',
    symbol: raw.symbol ?? fallbackSymbol,
    name: raw.name ?? raw.symbol ?? fallbackSymbol,
    decimals: Number.isInteger(raw.decimals) ? raw.decimals! : 0,
    iconUrl: raw.icon || null,
    verified: raw.is_verified === true,
  }
}

function normalizePortfolioToken(
  record: Record<string, unknown>,
  side: 'X' | 'Y',
): MeteoraTokenRef {
  // The portfolio endpoint doesn't return decimals or verified status —
  // decimals: 0 / verified: true here used to be a fabrication, not a real
  // answer. null is the honest value for an unknown the upstream API never
  // sends. See docs/modules/wallet/PRDs/2026_08_11_token_identity_and_venue_adapters_PRD.md.
  return {
    address: stringValue(record, `token${side}Mint`),
    symbol: stringValue(record, `token${side}`),
    name: stringValue(record, `token${side}`),
    decimals: null,
    iconUrl: nullableString(record, `token${side}Icon`),
    verified: null,
  }
}

/**
 * One window's fees/volume/fee-tvl numbers, straight from the API's own
 * `fees`, `volume` and `fee_tvl_ratio` records (`raw.fees?.['1h']` and so
 * on). Windows the lists do not read (30m, 12h) stay unmapped (#1091).
 */
function poolWindowMetrics(raw: RawPool, window: MeteoraWindow): MeteoraPoolWindowMetrics {
  return {
    fees: numberString(raw.fees?.[window]),
    volume: numberString(raw.volume?.[window]),
    feeTvl: numberString(raw.fee_tvl_ratio?.[window]),
  }
}

function normalizePool(raw: RawPool): MeteoraPoolDetail {
  const tokenX = normalizeToken(raw.token_x)
  const tokenY = normalizeToken(raw.token_y)
  const approvedByMeteora = !raw.is_blacklisted && tokenX.verified && tokenY.verified
  const windows: Record<MeteoraWindow, MeteoraPoolWindowMetrics> = {
    '1h': poolWindowMetrics(raw, '1h'),
    '2h': poolWindowMetrics(raw, '2h'),
    '4h': poolWindowMetrics(raw, '4h'),
    '24h': poolWindowMetrics(raw, '24h'),
  }

  return {
    address: raw.address,
    pair: `${tokenX.symbol} / ${tokenY.symbol}`,
    tokenX,
    tokenY,
    currentPrice: numberString(raw.current_price),
    tvlUsd: numberString(raw.tvl),
    volume24hUsd: windows['24h'].volume,
    fees24hUsd: windows['24h'].fees,
    feeTvl24hPct: windows['24h'].feeTvl,
    windows,
    baseFeePct: numberString(raw.pool_config?.base_fee_pct),
    dynamicFeePct: numberString(raw.dynamic_fee_pct),
    apr24hPct: numberString(raw.apr),
    apy24hPct: numberString(raw.apy),
    binStep: raw.pool_config?.bin_step ?? 0,
    hasFarm: raw.has_farm === true,
    tags: raw.tags ?? [],
    approvedByMeteora,
    reserveX: raw.reserve_x,
    reserveY: raw.reserve_y,
    tokenXAmount: numberString(raw.token_x_amount),
    tokenYAmount: numberString(raw.token_y_amount),
    maxFeePct: numberString(raw.pool_config?.max_fee_pct),
    protocolFeePct: numberString(raw.pool_config?.protocol_fee_pct),
    collectFeeMode: raw.pool_config?.collect_fee_mode ?? 0,
    rewardMintX: raw.reward_mint_x || null,
    rewardMintY: raw.reward_mint_y || null,
    farmAprPct: numberString(raw.farm_apr),
    farmApyPct: numberString(raw.farm_apy),
    createdAt: raw.created_at ? new Date(raw.created_at).toISOString() : null,
  }
}

function toPoolSummary(pool: MeteoraPoolDetail): MeteoraPoolSummary {
  const {
    reserveX: _reserveX,
    reserveY: _reserveY,
    tokenXAmount: _tokenXAmount,
    tokenYAmount: _tokenYAmount,
    maxFeePct: _maxFeePct,
    protocolFeePct: _protocolFeePct,
    collectFeeMode: _collectFeeMode,
    rewardMintX: _rewardMintX,
    rewardMintY: _rewardMintY,
    farmAprPct: _farmAprPct,
    farmApyPct: _farmApyPct,
    createdAt: _createdAt,
    ...summary
  } = pool
  return summary
}

export class MeteoraDataApiClient {
  private readonly baseUrl: string
  private readonly fetcher: typeof fetch
  private readonly timeoutMs: number
  private readonly maxRetries: number
  private readonly cache = new Map<string, CacheEntry>()
  private readonly inFlight = new Map<string, PendingRead>()

  constructor(config: MeteoraClientConfig = {}) {
    this.baseUrl = (config.dataApiUrl ?? METEORA_DATA_API_URL).replace(/\/+$/, '')
    // Keep the browser Fetch receiver. Storing `fetch` directly then calling it
    // as a property of this client can throw Illegal invocation in WebKit/CDP.
    this.fetcher = config.fetch ?? ((input, init) => globalThis.fetch(input, init))
    this.timeoutMs = config.requestTimeoutMs ?? 12_000
    this.maxRetries = config.maxRetries ?? 2
  }

  clearCache(): void {
    this.cache.clear()
    this.inFlight.clear()
  }

  async listPools(query: MeteoraPoolQuery = {}): Promise<MeteoraResult<MeteoraPage<MeteoraPoolSummary>>> {
    const page = Math.max(1, query.page ?? 1)
    const pageSize = Math.min(METEORA_MAX_PAGE_SIZE.pools, Math.max(1, query.pageSize ?? 20))
    const filters = ['is_blacklisted=false']
    if (query.minTvlUsd) filters.push(`tvl>=${query.minTvlUsd}`)
    // Fee tiers (#1092): `fee_pct=X` filters pool_config.base_fee_pct (the
    // tier percent the rows show) — verified live on the pools endpoint,
    // 9 Dec 2026, and parenthesised so the OR group composes with the AND
    // clauses (`is_blacklisted=false && (fee_pct=0.04 || fee_pct=0.1)`
    // returned the summed totals live). `base_fee_pct` itself is unfilterable.
    const feeTiers = [...new Set(query.feeTiers ?? [])].map((tier) => `fee_pct=${tier}`)
    if (feeTiers.length > 0) filters.push(feeTiers.length === 1 ? feeTiers[0] : `(${feeTiers.join(' || ')})`)
    // Farm-only (#1092): `has_farm` is a recognised boolean filter field
    // (verified live, 9 Dec 2026: `has_farm=false` returns the complement).
    if (query.farmOnly) filters.push('has_farm=true')

    const result = await this.request<RawPage<RawPool>>(
      '/pools',
      {
        page,
        page_size: pageSize,
        query: query.query,
        // `sortBy` passes through as the API's own `sort_by`, so the
        // window-specific keys (`fee_1h:desc`, `volume_4h:desc`, ...) work —
        // all of them verified live on 9 Dec 2026 (the server applies each
        // one; page order matched a client-side sort on the same field).
        sort_by: query.sortBy ?? 'volume_24h:desc',
        filter_by: filters.join(' && '),
        // The window rides on the URL so the fetch cache key carries it
        // (#1091) — switching windows never reuses another window's entry,
        // not even under the window-independent `tvl` sort. The live pools
        // endpoint accepts (and ignores) the extra param: 200 with the
        // sort order intact, checked 9 Dec 2026.
        window: query.window,
      },
      METEORA_CACHE_POLICY.pools,
    )

    const items = result.data.data
      .map(normalizePool)
      .filter((pool) => query.includeUnverified || pool.approvedByMeteora)
      .map(toPoolSummary)

    return {
      data: {
        items,
        page: result.data.current_page,
        pageSize: result.data.page_size,
        total: result.data.total,
        totalPages: result.data.pages,
        hasNext: result.data.current_page < result.data.pages,
      },
      freshness: result.freshness,
    }
  }

  /** The Data API's 100-row page times this many pages is the search's hard walk limit. */
  static readonly PAIR_PAGE_LIMIT = 4

  /**
   * The pair's approved pools for the same-pair tiers sheet (#1124), as
   * `MeteoraPoolSummary[]` with the windowed numbers, at most
   * METEORA_PAIR_TIERS_LIMIT rows. The read searches the two symbols
   * (`filter_by` rejects the token addresses — verified live, 9 Dec 2026)
   * and keeps only the pools whose two token addresses match exactly, in
   * either order; rows come back in the request's own order, the tiers
   * sheet sorts and caps its display rows itself.
   */
  async listPoolsForPair(query: MeteoraPairPoolsQuery): Promise<MeteoraResult<MeteoraPoolSummary[]>> {
    assertSolanaAddress(query.tokenX.address, 'tokenX.address')
    assertSolanaAddress(query.tokenY.address, 'tokenY.address')
    const searchSymbols = [query.tokenX.symbol, query.tokenY.symbol]
      .map((symbol) => symbol.trim())
      .filter((symbol) => symbol.length > 0)
    if (searchSymbols.length === 0) {
      throw new MeteoraClientError('INVALID_ARGUMENT', 'The pair tokens carry no symbol to search')
    }

    const pairAddresses = new Set([query.tokenX.address, query.tokenY.address])
    const matched: MeteoraPoolDetail[] = []
    let freshness: MeteoraFreshness | null = null

    for (let page = 1; page <= MeteoraDataApiClient.PAIR_PAGE_LIMIT; page += 1) {
      const result = await this.request<RawPage<RawPool>>(
        '/pools',
        {
          page,
          page_size: METEORA_MAX_PAGE_SIZE.pools,
          // A symbol search — fuzzy and tokenised (`SOL/USDC` and `USDC/SOL`
          // return the same result set, checked live 9 Dec 2026); the exact
          // token-address match below is the truth.
          query: searchSymbols.join('/'),
          // The window's own fee/TVL sort (verified live, 9 Dec 2026, the
          // same windowed keys the list uses) keeps the top tiers inside
          // the bounded pages; without a window the API default applies,
          // like listPools.
          sort_by: query.window ? `fee_tvl_ratio_${query.window}:desc` : undefined,
          // The list's rules: never a blacklisted pool.
          filter_by: 'is_blacklisted=false',
          window: query.window,
        },
        METEORA_CACHE_POLICY.pools,
      )
      freshness = result.freshness
      for (const raw of result.data.data) {
        if (
          raw.token_x.address !== raw.token_y.address &&
          pairAddresses.has(raw.token_x.address ?? '') &&
          pairAddresses.has(raw.token_y.address ?? '')
        ) {
          const pool = normalizePool(raw)
          // Both tokens verified — the list's rule; an unverified leg drops
          // the pool.
          if (pool.approvedByMeteora) matched.push(pool)
          if (matched.length >= METEORA_PAIR_TIERS_LIMIT) break
        }
      }
      if (matched.length >= METEORA_PAIR_TIERS_LIMIT) break
      if (result.data.current_page >= result.data.pages) break
    }

    if (freshness === null) {
      throw new MeteoraClientError('UPSTREAM_UNAVAILABLE', 'Meteora Data API returned no pages')
    }
    return {
      data: matched.map(toPoolSummary),
      freshness,
    }
  }

  async getProtocolMetrics(): Promise<MeteoraResult<MeteoraProtocolMetrics>> {
    const result = await this.request<RawProtocolMetrics>(
      '/stats/protocol_metrics',
      {},
      METEORA_CACHE_POLICY.protocolMetrics,
    )

    return {
      data: {
        totalTvlUsd: numberString(result.data.total_tvl) ?? '0',
        volume24hUsd: numberString(result.data.volume_24h) ?? '0',
        fees24hUsd: numberString(result.data.fee_24h) ?? '0',
        totalVolumeUsd: numberString(result.data.total_volume) ?? '0',
        totalFeesUsd: numberString(result.data.total_fees) ?? '0',
        totalPools: Number.isFinite(result.data.total_pools) ? result.data.total_pools : 0,
      },
      freshness: result.freshness,
    }
  }

  async getPool(
    poolAddress: string,
    options?: { requireTokenIdentity?: boolean },
  ): Promise<MeteoraResult<MeteoraPoolDetail>> {
    assertSolanaAddress(poolAddress, 'poolAddress')
    const result = await this.request<RawPool>(
      `/pools/${encodeURIComponent(poolAddress)}`,
      {},
      METEORA_CACHE_POLICY.pool,
    )
    // Wallet attributes exact units. Check raw values even on cache hits, before
    // display normalization makes a missing precision look like genuine zero.
    if (options?.requireTokenIdentity) {
      const { token_x: x, token_y: y } = result.data
      for (const token of [x, y]) {
        assertSolanaAddress(token?.address ?? '', 'token.address')
        const decimals = token?.decimals
        if (decimals == null || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
          throw new MeteoraClientError('UPSTREAM_RESPONSE_INVALID', 'Invalid pool token decimals')
        }
      }
      if (x.address === y.address) {
        throw new MeteoraClientError('UPSTREAM_RESPONSE_INVALID', 'Pool tokens must be distinct')
      }
    }
    const pool = normalizePool(result.data)
    if (!pool.approvedByMeteora) {
      throw new MeteoraClientError('POOL_NOT_APPROVED', 'This pool is not an approved Meteora pool')
    }
    return { data: pool, freshness: result.freshness }
  }

  async getPoolVolumeHistory(poolAddress: string): Promise<MeteoraResult<MeteoraVolumeBucket[]>> {
    assertSolanaAddress(poolAddress, 'poolAddress')
    const current = Math.floor(Date.now() / (1000 * HOUR_SEC)) * HOUR_SEC
    const first = current - 24 * HOUR_SEC
    const result = await this.request<{ data: unknown[] }>(
      `/pools/${encodeURIComponent(poolAddress)}/volume/history`,
      { timeframe: '1h', start_time: first, end_time: current - 1 },
      METEORA_CACHE_POLICY.ohlcv,
      false,
      body => {
        if (!Array.isArray(body?.data)) {
          throw new MeteoraClientError('UPSTREAM_RESPONSE_INVALID', 'Invalid volume history envelope')
        }
      },
    )
    return { data: volumeBuckets(result.data.data, first), freshness: result.freshness }
  }

  async getOhlcv(
    poolAddress: string,
    query: MeteoraOhlcvQuery = {},
  ): Promise<MeteoraResult<MeteoraOhlcvSeries>> {
    assertSolanaAddress(poolAddress, 'poolAddress')
    const result = await this.request<RawOhlcv>(
      `/pools/${encodeURIComponent(poolAddress)}/ohlcv`,
      {
        timeframe: query.timeframe ?? '1h',
        start_time: query.startTime,
        end_time: query.endTime,
      },
      METEORA_CACHE_POLICY.ohlcv,
    )

    return {
      data: {
        timeframe: result.data.timeframe ?? null,
        startTime: result.data.start_time,
        endTime: result.data.end_time,
        candles: result.data.data.map((candle) => ({
          timestamp: candle.timestamp,
          timestampIso: candle.timestamp_str,
          open: numberString(candle.open) ?? '0',
          high: numberString(candle.high) ?? '0',
          low: numberString(candle.low) ?? '0',
          close: numberString(candle.close) ?? '0',
          volume: numberString(candle.volume) ?? '0',
        })),
      },
      freshness: result.freshness,
    }
  }

  async getOpenPortfolio(
    walletAddress: string,
    query: MeteoraPortfolioQuery = {},
  ): Promise<MeteoraResult<MeteoraPortfolio>> {
    assertSolanaAddress(walletAddress, 'walletAddress')
    const result = await this.request<RawPortfolio>(
      '/portfolio/open',
      {
        user: walletAddress,
        page: Math.max(1, query.page ?? 1),
        page_size: Math.min(METEORA_MAX_PAGE_SIZE.portfolio, Math.max(1, query.pageSize ?? 20)),
        sort_by: query.sortBy ?? 'current_balances',
        sort_direction: query.sortDirection ?? 'desc',
      },
      METEORA_CACHE_POLICY.portfolio,
      query.refresh,
      undefined, query.signal,
    )

    const total = result.data.total ?? {}
    const pools = result.data.pools.map((record) => {
      const tokenX = normalizePortfolioToken(record, 'X')
      const tokenY = normalizePortfolioToken(record, 'Y')
      return {
        poolAddress: stringValue(record, 'poolAddress'),
        pair: `${tokenX.symbol} / ${tokenY.symbol}`,
        tokenX,
        tokenY,
        binStep: numberValue(record, 'binStep'),
        baseFeePct: numberString(record.baseFee) ?? '0',
        currentPrice: numberString(record.poolPrice),
        balanceUsd: stringValue(record, 'balances', '0'),
        balanceSol: nullableString(record, 'balancesSol'),
        unclaimedFeesUsd: stringValue(record, 'unclaimedFees', '0'),
        unclaimedFeesSol: nullableString(record, 'unclaimedFeesSol'),
        pnlUsd: stringValue(record, 'pnl', '0'),
        pnlPct: stringValue(record, 'pnlPctChange', '0'),
        totalDepositUsd: stringValue(record, 'totalDeposit', '0'),
        openPositionCount: numberValue(record, 'openPositionCount'),
        positionAddresses: Array.isArray(record.listPositions)
          ? record.listPositions.filter((value): value is string => typeof value === 'string')
          : [],
        outOfRangePositionAddresses: Array.isArray(record.positionsOutOfRange)
          ? record.positionsOutOfRange.filter((value): value is string => typeof value === 'string')
          : [],
        outOfRange: booleanValue(record, 'outOfRange'),
      }
    })

    return {
      data: {
        pools,
        page: result.data.page,
        pageSize: result.data.pageSize,
        totalPools: result.data.totalCount,
        totalPositions: result.data.totalPositions,
        hasNext: result.data.hasNext,
        totalBalanceUsd: numberString(total.currentBalances ?? total.balances),
        totalUnclaimedFeesUsd: numberString(total.unclaimedFees),
        totalPnlUsd: numberString(total.pnl),
        solPriceUsd: result.data.solPrice ?? null,
      },
      freshness: result.freshness,
    }
  }

  async getPositions(
    poolAddress: string,
    walletAddress: string,
    query: MeteoraPositionQuery = {},
  ): Promise<MeteoraResult<MeteoraPage<MeteoraPosition>>> {
    assertSolanaAddress(poolAddress, 'poolAddress')
    assertSolanaAddress(walletAddress, 'walletAddress')
    const result = await this.request<RawPositions>(
      `/positions/${encodeURIComponent(poolAddress)}/pnl`,
      {
        user: walletAddress,
        status: query.status ?? 'all',
        page: Math.max(1, query.page ?? 1),
        page_size: Math.min(METEORA_MAX_PAGE_SIZE.positions, Math.max(1, query.pageSize ?? 20)),
      },
      METEORA_CACHE_POLICY.positions,
      query.refresh,
      undefined, query.signal,
    )

    const items = result.data.positions.map((record) => ({
      address: stringValue(record, 'positionAddress'),
      minPrice: stringValue(record, 'minPrice', '0'),
      maxPrice: stringValue(record, 'maxPrice', '0'),
      lowerBinId: numberValue(record, 'lowerBinId'),
      upperBinId: numberValue(record, 'upperBinId'),
      activeBinId: typeof record.poolActiveBinId === 'number' && Number.isSafeInteger(record.poolActiveBinId)
        ? record.poolActiveBinId : null,
      activePrice: decimalString(record.poolActivePrice),
      balances: positionAmounts(record.unrealizedPnl, 'balanceToken'),
      unclaimedFees: positionAmounts(record.unrealizedPnl, 'unclaimedFeeToken'),
      isClosed: record.isClosed === true,
      isOutOfRange: booleanValue(record, 'isOutOfRange'),
      pnlUsd: stringValue(record, 'pnlUsd', '0'),
      pnlPct: stringValue(record, 'pnlPctChange', '0'),
      feeTvl24hPct: stringValue(record, 'feePerTvl24h', '0'),
      createdAt: typeof record.createdAt === 'number' ? new Date(record.createdAt * 1000).toISOString() : null,
      closedAt: typeof record.closedAt === 'number' ? new Date(record.closedAt * 1000).toISOString() : null,
    }))

    return {
      data: {
        items,
        page: result.data.page,
        pageSize: result.data.pageSize,
        total: result.data.totalCount,
        totalPages: Math.ceil(result.data.totalCount / Math.max(1, result.data.pageSize)),
        hasNext: result.data.hasNext,
      },
      freshness: result.freshness,
    }
  }

  async getPositionLedger(positionAddress: string): Promise<MeteoraResult<PositionLedger>> {
    assertSolanaAddress(positionAddress, 'positionAddress')
    const result = await this.request<RawPositionHistory>(
      `/positions/${encodeURIComponent(positionAddress)}/historical`, {}, METEORA_CACHE_POLICY.positions,
    )
    const history = result.data
    if (!Array.isArray(history?.events)) {
      throw new MeteoraClientError('UPSTREAM_UNAVAILABLE', 'Missing position history events')
    }
    const integer = (value: unknown) => {
      const text = decimalString(value)
      return text !== null && Number.isSafeInteger(Number(text)) ? Number(text) : null
    }
    const kinds: Record<string, LedgerEventKind> = {
      initializeposition: 'open', openposition: 'open', open: 'open', createposition: 'open',
      addliquidity: 'add', deposit: 'add', add: 'add',
      removeliquidity: 'remove', withdraw: 'remove', remove: 'remove',
      claimfee: 'claim', claimfees: 'claim', claim: 'claim',
      claimreward: 'reward', claimrewards: 'reward', reward: 'reward',
      closeposition: 'close', close: 'close',
    }
    let partial = history.hasNext === true || history.complete === false
    const events: PositionLedger['events'] = []
    for (const item of history.events) {
      if (!item || item.confirmed === false || item.status === 'failed' || item.status === 'pending') {
        partial = true
        continue
      }
      const position = stringValue(item, 'positionAddress')
      if (position && position !== positionAddress) {
        throw new MeteoraClientError('INVALID_ARGUMENT', 'History belongs to another position')
      }
      const type = stringValue(item, 'eventType').toLowerCase().replace(/[^a-z]/g, '')
      const eventType = kinds[type] ?? 'unknown'
      const eventId = item.eventId ?? item.eventIndex ?? item.logIndex
      const event = {
        positionAddress: position || positionAddress,
        walletAddress: stringValue(item, 'userAddress') || stringValue(item, 'walletAddress'),
        poolAddress: stringValue(item, 'poolAddress'),
        signature: stringValue(item, 'signature'),
        instructionIndex: integer(item.ixIndex ?? item.instructionIndex),
        eventId: typeof eventId === 'number' || typeof eventId === 'string' ? String(eventId) : null,
        eventType, blockTime: integer(item.blockTime), slot: integer(item.slot),
        mintX: stringValue(item, 'mintX') || stringValue(item, 'tokenXMint') || stringValue(item, 'rewardMint') || null,
        mintY: stringValue(item, 'mintY') || stringValue(item, 'tokenYMint') || null,
        amountX: decimalString(item.amountX ?? item.rewardAmount), amountY: decimalString(item.amountY),
        amountXUsd: decimalString(item.amountXUsd ?? item.rewardUsd), amountYUsd: decimalString(item.amountYUsd),
        totalUsd: decimalString(item.totalUsd), removalFraction: decimalString(item.removalFraction),
      }
      if (!event.walletAddress || !event.poolAddress || !event.signature || event.instructionIndex === null ||
        eventType === 'unknown') partial = true
      events.push(event)
    }
    return {
      data: { events, coverage: partial ? 'partial' : history.complete === true ? 'complete' : 'unknown' },
      freshness: result.freshness,
    }
  }

  async getPositionHistory(positionAddress: string): Promise<MeteoraResult<MeteoraPositionEvent[]>> {
    assertSolanaAddress(positionAddress, 'positionAddress')
    const result = await this.request<RawPositionHistory>(
      `/positions/${encodeURIComponent(positionAddress)}/historical`,
      {},
      METEORA_CACHE_POLICY.positions,
    )

    return {
      data: result.data.events.map((record) => ({
        signature: stringValue(record, 'signature'),
        instructionIndex: numberValue(record, 'ixIndex'),
        eventType: stringValue(record, 'eventType'),
        positionAddress: stringValue(record, 'positionAddress'),
        poolAddress: stringValue(record, 'poolAddress'),
        walletAddress: stringValue(record, 'userAddress'),
        tokenXSymbol: stringValue(record, 'tokenX'),
        tokenYSymbol: stringValue(record, 'tokenY'),
        amountX: stringValue(record, 'amountX', '0'),
        amountY: stringValue(record, 'amountY', '0'),
        amountXUsd: stringValue(record, 'amountXUsd', '0'),
        amountYUsd: stringValue(record, 'amountYUsd', '0'),
        totalUsd: stringValue(record, 'totalUsd', '0'),
        blockTime: numberValue(record, 'blockTime'),
        slot: numberValue(record, 'slot'),
        createdAt: stringValue(record, 'createdAt'),
      })),
      freshness: result.freshness,
    }
  }

  async getLimitOrderSummary(walletAddress: string): Promise<MeteoraResult<MeteoraLimitOrderSummary>> {
    assertSolanaAddress(walletAddress, 'walletAddress')
    const result = await this.request<RawLimitOrderSummary>(
      `/wallets/${encodeURIComponent(walletAddress)}/limit_orders/summary`,
      {},
      METEORA_CACHE_POLICY.limitOrders,
    )
    return {
      data: {
        openOrders: result.data.open_orders,
        closedOrders: result.data.closed_orders,
        totalDepositUsd: result.data.total_deposit_usd,
        totalDepositSol: result.data.total_deposit_sol,
        totalBonusUsd: result.data.total_bonus_usd,
        totalBonusSol: result.data.total_bonus_sol,
      },
      freshness: result.freshness,
    }
  }

  async getOpenLimitOrderPools(
    walletAddress: string,
    page = 1,
    pageSize = 20,
  ): Promise<MeteoraResult<MeteoraPage<MeteoraLimitOrderPool>>> {
    assertSolanaAddress(walletAddress, 'walletAddress')
    const result = await this.request<RawPage<Record<string, unknown>>>(
      `/wallets/${encodeURIComponent(walletAddress)}/limit_orders/open/pools`,
      {
        page: Math.max(1, page),
        page_size: Math.min(METEORA_MAX_PAGE_SIZE.limitOrders, Math.max(1, pageSize)),
      },
      METEORA_CACHE_POLICY.limitOrders,
    )

    const items = result.data.data.map((record) => {
      const pool = (record.pool ?? {}) as Record<string, unknown>
      // The limit-orders pools endpoint, like the portfolio endpoint, never
      // sends decimals or verified status — null is the honest unknown, not
      // the fabricated decimals: 0 / verified: true this used to hardcode.
      return {
        poolAddress: stringValue(pool, 'pool_address'),
        pair: stringValue(pool, 'pair_name'),
        tokenX: {
          address: stringValue(pool, 'token_x_mint'),
          symbol: stringValue(pool, 'token_x'),
          name: stringValue(pool, 'token_x'),
          decimals: null,
          iconUrl: nullableString(pool, 'token_x_icon'),
          verified: null,
        },
        tokenY: {
          address: stringValue(pool, 'token_y_mint'),
          symbol: stringValue(pool, 'token_y'),
          name: stringValue(pool, 'token_y'),
          decimals: null,
          iconUrl: nullableString(pool, 'token_y_icon'),
          verified: null,
        },
        binStep: numberValue(pool, 'bin_step'),
        baseFeePct: stringValue(pool, 'base_fee', '0'),
        totalOrders: numberValue(record, 'total_orders'),
        fullyFilledOrders: numberValue(record, 'fully_filled_orders'),
        filledPct: stringValue(record, 'filled_pct', '0'),
        totalDepositUsd: stringValue(record, 'total_deposit_usd', '0'),
        totalDepositSol: stringValue(record, 'total_deposit_sol', '0'),
        totalBonusUsd: stringValue(record, 'total_bonus_usd', '0'),
        totalBonusSol: stringValue(record, 'total_bonus_sol', '0'),
      }
    })

    return {
      data: {
        items,
        page: result.data.current_page,
        pageSize: result.data.page_size,
        total: result.data.total,
        totalPages: result.data.pages,
        hasNext: result.data.current_page < result.data.pages,
      },
      freshness: result.freshness,
    }
  }

  private async request<T>(
    path: string,
    query: Record<string, string | number | boolean | undefined>,
    policy: CachePolicy,
    refresh = false,
    validate?: (value: T) => void,
    signal?: AbortSignal,
  ): Promise<MeteoraResult<T>> {
    if (signal?.aborted) throw new Error('Meteora read cancelled')
    const url = this.buildUrl(path, query)
    if (refresh) {
      this.cache.delete(url)
      this.inFlight.delete(url)
    }
    const now = Date.now()
    const cached = this.cache.get(url)
    if (cached && now < cached.expiresAt) {
      return {
        data: cached.value as T,
        freshness: this.freshness('fresh', cached.fetchedAt),
      }
    }

    const pending = this.inFlight.get(url)
    const controller = pending?.controller ?? new AbortController()
    const request = pending?.promise ?? this.fetchWithRetry<T>(url, controller.signal)
      .then((value) => {
        validate?.(value)
        // An older response must not overwrite a newer post-mutation read.
        if (this.inFlight.get(url)?.promise !== request) return value
        const fetchedAt = Date.now()
        this.cache.delete(url)
        // Retain a bounded number of pages even across long search sessions.
        if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value!)
        this.cache.set(url, {
          value,
          fetchedAt,
          expiresAt: fetchedAt + policy.freshMs,
          staleUntil: fetchedAt + policy.staleMs,
        })
        return value
      })
      .finally(() => {
        if (this.inFlight.get(url)?.promise === request) this.inFlight.delete(url)
      })

    const read = pending ?? { promise: request, controller, readers: 0 }
    if (!pending) this.inFlight.set(url, read)
    read.readers++

    try {
      const value = await untilAborted(request, signal)
      const fetchedAt = this.cache.get(url)?.fetchedAt ?? Date.now()
      return { data: value as T, freshness: this.freshness(pending ? 'fresh' : 'live', fetchedAt) }
    } catch (error) {
      if (!signal?.aborted && cached && Date.now() < cached.staleUntil) {
        return {
          data: cached.value as T,
          freshness: this.freshness('stale', cached.fetchedAt),
        }
      }
      throw error
    } finally {
      if (--read.readers === 0 && signal?.aborted) {
        if (this.inFlight.get(url) === read) this.inFlight.delete(url)
        controller.abort()
      }
    }
  }

  private async fetchWithRetry<T>(url: string, signal: AbortSignal): Promise<T> {
    let lastError: unknown
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      if (signal.aborted) throw new Error('Meteora read cancelled')
      let retryAfter = 0
      const controller = new AbortController()
      const abort = () => controller.abort()
      signal.addEventListener('abort', abort, { once: true })
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs)
      try {
        const response = await this.fetcher(url, {
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        })
        if (!response.ok) retryAfter = retryAfterMs(response.headers?.get('retry-after') ?? null)
        if (response.status === 429) {
          await response.body?.cancel().catch(() => undefined)
          throw new MeteoraClientError(
            'UPSTREAM_RATE_LIMITED',
            'Meteora Data API rate limit reached',
            response.status,
          )
        }
        if (!response.ok) {
          const message = await response.text().catch(() => '')
          throw new MeteoraClientError(
            response.status >= 500 ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_RESPONSE_INVALID',
            message || `Meteora Data API request failed with ${response.status}`,
            response.status,
          )
        }
        return (await response.json()) as T
      } catch (error) {
        if (signal.aborted) throw error
        lastError = error
        const retryable =
          error instanceof MeteoraClientError
            ? error.code === 'UPSTREAM_RATE_LIMITED' || error.code === 'UPSTREAM_UNAVAILABLE'
            : true
        if (!retryable || attempt === this.maxRetries || retryAfter > Math.min(this.timeoutMs, 5_000)) break
      } finally {
        clearTimeout(timeout)
        signal.removeEventListener('abort', abort)
      }
      const backoff = Math.min(250 * 2 ** attempt, 1_000)
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await untilAborted(new Promise<void>(resolve => {
          timer = setTimeout(resolve, Math.max(backoff, retryAfter) + Math.random() * backoff)
        }), signal)
      } finally {
        clearTimeout(timer)
      }
    }

    if (lastError instanceof MeteoraClientError) throw lastError
    throw new MeteoraClientError('UPSTREAM_UNAVAILABLE', 'Meteora Data API is unavailable', null, lastError)
  }

  private buildUrl(
    path: string,
    query: Record<string, string | number | boolean | undefined>,
  ): string {
    const url = new URL(`${this.baseUrl}${path}`)
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
    }
    return url.toString()
  }

  private freshness(state: MeteoraFreshness['state'], fetchedAt: number): MeteoraFreshness {
    return {
      state,
      source: 'meteora_data_api',
      servedAt: new Date().toISOString(),
      ageMs: Math.max(0, Date.now() - fetchedAt),
    }
  }
}
