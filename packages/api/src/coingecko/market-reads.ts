import type { MarketHistory, MarketPoint, MarketSnapshot } from '@myboon/shared/market-data'
import { SOL_MINT, SOL_POOL } from '@myboon/shared/latest-updates'
import { getPoolOhlcv, getTokenOhlcv } from './charts.js'
import type { CoingeckoClient, CoingeckoResult } from './client.js'
import { COINGECKO_ATTRIBUTION, parseDecimal } from './helpers.js'
import { COINGECKO_OHLCV_POLICY, COINGECKO_TOKEN_PRICE_POLICY } from './policies.js'
import type { GlobalCoin } from './shortlist.js'
import { getTokenPrices } from './simple.js'

export const HOUR = 3_600_000
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
export type Window = {
  instrument: string
  from: number
  to: number
  interval: '1h' | '1d'
  currency: 'USD' | 'quote'
  since?: boolean
  opening?: boolean
  publishedAt?: number
}

export const iso = (ms: number) => new Date(ms).toISOString()
export const validMint = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)
export const validCoin = (s: string) => /^[a-z0-9][a-z0-9-]{0,95}$/.test(s)

export class MarketError extends Error {
  constructor(readonly status: 400 | 404 | 503) {
    super(status === 400 ? 'invalid_market_request' : status === 404 ? 'market_unavailable' : 'market_retry')
  }
}
function fresh<T>(res: CoingeckoResult<T>): T {
  if (!res.ok) throw new MarketError(res.reason === 'not_found' || res.reason === 'plan_required' ? 404 : 503)
  if (res.stale) throw new MarketError(503)
  return res.data
}

export function instrumentParts(instrument: string) {
  const [network, type, address, ...tail] = instrument.split(':')
  if (network === 'coin' && validCoin(type ?? '') && address === undefined) return {kind:'coin' as const, id:type}
  if (network !== 'solana' || !validMint(address ?? '') || tail.length || (type !== 'pool' && type !== 'token')) {
    throw new MarketError(400)
  }
  return { kind: type, id: address }
}

export async function readAllSolHistory(client: CoingeckoClient, now: number): Promise<MarketHistory> {
  const day = 24 * HOUR
  const start = Date.UTC(2020, 0, 1) // Before SOL listing, fixed independently of caller input.
  const to = Math.floor(now / day) * day
  const result = await client.get<{ prices?: unknown }>('/coins/solana/market_chart/range', {
    vs_currency: 'usd', interval: 'daily', from: start / 1000, to: to / 1000,
  }, COINGECKO_OHLCV_POLICY)
  const data = fresh(result)
  if (!result.ok || !Number.isFinite(result.fetchedAt) || result.fetchedAt < to) throw new MarketError(503)
  if (!Array.isArray(data?.prices)) throw new MarketError(404)

  const closes = new Map<number, number>()
  for (const row of data.prices) {
    if (!Array.isArray(row) || row.length !== 2) continue
    const [at, close] = row
    if (!Number.isSafeInteger(at) || at % day || at < start || at > to || !Number.isFinite(close) || close <= 0) continue
    if (closes.has(at) && closes.get(at) !== close) throw new MarketError(404)
    closes.set(at, close)
  }
  if (!closes.size) throw new MarketError(404)
  const times = [...closes.keys()].sort((a,b) => a - b)
  const from = times[0] - day
  return {
    instrument: 'coin:solana', currency: 'USD', interval: '1d',
    from: iso(from), to: iso(to), asOf: iso(result.fetchedAt), attribution: COINGECKO_ATTRIBUTION,
    coverage: times.length === (to - from) / day ? 'complete' : 'partial',
    points: times.map(at => ({ time: iso(at), close: closes.get(at)!, volume: null })),
  }
}

export async function readHistory(client: CoingeckoClient, window: Window, now: number): Promise<MarketHistory> {
  const {from,to,instrument,currency,interval,since} = window
  const {kind,id} = instrumentParts(instrument)
  const step = interval === '1h' ? HOUR : 24 * HOUR
  const needsStart = since || window.opening
  const start = needsStart ? from - step : from
  const rows = (to - start) / step
  if (start <= 0 || !Number.isSafeInteger(start) || !Number.isSafeInteger(to) ||
      start % step || to % step || to <= from || to > now || rows > (interval === '1h' ? 744 : 366)
      || (currency === 'quote' && kind !== 'pool')) throw new MarketError(400)
  const points = new Map<number, MarketPoint>()
  let baseAddress: string | undefined
  let quoteAddress: string | undefined
  let asOf = now
  function add(closeAt: number, close: number, volume: number | null) {
    if (!Number.isSafeInteger(closeAt) || closeAt % step !== 0 || !Number.isFinite(close) || close <= 0) throw new MarketError(404)
    if (closeAt <= start || closeAt > to) return
    if (points.has(closeAt)) throw new MarketError(404)
    // Never attribute pre-publication volume to the partial first hour.
    // A missing volume cannot invalidate an independently observed close.
    const partial = since && closeAt === from + step && window.publishedAt !== from
    points.set(closeAt, {time: iso(closeAt), close,
      volume: !partial && volume !== null && Number.isFinite(volume) && volume >= 0 ? volume : null})
  }
  if (kind === 'coin') {
    // Global OHLC timestamps are *closes* in milliseconds. The endpoint
    // accepts at most 180 daily candles or 31 days of hourly observations.
    const batch = interval === '1h' ? 744 : 180
    for (let left = start; left < to; left += batch * step) {
      const end = Math.min(to, left + batch * step)
      const result = await client.get<number[][]>('/coins/' + id + '/ohlc/range', {
        vs_currency: 'usd', interval: interval === '1h' ? 'hourly' : 'daily',
        from: left / 1000, to: end / 1000,
      }, COINGECKO_OHLCV_POLICY)
      const data = fresh(result)
      if (result.ok) asOf = Math.min(asOf, result.fetchedAt)
      if (!Array.isArray(data)) throw new MarketError(404)
      for (const row of data) {
        if (!Array.isArray(row) || row.length < 5 || !Number.isSafeInteger(row[0])) throw new MarketError(404)
        if (row[0] > left && row[0] <= end) add(row[0], row[4], null)
      }
    }
  } else {
    const tf = interval === '1h' ? 'hour' : 'day'
    // Onchain candle timestamps mark the opening second. Exclude the
    // in-progress candle and explicitly page through the six-month cap.
    const batch = interval === '1h' ? 744 : 175
    for (let end = to; end > start; end -= batch * step) {
      const left = Math.max(start, end - batch * step)
      const query = { beforeTimestamp: end / 1000 - 1, limit: (end-left)/step, includeEmptyIntervals:false }
      const result = kind === 'pool'
        ? await getPoolOhlcv(client, 'solana', id, tf, { ...query, token:'base', currency:currency === 'quote' ? 'token' : 'usd' })
        : await getTokenOhlcv(client, 'solana', id, tf, {...query, currency:'usd'})
      const data = fresh(result)
      if (result.ok) asOf = Math.min(asOf, result.fetchedAt)
      const base = data?.meta?.base?.address, quote = data?.meta?.quote?.address
      if (kind === 'pool' && (!base || !quote || base === quote || !validMint(base) || !validMint(quote)
        || (id === SOL_POOL && (base !== SOL_MINT || quote !== USDC_MINT))
        || (baseAddress && (base !== baseAddress || quote !== quoteAddress)))) throw new MarketError(404)
      if (kind === 'token' && base && base !== id) throw new MarketError(404)
      baseAddress = kind === 'pool' ? base : id
      quoteAddress = kind === 'pool' ? quote : undefined
      const dataRows = data?.data?.attributes?.ohlcv_list
      if (!Array.isArray(dataRows)) throw new MarketError(404)
      for (const row of dataRows) {
        if (!Array.isArray(row) || row.length < 5 || !Number.isSafeInteger(row[0])) throw new MarketError(404)
        const t = row[0] * 1000
        if (t >= left && t < end) add(t + step, row[4], row[5])
      }
    }
  }
  if (!Number.isFinite(asOf) || asOf < to) throw new MarketError(503)
  const baseline = needsStart ? points.get(from) : undefined
  if (needsStart && !baseline) throw new MarketError(404)
  const coverage = points.size === rows ? 'complete' : 'partial'
  if (baseline) points.delete(from)
  if (!points.size) throw new MarketError(404)
  return {
    instrument, from:iso(from), to:iso(to), interval, currency, coverage,
    baseAddress, quoteAddress, asOf: iso(asOf), attribution: COINGECKO_ATTRIBUTION,
    points: [...points.values()].sort((a,b) => a.time.localeCompare(b.time)),
    ...(baseline && since ? {baseline:{time:baseline.time, close:baseline.close}} : {}),
    ...(baseline && window.opening ? {opening:{time:baseline.time, close:baseline.close}} : {}),
  }
}

function numberOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}
export async function readSnapshots(client: CoingeckoClient, keys: string[], now: number) {
  const mints = keys.filter(validMint)
  const ids = keys.filter(key => !validMint(key))
  if (!keys.length || keys.length > 50 || !ids.every(validCoin)) throw new MarketError(400)
  const [tokens, coins] = await Promise.all([
    mints.length ? getTokenPrices(client, [...mints].sort(), {includeMarketCap:true,include24hrVol:true,include24hrPriceChange:true,includeTotalReserveInUsd:true}) : null,
    ids.length ? client.get<GlobalCoin[]>('/coins/markets', {ids:[...ids].sort().join(','),vs_currency:'usd'},COINGECKO_TOKEN_PRICE_POLICY) : null,
  ])
  if (!coins?.ok && !tokens?.ok) throw new MarketError(503)
  const data = tokens?.ok ? tokens.data?.data?.attributes : undefined
  const items: MarketSnapshot[] = keys.map(assetKey => {
    const mint = validMint(assetKey)
    const result = mint ? tokens : coins
    const coin = !mint && coins?.ok && Array.isArray(coins.data) ? coins.data.find(c => c?.id === assetKey) : undefined
    const timestamp = Date.parse(coin?.last_updated ?? '')
    const asOf = result?.ok ? Math.min(result.fetchedAt,Number.isFinite(timestamp) ? timestamp : now) : now
    const stale = !result?.ok || result.stale || now - asOf > 300_000
    const price = mint ? parseDecimal(data?.token_prices?.[assetKey]) : numberOrNull(coin?.current_price)
    return {assetKey,asOf:iso(asOf),stale,priceUsd:stale || !price || price < 0 ? null : price,
      marketCapUsd:mint ? parseDecimal(data?.market_cap_usd?.[assetKey]) : numberOrNull(coin?.market_cap),
      volume24hUsd:mint ? parseDecimal(data?.h24_volume_usd?.[assetKey]) : numberOrNull(coin?.total_volume),
      change24hPct:mint ? parseDecimal(data?.h24_price_change_percentage?.[assetKey]) : numberOrNull(coin?.price_change_percentage_24h),
      liquidityUsd:mint ? parseDecimal(data?.total_reserve_in_usd?.[assetKey]) : null}
  })
  return {items,attribution:COINGECKO_ATTRIBUTION,partial:items.some(x=>x.priceUsd===null)}
}
