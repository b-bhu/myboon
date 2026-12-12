// #1192: the GET /tokens/:mint/safety route — validate the mint, then one
// token info read through the CoinGecko client. Statuses: 200 ok (with a
// stale flag), 400, 404 not_found on an upstream 404 and 503 unavailable for
// any other client failure. Never a pool call. Not behind a flag.

import { Hono, type Context } from 'hono'
import { assertSolanaAddress } from '@myboon/shared/meteora/data-validation'
import type { TokenSafetyResponse } from '@myboon/shared/tokens'
import { createTokenSafety } from './safety.js'
import type { TokenSafetyService } from './safety.js'
import type { CoingeckoClient } from '../coingecko/client.js'

const MINT_DETAIL = 'mint is not a valid Solana address'

export interface CreateTokenSafetyRoutesOptions {
  coingecko: CoingeckoClient
}

export function createTokenSafetyRoutes(options: CreateTokenSafetyRoutesOptions): Hono {
  const routes = new Hono()
  const safety = createTokenSafety({ coingecko: options.coingecko })

  // Mounted as app.route('/tokens', ...) in bootstrap/create-app.ts; the
  // full route is GET /tokens/:mint/safety.
  routes.get('/:mint/safety', safetyHandler(safety))

  return routes
}

/** The #1192 token safety route: validate the mint, then the safety service. */
function safetyHandler(safety: TokenSafetyService) {
  return async (c: Context) => {
    // The shared check throws on a mint that is not base58 or not 32 bytes;
    // the route answers 400 before any upstream call.
    const mint = c.req.param('mint') ?? ''
    try {
      assertSolanaAddress(mint, 'mint')
    } catch {
      return c.json({ error: 'Bad request', detail: MINT_DETAIL }, 400)
    }

    const result = await safety.safety(mint)
    if (!result.ok) {
      if (result.reason === 'not_found') {
        const body: TokenSafetyResponse = { status: 'not_found' }
        return c.json(body, 404)
      }
      const body: TokenSafetyResponse = { status: 'unavailable', reason: result.reason }
      return c.json(body, 503)
    }
    const body: TokenSafetyResponse = {
      status: 'ok',
      fetchedAt: result.fetchedAt,
      stale: result.stale,
      safety: result.safety,
    }
    return c.json(body, 200)
  }
}
