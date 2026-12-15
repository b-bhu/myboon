import type { CoingeckoClient, CoingeckoResult } from '../coingecko/client.js'
import { COINGECKO_ATTRIBUTION, parseDecimal } from '../coingecko/helpers.js'
import { getTokenTopHolders } from '../coingecko/tokens.js'
import { getTokenTopTraders } from '../coingecko/charts.js'
import { getWalletTrades, getWalletTransfers } from '../coingecko/wallets.js'
import { iso, validMint } from '../coingecko/market-reads.js'
import type { SeedTokenSnapshot, WalletActivity, WalletActivityResult, WalletActivityService, WalletGap } from './types.js'

type Page<T> = { data?: T[], meta?: { next_cursor?: string | null } }
type State = 'ready' | 'partial' | 'unavailable'
type Transfer = NonNullable<WalletActivityResult['transfers']>[number]

function state(results: State[]): State {
  if (!results.length || results.every(s => s === 'unavailable')) return 'unavailable'
  return results.every(s => s === 'ready') ? 'ready' : 'partial'
}

function newest<T extends { observedAt: string, id: string }>(a: T, b: T) {
  return b.observedAt.localeCompare(a.observedAt) || a.id.localeCompare(b.id)
}

function positive(value?: string | null) {
  const n = parseDecimal(value)
  return n !== null && n > 0 ? n : null
}

export function coinWalletActivity(client: CoingeckoClient, seeds: () => Promise<SeedTokenSnapshot>, now = Date.now): WalletActivityService {
  // Reuse exact query keys across minute boundaries for one client freshness
  // interval. The shared client caches successful pages and owns 429 cooldown.
  let windowStart = -Infinity
  return { async getActivity() {
    const sample = await seeds().catch(() => null)
    const gaps = new Set<WalletGap>()
    const tokens = sample && !sample.stale ? sample.tokens.filter(t => validMint(t.address)).slice(0, 3) : []
    if (sample?.stale) gaps.add('stale_seeds')
    else if (!tokens.length) gaps.add('unavailable_seeds')
    const provenance: NonNullable<WalletActivityResult['provenance']> = []
    const activities = new Map<string, WalletActivity>()
    const conflicts = new Set<string>()
    const transfers = new Map<string, Transfer>()
    const wallets = new Set<string>()
    const at = now()
    if (at < windowStart || at - windowStart >= 60_000) windowStart = at
    const to = Math.floor(windowStart / 60_000) * 60, from = to - 30 * 86400
    function fresh<T>(p: CoingeckoResult<T> | null) {
      if (!p?.ok) gaps.add(p?.reason === 'rate_limited' ? 'rate_limited' : 'upstream_error')
      else if (p.stale) gaps.add('stale_stream')
      else return p.data
    }

    const groups = await Promise.all(tokens.map(async token => {
      const [h, t] = await Promise.all([
        getTokenTopHolders(client, 'solana', token.address, { holders: 3 }).catch(() => null),
        getTokenTopTraders(client, 'solana', token.address, { traders: 3 }).catch(() => null),
      ])
      const holder = fresh(h)?.data, trader = fresh(t)?.data
      const id = 'solana_' + token.address
      const holders = holder?.id === undefined || holder.id === id ? holder?.attributes?.holders : undefined
      const traders = trader?.id === undefined || trader.id === id ? trader?.attributes?.traders : undefined
      if (!Array.isArray(holders) || !Array.isArray(traders)) gaps.add('incomplete_sample')
      return { token, holders, traders }
    }))
    for (let i = 0; i < 3; i++) for (const { token, holders, traders } of groups) for (const role of ['trader', 'holder'] as const) {
      const rows = role === 'holder' ? holders : traders
      if (!Array.isArray(rows) || i >= rows.length) continue
      const wallet = rows[i]?.address
      if (typeof wallet !== 'string' || !validMint(wallet) || wallet === token.address) {
        gaps.add('incomplete_sample')
        continue
      }
      if (wallets.size >= 3 && !wallets.has(wallet)) continue
      wallets.add(wallet)
      if (!provenance.some(p => p.wallet === wallet && p.seed === token.address && p.role === role))
        provenance.push({ wallet, seed: token.address, role })
    }

    async function pages<T>(fetch: (cursor?: string) => Promise<CoingeckoResult<Page<T>>>, visit: (row: T) => boolean): Promise<State> {
      let cursor: string | undefined
      let invalid = false
      for (let i = 0; i < 2; i++) {
        const page = fresh(await fetch(cursor).catch(() => null))
        if (!Array.isArray(page?.data)) {
          if (page || i || !gaps.size) gaps.add('incomplete_history')
          return i ? 'partial' : 'unavailable'
        }
        for (const row of page.data) if (!visit(row)) {
          gaps.add('invalid_event')
          invalid = true
        }
        const next = page.meta?.next_cursor
        if (next === null) return invalid ? 'partial' : 'ready'
        if (typeof next !== 'string' || !next.trim() || next === cursor) break
        cursor = next
      }
      gaps.add('incomplete_history')
      return 'partial'
    }

    function stamp(at?: string, hash?: string) {
      const ms = Date.parse(at ?? '')
      return typeof hash === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(hash)
        && ms >= from * 1000 && ms <= to * 1000 ? iso(ms) : null
    }
    const outcomes = await Promise.all([...wallets].map(async wallet => Promise.all([
      pages(cursor => getWalletTrades(client, 'solana', wallet, { from, to, cursor, perPage: 100, includeAnomalous: false }), event => {
        const a = event?.attributes
        if (a?.is_anomalous) return true
        const observedAt = stamp(a?.block_timestamp, a?.tx_hash)
        if (!observedAt || typeof event?.id !== 'string' || !event.id.trim() || !a?.tx_hash || a.tx_from_address !== wallet ||
          !validMint(a.to_token_address ?? '') || !validMint(a.from_token_address ?? '') || a.from_token_address === a.to_token_address) return false
        const token = tokens.find(t => t.address === a.to_token_address || t.address === a.from_token_address)
        if (!token) return true
        const buy = token.address === a.to_token_address
        const amount = positive(buy ? a.to_token_amount : a.from_token_amount)
        if (!amount) return false
        if (conflicts.has(event.id)) return false
        const prior = activities.get(event.id)
        if (prior) {
          if (prior.signature === a.tx_hash && prior.walletAddress === wallet && prior.observedAt === observedAt &&
              prior.tokenAddress === token.address && prior.action === (buy ? 'buy' : 'sell') && prior.amount === amount) return true
          activities.delete(event.id)
          conflicts.add(event.id)
          return false
        }
        activities.set(event.id, { id: event.id, walletAddress: wallet, walletLabels: [], classificationToken: token,
          action: buy ? 'buy' : 'sell', tokenAddress: token.address, tokenSymbol: token.symbol, amount,
          priceUsd: positive(buy ? a.price_to_in_usd : a.price_from_in_usd), valueUsd: positive(a.volume_in_usd),
          signature: a.tx_hash, observedAt })
        return true
      }),
      pages(cursor => getWalletTransfers(client, 'solana', wallet, { from, to, cursor, perPage: 100 }), event => {
        const a = event?.attributes
        const observedAt = stamp(a?.block_timestamp, a?.tx_hash)
        if (!observedAt || typeof event?.id !== 'string' || !event.id.trim() || !a?.tx_hash || !a.token_address || !validMint(a.token_address)) return false
        if (a.direction !== 'in' && a.direction !== 'out') return false
        if (a.direction === 'in' ? a.to_address !== wallet : a.from_address !== wallet) return false
        // When both endpoints are in the sample, retain one deterministic perspective.
        const prior = transfers.get(event.id)
        if (!prior || wallet < prior.wallet) transfers.set(event.id, { id: event.id, wallet, signature: a.tx_hash,
          mint: a.token_address, direction: a.direction, amount: positive(a.amount), observedAt })
        return true
      }),
    ])))
    const empty = !wallets.size && !gaps.size
    const streams = { trades: state(outcomes.map(o => o[0])), transfers: state(outcomes.map(o => o[1])) }
    if (empty) streams.trades = streams.transfers = 'ready'
    const failed = streams.trades === 'unavailable' && streams.transfers === 'unavailable'
    const partial = gaps.size > 0 || streams.trades !== 'ready' || streams.transfers !== 'ready'
    return {
      chain: 'solana', source: 'coingecko', attribution: COINGECKO_ATTRIBUTION,
      status: failed ? 'unavailable' : partial ? 'partial' : 'ready', partial, stale: !!sample?.stale,
      provenance, streams, gaps: [...gaps].sort(),
      coverage: { tokens, walletCount: wallets.size, limited: true, lookbackDays: 30, from: iso(from * 1000), to: iso(to * 1000) },
      activities: [...activities.values()].sort(newest).slice(0, 20), transfers: [...transfers.values()].sort(newest).slice(0, 20),
      fetchedAt: failed ? null : iso(to * 1000), nextRefreshAt: null,
      ...(failed ? { error: { code: 'PROVIDER_UNAVAILABLE', message: 'Wallet activity unavailable', retryable: true } } : {}),
    }
  } }
}
