import type { ActivityEvent } from '@myboon/shared/activity-engine'
import { getCategoryPools, getTrendingPoolSearch } from '../coingecko/feeds.js'
import { COINGECKO_ATTRIBUTION as attribution } from '../coingecko/helpers.js'
import { iso } from '../coingecko/market-reads.js'
import { amount, identify, usd } from './discovery.js'
import type { Collector } from './engine.js'

// Search is ranked across networks. Retain the original index after filtering.
export const attention: Collector = async (client, now) => {
  const response = await getTrendingPoolSearch(client, { pools: 10 })
  if (!response.ok || response.stale || !Array.isArray(response.data?.data) ||
      !Number.isFinite(response.fetchedAt) || response.fetchedAt < now - 60_000) throw Error('Search sample unavailable')
  const seen = new Set<string>()
  const items: ActivityEvent[] = []
  for (const row of response.data.data.slice(0, 10)) {
    const index = row?.attributes?.trending_rank
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= 10) continue
    const p = identify(row, index)
    if (!p || seen.has(p.pool) || !p.reserve || p.reserve < 5_000) continue
    seen.add(p.pool)
    const signal = 'search_' + p.pool
    const facts = [{ label: 'Cross-network search rank', value: '#' + p.rank },
      { label: 'Turnover · 24h', value: p.volume ? usd.format(p.volume) : 'Unavailable' },
      { label: 'Liquidity', value: usd.format(p.reserve) }]
    if (Number.isFinite(p.created) && p.created <= response.fetchedAt) {
      facts.push({ label: 'Pool created', value: iso(p.created).slice(0,10) })
    }
    items.push({
      id: signal + '_' + response.fetchedAt, signal, kind: 'discovery', observedAt: iso(response.fetchedAt),
      mint: p.base, quoteMint: p.quote, dex: p.dex, pool: p.pool, symbol: p.symbol, subject: p.venue + ' · ' + p.pair, window: 'Search snapshot',
      headline: p.pair + ' ranks #' + p.rank + ' in pool searches',
      metric: { label: 'Search rank', value: p.rank, unit: 'rank' },
      summary: p.volume ? 'Traders exchanged ' + usd.format(p.volume) + ' in this pool over the last day. Turnover includes both buying and selling.'
        : 'Search interest is available. The pool has no verified daily turnover figure in this sample.',
      coverage: 'Searches across all networks at observation time. Rank and turnover measure different things.',
      attribution, facts,
    })
  }
  return items.sort((a,b) => a.metric.value - b.metric.value).slice(0,2)
}

const categories = [['meme','Memecoins'],['defi','DeFi'],['ai','AI']] as const

export const sectors: Collector = async (client, now) => {
  const slices = await Promise.all(categories.map(async ([category, name]) => {
    const res = await getCategoryPools(client, category, { page: 1, sort: 'h24_volume_usd_desc' })
    if (!res.ok || res.stale || !Array.isArray(res.data?.data) ||
        !Number.isFinite(res.fetchedAt) || res.fetchedAt < now - 300_000) throw Error('Sector sample unavailable')
    const seen = new Set<string>()
    const pools = res.data.data.slice(0,20).flatMap((row,i) => {
      const p = identify(row, i)
      const volume = amount(row?.attributes?.h24_volume_usd) ?? p?.volume
      if (!p || !volume || seen.has(p.pool)) return []
      seen.add(p.pool)
      return [{ ...p, volume }]
    })
    return { categoryId: category, name, pools, at: res.fetchedAt, volumeUsd: pools.reduce((n,p) => n + p.volume, 0) }
  }))
  const observed = slices.filter(s => s.pools.length).sort((a,b)=> b.volumeUsd - a.volumeUsd)
  if (observed.length < 2) return []
  const time = Math.min(...observed.map(s => s.at))
  // Never compare a reused stale category against a just-fetched page.
  if (observed.some(s => s.at - time > 60_000)) throw Error('Unaligned sector snapshots')
  const all = new Map(observed.flatMap(s => s.pools.map(p => [p.pool,p.volume] as const)))
  const combined = [...all.values()].reduce((sum, v) => sum + v, 0)
  const lead = observed[0]!
  const facts = lead.pools.sort((a,b)=>b.volume - a.volume).map(p => ({
    label: p.pair + ' · ' + p.venue, value: usd.format(p.volume), mint: p.base
  }))
  return [{
    id: 'sectors_' + time, signal: 'sectors_' + lead.name, kind: 'sectors', observedAt: iso(time),
    headline: lead.volumeUsd === observed[1]!.volumeUsd ? 'Solana sector turnover in focus' : lead.name + ' leads turnover in the Solana sample',
    window: '24h', subject: 'Solana · ' + all.size + ' sampled pools',
    metric: { label: lead.name + ' turnover', unit: 'usd', value: lead.volumeUsd },
    sectors: observed.map(({ categoryId, name, volumeUsd }) => ({ categoryId, name, volumeUsd })), facts,
    summary: 'Across the sampled sectors, ' + usd.format(combined) + ' changed hands. Overlapping pools count once in that total. The breakdown below covers ' + lead.name + '.',
    coverage: 'Solana pools among the first 20 global pools by turnover in each tracked sector. Missing values are excluded. These are sample totals.',
    attribution
  }]
}
