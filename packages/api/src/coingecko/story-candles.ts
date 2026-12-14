import type { MarketCandle } from '@myboon/shared/stories'
import type { CoingeckoClient } from './client.js'
import { COINGECKO_ATTRIBUTION } from './helpers.js'
import { HOUR, instrumentParts, MarketError } from './market-reads.js'
import { COINGECKO_OHLCV_POLICY } from './policies.js'

export async function readStoryCandles(client: CoingeckoClient, query: Record<string, string>, now: number) {
  const { instrumentId = '', interval, count = '48' } = query
  const { kind, id } = instrumentParts(instrumentId)
  if (kind !== 'coin' || (interval !== '1h' && interval !== '4h' && interval !== '1d')
      || !/^(?:[2-9]|[1-4][0-9]|50)$/.test(count)) throw new MarketError(400)

  const daily = interval === '1d'
  const step = daily ? 24 * HOUR : HOUR
  const width = interval === '4h' ? 4 * step : step
  const boundary = Math.floor(now / width) * width
  // Allow one extra complete bar during publication lag. Never use a
  // partial group of hourly closes to construct the latest four-hour bar.
  const graceMs = (daily ? 40 : 20) * 60_000
  const allowLag = now - boundary < graceMs
  const from = boundary - (Number(count) + Number(allowLag)) * width
  const result = await client.get<number[][]>('/coins/' + id + '/ohlc/range', {
    vs_currency: 'usd', interval: daily ? 'daily' : 'hourly',
    from: from / 1000, to: boundary / 1000,
  }, COINGECKO_OHLCV_POLICY)
  if (!result.ok) throw new MarketError(result.reason === 'not_found' || result.reason === 'plan_required' ? 404 : 503)
  if (result.stale || !Number.isFinite(result.fetchedAt) || result.fetchedAt < boundary) throw new MarketError(503)
  if (!Array.isArray(result.data)) throw new MarketError(404)

  // CoinGecko labels each observation by its close in milliseconds.
  const closes = new Map<number, MarketCandle>()
  for (const row of result.data) {
    if (!Array.isArray(row) || row.length !== 5) throw new MarketError(404)
    const [time, open, high, low, close] = row
    if (!Number.isSafeInteger(time) || time % step) throw new MarketError(404)
    if (time <= from || time > boundary) continue
    if (closes.has(time) || ![open, high, low, close].every(v => Number.isFinite(v) && v > 0)
        || low > Math.min(open, close) || high < Math.max(open, close)) throw new MarketError(404)
    closes.set(time, { timeMs: time - step, open, high, low, close, volume: null })
  }

  const end = allowLag && !closes.has(boundary) ? boundary - width : boundary
  const candles: MarketCandle[] = []
  for (let timeMs = end - Number(count) * width; timeMs < end; timeMs += width) {
    const first = closes.get(timeMs + step)
    if (!first) throw new MarketError(404)
    const candle = { ...first }
    for (let t = timeMs + 2 * step; t <= timeMs + width; t += step) {
      const next = closes.get(t)
      if (!next) throw new MarketError(404)
      candle.high = Math.max(candle.high, next.high)
      candle.low = Math.min(candle.low, next.low)
      candle.close = next.close
    }
    candles.push(candle)
  }
  return { symbol: instrumentId, interval, candles, attribution: COINGECKO_ATTRIBUTION }
}
