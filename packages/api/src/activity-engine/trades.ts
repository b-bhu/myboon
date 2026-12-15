import { SOL_MINT, SOL_POOL } from '@myboon/shared/latest-updates'
import { getNetworkTrendingPools } from '../coingecko/feeds.js'
import { COINGECKO_ATTRIBUTION } from '../coingecko/helpers.js'
import { iso, USDC_MINT, validMint } from '../coingecko/market-reads.js'
import { getPoolsMulti, type CoingeckoOnchainPool } from '../coingecko/pools.js'
import type { Collector } from './engine.js'
import type { CoingeckoClient } from '../coingecko/client.js'

type Sample = { key: string; at: number; total: number; sellPct: number }
const baselines = new WeakMap<CoingeckoClient, Sample[]>()

function mint(id?: string) {
  if (typeof id !== 'string' || !id.startsWith('solana_')) return
  const value = id.slice(7)
  return validMint(value) ? value : undefined
}

function identity(p: CoingeckoOnchainPool) {
  const address = p?.attributes?.address
  const r = p?.relationships
  const network = r?.network?.data?.id
  const base = mint(r?.base_token?.data?.id)
  const quote = mint(r?.quote_token?.data?.id)
  if (typeof address !== 'string' || !validMint(address) || p.id !== 'solana_' + address ||
      (network !== undefined && network !== 'solana') || !base || !quote ||
      base === quote || address === base || address === quote) return
  return { address, base, quote }
}

function dollars(raw?: string) {
  if (typeof raw !== 'string' || !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(raw)) return
  const value = Number(raw)
  return Number.isFinite(value) && value <= Number.MAX_SAFE_INTEGER ? value : undefined
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 })

export const collectTrades: Collector = async (client, now) => {
  // Never let the trending list override the known pair or define identity by ticker.
  const pools = new Map<string, { base: string; quote: string }>([
    [SOL_POOL, { base: SOL_MINT, quote: USDC_MINT }],
  ])
  const trending = await getNetworkTrendingPools(client, 'solana', { page: 1 }).catch(() => null)
  const candidates = trending?.ok && !trending.stale && Array.isArray(trending.data?.data)
    ? trending.data.data : undefined
  if (candidates) {
    for (const row of candidates.slice(0, 20)) {
      const pair = identity(row)
      if (pair && !pools.has(pair.address)) pools.set(pair.address, pair)
    }
  }

  const result = await getPoolsMulti(client, 'solana', [...pools.keys()], {
    include: ['base_token', 'quote_token', 'dex'], includeVolumeBreakdown: true,
  })
  if (!result.ok || result.stale || !Array.isArray(result.data?.data) ||
      !Number.isFinite(result.fetchedAt) || result.fetchedAt < now - 60_000 || result.fetchedAt > now + 11_000) {
    throw new Error('Fresh pool volume unavailable')
  }
  const included = Array.isArray(result.data.included) ? result.data.included : []
  function label(address: string) {
    if (address === SOL_MINT) return 'SOL'
    if (address === USDC_MINT) return 'USDC'
    const symbol = included.find(t => t?.type === 'token' && t.id === 'solana_' + address &&
      t.attributes?.address === address)?.attributes?.symbol
    return typeof symbol === 'string' && /^[\w.-]{1,14}$/.test(symbol) ? symbol : address.slice(0, 6) + '…'
  }
  const at = result.fetchedAt
  const samples = (baselines.get(client) ?? []).filter(s => at - s.at <= 65 * 60_000)
  baselines.set(client, samples)
  const events = result.data.data.flatMap(row => {
    const pair = identity(row)
    if (!pair) return []
    const { address, base, quote } = pair
    const expected = pools.get(address)
    if (!expected || expected.base !== base || expected.quote !== quote) return []
    const a = row.attributes!
    const buys = dollars(a.buy_volume_usd?.h1)
    const sells = dollars(a.sell_volume_usd?.h1)
    if (buys === undefined || sells === undefined) return []
    const total = buys + sells
    const dominant = Math.max(buys, sells)
    if (!total) return []
    const key = [address, base, quote].join(':')
    const sellPct = 100 * sells / total
    // The provider's h1 windows roll. Compare only non-overlapping, nearly adjacent windows.
    const previous = samples.find(s => s.key === key && at - s.at >= 3_600_000)
    if (!samples.some(s => s.key === key && s.at === at)) {
      samples.unshift({ key, at, total, sellPct })
      if (samples.length > 350) samples.pop()
    }
    const strong = total >= 250_000 && dominant / total >= 0.62
    const shift = previous && previous.total >= 25_000 && total >= 100_000 &&
      (sellPct >= 55 ? sellPct - previous.sellPct >= 20 : sellPct <= 45 && previous.sellPct - sellPct >= 20)
    const spike = previous && total >= 100_000 && total >= 3 * previous.total
    if (!strong && !shift && !spike) return []
    const side = buys > sells ? 'Buy' : 'Sell'
    const symbol = label(base)
    const dex = row.relationships?.dex?.data?.id
    const venue = address === SOL_POOL ? 'Orca' :
      typeof dex === 'string' && /^[\w.-]{1,40}$/.test(dex) ? dex : 'Solana'
    const where = venue + ' · ' + symbol + '/' + label(quote)
    const observedAt = iso(result.fetchedAt)

    const turnover = !strong && !shift
    const signal = 'trades_' + address + '_' + (turnover ? 'volume' : side)
    const facts = [
      { label: 'Buy volume', value: usd.format(buys) },
      { label: 'Sell volume', value: usd.format(sells) },
    ]
    const tx = a.transactions?.h1
    if (previous) {
      facts.push({ label: 'Earlier 1h turnover', value: usd.format(previous.total) })
      facts.push({ label: 'Earlier window ended', value: iso(previous.at) })
    }
    if (tx && Number.isSafeInteger(tx.buys) && Number.isSafeInteger(tx.sells) &&
        tx.buys! >= 0 && tx.sells! >= 0) {
      facts.push({ label: 'Trades', value: (tx.buys! + tx.sells!).toLocaleString('en-US') })
    }
    return [{
      id: signal + '_' + result.fetchedAt, signal, kind: 'trades' as const, observedAt,
      headline: symbol + (turnover ? ' turnover jumps' : side === 'Buy' ? ' buying outweighs selling' : ' selling outweighs buying') + ' on ' + venue,
      subject: where, window: '1h', mint: base, pool: address, symbol,
      metric: { label: turnover ? 'Turnover' : side + ' volume', value: turnover ? total : dominant, unit: 'usd' as const },
      pressure: { buyUsd: buys, sellUsd: sells, previousSellPct: previous?.sellPct },
      summary: turnover && previous
        ? 'Hourly turnover rose from ' + usd.format(previous.total) + ' to ' + usd.format(total) + ' in this pool.'
        : side + ' volume accounted for ' + (100 * dominant / total).toFixed(1) +
          '% of ' + usd.format(total) + ' traded in this pool over the last hour.' +
          (shift && previous ? ' The earlier share was ' + (side === 'Sell' ? previous.sellPct : 100 - previous.sellPct).toFixed(1) + '%.' : ''),
      coverage: 'One Solana pool. Buy and sell volumes are measured against the base token.',
      facts, attribution: COINGECKO_ATTRIBUTION,
    }]
  })
  return candidates ? events : Object.assign(events, { partial: true })
}
