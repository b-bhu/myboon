import { Hono } from 'hono'
import type { ActivityEvent } from '@myboon/shared/activity-engine'
import { editorialIdentities, reviewedPhoenixSymbol, type TimelineUpdate } from '@myboon/shared/latest-updates'
import type { MarketAction } from '@myboon/shared/market-data'
import { assertSolanaAddress } from '@myboon/shared/meteora/data-validation'
import { createSupabaseRest } from '@myboon/shared/supabase-rest'
import { createDestinations } from '../latest-updates/destinations.js'
import { loadTimeline } from '../latest-updates/timeline.js'
import { fetchJupiterTokenBatch } from '../tokens/jupiter-tokens.js'

export type ActivityContextOptions = Pick<Parameters<typeof createDestinations>[0],
  'supabaseUrl' | 'serviceRoleKey' | 'phoenix' | 'read'> & {
  lookup?: typeof fetchJupiterTokenBatch
}

type Detail = (id: string) => ActivityEvent | null | undefined

function exactMint(event: ActivityEvent) {
  if (typeof event.mint !== 'string' || event.mint.length > 44) return null
  try { assertSolanaAddress(event.mint, 'mint'); return event.mint }
  catch { return null }
}

export function createActivityContext(detail: Detail, options: ActivityContextOptions) {
  const app = new Hono()
  const rest = createSupabaseRest({ supabaseUrl: options.supabaseUrl, serviceRoleKey: options.serviceRoleKey, timeoutMs: 5000 })
  const read: NonNullable<ActivityContextOptions['read']> = options.read ?? ((table, query) => rest.readRows(table, query, 'atlas'))
  const destinations = createDestinations({ ...options, read, active: async () => false })
  const lookup = options.lookup ?? fetchJupiterTokenBatch

  app.get('/market/activity/events/:id/context', async c => {
    c.header('Cache-Control', 'no-store')
    const eventId = c.req.param('id')
    const event = detail(eventId)
    const missing = () => c.json({ error: 'Activity event unavailable' }, 404)
    if (!event || event.id !== eventId) return missing()
    const mint = exactMint(event)
    const actions: MarketAction[] = []
    if (!mint) return c.json({ eventId, mint, actions, update: null, story: null, partial: false })

    const identity = editorialIdentities.find(asset => asset.mint === mint)
    const symbol = identity && reviewedPhoenixSymbol(identity.assetKey)
    let failures = 0, attempts = 0
    async function attempt<T>(read: () => Promise<T>) {
      attempts++
      try { return await read() }
      catch { failures++; return null }
    }

    // Query only the newest live attachment for this reviewed key. No media or timeline scans.
    async function editorial() {
      if (!identity) return { update: null, story: null }
      const { assetKey } = identity
      const update = await attempt(async (): Promise<TimelineUpdate | null> => {
        const page = await loadTimeline(read, async () => new Map(), 1, null, undefined, [assetKey])
        const post = page.updates[0]
        return post?.assets?.some(a => a.assetKey === assetKey && a.mint === mint) ? post : null
      })
      const slug = update?.entitySlug ?? assetKey
      const story = await attempt(async () => {
        // The existing resolver checks the active entity, public story and unambiguous
        // attachment. Narrow retry avoids calling the heatmap and trade venues again.
        const query = new URLSearchParams({ subjectType: 'story', subjectId: slug, assetId: assetKey, retry: 'story' })
        const response = await destinations.request('/feed/destinations?' + query)
        if (response.status === 404) return null
        if (!response.ok) throw new Error('Story lookup failed')
        const body = await response.json() as { entitySlug?: string }
        return body.entitySlug === slug ? { slug, name: update?.entityName ?? identity.name } : null
      })
      return { update, story }
    }

    const [{ update, story }, verified, active] = await Promise.all([
      editorial(),
      attempt(async () => {
        const matches = await lookup([mint])
        return matches.length === 1 && matches[0].mint === mint && matches[0].verified === true
      }),
      symbol && attempt(() => options.phoenix(symbol)),
    ])
    // A slow venue read can outlive an event. Never carry a target past retention.
    const current = detail(eventId)
    if (current?.id !== eventId || current.mint !== mint) return missing()
    if (failures === attempts) return c.json({ error: 'Activity context unavailable' }, 503)
    if (verified) {
      actions.push({ kind: 'swap', mint, label: 'Swap on Jupiter' }, { kind: 'spot', mint, label: 'Trade spot' })
    }
    if (symbol && active) actions.push({ kind: 'perps', symbol: symbol + '-PERP', label: symbol + ' perpetual on Phoenix' })
    return c.json({ eventId, mint, update, story, actions, partial: failures > 0 })
  })
  return app
}
