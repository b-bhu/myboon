import type { ActivityEvent } from '@myboon/shared/activity-engine'
import type { CoingeckoClient } from '../coingecko/client.js'
import { getNetworkNewPools, getNetworkTrendingPools } from '../coingecko/feeds.js'
import { COINGECKO_ATTRIBUTION } from '../coingecko/helpers.js'
import { iso, validMint } from '../coingecko/market-reads.js'
import type { CoingeckoOnchainPool } from '../coingecko/pools.js'

export const usd = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2,
})

export function amount(raw: unknown) {
  if (typeof raw !== 'string' || !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw)) return
  const value = Number(raw)
  if (value > 0 && value <= Number.MAX_SAFE_INTEGER) return value
}

export function supportsLiquidity(dex?: string) {
  return dex === 'pumpswap' || dex === 'meteora-damm-v2' || dex === 'meteora-dynamic-amm-v2'
}

function mint(id?: string) {
  if (typeof id === 'string' && id.startsWith('solana_') && validMint(id.slice(7))) return id.slice(7)
}

export function identify(p: CoingeckoOnchainPool, index: number) {
  const a = p?.attributes, r = p?.relationships
  const pool = a?.address, network = r?.network?.data?.id, dex = r?.dex?.data?.id
  const base = mint(r?.base_token?.data?.id), quote = mint(r?.quote_token?.data?.id)
  if (typeof pool !== 'string' || !validMint(pool) || p.id !== 'solana_' + pool ||
      (network !== undefined && network !== 'solana') || !base || !quote || base === quote ||
      base === pool || quote === pool || typeof dex !== 'string' || !/^[\w.-]{1,40}$/.test(dex)) return
  // Provider names are display text only. Never resolve a mint by ticker.
  const labels = typeof a?.name === 'string' && /^([\w.-]{1,14})\s*\/\s*([\w.-]{1,14})(?:\s|$)/.exec(a.name)
  const symbol = labels ? labels[1] : base.slice(0, 6) + '…'
  const pair = symbol + '/' + (labels ? labels[2] : quote.slice(0, 6) + '…')
  const venue = dex === 'pumpswap' ? 'PumpSwap' :
    ['meteora-damm-v2', 'meteora-dynamic-amm-v2'].includes(dex) ? 'Meteora DAMM v2' : dex
  return { pool, base, quote, symbol, pair, venue, dex, rank: index + 1,
    created: Date.parse(a?.pool_created_at ?? ''), reserve: amount(a?.reserve_in_usd), volume: amount(a?.volume_usd?.h24) }
}

export async function samplePools(client: CoingeckoClient, fresh = false) {
  const read = fresh ? getNetworkNewPools : getNetworkTrendingPools
  const result = await read(client, 'solana', { page: 1 })
  if (!result.ok || result.stale || !Number.isFinite(result.fetchedAt) || !Array.isArray(result.data?.data))
    throw new Error('Solana pool sample unavailable')
  const seen = new Set<string>()
  return result.data.data.slice(0, 20).flatMap((row, index) => {
    const p = identify(row, index)
    if (!p || seen.has(p.pool)) return []
    seen.add(p.pool)
    return [{ ...p, at: result.fetchedAt }]
  })
}

export async function discovery(client: CoingeckoClient, now: number): Promise<ActivityEvent[]> {
  const [trending, recent] = await Promise.all([false, true].map(fresh => samplePools(client, fresh).catch(() => null)))
  const events: ActivityEvent[] = []
  const partial = !trending || !recent
  for (const p of [...(trending ?? []), ...(recent ?? [])]) {
    const fresh = recent?.includes(p)
    const { pool, base, symbol, pair, venue, rank, reserve, volume, created, at } = p
    if (!reserve || !volume || reserve < 100_000 || volume < (fresh ? 25_000 : 250_000) ||
        at < now - 60_000 || (fresh ? !(created <= at && created >= at - 86_400_000) : rank > 3)) continue
    const signal = (fresh ? 'new-' : 'trending-') + pool
    events.push({
      id: signal + '-' + (fresh ? created : at), signal, kind: 'discovery', pool, mint: base, quoteMint: p.quote, dex: p.dex, symbol,
      observedAt: iso(fresh ? created : at), subject: venue + ' · Solana', window: fresh ? 'Since open' : '24h',
      headline: fresh ? 'A new ' + pair + ' pool opens on ' + venue : pair + ' ranks #' + rank + ' among trending Solana pools',
      metric: fresh ? { label: 'Liquidity', value: reserve, unit: 'usd' } :
        { label: '24h turnover', value: volume, unit: 'usd' },
      summary: fresh ? 'The opening date belongs to the pool. The tokens may have traded elsewhere before it opened.' :
        'CoinGecko ranks this pool in its Solana trending list. Search interest is measured separately.',
      coverage: (partial ? 'Partial discovery sample · ' : '') + 'Solana · first page of ' + (fresh ? 'new' : 'trending') + ' pools',
      facts: [
        { label: 'Snapshot', value: iso(at) },
        ...(fresh ? [] : [{ label: 'Trending rank', value: '#' + rank }]),
        ...(created > 0 && created <= at ? [{ label: 'Pool opened', value: iso(created) }] : []),
        { label: 'Liquidity', value: usd.format(reserve) },
        { label: fresh ? 'Turnover since open' : 'Turnover · 24h', value: usd.format(volume) },
      ], attribution: COINGECKO_ATTRIBUTION,
    })
  }
  if (partial && !events.length) throw new Error('Incomplete discovery sample')
  return partial ? Object.assign(events, { partial }) : events
}
