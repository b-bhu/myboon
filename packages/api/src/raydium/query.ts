import { address, getAddressEncoder, isAddress } from '@solana/kit'
import type { EarnToken, RaydiumDiscoveryResult, RaydiumPool, RaydiumSort } from '@myboon/shared/earn'

const sortFields = { tvl: 'liquidityUsd', fees: 'feesUsd', volume: 'volumeUsd', feeTvl: 'feeTvl' } as const
export const capabilities: Pick<RaydiumDiscoveryResult, 'supportedWindows' | 'supportedSorts' | 'supportedFilters'> = {
  supportedWindows: ['24h'],
  supportedSorts: Object.keys(sortFields) as RaydiumSort[],
  supportedFilters: ['minTvl', 'fee', 'rewards'],
}

export type Registry = ReadonlyMap<string, EarnToken>
export type Query = {
  mode: 'legacy' | 'list' | 'legacyDetail' | 'detail'
  id?: string
  mints: string[]
  minTvl?: number
  fees: number[]
  rewards?: boolean
  window: '24h'
  sort: RaydiumSort
  direction: 'asc' | 'desc'
}

const keys = new Set(['q', 'mintA', 'mintB', 'window', 'direction', 'sort', 'cursor', ...capabilities.supportedFilters])
const decimal = /^\d+(?:\.\d+)?$/
const fee = /^\d+(?:\.\d{1,6}0*)?$/
const encoder = getAddressEncoder()

// Raydium expects ascending public key bytes, which can differ from base58 string order.
function byMint(a: string, b: string) {
  return Buffer.compare(Buffer.from(encoder.encode(address(a))), Buffer.from(encoder.encode(address(b))))
}

type Parsed = Query | 'invalid_request' | 'not_found' | { empty: true; ambiguousMints?: EarnToken[] }

export function parseQuery(params: URLSearchParams, target: string | undefined, registry: Registry): Parsed {
  for (const [k, v] of params) {
    if (!keys.has(k) || !v || (target && k !== 'window') ||
        (k !== 'fee' && params.getAll(k).length !== 1)) return 'invalid_request'
  }
  const { q, mintA, mintB, window = '24h', sort = 'tvl', direction = 'desc', rewards, minTvl } = Object.fromEntries(params)
  const fees = params.getAll('fee')
  if (window !== '24h' || !Object.hasOwn(sortFields, sort) || (direction !== 'desc' && direction !== 'asc') ||
    (rewards !== undefined && rewards !== 'true' && rewards !== 'false') ||
    (minTvl !== undefined && (!decimal.test(minTvl) || !Number.isFinite(Number(minTvl)))) ||
    fees.some(f => !fee.test(f) || Number(f) > 1)) return 'invalid_request'

  const query: Query = {
    mode: target ? (params.size ? 'detail' : 'legacyDetail') : (params.size ? 'list' : 'legacy'),
    window, sort: sort as RaydiumSort, direction, mints: [],
    minTvl: minTvl === undefined ? undefined : Number(minTvl),
    fees: [...new Set(fees.map(Number))].sort((a, b) => a - b),
    rewards: rewards === undefined ? undefined : rewards === 'true',
  }
  if (target) return isAddress(target) ? { ...query, id: target } : 'invalid_request'
  if (mintA || mintB) {
    if (q || !mintA || !mintB || !isAddress(mintA) || !isAddress(mintB) || mintA === mintB) return 'invalid_request'
    if (!registry.has(mintA) || !registry.has(mintB)) return 'not_found'
    query.mints = [mintA, mintB].sort(byMint)
  } else if (q) {
    const text = q.trim()
    if (isAddress(text)) return registry.has(text) ? { ...query, mints: [text] } : { ...query, id: text }
    const parts = text.split('/').map(s => s.trim().toUpperCase()).map(s => s === 'WSOL' ? 'SOL' : s)
    if (parts.length > 2 || parts[0] === parts[1] ||
        parts.some(s => !/^[A-Z0-9._-]{1,31}$/.test(s))) return 'invalid_request'
    const matches = parts.map(s => [...registry.values()].filter(t => t.symbol.toUpperCase() === s))
    const ambiguousMints = matches.filter(tokens => tokens.length > 1).flat()
    if (ambiguousMints.length) return { empty: true, ambiguousMints }
    if (matches.some(tokens => !tokens.length)) return { empty: true }
    query.mints = matches.map(([t]) => t.address).sort(byMint)
  }
  return query
}

function pairKey(pool: RaydiumPool) {
  return [pool.asset.address, pool.quote.address].sort().join('/')
}

export function selectPools(pools: RaydiumPool[], query: Query, complete: boolean) {
  const { minTvl, fees, rewards, sort, direction } = query
  const eligible = pools.filter(p => minTvl === undefined || (p.liquidityUsd !== null && p.liquidityUsd >= minTvl))
  const counts = new Map<string, number>()
  if (complete && !query.id) {
    for (const p of eligible) {
      const key = pairKey(p)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const field = sortFields[sort]
  return eligible.filter(p => (!fees.length || fees.includes(p.feeRate)) &&
    (rewards === undefined || p.hasRewards === rewards))
    .map(p => ({ ...p, tierCount: counts.get(pairKey(p)) ?? null }))
    .sort((a, b) => {
      const x = a[field], y = b[field]
      if (x === y) return a.address < b.address ? -1 : a.address > b.address ? 1 : 0
      if (x === null) return 1
      if (y === null) return -1
      return direction === 'asc' ? x - y : y - x
    })
}
