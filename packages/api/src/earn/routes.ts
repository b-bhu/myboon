import { Hono } from 'hono'
import { z } from 'zod'
import { assertSolanaAddress } from '@myboon/shared/meteora/data-validation'
import type { EarnListing, EarnResult, EarnToken, EarnVenue } from '@myboon/shared/earn'

// Public discovery only. A listing is never proof of ownership, eligibility or execution terms.
const tokens = new Map<string, EarnToken>([
  { symbol: 'SOL', address: 'So11111111111111111111111111111111111111112', decimals: 9 },
  { symbol: 'USDC', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 },
  { symbol: 'USDT', address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', decimals: 6 },
  { symbol: 'cbBTC', address: 'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij', decimals: 8 },
  { symbol: 'JitoSOL', address: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', decimals: 9 },
].map(t => [t.address, t]))

const market = '7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF'
const urls = {
  orca: 'https://api.orca.so/v2/solana/pools?size=100&sortBy=tvl&sortDirection=desc',
  raydium: 'https://api-v3.raydium.io/pools/info/list?poolType=concentrated&poolSortField=liquidity&sortType=desc&pageSize=100&page=1',
  kamino: 'https://api.kamino.finance/kamino-market/' + market + '/reserves/metrics?env=mainnet-beta',
}
const address = z.string().min(32).max(44).refine(v => {
  try { assertSolanaAddress(v, 'address'); return true } catch { return false }
})
const decimal = z.string().regex(/^\d+(?:\.\d+)?$/).refine(v => Number.isFinite(Number(v)))
const positive = z.number().positive()
const mint = z.object({ address, decimals: z.number().int() })
const reserve = z.object({
  reserve: address, liquidityTokenMint: address, supplyApy: decimal, totalSupply: decimal, totalBorrow: decimal,
})
const whirlpool = z.object({
  address, poolType: z.literal('whirlpool'), hasWarning: z.literal(false),
  whirlpoolsConfig: z.literal('2LecshUwdy9xi7meFgHtFJQNSKk4KdTrcpvaB56dP2NQ'),
  tokenA: mint, tokenB: mint, tokenMintA: address, tokenMintB: address,
  feeRate: z.number().int().nonnegative().max(1_000_000), tickSpacing: positive.int(), price: decimal,
  tvlUsdc: decimal, stats: z.object({ '24h': z.object({ volume: decimal }) }),
})
const clmm = z.object({
  id: address, type: z.literal('Concentrated'),
  programId: z.literal('CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK'),
  mintA: mint, mintB: mint, price: positive, feeRate: z.number().min(0).max(1),
  tvl: z.number().nonnegative(), day: z.object({ volume: z.number().nonnegative() }),
  config: z.object({ id: address, tradeFeeRate: z.number().int(), tickSpacing: positive.int() }),
})

function listing(venue: EarnVenue, input: unknown): EarnListing | null {
  if (venue === 'kamino') {
    const r = reserve.safeParse(input).data
    const asset = r && tokens.get(r.liquidityTokenMint)
    if (!r || !asset) return null
    return { venue, address: r.reserve, asset, market, supplyApy: Number(r.supplyApy),
      totalSupply: r.totalSupply, totalBorrow: r.totalBorrow }
  }
  const data = (venue === 'orca' ? whirlpool : clmm).safeParse(input).data
  if (!data) return null
  const a = 'tokenA' in data ? data.tokenA : data.mintA
  const b = 'tokenB' in data ? data.tokenB : data.mintB
  const asset = tokens.get(a.address)
  const quote = tokens.get(b.address)
  if (!asset || !quote || asset === quote || a.decimals !== asset.decimals || b.decimals !== quote.decimals) return null
  if ('tokenA' in data) {
    if (data.tokenMintA !== a.address || data.tokenMintB !== b.address || Number(data.price) <= 0) return null
    return { venue, address: data.address, asset, quote, config: data.whirlpoolsConfig,
      price: Number(data.price), feeRate: data.feeRate / 1_000_000, tickSpacing: data.tickSpacing,
      liquidityUsd: Number(data.tvlUsdc), volume24hUsd: Number(data.stats['24h'].volume) }
  }
  if (data.config.tradeFeeRate / 1_000_000 !== data.feeRate) return null
  return { venue, address: data.id, asset, quote, config: data.config.id, price: data.price,
    feeRate: data.feeRate, tickSpacing: data.config.tickSpacing, liquidityUsd: data.tvl, volume24hUsd: data.day.volume }
}

export function parseListings(venue: EarnVenue, payload: unknown): EarnListing[] {
  const rows = z.array(z.unknown())
  const list = venue === 'kamino' ? rows.parse(payload)
    : venue === 'orca' ? z.object({ data: rows }).parse(payload).data
    : z.object({ success: z.literal(true), data: z.object({ data: rows }) }).parse(payload).data.data
  const items = list.map(row => listing(venue, row)).filter((r): r is EarnListing => !!r)
  if (new Set(items.map(r => r.address)).size !== items.length) throw Error('Ambiguous targets')
  return items
}

export function createEarnRoutes(request: typeof fetch = fetch, clock = Date.now) {
  const app = new Hono()
  const cache = new Map<EarnVenue, EarnResult>()
  const flights = new Map<EarnVenue, Promise<EarnResult>>()
  async function read(venue: EarnVenue): Promise<EarnResult> {
    const cached = cache.get(venue)
    if (cached && clock() - cached.fetchedAt < 30_000) return cached
    const prior = flights.get(venue)
    if (prior) return prior
    const job = request(urls[venue], { signal: AbortSignal.timeout(8000) }).then(async response => {
      if (!response.ok) throw Error()
      const result = { items: parseListings(venue, await response.json()), fetchedAt: clock(), stale: false }
      cache.set(venue, result)
      return result
    }).catch(error => {
      if (cached && clock() - cached.fetchedAt < 300_000) return { ...cached, stale: true }
      throw error
    }).finally(() => flights.delete(venue))
    flights.set(venue, job)
    return job
  }
  for (const venue of ['orca', 'raydium', 'kamino'] as const) {
    const path = '/' + venue + (venue === 'kamino' ? '/reserves' : '/pools')
    app.get(path + '/:address?', async c => {
      const target = c.req.param('address')
      if (target && !address.safeParse(target).success) return c.json({ error: 'invalid_request' }, 400)
      try {
        const result = await read(venue)
        if (!target) return c.json(result)
        const match = result.items.find(item => item.address === target)
        if (!match) return c.json({ error: 'not_found' }, 404)
        return c.json({ ...result, items: [match] })
      } catch { return c.json({ error: 'unavailable' }, 503) }
    })
  }
  return app
}
