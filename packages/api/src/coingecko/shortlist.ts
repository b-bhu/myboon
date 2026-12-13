import type { EditorialShortlist } from '@myboon/shared/market-data'
import type { CoingeckoClient } from './client.js'

export interface GlobalCoin {
  id: string
  name: string
  symbol: string
  market_cap: number | null
  current_price?: number | null
  price_change_percentage_24h?: number | null
  total_volume?: number | null
  last_updated?: string
}

const DAY = 86_400_000
const TARGET = 100
const PAGE = 250
const MAX_PAGES = 8
// Only the validated aggregate gets a daily lifetime. Partial responses must
// never mask a repaired upstream page when a failed refresh is retried.
const uncached = { freshMs: 0, staleMs: 0, notFoundMs: 0 }

export function getRankedCoins(client: CoingeckoClient, page: number, category?: string) {
  return client.get<GlobalCoin[]>('/coins/markets', {
    vs_currency: 'usd', order: 'market_cap_desc', per_page: PAGE, page, category,
  }, uncached)
}

function hasCap(c: GlobalCoin): c is GlobalCoin & { market_cap: number } {
  return Number.isFinite(c?.market_cap) && (c.market_cap ?? 0) > 0
}

async function build(client: CoingeckoClient, now: () => number): Promise<EditorialShortlist | null> {
  const started = now()
  const categories = await client.get<{ category_id: string }[]>('/coins/categories/list', {}, uncached)
  if (!categories.ok || categories.stale || !Array.isArray(categories.data)
      || !categories.data.some(c => c?.category_id === 'stablecoins')) return null

  // Both lists use the same order and page size. The stablecoin slice must
  // extend through the global cutoff, including ties at a page boundary.
  const stable = new Set<string>()
  const coins = new Map<string, GlobalCoin & {market_cap: number}>()
  let complete = false
  let stableFloor = Infinity
  let stablePage = 0
  for (let page = 1; page <= MAX_PAGES; page++) {
    const global = await getRankedCoins(client, page)
    if (!global.ok || global.stale || !Array.isArray(global.data) || !global.data.length) return null
    for (const c of global.data) {
      if (!hasCap(c)) continue
      if (![c.id, c.name, c.symbol].every(v => typeof v === 'string' && v.trim().length > 0)) return null
      if (!coins.has(c.id)) coins.set(c.id, c)
    }
    const ranked = [...coins.values()].sort((a, b) => b.market_cap - a.market_cap || a.id.localeCompare(b.id, 'en'))
    // Stablecoins below the last candidate cannot displace any higher coin.
    const floor = ranked.at(-1)?.market_cap ?? 0
    while (!complete && stableFloor >= floor && stablePage < MAX_PAGES) {
      const list = await getRankedCoins(client, ++stablePage, 'stablecoins')
      if (!list.ok || list.stale || !Array.isArray(list.data) || !list.data.length) return null
      for (const c of list.data) {
        if (typeof c?.id !== 'string' || !c.id.trim()) return null
        stable.add(c.id)
        if (hasCap(c)) stableFloor = Math.min(stableFloor, c.market_cap)
      }
      complete = list.data.length < PAGE
    }
    const eligible = ranked.filter(c => !stable.has(c.id))
    const cutoff = eligible[TARGET - 1]?.market_cap
    if (cutoff && (complete || stableFloor < cutoff) && (global.data.length < PAGE || floor < cutoff)) {
      if (now() >= started + DAY) return null
      return {
        asOf: new Date(started).toISOString(), expiresAt: new Date(started + DAY).toISOString(),
        assets: eligible.slice(0, TARGET).map(({ id, name, symbol }, index) => ({
          coinId: id, name, symbol, rank: index + 1,
        })),
      }
    }
    if (global.data.length < PAGE) return null
  }
  return null
}

/** API-process lifetime, refreshed on the first read after expiry. No worker timers. */
export function createEditorialShortlist(client: CoingeckoClient, now: () => number = Date.now) {
  let active: EditorialShortlist | null = null
  let pending: Promise<EditorialShortlist | null> | undefined
  let retryAt = 0
  let backoff = 5000
  return async (): Promise<EditorialShortlist | null> => {
    if (active && now() < Date.parse(active.expiresAt)) return active
    if (pending) return pending
    if (now() < retryAt) return null
    pending = build(client, now).catch(() => null).then(next => {
      if (next) {
        active = next
        backoff = 5000
      } else {
        retryAt = now() + backoff
        backoff = Math.min(300_000, backoff * 2)
      }
      return next
    }).finally(() => { pending = undefined })
    return pending
  }
}
