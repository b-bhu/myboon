import { isAddress } from '@solana/kit'
import type { EarnListing, RaydiumPool } from '@myboon/shared/earn'
import { z } from 'zod'
import type { Query, Registry } from './query.js'

export const CLMM_PROGRAM = 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK'
const key = z.string().min(32).max(44).refine(isAddress)
const mint = z.object({ address: key, decimals: z.number().int().nonnegative() })
const clmm = z.object({
  id: key, type: z.literal('Concentrated'),
  programId: z.literal(CLMM_PROGRAM),
  mintA: mint, mintB: mint, feeRate: z.number().min(0).max(1),
  config: z.object({ id: key, tradeFeeRate: z.number().int(), tickSpacing: z.number().int().positive() }),
  price: z.unknown(), tvl: z.unknown(), hasDynamicFee: z.unknown(), farmOngoingCount: z.unknown(),
  day: z.object({ volume: z.unknown(), volumeFee: z.unknown() }).nullish().catch(null),
})
const family = z.object({ id: key, type: z.string() })
const ids = z.object({ success: z.literal(true), data: z.array(z.unknown()).max(1) })
const page = z.object({ success: z.literal(true), data: z.object({
  data: z.array(z.unknown()).max(100), hasNextPage: z.boolean(),
}) })

function observation(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

export function validatePool(input: unknown, registry: Registry): RaydiumPool | 'unsupported' | 'corrupt' {
  const row = clmm.safeParse(input).data
  if (!row) {
    const type = family.safeParse(input).data?.type
    return type === 'Standard' || type === 'StandardV2' ? 'unsupported' : 'corrupt'
  }
  const { id, mintA, mintB, config, feeRate, day, farmOngoingCount } = row
  if (new Set([id, config.id, mintA.address, mintB.address]).size !== 4 ||
      config.tradeFeeRate / 1_000_000 !== feeRate) return 'corrupt'
  const asset = registry.get(mintA.address)
  const quote = registry.get(mintB.address)
  if (!asset || !quote) return 'unsupported'
  if (asset.decimals !== mintA.decimals || quote.decimals !== mintB.decimals) return 'corrupt'

  const liquidityUsd = observation(row.tvl)
  const volumeUsd = observation(day?.volume)
  const feesUsd = observation(day?.volumeFee)
  const count = observation(farmOngoingCount)
  return {
    venue: 'raydium', address: id, asset, quote, config: config.id, tickSpacing: config.tickSpacing, feeRate,
    price: observation(row.price) || null, liquidityUsd, volumeUsd, volume24hUsd: volumeUsd, feesUsd,
    feeTvl: feesUsd !== null && liquidityUsd ? observation(feesUsd / liquidityUsd) : null,
    hasRewards: count !== null && Number.isInteger(count) ? count > 0 : null,
    hasDynamicFee: typeof row.hasDynamicFee === 'boolean' ? row.hasDynamicFee : null,
    dynamicFeeRate: null, tierCount: null,
  }
}

export function numericListing(pool: RaydiumPool): EarnListing | null {
  const { venue, address, asset, quote, config, tickSpacing, feeRate, price, liquidityUsd, volume24hUsd } = pool
  if (price === null || liquidityUsd === null || volume24hUsd === null) return null
  return { venue, address, asset, quote, config, tickSpacing, feeRate, price, liquidityUsd, volume24hUsd }
}

// The original Earn page has no pagination requirement or partial-coverage signal.
// Keep rejecting duplicate numeric targets so callers can fall back to a known good page.
export function parseEarnPools(payload: unknown, registry: Registry) {
  const rows = z.object({ success: z.literal(true), data: z.object({ data: z.array(z.unknown()) }) })
    .parse(payload).data.data
  const pools: RaydiumPool[] = []
  for (const row of rows) {
    const pool = validatePool(row, registry)
    if (typeof pool !== 'string' && numericListing(pool)) pools.push(pool)
  }
  if (new Set(pools.map(p => p.address)).size !== pools.length) throw Error('Ambiguous targets')
  return pools
}

type Read = (path: string, params: URLSearchParams) => Promise<unknown>

// Shared identity check for exact-ID reads. Only a confirmed miss or unsupported target returns null.
export async function resolvePool(id: string, read: Read, registry: Registry): Promise<RaydiumPool | null> {
  const payload = await read('ids', new URLSearchParams({ ids: id }))
  const { data } = ids.parse(payload)
  if (data.length === 0 || data[0] === null) return null
  if (family.parse(data[0]).id !== id) throw Error('Wrong pool')
  const pool = validatePool(data[0], registry)
  if (pool === 'corrupt') throw Error('Invalid pool')
  return pool === 'unsupported' ? null : pool
}

export function sameIdentity(a: RaydiumPool, b: RaydiumPool) {
  return a.asset.address === b.asset.address && a.quote.address === b.quote.address &&
    a.config === b.config && a.feeRate === b.feeRate && a.tickSpacing === b.tickSpacing
}

export async function scan(query: Query, read: Read, registry: Registry) {
  const params = new URLSearchParams({
    poolType: 'concentrated', poolSortField: 'liquidity', sortType: 'desc', pageSize: '100',
  })
  const { mints } = query
  if (query.mode === 'legacy') {
    params.set('page', '1')
    const items = parseEarnPools(await read('list', params), registry)
    return { items, complete: true, interrupted: false }
  }
  if (mints[0]) params.set('mint1', mints[0])
  if (mints[1]) params.set('mint2', mints[1])

  const seen = new Set<string>()
  const valid = new Map<string, RaydiumPool>()
  let complete = true
  let interrupted = false
  for (let n = 1; n <= 5; n++) {
    params.set('page', String(n))
    let result: z.infer<typeof page>['data']
    try {
      result = page.parse(await read(mints.length ? 'mint' : 'list', params)).data
    } catch (error) {
      if (n === 1) throw error
      complete = false
      interrupted = true
      break
    }
    const previous = seen.size
    for (const raw of result.data) {
      const id = key.safeParse((raw as { id?: unknown } | null)?.id).data
      if (!id) { complete = false; continue }
      const repeated = seen.has(id)
      seen.add(id)
      const pool = validatePool(raw, registry)
      if (pool === 'corrupt' || (pool !== 'unsupported' &&
        !mints.every(m => m === pool.asset.address || m === pool.quote.address))) {
        valid.delete(id)
        complete = false
        continue
      }
      if (repeated) {
        const prior = valid.get(id)
        if (pool === 'unsupported' ? !!prior : !prior || !sameIdentity(prior, pool)) {
          valid.delete(id)
          complete = false
        }
      } else if (pool !== 'unsupported') {
        valid.set(id, pool)
      }
    }
    if (result.data.length && seen.size === previous && previous > 0) {
      complete = false
      break
    }
    if (!result.hasNextPage) break
    if (n === 5) complete = false
  }
  return { items: [...valid.values()], complete, interrupted }
}
