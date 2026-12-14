import type { ActivityBucket, MarketHistory, ReplayActivity } from '@myboon/shared/market-data'
import { getPoolTradesRange, getTokenTradesRange, COINGECKO_TRADES_RANGE_MAX_WINDOW_MS } from '../coingecko/charts.js'
import type { CoingeckoClient } from '../coingecko/client.js'
import { instrumentParts, HOUR, validMint } from '../coingecko/market-reads.js'

const PAGE_LIMIT = 4
type Sum = { buys:number, sells:number, count:number }

// A slow last page must not hold up Activity. The shared CoinGecko client
// retains ownership of in-flight reads that other requests may have joined.
async function byDeadline<T>(request: Promise<T>, deadline: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([request, new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), Math.max(0, deadline - Date.now()))
    })])
  } finally {
    clearTimeout(timer)
  }
}

async function tradeTotals(client: CoingeckoClient, history: MarketHistory, from: number, to: number) {
  const { kind, id } = instrumentParts(history.instrument)
  const base = history.baseAddress
  if (!base || kind === 'coin' || history.interval !== '1h' || history.currency !== 'USD' ||
      to-from > COINGECKO_TRADES_RANGE_MAX_WINDOW_MS) return null
  const seen = new Map<string, string>()
  const cursors = new Set<string>()
  const totals = new Map<number, Sum>()
  // CoinGecko rejects ISO timestamps with fractional seconds. Request the
  // entire publication second and apply the original millisecond bounds below.
  const fromSeconds = Math.floor(from / 1000)
  const toSeconds = Math.floor(to / 1000)
  const deadline = Date.now() + 6000
  let cursor: string | undefined
  for (let i=0; i<PAGE_LIMIT && Date.now()<deadline; i++) {
    const options = {cursor, includeAnomalous:false, perPage:100}
    const request = kind === 'pool'
      ? getPoolTradesRange(client,'solana',id,fromSeconds,toSeconds,options)
      : getTokenTradesRange(client,'solana',id,fromSeconds,toSeconds,options)
    const page = await byDeadline(request,deadline)
    if (!page?.ok || page.stale || !Array.isArray(page.data?.data)) return null
    for (const trade of page.data.data) {
      const a = trade?.attributes
      if (!a || typeof trade.id !== 'string' || !trade.id.trim() ||
          typeof a.block_timestamp !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(a.block_timestamp)) return null
      const t = Date.parse(a.block_timestamp)
      if (!Number.isFinite(t)) return null
      if (t < from || t > to) continue
      const buy:boolean = a.to_token_address === base
      const other:string|undefined = buy ? a.from_token_address : a.to_token_address
      if (!other || !validMint(other) || other === base || (!buy && a.from_token_address !== base) ||
          (kind === 'pool' && (other !== history.quoteAddress || (a.pool_address && a.pool_address !== id))) ||
          a.is_anomalous || (a.kind !== undefined && a.kind !== (buy ? 'buy' : 'sell'))) return null
      const raw:unknown = a.volume_in_usd
      const value = typeof raw === 'number' ? raw :
        typeof raw === 'string' && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw) ? Number(raw) : NaN
      if (!Number.isFinite(value) || value < 0) return null
      const event = [t,buy,other,value].join(':')
      if (seen.has(trade.id)) {
        if (seen.get(trade.id) !== event) return null
        continue
      }
      seen.set(trade.id,event)
      const close = Math.max(Date.parse(history.points[0]!.time), Math.ceil(t/HOUR)*HOUR)
      const s = totals.get(close) ?? {buys:0,sells:0,count:0}
      if (buy) s.buys += value
      else s.sells += value
      if (!Number.isFinite(s.buys + s.sells)) return null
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

export async function readActivity(client:CoingeckoClient, history:MarketHistory, publishedAt?:number): Promise<ReplayActivity> {
  const {instrument,from,to,currency,interval,asOf,attribution} = history
  const start = publishedAt ?? Date.parse(from)
  const totals = await tradeTotals(client,history,start,Date.parse(to)).catch(()=>null)
  const buckets = history.points.map<ActivityBucket>(({time,volume}, index) => {
    // The first after-publication candle can straddle publication. Its total
    // includes earlier trades so only a complete trade read can price this slice.
    const whole = index !== 0 || start === Date.parse(from)
    const candle = whole && currency === 'USD' && !instrument.startsWith('coin:') ? volume : null
    const row = totals?.get(Date.parse(time))
    const hasTrades = !!totals && (!!row || candle === null || candle === 0)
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
