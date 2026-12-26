import { isAddress } from '@solana/kit'
import type { RaydiumPool } from '@myboon/shared/earn'
import { chartDecimal, type RaydiumCandle, type RaydiumChart } from '@myboon/shared/raydium/chart'
import { getPoolOhlcv } from '../coingecko/charts.js'
import type { CoingeckoClient } from '../coingecko/client.js'
import { COINGECKO_ATTRIBUTION } from '../coingecko/helpers.js'
import { COINGECKO_OHLCV_POLICY } from '../coingecko/policies.js'
import { depthChart, type DepthReader } from './depth.js'
import { sameIdentity } from './pools.js'
import { capabilities } from './query.js'

export type ChartDependencies = { coingecko?: CoingeckoClient; readDepth?: DepthReader }
const hour = 3_600_000
const hours = 24
type Series = 'price' | 'volume' | 'fees' | 'liquidity'

export function chartQuery(address: string, params: URLSearchParams) {
  const series = params.get('series')
  const window = capabilities.supportedWindows.find(w => w === params.get('window'))
  if (!isAddress(address) || params.size !== 2 || !window ||
      (series !== 'price' && series !== 'volume' && series !== 'fees' && series !== 'liquidity')) return null
  return { series, window } as const
}

function candle(time: number, row: readonly number[] | undefined, reverse: boolean): RaydiumCandle {
  if (!row) return { time, open: null, high: null, low: null, close: null }
  const [, open, high, low, close] = row
  if (![open, high, low, close].every(v => Number.isFinite(v) && v > 0) ||
      low > Math.min(open, close) || high < Math.max(open, close)) throw Error('Invalid price')
  return {
    time, open: chartDecimal(open, reverse), close: chartDecimal(close, reverse),
    high: chartDecimal(reverse ? low : high, reverse), low: chartDecimal(reverse ? high : low, reverse),
  }
}

async function history(
  pool: RaydiumPool, series: Exclude<Series, 'liquidity'>, end: number,
  client: CoingeckoClient | undefined, clock: () => number, verifySource: (data: object) => void,
): Promise<RaydiumChart> {
  const start = end - hours * hour
  const times = Array.from({ length: hours }, (_, i) => start + i * hour)
  const slots = new Map<number, readonly number[]>()
  let reverse = false
  let asOf = clock()
  if (series !== 'fees') {
    if (!client) throw Error('No price provider')
    const result = await getPoolOhlcv(client, 'solana', pool.address, 'hour', {
      currency: series === 'price' ? 'token' : 'usd', token: 'base', aggregate: 1,
      beforeTimestamp: end / 1000 - 1, limit: hours, includeEmptyIntervals: false,
    })
    if (!result.ok) {
      if (result.reason !== 'not_found' && result.reason !== 'plan_required') throw Error('History failed')
      asOf = clock()
    } else {
      verifySource(result.data)
      const { data, meta } = result.data
      const rows = data?.attributes?.ohlcv_list
      if (result.stale !== false || result.fetchedAt < end || typeof data?.id !== 'string' || !data.id.trim() ||
          data.type !== 'ohlcv_request_response' || !Array.isArray(rows)) throw Error('Invalid history')
      asOf = result.fetchedAt
      const base = meta?.base?.address, quote = meta?.quote?.address
      reverse = base === pool.quote.address && quote === pool.asset.address
      if (!reverse && (base !== pool.asset.address || quote !== pool.quote.address)) throw Error('Wrong pair')
      for (const row of rows) {
        if (!Array.isArray(row) || !Number.isSafeInteger(row[0]) || !Number.isSafeInteger(row[0] * 1000) ||
            row[0] % 3600) throw Error('Invalid timestamp')
        const time = row[0] * 1000
        if (time < start || time >= end) continue
        if (slots.has(time) || row.length < 5 || row.length > 6) throw Error('Invalid candle')
        if (row[5] != null && (!Number.isFinite(row[5]) || row[5] < 0)) throw Error('Invalid volume')
        slots.set(time, row)
      }
    }
  }

  function coverage(count: number) {
    return count === hours ? 'complete' : count ? 'partial' : 'unavailable'
  }
  const common = { pool: pool.address, asOf, interval: '1h' } as const
  if (series === 'price') {
    return { ...common, unit: 'quote_per_base', attribution: COINGECKO_ATTRIBUTION,
      coverage: coverage(slots.size), points: times.map(time => candle(time, slots.get(time), reverse)) }
  }
  const points = times.map(time => {
    const volume = slots.get(time)?.[5]
    if (volume == null) return { time, value: null }
    return { time, value: chartDecimal(volume) }
  })
  return { ...common, unit: 'USD', coverage: coverage(points.filter(p => p.value !== null).length), points,
    ...(series === 'volume' ? { attribution: COINGECKO_ATTRIBUTION } : {}) }
}

async function liquidity(pool: RaydiumPool, read: DepthReader | undefined, clock: () => number, deadline: number) {
  if (!read) throw Error('No depth reader')
  const controller = new AbortController()
  const end = clock() + deadline
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(controller.signal.reason)
    }, deadline)
  })
  try {
    const snapshot = await Promise.race([read(pool, controller.signal), timeout])
    if (clock() >= end) {
      controller.abort()
      throw Error('Late depth')
    }
    return depthChart(pool, snapshot)
  } finally {
    clearTimeout(timer!)
  }
}

type Identity = { pool: RaydiumPool; revoked: boolean }
type Cached = { identity: Identity; chart: RaydiumChart }
type Flight = { identity: Identity; job: Promise<RaydiumChart> }

export function createCharts(deps: ChartDependencies = {}, clock: () => number, freshFor: number, deadline: number) {
  const cache = new Map<string, Cached>()
  const flights = new Map<string, Flight>()
  // The shared client may still serve the same payload object after chart
  // eviction. Track its identity separately, without retaining raw data.
  const origins = new WeakMap<object, Identity>()
  const sources = new Set<Identity>()

  // Every confirmed exact lookup can revoke earlier evidence, including an
  // off-route miss followed by a recovery to the same address and mints.
  function reconcile(id: string, current?: RaydiumPool) {
    function revoke(identity: Identity) {
      const { pool } = identity
      if (pool.address !== id || (current && sameIdentity(pool, current))) return false
      identity.revoked = true
      return true
    }
    for (const identity of sources) if (revoke(identity)) sources.delete(identity)
    for (const entries of [cache, flights]) {
      for (const [key, { identity }] of entries) if (revoke(identity)) entries.delete(key)
    }
  }

  async function read(pool: RaydiumPool, series: Series, window: '24h', started: number) {
    const end = Math.floor(started / hour) * hour
    const depth = series === 'liquidity'
    const key = JSON.stringify([pool.address, pool.asset.address, pool.quote.address, pool.config,
      pool.feeRate, pool.tickSpacing, series, window, depth ? null : end])
    const ttl = depth ? freshFor : COINGECKO_OHLCV_POLICY.freshMs
    const cached = cache.get(key)
    if (cached) {
      cache.delete(key)
      const age = clock() - cached.chart.asOf
      if (age >= 0 && age < ttl) {
        cache.set(key, cached)
        return cached.chart
      }
    }
    const prior = flights.get(key)
    if (prior) return prior.job

    const identity: Identity = { pool, revoked: false }
    function verifySource(data: object) {
      const origin = origins.get(data)
      if (origin && (origin.revoked || origin.pool.address !== pool.address || !sameIdentity(origin.pool, pool))) {
        throw Error('Revoked history')
      }
      if (origin) return
      origins.set(data, identity)
      if (identity.revoked) throw Error('Revoked history')
      sources.add(identity)
      // Mirror the shared client's maximum entry count. Even if it retains
      // an older payload, retiring its identity must fail closed on replay.
      if (sources.size > 500) {
        const retired = sources.values().next().value!
        retired.revoked = true
        sources.delete(retired)
      }
    }
    const source = depth ? liquidity(pool, deps.readDepth, clock, deadline)
      : history(pool, series, end, deps.coingecko, clock, verifySource)
    const job = source.then(chart => {
      const age = clock() - chart.asOf
      if (flights.get(key) !== flight || !Number.isSafeInteger(chart.asOf) || chart.asOf < 0 ||
          age < 0 || age >= ttl) throw Error('Obsolete chart')
      if (chart.coverage !== 'unavailable' && (depth || clock() < end + hour)) {
        cache.set(key, { identity, chart })
        if (cache.size > 128) cache.delete(cache.keys().next().value!)
      }
      return chart
    }).finally(() => {
      if (flights.get(key) === flight) flights.delete(key)
    })
    const flight: Flight = { identity, job }
    flights.set(key, flight)
    return job
  }
  return { reconcile, read }
}
