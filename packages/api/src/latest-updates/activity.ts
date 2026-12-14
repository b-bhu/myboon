import type { MarketHistory } from '@myboon/shared/market-data'
import { getPoolTradesRange, getTokenTradesRange, COINGECKO_TRADES_RANGE_MAX_WINDOW_MS } from '../coingecko/charts.js'
import type { CoingeckoClient } from '../coingecko/client.js'
import { instrumentParts, HOUR, iso } from '../coingecko/market-reads.js'

const PAGE_LIMIT = 4
type Sum = { buys:number, sells:number, count:number }

async function tradeTotals(client: CoingeckoClient, history: MarketHistory, from: number, to: number) {
  const { kind, id } = instrumentParts(history.instrument)
  const base = history.baseAddress
  if (!base || kind === 'coin' || to-from > COINGECKO_TRADES_RANGE_MAX_WINDOW_MS) return null
  const seen = new Set<string>()
  const cursors = new Set<string>()
  const totals = new Map<number, Sum>()
  const deadline = Date.now() + 6000
  let cursor: string | undefined
  for (let i=0; i<PAGE_LIMIT && Date.now()<deadline; i++) {
    const options = {cursor, includeAnomalous:false, perPage:100}
    const page = kind === 'pool'
      ? await getPoolTradesRange(client,'solana',id,iso(from),iso(to),options)
      : await getTokenTradesRange(client,'solana',id,iso(from),iso(to),options)
    if (!page.ok || page.stale || !Array.isArray(page.data?.data)) return null
    for (const trade of page.data.data) {
      const a = trade?.attributes
      if (!a || !trade.id || typeof trade.id !== 'string') return null
      const t = Date.parse(a.block_timestamp ?? '')
      if (!Number.isFinite(t)) return null
      if (t < from || t > to || seen.has(trade.id)) continue
      seen.add(trade.id)
      const buy:boolean = a.to_token_address === base
      const other:string|undefined = buy ? a.from_token_address : a.to_token_address
      if (!other || other === base || (!buy && a.from_token_address !== base) ||
          (kind === 'pool' && other !== history.quoteAddress) || a.is_anomalous ||
          (a.kind && a.kind !== (buy ? 'buy' : 'sell'))) return null
      const value = typeof a.volume_in_usd === 'string' && a.volume_in_usd.trim() ? Number(a.volume_in_usd) : NaN
      if (!Number.isFinite(value) || value < 0) return null
      const close = Math.max(Date.parse(history.points[0]!.time), Math.ceil(t/HOUR)*HOUR)
      const s = totals.get(close) ?? {buys:0,sells:0,count:0}
      if (buy) s.buys += value
      else s.sells += value
      s.count++
      totals.set(close,s)
    }
    const next = page.data.meta?.next_cursor
    if (next === null) return totals
    if (!next || typeof next !== 'string' || cursors.has(next)) return null
    cursors.add(next)
    cursor = next
  }
  return null
}

export async function readActivity(client:CoingeckoClient, history:MarketHistory, publishedAt?:number) {
  const {instrument,from,to,currency,interval,asOf,attribution} = history
  const start = publishedAt ?? Date.parse(from)
  const totals = await tradeTotals(client,history,start,Date.parse(to)).catch(()=>null)
  const buckets = history.points.map(({time,volume}, index) => {
    // The first after-publication candle can straddle publication. Its total
    // includes earlier trades so only a complete trade read can price this slice.
    const whole = index !== 0 || start === Date.parse(from)
    const candle = whole ? volume : null
    const row = totals?.get(Date.parse(time))
    const hasTrades = !!totals && (!!row || !candle)
    const buyUsd = hasTrades ? row?.buys ?? 0 : null
    const sellUsd = hasTrades ? row?.sells ?? 0 : null
    const volumeUsd = candle ?? (hasTrades ? (buyUsd ?? 0)+(sellUsd ?? 0) : null)
    return { time, endUtc:time, volumeUsd, tradeCount:hasTrades ? row?.count ?? 0 : null,
      buyUsd,sellUsd,buyVolumeUsd:buyUsd,sellVolumeUsd:sellUsd,
      coverage:hasTrades ? 'complete' : volumeUsd === null ? 'unavailable' : 'volume' }
  })
  return { instrument,from,to,currency,interval,asOf,attribution,buckets,
    coverage:buckets.every(b=>b.coverage==='complete') ? 'complete' : 'partial' }
}
