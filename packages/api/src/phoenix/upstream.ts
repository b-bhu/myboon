import { createPhoenixClient } from '@ellipsis-labs/rise'
import type { PhoenixConfig } from './config.js'
import { asRecordLoose, asStringRaw, normalizeVenueSymbol, parseNullableNumber, safeJsonParse } from './parse.js'
import { sdkAuthority } from './sdk.js'
import type {
  CacheEntry,
  PhoenixExchangeSnapshot,
  PhoenixFetchOptions,
  PhoenixMarketConfig,
  PhoenixMarketStats,
  PhoenixSdkClient,
} from './types.js'

export class PhoenixUpstreamError extends Error {
  constructor(readonly status: number, readonly upstreamBody: string, readonly retryAfter?: string | null) {
    super(`Phoenix upstream failed (${status})`)
  }
}

export function upstreamStatusCode(err: unknown): 429 | 502 {
  if (err instanceof PhoenixUpstreamError && err.status === 429) return 429
  return 502
}

export function upstreamProxyStatusCode(err: unknown): 400 | 404 | 409 | 422 | 429 | 502 | 504 {
  if (err instanceof PhoenixUpstreamError) {
    if (err.status === 400 || err.status === 404 || err.status === 409 || err.status === 422 || err.status === 429 || err.status === 504) {
      return err.status
    }
  }
  return 502
}

export function upstreamErrorPayload(err: unknown, fallback: string) {
  if (err instanceof PhoenixUpstreamError) {
    const upstream = err.upstreamBody ? asRecordLoose(safeJsonParse(err.upstreamBody)) : null
    const upstreamError = upstream?.error
    const upstreamText = err.upstreamBody.trim()
    return {
      error: typeof upstreamError === 'string' ? upstreamError : upstreamText || fallback,
      upstreamStatus: err.status,
    }
  }
  return { error: fallback }
}

async function cachedJson<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
): Promise<CacheEntry<T>> {
  const now = Date.now()
  const cached = cache.get(key)
  if (cached && cached.expiresAt > now) return cached

  const data = await fetcher()
  const entry = { data, fetchedAt: now, expiresAt: now + ttlMs }
  cache.set(key, entry)
  return entry
}

function marketStatsCacheKey(venueSymbols: string[]): string {
  return [...new Set(venueSymbols)].sort().join(',')
}

function fetchMarketStatsViaWebSocket<T extends { symbol: string }>(
  wsUrl: string,
  timeoutMs: number,
  venueSymbols: string[],
  subscription: (symbol: string) => object,
  parse: (input: unknown) => T | null,
): Promise<Map<string, T>> {
  return new Promise((resolve) => {
    const expected = new Set(venueSymbols)
    const stats = new Map<string, T>()
    let settled = false
    let ws: WebSocket | null = null

    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close()
      }
      resolve(stats)
    }

    const timeout = setTimeout(finish, timeoutMs)

    try {
      ws = new WebSocket(wsUrl)
      ws.onopen = () => {
        for (const symbol of expected) {
          ws?.send(JSON.stringify({
            type: 'subscribe',
            subscription: subscription(symbol),
          }))
        }
      }
      ws.onmessage = (event: MessageEvent) => {
        const message = parse(event.data)
        if (!message || !expected.has(message.symbol)) return

        stats.set(message.symbol, message)
        if (stats.size >= expected.size) finish()
      }
      ws.onerror = finish
      ws.onclose = finish
    } catch {
      finish()
    }
  })
}

function parseFrame(input: unknown) {
  const raw = typeof input === 'string' ? input : input instanceof Buffer ? input.toString('utf8') : null
  if (!raw) return null

  return asRecordLoose(safeJsonParse(raw))
}

export type ProtectionMark = {
  symbol: string
  markPrice: number
  sourceMs: number
  receivedAt: number
  batchSlot: number
  markSlot: number
}

// Rise 0.16.2 marketStatsV2 wire timestamps are epoch seconds. Never
// substitute local arrival time or take markPrice from a separate feed.
export function parseProtectionMark(input: unknown): ProtectionMark | null {
  const batch = parseFrame(input)
  if (batch?.channel !== 'marketStatsV2' || !Array.isArray(batch.stats) || batch.stats.length !== 1) return null
  const row = asRecordLoose(batch.stats[0])
  if (!row || typeof row.symbol !== 'string' || typeof row.markPrice !== 'number') return null
  const integer = (value: unknown) => {
    const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
    return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : NaN
  }
  const sourceMs = integer(row.timestamp) * 1000
  const batchSlot = integer(batch.slot)
  const markSlot = integer(row.markPriceSlot)
  if (!Number.isSafeInteger(sourceMs) || !(markSlot <= batchSlot)) return null
  return { symbol: row.symbol, markPrice: row.markPrice, sourceMs, receivedAt: Date.now(), batchSlot, markSlot }
}

function parseMarketStatsMessage(input: unknown): PhoenixMarketStats | null {
  const record = parseFrame(input)
  if (!record || record.channel !== 'market') return null

  const symbol = normalizeVenueSymbol(asStringRaw(record.symbol))
  if (!symbol) return null

  return {
    symbol,
    markPrice: parseNullableNumber(record.markPx),
    midPrice: parseNullableNumber(record.midPx),
    oraclePrice: parseNullableNumber(record.oraclePx),
    fundingRate: parseNullableNumber(record.funding),
    openInterest: parseNullableNumber(record.openInterest),
    volume24h: parseNullableNumber(record.dayNtlVlm),
    yesterdayPrice: parseNullableNumber(record.prevDayPx),
    receivedAt: Date.now(),
  }
}

/**
 * One Phoenix upstream per process (#831): the REST/WebSocket reads, their
 * response caches and the two lazily-built SDK clients, all driven by a
 * `PhoenixConfig` passed in rather than read from the env.
 */
export function createPhoenixUpstream(config: PhoenixConfig) {
  const statusCache = new Map<string, CacheEntry<PhoenixExchangeSnapshot>>()
  const marketsCache = new Map<string, CacheEntry<PhoenixMarketConfig[]>>()
  const marketStatsCache = new Map<string, CacheEntry<Map<string, PhoenixMarketStats>>>()
  const candlesCache = new Map<string, CacheEntry<unknown[]>>()

  let phoenixSdkClient: PhoenixSdkClient | null = null
  let phoenixRawSdkClient: PhoenixSdkClient | null = null

  async function fetchJson<T>(path: string, options: PhoenixFetchOptions = {}): Promise<T> {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), config.requestTimeoutMs)
    const method = options.method ?? 'GET'
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (options.authorization) headers.Authorization = options.authorization
    const init: RequestInit = { redirect: 'error', method, signal: controller.signal, headers }

    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(options.body)
    }

    try {
      const res = await fetch(`${config.apiBase}${path}`, init)

      if (!res.ok) {
        const upstreamBody = await res.text().catch(() => '')
        throw new PhoenixUpstreamError(res.status, upstreamBody, res.headers.get('retry-after'))
      }

      const text = await res.text()
      if (text.trim() === '') return null as T
      return JSON.parse(text) as T
    } finally {
      clearTimeout(timeout)
    }
  }

  async function getExchangeSnapshot(): Promise<CacheEntry<PhoenixExchangeSnapshot>> {
    return cachedJson(statusCache, 'snapshot', config.statusCacheTtlMs, () => (
      fetchJson<PhoenixExchangeSnapshot>('/v1/exchange/snapshot')
    ))
  }

  async function getRawMarkets(): Promise<CacheEntry<PhoenixMarketConfig[]>> {
    return cachedJson(marketsCache, 'markets', config.marketsCacheTtlMs, () => (
      fetchJson<PhoenixMarketConfig[]>('/exchange/markets')
    ))
  }

  async function getMarketByVenueSymbol(venueSymbol: string): Promise<{ market: PhoenixMarketConfig; fetchedAt: number } | null> {
    const entry = await getRawMarkets()
    const market = entry.data.find((candidate) => normalizeVenueSymbol(asStringRaw(candidate.symbol)) === venueSymbol)
    return market ? { market, fetchedAt: entry.fetchedAt } : null
  }

  async function getMarketStats(venueSymbols: string[]): Promise<Map<string, PhoenixMarketStats>> {
    const symbols = [...new Set(venueSymbols.map((symbol) => normalizeVenueSymbol(symbol)).filter((symbol): symbol is string => symbol !== null))]
    if (symbols.length === 0) return new Map()

    return (await cachedJson(marketStatsCache, marketStatsCacheKey(symbols), config.marketStatsCacheTtlMs, () => (
      fetchMarketStatsViaWebSocket(config.wsUrl, config.marketStatsTimeoutMs, symbols,
        (symbol) => ({ channel: 'market', symbol }), parseMarketStatsMessage)
    ))).data
  }

  /** `query` is the already-built `/candles` query string; it doubles as the cache key. */
  async function getCandles(query: string): Promise<CacheEntry<unknown[]>> {
    return cachedJson(candlesCache, query, config.candlesCacheTtlMs, () => (
      fetchJson<unknown[]>(`/candles?${query}`)
    ))
  }

  async function getProtectionMark(symbol: string) {
    const rows = await fetchMarketStatsViaWebSocket(config.wsUrl, config.marketStatsTimeoutMs, [symbol],
      (name) => ({ channel: 'marketStatsV2', symbols: [name] }), parseProtectionMark)
    return rows.get(symbol)
  }

  function getSdkClient(): PhoenixSdkClient {
    if (!phoenixSdkClient) {
      phoenixSdkClient = createPhoenixClient({
        apiUrl: config.apiBase,
        rpcUrl: config.rpcUrl,
        exchangeMetadata: { stream: true },
        flight: {
          builderAuthority: sdkAuthority(config.builderAuthority),
          builderPdaIndex: config.builderPdaIndex,
          builderSubaccountIndex: config.builderSubaccountIndex,
        },
      })
    }
    return phoenixSdkClient
  }

  function getRawSdkClient(): PhoenixSdkClient {
    if (!phoenixRawSdkClient) {
      phoenixRawSdkClient = createPhoenixClient({
        apiUrl: config.apiBase,
        rpcUrl: config.rpcUrl,
        exchangeMetadata: { stream: true },
      })
    }
    return phoenixRawSdkClient
  }

  return {
    config,
    fetchJson,
    getExchangeSnapshot,
    getRawMarkets,
    getMarketByVenueSymbol,
    getMarketStats,
    getProtectionMark,
    getCandles,
    getSdkClient,
    getRawSdkClient,
  }
}

export type PhoenixUpstream = ReturnType<typeof createPhoenixUpstream>
