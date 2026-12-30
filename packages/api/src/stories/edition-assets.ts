import type { StoryAssetInstrument, StoryAssetLink } from '@myboon/shared/stories'
import { z } from 'zod'

const key = z.string().regex(/^[A-Za-z0-9][\w.:-]{0,119}$/)
const time = z.number().int().positive().max(8640000000000000)
const schedule = z.union([z.literal('continuous'), z.object({
  verified: z.literal(true), from: time, until: time,
  sessions: z.array(z.object({ open: time, close: time })),
}).refine(s => s.from < s.until && s.sessions.every((v,i) =>
  v.open >= (i ? s.sessions[i-1].close : s.from) && v.open < v.close && v.close <= s.until))])

// Same registry as the evidence worker. Keep credentials, schedules and other
// configuration out of the response. Never guess a provider from the ticker.
const instrument = z.object({
  assetId: z.uuid().lowercase(), instrumentId: key, verified: z.literal(true), schedule,
  provider: z.enum(['coingecko','hyperliquid']), market: z.enum(['spot','perp']),
  kind: z.enum(['bitcoin','crypto','other']), venue: key, currency: key, baseUnit: key,
  network: key.optional(), contract: key.optional(),
})

export function storyInstruments(raw: string | undefined): Map<string, StoryAssetInstrument> {
  const result = new Map<string, StoryAssetInstrument>()
  if (!raw) return result
  let rows: Record<string,unknown>[]
  try { rows = z.array(z.record(z.string(),z.unknown())).parse(JSON.parse(raw)) }
  catch { return result }
  for (const row of rows) {
    const parsed = instrument.safeParse(row)
    if (!parsed.success) continue
    const m = parsed.data
    if (m.venue !== m.provider || rows.some(other => other !== row &&
      ((typeof other.assetId === 'string' && other.assetId.toLowerCase() === m.assetId) ||
        (other.provider === m.provider && other.instrumentId === m.instrumentId)))) continue
    const hint = { instrumentId:m.instrumentId, currency:m.currency, baseUnit:m.baseUnit }
    if (m.provider === 'hyperliquid' && m.market === 'perp' && m.currency === 'USD' && !m.network && !m.contract) {
      result.set(m.assetId, { ...hint, provider:m.provider, market:m.market })
    } else if (m.provider === 'coingecko' && m.market === 'spot' && /^[A-Z]{3,6}$/.test(m.currency) &&
      /^[a-z0-9][a-z0-9-]*$/.test(m.instrumentId) && Boolean(m.network) === Boolean(m.contract)) {
      result.set(m.assetId, { ...hint, provider:m.provider, market:m.market,
        ...(m.network ? { network:m.network, contract:m.contract } : {}) })
    }
  }
  return result
}

const label = z.string().trim().min(1).max(500)
const asset = z.object({assetId:z.uuid().lowercase(),name:label,symbol:label,type:label})
const link = z.discriminatedUnion('role', [
  asset.extend({role:z.literal('primary')}),
  asset.extend({role:z.literal('secondary'),sourceItemId:z.uuid(),
    category:z.enum(['technical','commercial','reaction']),reason:label,
    observedAt:z.iso.datetime({offset:true}),expiresAt:z.iso.datetime({offset:true})}),
])

/** SQL evaluates historical associations at the item's own evidence cutoff.
 * Recheck expiry against the request clock only for the actionable list. */
export function storyAssets(value: unknown, registry: Map<string,StoryAssetInstrument>, now?: number): StoryAssetLink[] {
  if (!Array.isArray(value)) return []
  const links: StoryAssetLink[] = []
  for (const entry of value) {
    const parsed = link.safeParse(entry)
    if (!parsed.success) continue
    const a = parsed.data
    if (a.role === 'secondary') {
      const start = Date.parse(a.observedAt), end = Date.parse(a.expiresAt)
      if (!(start < end) || (now !== undefined && !(start <= now && now < end))) continue
    }
    links.push({...a, instrument:registry.get(a.assetId) ?? null})
  }
  const primary = links.filter(v => v.role === 'primary')
  const picked = primary.length === 1 ? primary : []
  const seen = new Set(primary.map(v => v.assetId))
  const secondary = links.filter(v => {
    if (v.role !== 'secondary' || seen.has(v.assetId)) return false
    seen.add(v.assetId)
    return true
  })
  return [...picked,...secondary.slice(0,2)]
}
