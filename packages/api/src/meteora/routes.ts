// #1184: the two read-only Meteora discovery routes (`/pools/trending` and
// `/pools/new`), plus the #1185 pool safety route
// (`/pools/:address/safety`). The lists share one discovery service; `limit`
// only slices the service's cached, enriched list.

import { Hono, type Context } from 'hono'
import { assertSolanaAddress } from '@myboon/shared/meteora/data-validation'
import { createMeteoraDiscovery } from './discovery.js'
import { createMeteoraSafety } from './safety.js'
import type {
  MeteoraDiscoveryList,
  MeteoraPoolLookup,
} from './discovery.js'
import type { MeteoraSafetyService } from './safety.js'
import type { CoingeckoClient } from '../coingecko/client.js'
import type {
  MeteoraDiscoveryResponse,
  MeteoraPoolSafetyResponse,
} from '@myboon/shared/meteora/discovery'

const DEFAULT_LIMIT = 20
const LIMIT_DETAIL = 'limit must be an integer from 1 to 20'
const ADDRESS_DETAIL = 'address is not a valid Solana address'

export interface CreateMeteoraRoutesOptions {
  coingecko: CoingeckoClient
  /** Tests inject; production uses the shared Meteora Data API getPool. */
  getPool?: MeteoraPoolLookup
}

export function createMeteoraRoutes(options: CreateMeteoraRoutesOptions): Hono {
  const routes = new Hono()
  const discovery = createMeteoraDiscovery({ coingecko: options.coingecko, getPool: options.getPool })
  const safety = createMeteoraSafety({ coingecko: options.coingecko })

  routes.get('/pools/trending', handler(discovery, 'trending'))
  routes.get('/pools/new', handler(discovery, 'new'))
  routes.get('/pools/:address/safety', safetyHandler(safety))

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

/** The #1185 pool safety route: validate the address, then the safety service. */
function safetyHandler(safety: MeteoraSafetyService) {
  return async (c: Context) => {
    // The shared check throws on an address that is not base58 or not 32
    // bytes; the route answers 400 before any upstream call.
    const address = c.req.param('address') ?? ''
    try {
      assertSolanaAddress(address, 'address')
    } catch {
      return c.json({ error: 'Bad request', detail: ADDRESS_DETAIL }, 400)
    }

    const result = await safety.safety(address)
    if (!result.ok) {
      if (result.reason === 'not_found') {
        const body: MeteoraPoolSafetyResponse = { status: 'not_found' }
        return c.json(body, 404)
      }
      const body: MeteoraPoolSafetyResponse = { status: 'unavailable', reason: result.reason }
      return c.json(body, 503)
    }
    const body: MeteoraPoolSafetyResponse = {
      status: 'ok',
      fetchedAt: result.fetchedAt,
      stale: result.stale,
      safety: result.safety,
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
