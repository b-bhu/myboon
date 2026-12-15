import type { ActivityEvent } from '@myboon/shared/activity-engine'
import { getTokenTopTraders } from '../coingecko/charts.js'
import type { CoingeckoClient } from '../coingecko/client.js'
import { COINGECKO_ATTRIBUTION } from '../coingecko/helpers.js'
import { iso, validMint } from '../coingecko/market-reads.js'
import { getTokenTopHolders } from '../coingecko/tokens.js'
import { getWalletTrades } from '../coingecko/wallets.js'
import { amount, samplePools, usd } from './discovery.js'

const seeds = [
  { base: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP' },
  { base: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'BONK' },
]

async function readWallet(client: CoingeckoClient, wallet: string, mint: string, to: number) {
  const from = to - 3600
  const swaps = new Map<string, number>()
  const identities = new Map<string, string>()
  let cursor: string | undefined
  for (let page = 0; page < 2; page++) {
    const result = await getWalletTrades(client, 'solana', wallet,
      { token: mint, from, to, cursor, perPage: 300, includeAnomalous: false })
    if (!result.ok || result.stale || !Array.isArray(result.data?.data)) return null
    for (const event of result.data.data) {
      const a = event?.attributes
      if (a?.is_anomalous) continue
      const at = Date.parse(a?.block_timestamp ?? '')
      const value = amount(a?.volume_in_usd)
      const sold = a?.from_token_address, bought = a?.to_token_address
      if (typeof event?.id !== 'string' || !event.id.trim() || !value || a?.tx_from_address !== wallet ||
          !(at >= from * 1000 && at <= to * 1000) || !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(a.tx_hash ?? '') ||
          typeof sold !== 'string' || typeof bought !== 'string' || !validMint(sold) || !validMint(bought) ||
          sold === bought || (sold !== mint && bought !== mint) ||
          !amount(a.from_token_amount) || !amount(a.to_token_amount)) return null
      const signed = bought === mint ? value : -value
      const identity = JSON.stringify([a.tx_hash, at, sold, bought, a.from_token_amount, a.to_token_amount, signed])
      if (identities.has(event.id) && identities.get(event.id) !== identity) return null
      identities.set(event.id, identity)
      swaps.set(event.id, signed)
    }
    const next = result.data.meta?.next_cursor
    if (next === null) return { wallet, swaps }
    if (!result.data.data.length || typeof next !== 'string' || !next.trim() || next === cursor) break
    cursor = next
  }
  // A prefix can have the opposite direction from the complete window.
  return null
}

export async function wallets(client: CoingeckoClient, now: number): Promise<ActivityEvent[] & { partial?: boolean }> {
  // Rotate one seed per shared quarter-hour. Reuse the same trending read as Trades.
  const bucket = Math.floor(now / 900_000)
  const to = bucket * 900
  const trending = bucket % 3 === 2 ? await samplePools(client).catch(() => []) : []
  const { base: mint, symbol } = trending.find(p => p.at >= now - 60_000 &&
    (p.reserve ?? 0) >= 100_000 && (p.volume ?? 0) >= 250_000) ?? seeds[bucket % 2]
  const [h, t] = await Promise.all([
    getTokenTopHolders(client, 'solana', mint, { holders: 3 }).catch(() => null),
    getTokenTopTraders(client, 'solana', mint, { traders: 3 }).catch(() => null),
  ])
  const holders = h?.ok && !h.stale && h.data?.data?.id === 'solana_' + mint ? h.data.data.attributes?.holders : undefined
  const traders = t?.ok && !t.stale && t.data?.data?.id === 'solana_' + mint ? t.data.data.attributes?.traders : undefined
  let partial = !Array.isArray(holders) || !Array.isArray(traders)
  const sample = new Map<string, Set<string>>()
  for (let i = 0; i < 3; i++) {
    for (const [role, rows] of [['trader', traders], ['holder', holders]] as const) {
      if (!Array.isArray(rows) || i >= rows.length) continue
      const wallet = rows[i]?.address
      if (typeof wallet !== 'string' || !validMint(wallet) || wallet === mint) {
        partial = true
        continue
      }
      if (!sample.has(wallet) && sample.size < 3) sample.set(wallet, new Set())
      sample.get(wallet)?.add(role)
    }
  }
  const pages = await Promise.all([...sample.keys()].map(w => readWallet(client, w, mint, to).catch(() => null)))
  const ready = pages.filter(p => p !== null)
  partial ||= ready.length !== sample.size
  if (partial && !ready.length) throw new Error('Wallet sample unavailable')
  const seen = new Set<string>()
  let value = 0
  const facts = ready.map(({ wallet, swaps }) => {
    let net = 0
    for (const [id, signed] of swaps) {
      if (seen.has(id)) throw new Error('Inconsistent wallet attribution')
      seen.add(id)
      net += signed
    }
    value += net
    return { label: wallet.slice(0, 4) + '…' + wallet.slice(-4) + ' · ' + [...sample.get(wallet)!].join('/'),
      value: (net > 0 ? '+' : '') + usd.format(net) }
  })
  if (!Number.isFinite(value)) throw new Error('Wallet sample unavailable')
  if (Math.abs(value) < 25_000) {
    // Complete wallet windows still establish partial coverage even when
    // their measured net does not qualify for a timeline event.
    return partial ? Object.assign([], { partial }) : []
  }
  const signal = 'wallet-' + mint + (value > 0 ? '-buy' : '-sell')
  const events: ActivityEvent[] = [{ id: signal + '-' + to, signal, kind: 'wallets', observedAt: iso(to * 1000), mint, symbol,
    headline: symbol + (value > 0 ? ' buys exceed sales' : ' sales exceed buys') + ' in the wallet sample',
    subject: 'Solana · ' + ready.length + (ready.length === 1 ? ' wallet' : ' wallets'), window: '1h',
    metric: { label: value > 0 ? 'Net purchases' : 'Net sales', value, unit: 'usd', signed: true },
    summary: 'Reported purchases minus sales across ' + seen.size +
      (seen.size === 1 ? ' swap.' : ' swaps.') + ' Transfers are excluded. Holdings may differ.',
    coverage: (partial ? 'Partial sample · ' : '') + ready.length + ' of ' + sample.size +
      ' selected public addresses from ' + symbol + ' holder or trader lists had complete trade pages.',
    facts, attribution: COINGECKO_ATTRIBUTION }]
  return partial ? Object.assign(events, { partial }) : events
}
