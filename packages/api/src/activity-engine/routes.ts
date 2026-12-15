import type { ActivityKind } from '@myboon/shared/activity-engine'
import { Hono } from 'hono'
import type { CoingeckoClient } from '../coingecko/client.js'
import { createActivityEngine, type Source } from './engine.js'
import { createActivityContext, type ActivityContextOptions } from './context.js'
import { discovery } from './discovery.js'
import { liquidity } from './liquidity.js'
import { wallets } from './wallets.js'
import { attention, sectors } from './markets.js'
import { sentiment } from './sentiment.js'
import { collectTrades } from './trades.js'

const kinds = new Set<ActivityKind>(['trades', 'wallets', 'liquidity', 'discovery', 'sectors', 'macro'])
const engines = new WeakMap<CoingeckoClient, ReturnType<typeof createActivityEngine>>()
const collectors: Source[] = [
  { collect: collectTrades, kind: 'trades' },
  { collect: discovery, kind: 'discovery' },
  { collect: liquidity, kind: 'liquidity' },
  { collect: attention, kind: 'discovery', cadenceMs: 15 * 60_000, suppressMs: 6 * 3_600_000 },
  { collect: sectors, kind: 'sectors', cadenceMs: 30 * 60_000, suppressMs: 6 * 3_600_000 },
  { collect: sentiment, kind: 'macro', cadenceMs: 3_600_000 },
  { collect: wallets, kind: 'wallets', cadenceMs: 15 * 60_000 },
]

export function retainedEvent(client: CoingeckoClient, id: string) {
  return engines.get(client)?.detail(id)
}

export function latestActivityEvent(client: CoingeckoClient, mint: string): string | undefined {
  return engines.get(client)?.latestByMint(mint)
}

export function activityRoutes(client: CoingeckoClient, context?: ActivityContextOptions) {
  const app = new Hono()
  const engine = engines.get(client) ?? createActivityEngine(client, collectors)
  engines.set(client, engine)
  if (context) app.route('/', createActivityContext(engine.detail, context))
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
