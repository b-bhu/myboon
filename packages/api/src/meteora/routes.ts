// #1184: the two read-only Meteora discovery routes (`/pools/trending` and
// `/pools/new`). Both share one discovery service; `limit` only slices the
// service's cached, enriched list.

import { Hono, type Context } from 'hono'
import { createMeteoraDiscovery } from './discovery.js'
import type {
  MeteoraDiscoveryList,
  MeteoraPoolLookup,
} from './discovery.js'
import type { CoingeckoClient } from '../coingecko/client.js'
import type { MeteoraDiscoveryResponse } from '@myboon/shared/meteora/discovery'

const DEFAULT_LIMIT = 20
const LIMIT_DETAIL = 'limit must be an integer from 1 to 20'

export interface CreateMeteoraRoutesOptions {
  coingecko: CoingeckoClient
  /** Tests inject; production uses the shared Meteora Data API getPool. */
  getPool?: MeteoraPoolLookup
}

export function createMeteoraRoutes(options: CreateMeteoraRoutesOptions): Hono {
  const routes = new Hono()
  const discovery = createMeteoraDiscovery({ coingecko: options.coingecko, getPool: options.getPool })

  routes.get('/pools/trending', handler(discovery, 'trending'))
  routes.get('/pools/new', handler(discovery, 'new'))

  return routes
}

function handler(discovery: ReturnType<typeof createMeteoraDiscovery>, list: MeteoraDiscoveryList) {
  return async (c: Context) => {
    const limit = parseLimit(c.req.query('limit'))
    if (limit === null) {
      return c.json({ error: 'Bad request', detail: LIMIT_DETAIL }, 400)
    }

    const result = await discovery.pools(list)
    if (!result.ok) {
      const body: MeteoraDiscoveryResponse = { status: 'unavailable', reason: result.reason }
      return c.json(body, 503)
    }

    const body: MeteoraDiscoveryResponse = {
      status: 'ok',
      list,
      fetchedAt: result.fetchedAt,
      stale: result.stale,
      pools: result.pools.slice(0, limit),
    }
    return c.json(body, 200)
  }
}

/** Optional integer 1..20, default 20; anything else is a 400. No paging. */
export function parseLimit(raw: string | undefined): number | null {
  if (raw === undefined) return DEFAULT_LIMIT
  if (!/^\d+$/.test(raw)) return null
  const value = Number(raw)
  return value >= 1 && value <= DEFAULT_LIMIT ? value : null
}
