import type { AlertPreferences, PriceRule } from '@myboon/shared/notifications'
import type { ActivityEvent } from '@myboon/shared/activity-engine'
import { SOL_MINT, SOL_POOL } from '@myboon/shared/latest-updates'
import type { CoingeckoClient } from '../coingecko/client.js'

export const minute = 60_000
export const hour = 60 * minute
export type Device = {
  installation: string; owner_id: string; preferences: AlertPreferences; since: Date
}
export type Candidate = {
  batch_id: string; update_id: string; slug: string; development_id: string
  importance: number; audience: 'general' | 'followers'; headline: string; body: string
  published_at: Date; published_exact: string; completed_at: Date
}
export type Alert = {
  key: string; development: string; title: string; body: string; at: number; expires: number
  data: Record<string, string>; cooldown?: string
}

const zones = new Map<string, Intl.DateTimeFormat>()
export function localTime(at: number, zone = 'UTC') {
  try {
    if (!zones.has(zone)) {
      if (zones.size >= 512) zones.clear()
      zones.set(zone, new Intl.DateTimeFormat('en-CA', {
        timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
      }))
    }
    const fields = Object.fromEntries(zones.get(zone)!.formatToParts(at).map(p => [p.type, p.value]))
    return { day: [fields.year, fields.month, fields.day].join('-'), quiet: +fields.hour >= 22 || +fields.hour < 7 }
  } catch { return { day: '', quiet: true } }
}

// Rank across a reader's installations. A followed topic can beat a close general
// headline, but not a much more important global development.
export function selectEditorial(devices: Device[], batch: Candidate[], now: number) {
  const eligible = devices.flatMap(device => {
    const prefs = device.preferences
    if (localTime(now, prefs.timezone).quiet) return []
    return batch.flatMap(c => {
      const at = c.published_at.getTime()
      const followed = prefs.stories && prefs.entities.includes(c.slug)
      if (!(followed || (prefs.general && c.audience === 'general')) ||
          !['general', 'followers'].includes(c.audience) || !Number.isInteger(c.importance) ||
          c.importance < 65 || c.importance > 100 || !c.headline.trim() || !c.body.trim() ||
          !c.development_id || !(at > +device.since && at <= +c.completed_at && +c.completed_at <= now) ||
          at <= now - hour || localTime(at, prefs.timezone).quiet || localTime(+c.completed_at, prefs.timezone).quiet) return []
      const alert: Alert = {
        key: 'batch:' + c.batch_id, development: 'news:' + c.development_id,
        title: c.headline, body: c.body, at, expires: at + hour,
        data: { kind: 'latest', updateId: c.update_id },
      }
      return [{ device, alert, observedAt: c.published_exact, score: c.importance + (followed ? 12 : 0) }]
    })
  })
  return eligible.sort((a,b) => b.score - a.score || b.alert.at - a.alert.at ||
    a.alert.data.updateId.localeCompare(b.alert.data.updateId) || +b.device.since - +a.device.since ||
    a.device.installation.localeCompare(b.device.installation))[0]
}

export type Spot = { asset: 'BTC' | 'SOL'; usd: number; at: number }
export async function sampleSpots(client: CoingeckoClient, clock = Date.now): Promise<Spot[]> {
  const result = await client.get<Record<string, { usd: number; last_updated_at: number }>>('/simple/price',
    { ids: 'bitcoin,solana', vs_currencies: 'usd', include_last_updated_at: true },
    { freshMs: 30_000, staleMs: 0 })
  if (!result.ok || result.stale) return []
  const now = clock()
  return (['BTC', 'SOL'] as const).flatMap(asset => {
    const quote = result.data?.[asset === 'BTC' ? 'bitcoin' : 'solana']
    if (!quote || !Number.isSafeInteger(quote.last_updated_at)) return []
    const at = quote.last_updated_at * 1000
    return Number.isFinite(quote.usd) && quote.usd > 0 && at <= now && at > now - 2 * minute
      ? [{ asset, usd: quote.usd, at }] : []
  })
}

function dollars(value: number) {
  return '$' + value.toLocaleString('en-US', { maximumFractionDigits: 8 })
}
export function crossings(device: Device, prev: Spot, next: Spot, now: number) {
  const events: Alert[] = []
  const consumed: string[] = []
  const { asset, at, usd } = next
  if (prev.asset !== asset || !(prev.at >= +device.since && prev.at < at && at <= now &&
      at > now - 2 * minute && at - prev.at <= 3 * minute) || prev.usd === usd) return { events, consumed }
  const up = usd > prev.usd
  function add(level: number, rule?: PriceRule) {
    const boundary = asset + ':' + level
    const key = rule ? 'rule:' + rule.id : 'auto:' + boundary + ':' + at
    events.push({
      key, development: 'price:' + boundary + ':' + at, at, expires: at + 5 * minute,
      cooldown: rule ? undefined : boundary,
      title: asset + ' crossed ' + (up ? 'above ' : 'below ') + dollars(level),
      body: 'Global spot ' + dollars(usd) + ' · Sampled ' + new Date(at).toISOString().slice(11, 16) + ' UTC · CoinGecko',
      data: { kind: 'price', asset, observedAt: new Date(at).toISOString() },
    })
  }
  const prefs = device.preferences
  for (const rule of prefs.rules ?? []) {
    if (rule.asset !== asset || !rule.armed || (rule.direction === 'above'
      ? !(prev.usd < rule.usd && usd >= rule.usd) : !(prev.usd > rule.usd && usd <= rule.usd))) continue
    consumed.push(rule.id)
    add(rule.usd, rule)
  }
  if (prefs.prices) {
    const step = asset === 'BTC' ? 1000 : 10
    const boundary = (up ? Math.floor(usd / step) : Math.ceil(usd / step)) * step
    if (up ? prev.usd < boundary : prev.usd > boundary) add(boundary)
  }
  return { events, consumed }
}

// Only the reviewed SOL/USDC Orca pool is eligible. Never relay arbitrary token
// names, wallet activity or summaries from trending pools to a lock screen.
export function reviewedActivity(event: ActivityEvent, now: number): Alert | undefined {
  const at = Date.parse(event.observedAt)
  if (event.kind !== 'trades' || event.pool !== SOL_POOL || event.mint !== SOL_MINT ||
      !event.pressure || event.window !== '1h' || !/^[a-zA-Z0-9_-]{1,180}$/.test(event.id) ||
      !(at <= now && at > now - 15 * minute)) return
  const { buyUsd, sellUsd } = event.pressure
  const total = buyUsd + sellUsd
  if (!Number.isFinite(total) || buyUsd < 0 || sellUsd < 0 || total < 250_000 ||
      Math.max(buyUsd, sellUsd) / total < 0.62) return
  const side = buyUsd > sellUsd ? 'Buy' : 'Sell'
  const signal = 'trades_' + SOL_POOL + '_' + side
  if (event.signal !== signal || event.id !== signal + '_' + at) return
  return {
    key: 'activity:' + event.id, development: 'activity:' + event.id, at, expires: at + 15 * minute,
    title: 'Unusual SOL trading on Orca',
    body: side + ' volume was ' + Math.round(100 * Math.max(buyUsd, sellUsd) / total) +
      '% of ' + dollars(Math.round(total)) + ' in the SOL/USDC pool over the last hour.',
    data: { kind: 'activity', activityEventId: event.id, mint: SOL_MINT },
    cooldown: 'activity:' + SOL_POOL,
  }
}
