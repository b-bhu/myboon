import type { ActivityKind } from '@myboon/shared/activity-engine'
import { Hono } from 'hono'
import type { CoingeckoClient } from '../coingecko/client.js'
import { createActivityEngine, type Source } from './engine.js'
import { collectTrades } from './trades.js'

const kinds = new Set<ActivityKind>(['trades', 'wallets', 'liquidity', 'discovery', 'sectors', 'macro'])
const engines = new WeakMap<CoingeckoClient, ReturnType<typeof createActivityEngine>>()
const collectors: Source[] = [collectTrades]

export function activityRoutes(client: CoingeckoClient) {
  const app = new Hono()
  const engine = engines.get(client) ?? createActivityEngine(client, collectors)
  engines.set(client, engine)
  app.get('/market/activity/timeline', async c => {
    const { kind, cursor } = c.req.query()
    if (kind !== undefined && !kinds.has(kind as ActivityKind)) return c.json({ error: 'Invalid kind' }, 400)
    const page = await engine.timeline(kind as ActivityKind | undefined, cursor)
    if (page === 'invalid') return c.json({ error: 'Invalid cursor' }, 400)
    if (page === 'expired') return c.json({ error: 'Expired cursor' }, 410)
    if (page === 'unavailable') return c.json({ error: 'Activity unavailable' }, 503)
    return c.json(page)
  })
  app.get('/market/activity/events/:id', c => {
    const event = engine.detail(c.req.param('id'))
    return event ? c.json(event) : c.json({ error: 'Activity event unavailable' }, 404)
  })
  return app
}
