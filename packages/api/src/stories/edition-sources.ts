import type { StoryItem, StoryItemSource } from '@myboon/shared/stories'
import { z } from 'zod'

const time = z.number().int().positive().max(8640000000000000)
const date = (ms: number) => new Date(ms).toISOString()
const publisher = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,100}$/)
const key = z.string().min(1).max(181)
const identity = z.object({itemId:z.uuid(),revision:z.string().regex(/^[1-9]\d*$/)})
const origin = z.object({
  sourceId:key, provider:publisher, reference:z.unknown(), publishedAt:time, availableAt:time, support:z.unknown().optional(),
}).refine(v => v.publishedAt <= v.availableAt)
const history = identity.and(origin)
const prose = z.string().min(1).max(900).regex(/^(?!.*(?:https?:\/\/|<[^>]*>))[^\u0000-\u001f]+$/i)
const report = identity.extend({
  headline:prose, summary:prose, context:prose.optional(), interpretation:prose.optional(),
  uncertainty:prose.optional(), whatToWatch:prose.optional(),
})
const sections = ['headline','summary','context','interpretation','uncertainty','whatToWatch'] as const
const measurement = z.object({
  instrument:prose, metric:prose, value:z.number(), unit:prose, period:prose, from:time, through:time,
})
const citation = identity.extend({
  entityId:z.uuid(), id:key, sourceId:key, provider:publisher, reference:z.string().min(1),
  observedAt:time, publishedAt:time, availableAt:time,
})
const attached = z.discriminatedUnion('kind', [
  citation.omit({id:true}).extend({kind:z.literal('news'),reference:z.unknown(),correction:z.boolean()}),
  citation.extend({
    kind:z.literal('measurement'),...measurement.shape,id:z.string().regex(/^market:[0-9a-f]{64}$/),
    provider:z.enum(['hyperliquid','coingecko']),metric:z.literal('change'),unit:z.literal('%'),
    period:z.enum(['1h','4h']),
  }),
])
const draft = report.extend({
  entityId:z.uuid(), promptVersion:z.literal('feed-item-v1'), cutoff:time, eventAt:time,
  recordedAt:time, sourceIds:z.array(key).length(1),
  claims:z.array(z.object({section:z.enum(sections),text:prose,evidenceIds:z.array(key).min(1)})),
  cited:z.array(z.discriminatedUnion('kind', [
    citation.extend({kind:z.enum(['history','fact','dispute','followUp']),text:prose}),
    citation.extend({kind:z.literal('measurement'),...measurement.shape}),
    citation.extend({kind:z.literal('cause'),explicitlyVerified:z.literal(true),measurementId:key}),
  ])),
})

// Origins and thumbnails share the same public URL checks. Never expose
// private network addresses, redirect parameters or signed query strings.
export function publicLink(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value) ||
    /[\s\\\u0000-\u001f]/.test(value)) return null
  try {
    const url = new URL(value)
    if (url.username || url.password || url.port || url.hash ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) ||
      /\.(?:localhost|local|internal|lan|home|corp|arpa|onion)$/.test(url.hostname)) return null
    for (const [name,id] of url.searchParams) {
      if (!/^(id|article|story|v)$/.test(name) || !/^[\w-]{1,80}$/.test(id)) return null
    }
    return url.href
  } catch { return null }
}

function filingLink(ref: string): string | null {
  const match = /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d{1,10}\/(\d{18})\/(\d{10}-\d{2}-\d{6})-index\.html$/.exec(ref)
  return match && match[1] === match[2].replaceAll('-','') ? ref : null
}

type Citation = z.infer<typeof draft>['cited'][number]
type Item = Pick<StoryItem,'itemId'|'revision'|'eventAt'|'text'|'originalTitle'>
type Support = Pick<StoryItem,'sources'|'report'>

// A corroboration is attached to the event, independently of the editorial
// cutoff. Only publish approved fields from the current revision. Neither
// private provider references nor raw signal text are public sources.
function corroboration(o: z.infer<typeof origin>, entityId: string, item: Item, now: number) {
  const extra = new Map<string,StoryItemSource>()
  if (!Array.isArray(o.support)) return extra
  for (const raw of o.support) {
    const part = attached.safeParse(raw)
    if (!part.success) continue
    const c = part.data
    if (c.entityId !== entityId || c.itemId !== item.itemId || c.revision !== item.revision ||
      Math.max(c.observedAt,c.publishedAt) > c.availableAt || c.availableAt > now) continue
    if (c.kind === 'news') {
      if (c.sourceId === o.sourceId) continue
      extra.set('news:'+c.sourceId,{kind:'fact',itemId:c.itemId,revision:c.revision,publisher:c.provider,
        label:c.correction ? 'Correction' : 'Additional reporting',link:publicLink(c.reference),
        observedAt:date(c.observedAt),publishedAt:date(c.publishedAt),availableAt:date(c.availableAt)})
    } else {
      if (c.id !== c.sourceId || c.through-c.from !== (c.period === '1h' ? 1 : 4)*3600000) continue
      const s = source(c,[],'',now)
      if (s) extra.set(c.id,s)
    }
  }
  return extra
}

function source(c: Citation, origins: unknown[], claim: string, cutoff: number): StoryItemSource | null {
  const parts = {
    kind:c.kind, itemId:c.itemId, revision:c.revision, publisher:c.provider, link:null,
    observedAt:date(c.observedAt), publishedAt:date(c.publishedAt), availableAt:date(c.availableAt),
  }
  if (c.kind === 'history') {
    const matches = origins.map(raw => history.safeParse(raw)).flatMap(row => row.success &&
      row.data.itemId === c.itemId && row.data.revision === c.revision && row.data.sourceId === c.sourceId ? [row.data] : [])
    if (matches.length !== 1 || matches[0].availableAt > cutoff || c.text !== claim) return null
    const original = matches[0]
    return {...parts,label:c.text,publisher:original.provider,link:publicLink(original.reference),
      publishedAt:date(original.publishedAt),availableAt:date(original.availableAt)}
  }
  if (c.kind === 'measurement') {
    if (c.from > c.through || c.through !== c.observedAt) return null
    return {...parts,label:c.instrument+' '+c.metric,measurement:{
      ...measurement.parse(c),from:date(c.from),through:date(c.through),
    }}
  }
  if (c.kind === 'cause') return {...parts,label:claim}
  if (c.text !== claim) return null
  return {...parts,label:c.text,link:c.kind === 'fact' ? filingLink(c.reference) : null}
}

/** Build a public projection of the accepted claims. The SQL view has already
 * checked visibility, including each cited item. Never serialize draft JSON. */
export function storySupport(entityId: string, item: Item, row: {
  origin: unknown; history_origins: unknown; report: unknown
}, now: number): Support {
  const parsed = origin.safeParse(row.origin)
  if (!parsed.success) return {report:null,sources:[]}
  const o = parsed.data
  const original: StoryItemSource = {
    kind:'original', itemId:item.itemId, revision:item.revision, publisher:o.provider,
    label:item.originalTitle, link:publicLink(o.reference), observedAt:item.eventAt,
    publishedAt:date(o.publishedAt), availableAt:date(o.availableAt),
  }
  const extra = corroboration(o,entityId,item,now)
  const fallback = {report:null,sources:[original,...extra.values()]}
  const result = draft.safeParse(row.report)
  if (!result.success) return fallback
  const d = result.data
  if (d.entityId !== entityId || d.itemId !== item.itemId || d.revision !== item.revision ||
    d.eventAt !== Date.parse(item.eventAt) || d.sourceIds[0] !== o.sourceId ||
    Math.max(o.availableAt,d.eventAt,d.recordedAt) > d.cutoff) return fallback

  const self = 'item:'+item.itemId+':'+item.revision
  const citations = new Map<string,Citation>()
  for (const c of d.cited) {
    if (c.entityId !== entityId || c.id === self || citations.has(c.id) ||
      Math.max(c.observedAt,c.publishedAt) > c.availableAt || c.availableAt > d.cutoff) return fallback
    if (c.kind === 'history' ? c.itemId === item.itemId || c.observedAt >= d.eventAt :
      c.itemId !== item.itemId || c.revision !== item.revision) return fallback
    citations.set(c.id,c)
  }
  const sources = new Map<string,StoryItemSource>([[self,original]])
  for (const section of sections) {
    const claims = d.claims.filter(c => c.section === section)
    if ((claims.map(c => c.text).join(' ') || undefined) !== d[section]) return fallback
    for (const claim of claims) for (const ref of claim.evidenceIds) {
      if (ref === self) {
        if (section === 'headline' ? claim.text.trim() !== item.originalTitle :
          section !== 'summary' || claim.text.trim() !== item.text) return fallback
        continue
      }
      const c = citations.get(ref)
      if (!c || (c.kind === 'cause' && (!claim.evidenceIds.includes(c.measurementId) ||
        citations.get(c.measurementId)?.kind !== 'measurement'))) return fallback
      const citation = source(c,Array.isArray(row.history_origins) ? row.history_origins : [],claim.text,d.cutoff)
      if (!citation) return fallback
      sources.set(ref,citation)
    }
  }
  if (sources.size !== citations.size + 1) return fallback
  for (const [id,s] of extra) if (!sources.has(id)) sources.set(id,s)
  return {report:report.parse(d),sources:[...sources.values()]}
}
