import { Hono } from 'hono'
import { editorialIdentities, reviewedPhoenixSymbol } from '@myboon/shared/latest-updates'
import type { MarketAction } from '@myboon/shared/market-data'
import { assertSolanaAddress } from '@myboon/shared/meteora/data-validation'
import { fetchJupiterTokenBatch } from './jupiter-tokens.js'

type Options = {
  lookup?: typeof fetchJupiterTokenBatch
  phoenix: (symbol: string) => Promise<boolean>
}

// A mint can be verified for Jupiter without having a reviewed Phoenix contract.
export async function tokenActions(mint: string, venue: 'jupiter' | 'phoenix', options: Options): Promise<MarketAction[]> {
  if (venue === 'phoenix') {
    const asset = editorialIdentities.find(item => item.mint === mint)
    const symbol = asset && reviewedPhoenixSymbol(asset.assetKey)
    if (!symbol || !await options.phoenix(symbol)) return []
    return [{ kind: 'perps', symbol: symbol + '-PERP', label: symbol + ' perpetual on Phoenix' }]
  }
  const matches = await (options.lookup ?? fetchJupiterTokenBatch)([mint])
  if (matches.length !== 1 || matches[0].mint !== mint || matches[0].verified !== true) return []
  return [{ kind: 'swap', mint, label: 'Swap on Jupiter' }, { kind: 'spot', mint, label: 'Trade spot' }]
}

export function createTokenActions(options: Options) {
  const app = new Hono()
  app.get('/:mint/actions', async c => {
    c.header('Cache-Control', 'no-store')
    const mint = c.req.param('mint')
    const venue = c.req.query('venue')
    if (mint.length > 44 || (venue !== 'jupiter' && venue !== 'phoenix') ||
        c.req.queries('venue')?.length !== 1 || Object.keys(c.req.query()).length !== 1)
      return c.json({ error: 'invalid_request' }, 400)
    try { assertSolanaAddress(mint, 'mint') }
    catch { return c.json({ error: 'invalid_request' }, 400) }
    try { return c.json({ mint, venue, actions: await tokenActions(mint, venue, options) }) }
    catch { return c.json({ error: 'unavailable' }, 503) }
  })
  return app
}
