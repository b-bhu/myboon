import { Hono } from 'hono'
import { assertSolanaAddress } from '@myboon/shared/meteora/data-validation'
import type { ContextPart, TokenContext } from '@myboon/shared/tokens'
import type { CoingeckoClient, CoingeckoResult } from '../coingecko/client.js'
import { COINGECKO_ATTRIBUTION, parseDecimal } from '../coingecko/helpers.js'
import { getToken, getTokenHoldersChart, getTokenPools } from '../coingecko/tokens.js'
import { getTokenTopTraders } from '../coingecko/charts.js'

function valid(address?: string): address is string {
  if (!address || address.length > 44) return false
  try { assertSolanaAddress(address, 'mint'); return true } catch { return false }
}
function money(value?: string | null) {
  const amount = parseDecimal(value)
  return amount !== null && amount >= 0 ? '$' + amount.toLocaleString('en-US', { maximumSignificantDigits: 7 }) : 'Unavailable'
}

export async function tokenContext(client: CoingeckoClient, mint: string, part: ContextPart): Promise<TokenContext> {
  function accept<T>(result: CoingeckoResult<T>) {
    if (!result.ok) throw Error()
    const context: TokenContext = { mint, part, fetchedAt: result.fetchedAt, stale: result.stale, source: COINGECKO_ATTRIBUTION, rows: [] }
    return { context, data: result.data }
  }
  if (part === 'traders') {
    const { context, data } = accept(await getTokenTopTraders(client, 'solana', mint, { traders: 5, sort: 'total_buy_usd_desc' }))
    const traders = data.data?.attributes?.traders
    if (!Array.isArray(traders)) throw Error()
    for (const trader of traders) if (valid(trader?.address)) {
      context.rows.push({ name: 'Bought · provider window', value: money(trader.total_buy_usd), address: trader.address })
    }
    return context
  }
  if (part === 'holders') {
    const { context, data } = accept(await getTokenHoldersChart(client, 'solana', mint, { days: '7' }))
    const points = data.data?.attributes?.token_holders_list
    if (!Array.isArray(points)) throw Error()
    const days = new Map<string, number>()
    for (const point of points) {
      if (Array.isArray(point) && Number.isFinite(Date.parse(point[0])) && Number.isSafeInteger(point[1]) && point[1] >= 0)
        days.set(new Date(point[0]).toISOString().slice(0, 10), point[1])
    }
    context.rows = [...days].sort().slice(-7).map(([name, count]) => ({ name, value: count.toLocaleString('en-US') + ' holders' }))
    return context
  }
  if (part === 'pools') {
    const { context, data } = accept(await getTokenPools(client, 'solana', mint))
    if (!Array.isArray(data.data)) throw Error()
    for (const pool of data.data.slice(0, 10)) {
      const legs = [pool.relationships?.base_token?.data?.id, pool.relationships?.quote_token?.data?.id]
      const attributes = pool.attributes
      if (!legs.includes('solana_' + mint) || !valid(attributes?.address)) continue
      context.rows.push({ name: attributes.name || 'Pool', value: money(attributes.reserve_in_usd), address: attributes.address })
    }
    return context
  }
  const { context, data } = accept(await getToken(client, 'solana', mint, { include: 'top_pools' }))
  const token = data.data?.attributes
  if (!token || token.address !== mint) throw Error()
  context.name = token.name
  context.symbol = token.symbol
  const pool = data.included?.find(p => p.relationships?.base_token?.data?.id === 'solana_' + mint)
  const activity = pool?.attributes?.transactions?.h24
  context.rows = [
    { name: 'Price', value: money(token.price_usd) },
    { name: 'Liquidity', value: money(token.total_reserve_in_usd) },
    { name: 'Volume · 24h', value: money(token.volume_usd?.h24) },
    { name: 'Buys / sells · 24h · one pool', value: Number.isSafeInteger(activity?.buys) && Number.isSafeInteger(activity?.sells)
      ? activity!.buys + ' / ' + activity!.sells : 'Unavailable', address: pool?.attributes?.address },
  ]
  return context
}

export function createContextRoutes(client: CoingeckoClient) {
  const app = new Hono()
  app.get('/:mint/context', async c => {
    const mint = c.req.param('mint')
    const part = c.req.query('part') ?? 'overview'
    if (!valid(mint) || !(part === 'overview' || part === 'traders' || part === 'holders' || part === 'pools'))
      return c.json({ error: 'invalid_request' }, 400)
    try { return c.json(await tokenContext(client, mint, part)) }
    catch { return c.json({ error: 'unavailable' }, 503) }
  })
  return app
}
