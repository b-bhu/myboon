import { createHash } from 'node:crypto'
import type { ActivityEvent } from '@myboon/shared/activity-engine'
import { getPoolLiquidityEvents } from '../coingecko/charts.js'
import type { CoingeckoClient } from '../coingecko/client.js'
import { COINGECKO_ATTRIBUTION } from '../coingecko/helpers.js'
import { iso } from '../coingecko/market-reads.js'
import { amount, samplePools, supportsLiquidity, usd } from './discovery.js'

type Pool = Awaited<ReturnType<typeof samplePools>>[number]

async function readPool(client: CoingeckoClient, p: Pool, now: number): Promise<ActivityEvent[]> {
  const { base, quote, pool, symbol, pair, venue } = p
  const result = await getPoolLiquidityEvents(client, 'solana', pool, { perPage: 20 })
  if (!result.ok || result.stale || !Array.isArray(result.data?.data) ||
      !Number.isFinite(result.fetchedAt) || result.fetchedAt < now - 60_000) throw new Error('Liquidity unavailable')
  const end = result.fetchedAt
  // No assumed page ordering. A missing cursor field is not proof of the last page.
  let complete = result.data.meta?.next_cursor === null
  const changes = new Map<string, { at: number; value: number }>()
  for (const e of result.data.data) {
    const a = e?.attributes
    const at = Date.parse(a?.block_timestamp ?? '')
    if (at <= end - 1_800_000) continue
    const dollars = amount(a?.volume_in_usd)
    if (!(at <= end) || typeof e?.id !== 'string' || !e.id || !dollars ||
        a?.base_token_address !== base || a.quote_token_address !== quote ||
        (a.kind !== 'add' && a.kind !== 'remove')) {
      complete = false
      continue
    }
    const value = a.kind === 'add' ? dollars : -dollars
    const prior = changes.get(e.id)
    if (prior && (prior.at !== at || prior.value !== value)) return []
    changes.set(e.id, { at, value })
  }
  const common = { kind: 'liquidity', mint: base, quoteMint: quote, dex: p.dex, pool, symbol, subject: venue + ' · ' + pair,
    attribution: COINGECKO_ATTRIBUTION } as const
  if (!complete) {
    return [...changes].filter(([, e]) => Math.abs(e.value) >= 50_000).map(([id, { at, value }]) => {
      const signal = 'lp-' + pool + '-' + createHash('sha256').update(id).digest('hex')
      const label = value > 0 ? 'Deposit' : 'Withdrawal'
      return { ...common, signal, id: signal, observedAt: iso(at), window: 'Single event',
        headline: label + ' in the ' + pair + ' pool on ' + venue,
        metric: { label, value, unit: 'usd', signed: true },
        summary: 'This amount covers one liquidity event. Other deposits or withdrawals may offset it.',
        coverage: 'Partial event history · Solana', facts: [{ label, value: usd.format(Math.abs(value)) }] }
    })
  }
  let added = 0, removed = 0
  for (const { value } of changes.values()) {
    if (value > 0) added += value
    else removed -= value
  }
  const value = added - removed
  if (Math.abs(value) < 50_000) return []
  const signal = 'lp-' + pool + (value > 0 ? '-in' : '-out')
  return [{ ...common, signal, id: signal + '-' + end, observedAt: iso(end), window: '30m',
    headline: (value > 0 ? 'Deposits lead in ' : 'Withdrawals lead in ') + pair + ' on ' + venue,
    metric: { label: 'Net liquidity', value, unit: 'usd', signed: true },
    summary: 'Deposits minus withdrawals over 30 minutes in this pool. Price changes can also affect its total value.',
    coverage: 'Solana · reported liquidity events for one pool',
    facts: [{ label: 'Added', value: usd.format(added) }, { label: 'Removed', value: usd.format(removed) }] }]
}

export async function liquidity(client: CoingeckoClient, now: number): Promise<ActivityEvent[]> {
  const pools = (await samplePools(client)).filter(p => p.at >= now - 60_000 &&
    supportsLiquidity(p.dex)).slice(0, 2)
  const pages = await Promise.all(pools.map(p => readPool(client, p, now).catch(() => null)))
  const events = pages.flatMap(page => page ?? [])
  if (pages.includes(null)) {
    if (!events.length) throw new Error('Incomplete liquidity sample')
    for (const e of events) e.coverage += ' · another selected pool was unavailable'
  }
  return events
}
