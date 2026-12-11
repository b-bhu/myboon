// #1184: the two read-only Meteora discovery routes (`/pools/trending` and
// `/pools/new`), plus the #1185 pool safety route (`/pools/:address/safety`)
// and the #1186 pool trades route (`/pools/:address/trades`). The lists share
// one discovery service; `limit` only slices the service's cached, enriched
// list.

import { Hono, type Context } from 'hono'
import { assertSolanaAddress } from '@myboon/shared/meteora/data-validation'
import { createMeteoraDiscovery } from './discovery.js'
import { createMeteoraSafety } from './safety.js'
import { createMeteoraTrades } from './trades.js'
import type { MeteoraDiscoveryList, MeteoraPoolLookup } from './discovery.js'
import type { MeteoraSafetyService } from './safety.js'
import type { MeteoraTradesService } from './trades.js'
import type { CoingeckoClient } from '../coingecko/client.js'
import type {
  MeteoraDiscoveryResponse,
  MeteoraPoolSafetyResponse,
  MeteoraPoolTradesResponse,
} from '@myboon/shared/meteora/discovery'

const DEFAULT_LIMIT = 20
const TRADES_DEFAULT_LIMIT = 20
const TRADES_MAX_LIMIT = 50
const ADDRESS_DETAIL = 'address is not a valid Solana address'

/** The 400 detail message for a limit range of 1..max. */
function limitDetail(max: number): string {
  return `limit must be an integer from 1 to ${max}`
}

export interface CreateMeteoraRoutesOptions {
  coingecko: CoingeckoClient
  /** Tests inject; production uses the shared Meteora Data API getPool. */
  getPool?: MeteoraPoolLookup
}

export function createMeteoraRoutes(options: CreateMeteoraRoutesOptions): Hono {
  const routes = new Hono()
  const discovery = createMeteoraDiscovery({ coingecko: options.coingecko, getPool: options.getPool })
  const safety = createMeteoraSafety({ coingecko: options.coingecko })
  const trades = createMeteoraTrades({ coingecko: options.coingecko })

  routes.get('/pools/trending', handler(discovery, 'trending'))
  routes.get('/pools/new', handler(discovery, 'new'))
  routes.get('/pools/:address/safety', safetyHandler(safety))
  routes.get('/pools/:address/trades', tradesHandler(trades))

  return routes
}

function handler(discovery: ReturnType<typeof createMeteoraDiscovery>, list: MeteoraDiscoveryList) {
  return async (c: Context) => {
    const limit = parseLimit(c.req.query('limit'), DEFAULT_LIMIT, DEFAULT_LIMIT)
    if (limit === null) {
      return c.json({ error: 'Bad request', detail: limitDetail(DEFAULT_LIMIT) }, 400)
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

/** The #1186 pool trades route: validate the address and the limit, then the trades service. */
function tradesHandler(trades: MeteoraTradesService) {
  return async (c: Context) => {
    // The shared check throws on an address that is not base58 or not 32
    // bytes; the route answers 400 before any upstream call.
    const address = c.req.param('address') ?? ''
    try {
      assertSolanaAddress(address, 'address')
    } catch {
      return c.json({ error: 'Bad request', detail: ADDRESS_DETAIL }, 400)
    }

    const limit = parseLimit(c.req.query('limit'), TRADES_MAX_LIMIT, TRADES_DEFAULT_LIMIT)
    if (limit === null) {
      return c.json({ error: 'Bad request', detail: limitDetail(TRADES_MAX_LIMIT) }, 400)
    }

    const result = await trades.trades(address)
    if (!result.ok) {
      if (result.reason === 'not_found') {
        const body: MeteoraPoolTradesResponse = { status: 'not_found' }
        return c.json(body, 404)
      }
      const body: MeteoraPoolTradesResponse = { status: 'unavailable', reason: result.reason }
      return c.json(body, 503)
    }
    const body: MeteoraPoolTradesResponse = {
      status: 'ok',
      fetchedAt: result.fetchedAt,
      stale: result.stale,
      trades: result.trades.slice(0, limit),
    }
    return c.json(body, 200)
  }
}

/** Optional integer 1..max, default `fallback`; anything else is a 400. No paging. */
export function parseLimit(raw: string | undefined, max: number, fallback: number): number | null {
  if (raw === undefined) return fallback
  if (!/^\d+$/.test(raw)) return null
  const value = Number(raw)
  return value >= 1 && value <= max ? value : null
}
