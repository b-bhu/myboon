import { z } from 'zod'
import type { CoingeckoClient } from '../coingecko/client.js'
import { COINGECKO_ATTRIBUTION as attribution } from '../coingecko/helpers.js'
import { indicator, type IndicatorSource } from '../coingecko/indicators.js'
import { iso } from '../coingecko/market-reads.js'
import type { Collector } from './engine.js'

const DAY = 86_400_000
const observation = z.tuple([z.number().int().positive(), z.number().finite().min(0).max(100), z.string()])
const scope = 'Global crypto market'

export function sentimentSource(client: CoingeckoClient): IndicatorSource {
  // The latest completed UTC day can arrive several hours after midnight.
  return { maxAgeMs: 2 * DAY, intervalMs: DAY, async read() {
    const response = await client.get<{ fear_and_greed?: unknown[] }>('/global/fear_and_greed_chart',
      { days: 7 }, { freshMs: 3_600_000, staleMs: 0 })
    if (!response.ok || response.stale || !Array.isArray(response.data?.fear_and_greed)) throw Error('Sentiment unavailable')
    const values = new Map<number,{ value:number; classification:string }>()
    for (const raw of response.data.fear_and_greed) {
      const parsed = observation.safeParse(raw)
      if (!parsed.success) throw Error('Invalid sentiment observation')
      const [ms,score,label] = parsed.data
      const classification = label.replaceAll('_',' ').toLowerCase()
      if (!['extreme fear','fear','neutral','greed','extreme greed'].includes(classification)) throw Error('Invalid sentiment label')
      if (ms % DAY !== 0 || ms > response.fetchedAt || values.has(ms)) throw Error('Invalid sentiment date')
      values.set(ms,{ value:score, classification: classification.charAt(0).toUpperCase() + classification.slice(1) })
    }
    const items = [...values].sort(([a],[b])=>b-a).map(([ms,row])=>({ observedAt:iso(ms), ...row, scale:'0–100' }))
    if (!items.length) throw Error('Missing observations')
    return { provider:'CoinGecko', attribution, scope, asOf:items[0]!.observedAt, updatedAt:iso(response.fetchedAt), items }
  }}
}

export const sentiment: Collector = async (client, now) => {
  const report = await indicator('sentiment', sentimentSource(client))
  const item = report.items[0]
  if (!item || !('observedAt' in item) || report.stale || item.value == null) return []
  const change = item.priorChange
  if (change === undefined || Math.abs(change) < 5) return []
  // Chart timestamps label the start of the UTC day. Date the event
  // at its close, not at midnight before the measurement began.
  const closedAt = Date.parse(item.observedAt) + DAY
  if (closedAt > now || closedAt <= now - DAY) return []
  const day = item.observedAt.slice(0,10)
  return [{
    id: 'sentiment_' + day, signal: 'sentiment_' + day, kind: 'macro',
    observedAt: iso(closedAt),
    headline: 'Fear & Greed ' + (change > 0 ? 'rises ' : 'falls ') + Math.abs(change) + ' points',
    subject: scope, window: 'Daily', metric: { label:'Fear & Greed', value:item.value, unit:'score' },
    summary: 'The global index moved from ' + (item.value-change) + ' to ' + item.value + ' in one day.',
    coverage:'Global daily observation for ' + day + ' UTC. The index spans extreme fear (0) to extreme greed (100).',
    facts:[{label:'Previous day', value:String(item.value-change)}, {label:'Daily change',value:(change>0?'+':'') + change}],
    attribution,
  }]
}
