import { Hono } from 'hono'
import { SOL_MINT, SOL_POOL } from '@myboon/shared/latest-updates'
import { USDC_MINT } from '../coingecko/market-reads.js'
import { getPool } from '../coingecko/pools.js'
import { assertSolanaAddress } from '@myboon/shared/meteora/data-validation'
import type { ContextPart, TokenContext } from '@myboon/shared/tokens'
import type { CoingeckoClient, CoingeckoResult } from '../coingecko/client.js'
import { COINGECKO_ATTRIBUTION, parseDecimal } from '../coingecko/helpers.js'
import { getToken, getTokenHoldersChart, getTokenPools, getTokenTopHolders } from '../coingecko/tokens.js'
import { getTokenTopTraders } from '../coingecko/charts.js'
import type { CoingeckoPoolRelationships } from '../coingecko/search.js'

function label(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

function matchesPool(pool: { id?: string; attributes?: { address?: string }; relationships?: CoingeckoPoolRelationships }, mint: string) {
  const address = pool?.attributes?.address
  if (!valid(address) || (pool.id !== undefined && pool.id !== 'solana_' + address)) return false
  const legs = pool.relationships
  return legs?.base_token?.data?.id === 'solana_' + mint || legs?.quote_token?.data?.id === 'solana_' + mint
}

function valid(address?: string): address is string {
  if (typeof address !== 'string' || address.length > 44) return false
  try { assertSolanaAddress(address, 'mint'); return true } catch { return false }
}
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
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
  // An explicit empty list is a valid result. A nonempty list with no
  // usable identities or dates must stay retryable.
  function listed(context: TokenContext, list: readonly unknown[]) {
    if (list.length && !context.rows.length) throw Error()
    return context
  }
  if (part === 'concentration') {
    const { context, data } = accept(await getTokenTopHolders(client, 'solana', mint, { holders: 10 }))
    const holders = data.data?.attributes?.holders
    if (!Array.isArray(holders) || (data.data?.id !== undefined && data.data.id !== 'solana_' + mint)) throw Error()
    context.note = 'Share of total supply per address, as reported by CoinGecko.'
    for (const holder of holders) if (valid(holder?.address)) {
      const share = parseDecimal(holder.percentage)
      const rank = holder.rank && Number.isSafeInteger(holder.rank) && holder.rank > 0 ? '#' + holder.rank : 'Holder'
      context.rows.push({
        name: [rank, label(holder.label)].filter(Boolean).join(' · '),
        value: share !== null && share >= 0 && share <= 100 ? share + '%' : 'Unavailable',
        address: holder.address,
      })
    }
    return listed(context, holders)
  }
  if (part === 'traders') {
    const { context, data } = accept(await getTokenTopTraders(client, 'solana', mint, { traders: 5, sort: 'total_buy_usd_desc', includeAddressLabel: true }))
    const traders = data.data?.attributes?.traders
    if (!Array.isArray(traders) || (data.data?.id !== undefined && data.data.id !== 'solana_' + mint)) throw Error()
    context.note = 'Ranked by USD bought. CoinGecko does not specify the trading window.'
    for (const trader of traders) if (valid(trader?.address)) {
      context.rows.push({
        name: label(trader.label) ?? label(trader.name) ?? 'Trader',
        value: 'Bought ' + money(trader.total_buy_usd) + ' · Sold ' + money(trader.total_sell_usd),
        address: trader.address,
      })
    }
    return listed(context, traders)
  }
  if (part === 'holders') {
    const { context, data } = accept(await getTokenHoldersChart(client, 'solana', mint, { days: '7' }))
    const points = data.data?.attributes?.token_holders_list
    // Snapshot IDs can be opaque UUIDs. In that response the mint is in meta.token.
    const id = data.data?.id
    const address = data.meta?.token?.address
    if (!Array.isArray(points) || (address !== undefined && address !== mint)
      || (id !== undefined && id !== 'solana_' + mint && (address !== mint ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)))) throw Error()
    context.note = '7 days · last recorded count per UTC date'
    const days = new Map<string, { time: number; count: number }>()
    for (const point of points) {
      if (!Array.isArray(point) || typeof point[0] !== 'string' || !/^\d{4}-\d{2}-\d{2}(T|$)/.test(point[0])) continue
      const time = Date.parse(point[0])
      if (!Number.isFinite(time) || !isCount(point[1])) continue
      const day = new Date(time).toISOString().slice(0, 10)
      if ((days.get(day)?.time ?? -Infinity) < time) days.set(day, { time, count: point[1] })
    }
    context.rows = [...days].sort().slice(-7).map(([name, { count }]) => ({ name, value: count.toLocaleString('en-US') + ' holders' }))
    return listed(context, points)
  }
  if (part === 'pools') {
    const { context, data } = accept(await getTokenPools(client, 'solana', mint))
    if (!Array.isArray(data.data)) throw Error()
    context.note = 'Pool liquidity in USD'
    for (const pool of data.data) {
      if (!matchesPool(pool, mint)) continue
      const attributes = pool.attributes!
      context.rows.push({ name: label(attributes.name) ?? 'Pair unavailable', value: money(attributes.reserve_in_usd), address: attributes.address })
      if (context.rows.length === 10) break
    }
    return listed(context, data.data)
  }
  // SOL is the quote leg in many top pools. Prefer the same base-side pair as
  // the chart and never infer SOL buys by reading the other leg's buy count.
  const [overview, orca] = await Promise.all([
    getToken(client, 'solana', mint, { include: 'top_pools' }),
    mint === SOL_MINT ? getPool(client, 'solana', SOL_POOL).catch(() => null) : null,
  ])
  const { context, data } = accept(overview)
  const token = data.data?.attributes
  if (!token || token.address !== mint || (data.data?.id !== undefined && data.data.id !== 'solana_' + mint)) throw Error()
  context.name = label(token.name)
  context.symbol = label(token.symbol)
  const pools = data.included?.filter(p => matchesPool(p, mint))
  let pool = pools?.find(p => p.relationships?.base_token?.data?.id === 'solana_' + mint)
  const pair = orca?.ok && !orca.stale && orca.data?.data
  if (pair && pair.id === 'solana_' + SOL_POOL && pair.attributes?.address === SOL_POOL &&
      pair.relationships?.base_token?.data?.id === 'solana_' + SOL_MINT &&
      pair.relationships.quote_token?.data?.id === 'solana_' + USDC_MINT &&
      pair.relationships.dex?.data?.id === 'orca' && isCount(pair.attributes.transactions?.h24?.buys) &&
      isCount(pair.attributes.transactions?.h24?.sells)) {
    context.fetchedAt = Math.min(context.fetchedAt, orca.fetchedAt)
    pool = pair
  }
  // Pool transaction directions refer to the base token. Do not
  // relabel them as purchases of the quote token.
  const activity = pool?.relationships?.base_token?.data?.id === 'solana_' + mint
    ? pool.attributes?.transactions?.h24 : undefined
  context.rows = [
    { name: 'Price', value: money(token.price_usd) },
    { name: 'Liquidity', value: money(token.total_reserve_in_usd) },
    { name: 'Volume · 24h', value: money(token.volume_usd?.h24) },
    { name: pool && pool === pair ? 'Buys / sells · 24h · Orca' : 'Buys / sells · 24h · one pool', value: isCount(activity?.buys) && isCount(activity?.sells)
      ? activity.buys + ' / ' + activity.sells : 'Unavailable', address: pool?.attributes?.address },
  ]
  return context
}

export function createContextRoutes(client: CoingeckoClient) {
  const app = new Hono()
  app.get('/:mint/context', async c => {
    const mint = c.req.param('mint')
    const part = c.req.query('part') ?? 'overview'
    if ((c.req.queries('part')?.length ?? 0) > 1 || !valid(mint) || !(part === 'overview' || part === 'traders' || part === 'holders' || part === 'pools' || part === 'concentration'))
      return c.json({ error: 'invalid_request' }, 400)
    try { return c.json(await tokenContext(client, mint, part)) }
    catch { return c.json({ error: 'unavailable' }, 503) }
  })
  return app
}
