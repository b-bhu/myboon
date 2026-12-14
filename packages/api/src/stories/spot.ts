import type { StoryMarket } from '@myboon/shared/stories'
import { coinIdentity } from '@myboon/shared/latest-updates'
import type { CoingeckoClient } from '../coingecko/client.js'
import type { GlobalCoin } from '../coingecko/shortlist.js'
import { COINGECKO_TOKEN_PRICE_POLICY } from '../coingecko/policies.js'
import { COINGECKO_ATTRIBUTION } from '../coingecko/helpers.js'

export interface AssetLink {
  entity_id: string
  rank: 1 | 2 | 3
  asset_key: string
}

export function assetParams(ids: string[]) {
  return new URLSearchParams({
    select: 'entity_id,rank,asset_key',
    entity_id: 'in.(' + ids.join(',') + ')',
    order: 'entity_id.asc,rank.asc',
  })
}

/** One batched quote for a Story page (20 topics × up to three links).
 * A late provider can populate its cache, but cannot hold up the timeline. */
export async function spotMarkets(client: CoingeckoClient | undefined, ids: string[], links: AssetLink[],
  now: () => number, waitMs: number) {
  const rows = links.filter(row => ids.includes(row.entity_id) && [1,2,3].includes(row.rank) &&
    typeof row.asset_key === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(row.asset_key))
  const keys = [...new Set(rows.map(row => row.asset_key))].sort()
  const quotes = new Map<string, GlobalCoin>()
  if (client && keys.length) {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const result = await Promise.race([
        client.get<GlobalCoin[]>('/coins/markets', {ids: keys.join(','), vs_currency:'usd'}, COINGECKO_TOKEN_PRICE_POLICY),
        new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), waitMs) }),
      ])
      if (result?.ok && !result.stale && Array.isArray(result.data)) {
        for (const coin of result.data) if (coin && keys.includes(coin.id)) quotes.set(coin.id, coin)
      }
    } catch {
      // Missing quotes never change which instruments were linked.
    } finally { clearTimeout(timer) }
  }
  const markets = new Map<string, StoryMarket[]>()
  const at = now()
  for (const { entity_id, asset_key, rank } of rows.sort((a,b) => a.rank - b.rank)) {
    const group = markets.get(entity_id) ?? []
    const symbol = 'coin:' + asset_key
    if (group.some(m => m.rank === rank || m.symbol === symbol)) continue
    const coin = quotes.get(asset_key)
    const identity = coinIdentity(asset_key)!
    const time = Date.parse(coin?.last_updated ?? '')
    const amount = coin?.current_price
    const fresh = time <= at && at - time <= 300_000 && typeof amount === 'number' && Number.isFinite(amount) && amount > 0
    group.push({
      symbol, rank, displaySymbol: (typeof coin?.symbol === 'string' && coin.symbol.trim().toUpperCase()) || identity.symbol,
      displayName: (typeof coin?.name === 'string' && coin.name.trim()) || identity.name, attribution: COINGECKO_ATTRIBUTION,
      price: fresh ? amount : null, asOf: fresh ? new Date(time).toISOString() : null,
      change24hPct: fresh && Number.isFinite(coin?.price_change_percentage_24h) ? coin!.price_change_percentage_24h! : null,
    })
    markets.set(entity_id, group)
  }
  return markets
}
