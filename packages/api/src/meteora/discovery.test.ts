// #1184: discovery behaviour — megafilter read, defensive filter, number
// parsing, DLMM enrichment (5 in flight, 2 s budget) and the 60 s service
// cache. The client and getPool are fakes; the megafilter fixture is a real
// GeckoTerminal body reshaped per the issue. No network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createMeteoraDiscovery, type MeteoraPoolLookup } from './discovery.js'
import type { CoingeckoClient, CoingeckoPolicy, CoingeckoResult } from '../coingecko/client.js'
import type { MeteoraDiscoveryPool } from '@myboon/shared/meteora/discovery'

const LISTED = ['meteora', 'meteora-dlmm-pro', 'meteora-damm-v2', 'meteora-dbc']

interface FixturePool {
  attributes: {
    address: string
    name: string
    pool_created_at?: string
    base_token_price_usd: string
    reserve_in_usd: string
    fdv_usd: string
    volume_usd?: { h24: string }
    price_change_percentage: { h1: string; h24: string }
    transactions: { h24: { buys: number; sells: number } }
  }
  relationships: {
    dex: { data: { id: string } }
    base_token: { data: { id: string } }
    quote_token: { data: { id: string } }
  }
}

interface FixtureToken {
  id: string
  attributes: { address: string; name: string; symbol: string; image_url: string | null }
}

const MEGAFILTER = JSON.parse(
  readFileSync(new URL('./__fixtures__/megafilter-trending.json', import.meta.url), 'utf8'),
) as unknown as { data: FixturePool[]; included: FixtureToken[] }

/** The pools the issue's defensive filter keeps, in CoinGecko's own order. */
const EXPECTED_ADDRESSES = MEGAFILTER.data
  .filter((pool) => LISTED.includes(pool.relationships.dex.data.id)
    && pool.attributes.address !== ''
    && pool.attributes.name !== ''
    && typeof pool.attributes.pool_created_at === 'string'
    && pool.attributes.pool_created_at !== '')
  .map((pool) => pool.attributes.address)
/** The kept pools whose dex enriches (dex `meteora` or `meteora-dlmm-pro`). */
const DLMM_ADDRESSES = MEGAFILTER.data
  .filter((pool) => EXPECTED_ADDRESSES.includes(pool.attributes.address))
  .filter((pool) => pool.relationships.dex.data.id === 'meteora' || pool.relationships.dex.data.id === 'meteora-dlmm-pro')
  .map((pool) => pool.attributes.address)

interface LoggedCall {
  path: string
  query: Record<string, string | number | boolean | undefined>
  policy: CoingeckoPolicy
}

function fakeClient(respond: (call: LoggedCall, callNo: number) => CoingeckoResult<unknown>): {
  client: CoingeckoClient
  calls: LoggedCall[]
} {
  const calls: LoggedCall[] = []
  const client: CoingeckoClient = {
    get(path, query, policy) {
      calls.push({ path, query, policy })
      const answer = respond(calls[calls.length - 1]!, calls.length - 1)
      return Promise.resolve(answer) as unknown as Promise<CoingeckoResult<never>>
    },
  }
  return { client, calls }
}

function ok(data: unknown, overrides: { fetchedAt?: number; stale?: boolean } = {}): CoingeckoResult<unknown> {
  return { ok: true, data, fetchedAt: overrides.fetchedAt ?? 1_765_400_000_000, stale: overrides.stale ?? false }
}

/** A lookup that answers `baseFeePct` per address (or always), with in-flight counts. */
function fakeLookup(map: Map<string, { baseFeePct: string | null; binStep: number }>, fallback = true): {
  getPool: MeteoraPoolLookup
  calls: string[]
  maxInFlight: () => number
} {
  const calls: string[] = []
  let inFlight = 0
  let max = 0
  const getPool: MeteoraPoolLookup = (address) => {
    calls.push(address)
    inFlight += 1
    max = Math.max(max, inFlight)
    return Promise.resolve().then(() => {
      inFlight -= 1
      if (!fallback || !map.has(address)) {
        throw new Error('POOL_NOT_APPROVED')
      }
      return { data: map.get(address)! }
    })
  }
  return { getPool, calls, maxInFlight: () => max }
}

function discoveryWith(overrides: {
  client?: CoingeckoClient
  getPool?: MeteoraPoolLookup
} = {}) {
  const { client, calls } = fakeClient(() => ok(MEGAFILTER))
  const lookup = fakeLookup(new Map())
  const service = createMeteoraDiscovery({
    coingecko: overrides.client ?? client,
    getPool: overrides.getPool ?? lookup.getPool,
  })
  return { service, calls, lookup, client }
}

test('trending reads megafilter once with the contract query and the 60 s policy', async () => {
  const { service, calls } = discoveryWith()
  const result = await service.pools('trending')

  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/pools/megafilter')
  assert.deepEqual(calls[0].query, {
    networks: 'solana',
    dexes: 'meteora,meteora-dlmm-pro,meteora-damm-v2,meteora-dbc',
    include: 'base_token,quote_token',
    reserve_in_usd_min: '1000',
    sort: 'h6_trending',
  })
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })
  assert.equal(result.ok, true)
  assert.equal(result.ok && result.fetchedAt, 1_765_400_000_000)
  assert.equal(result.ok && result.stale, false)
})

test('the new list sorts by creation with the 72 hour window', async () => {
  const { service, calls } = discoveryWith()
  await service.pools('new')
  assert.equal(calls[0].query.sort, 'pool_created_at_desc')
  assert.equal(calls[0].query.pool_created_hour_max, '72')
})

test('the defensive filter keeps CoinGecko order and drops unlisted or incomplete pools', async () => {
  const { service } = discoveryWith()
  const result = await service.pools('trending')

  assert.ok(result.ok)
  assert.deepEqual(result.pools.map((pool) => pool.address), EXPECTED_ADDRESSES)
})

test('CoinGecko numbers become numbers or null, never NaN or a string', async () => {
  const { service } = discoveryWith()
  const result = await discovery_pools(service)
  const pools = result.pools

  const addresslessVolume = MEGAFILTER.data
    .find((pool) => pool.attributes.volume_usd === undefined)?.attributes.address
  const missing = pools.find((pool) => pool.address === addresslessVolume)
  assert.ok(missing)
  assert.equal(missing.volume24hUsd, null)

  const tokenById = new Map(MEGAFILTER.included.map((token) => [token.id, token]))
  for (const pool of pools) {
    const source = MEGAFILTER.data.find((item) => item.attributes.address === pool.address)
    assert.equal(pool.createdAt, source?.attributes.pool_created_at)
    assert.equal(pool.name, source?.attributes.name)
    assert.equal(pool.dex, source?.relationships.dex.data.id)
    assert.equal(pool.reserveUsd, Number(source?.attributes.reserve_in_usd))
    assert.equal(pool.fdvUsd, Number(source?.attributes.fdv_usd))
    assert.equal(pool.priceUsd, Number(source?.attributes.base_token_price_usd))
    assert.equal(pool.volume24hUsd, source?.attributes.volume_usd === undefined ? null : Number(source.attributes.volume_usd.h24))
    assert.equal(pool.priceChange1hPct, Number(source?.attributes.price_change_percentage.h1))
    assert.equal(pool.priceChange24hPct, Number(source?.attributes.price_change_percentage.h24))
    assert.equal(pool.buys24h, source?.attributes.transactions.h24.buys)
    assert.equal(pool.sells24h, source?.attributes.transactions.h24.sells)
    for (const value of [
      pool.priceUsd, pool.reserveUsd, pool.volume24hUsd, pool.priceChange1hPct,
      pool.priceChange24hPct, pool.buys24h, pool.sells24h, pool.fdvUsd,
      pool.feeTierPct, pool.binStep,
    ]) {
      assert.ok(value === null || (typeof value === 'number' && Number.isFinite(value)))
    }
    for (const side of [pool.baseToken, pool.quoteToken] as const) {
      const included = [...tokenById.values()].find((token) => token.attributes.address === side.address)
      assert.ok(included || side.address === '')
      assert.equal(side.symbol, included?.attributes.symbol ?? null)
      assert.equal(side.name, included?.attributes.name ?? null)
      assert.equal(side.imageUrl, included?.attributes.image_url ?? null)
    }
  }
})

async function discovery_pools(service: ReturnType<typeof createMeteoraDiscovery>) {
  const result = await service.pools('trending')
  assert.ok(result.ok)
  return result
}

test('only the DLMM pools enrich; a found lookup sets the fee tier and bin step', async () => {
  const tier = new Map<string, { baseFeePct: string | null; binStep: number }>()
  for (const address of DLMM_ADDRESSES) tier.set(address, { baseFeePct: '0.25', binStep: 10 })
  const lookup = fakeLookup(tier)
  const { service } = discoveryWith({ getPool: lookup.getPool })

  const result = await discovery_pools(service)
  const byAddress = new Map(result.pools.map((pool) => [pool.address, pool]))

  assert.deepEqual(lookup.calls.sort(), [...DLMM_ADDRESSES].sort())
  const dlmmPro = MEGAFILTER.data.find((pool) => pool.relationships.dex.data.id === 'meteora-dlmm-pro')
  assert.ok(dlmmPro)
  assert.deepEqual(
    { inApp: byAddress.get(dlmmPro.attributes.address)?.inApp, feeTierPct: byAddress.get(dlmmPro.attributes.address)?.feeTierPct, binStep: byAddress.get(dlmmPro.attributes.address)?.binStep },
    { inApp: true, feeTierPct: 0.25, binStep: 10 },
  )
  for (const pool of result.pools) {
    const enriched = DLMM_ADDRESSES.includes(pool.address)
    assert.equal(pool.inApp, enriched)
    assert.equal(pool.feeTierPct, enriched ? 0.25 : null)
    assert.equal(pool.binStep, enriched ? 10 : null)
  }
})

test('a rejected lookup keeps the pool with inApp: false; a null baseFeePct maps to null', async () => {
  const first = DLMM_ADDRESSES[0]!
  const second = DLMM_ADDRESSES[1]!
  const third = DLMM_ADDRESSES[2]!
  const map = new Map<string, { baseFeePct: string | null; binStep: number }>([
    [first, { baseFeePct: '0.2', binStep: 25 }],
    [third, { baseFeePct: null, binStep: 10 }],
  ])
  const lookup = fakeLookup(map) // addresses absent from the map reject
  const { service } = discoveryWith({ getPool: lookup.getPool })

  const result = await discovery_pools(service)
  const byAddress = new Map(result.pools.map((pool) => [pool.address, pool]))

  assert.ok(byAddress.get(first))
  assert.deepEqual(
    { inApp: byAddress.get(first)?.inApp, feeTierPct: byAddress.get(first)?.feeTierPct, binStep: byAddress.get(first)?.binStep },
    { inApp: true, feeTierPct: 0.2, binStep: 25 },
  )
  assert.ok(byAddress.get(second))
  assert.deepEqual(
    { inApp: byAddress.get(second)?.inApp, feeTierPct: byAddress.get(second)?.feeTierPct, binStep: byAddress.get(second)?.binStep },
    { inApp: false, feeTierPct: null, binStep: null },
  )
  assert.ok(byAddress.get(third))
  assert.deepEqual(
    { inApp: byAddress.get(third)?.inApp, feeTierPct: byAddress.get(third)?.feeTierPct, binStep: byAddress.get(third)?.binStep },
    { inApp: true, feeTierPct: null, binStep: 10 },
  )
})

test('eight DLMM pools keep at most 5 lookups in flight', async () => {
  const tier = new Map<string, { baseFeePct: string | null; binStep: number }>()
  for (const address of DLMM_ADDRESSES) tier.set(address, { baseFeePct: '0.1', binStep: 10 })
  const lookup = fakeLookup(tier)
  const { service } = discoveryWith({ getPool: lookup.getPool })

  assert.equal(DLMM_ADDRESSES.length, 8)
  const result = await discovery_pools(service)
  assert.equal(lookup.calls.length, 8)
  assert.equal(lookup.maxInFlight(), 5)
  assert.equal(result.pools.filter((pool) => pool.inApp).length, 8)
})

test('a lookup that never resolves answers after the 2 second budget with inApp: false', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const lookup: MeteoraPoolLookup = () => new Promise(() => undefined)
  const { service } = discoveryWith({ getPool: lookup })

  const pending = service.pools('trending')
  await new Promise<void>((resolve) => setImmediate(resolve))
  t.mock.timers.tick(2_000)
  const result = await pending

  assert.ok(result.ok)
  assert.deepEqual(result.pools.filter((pool) => pool.inApp), [])
})

test('the finished list is cached 60 seconds; later reads repeat no enrichment', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] })
  const tier = new Map<string, { baseFeePct: string | null; binStep: number }>()
  for (const address of DLMM_ADDRESSES) tier.set(address, { baseFeePct: '0.1', binStep: 10 })
  const { client, calls } = fakeClient(() => ok(MEGAFILTER))
  const lookup = fakeLookup(tier)
  const service = createMeteoraDiscovery({ coingecko: client, getPool: lookup.getPool })

  const first = await discovery_pools(service)
  const second = await discovery_pools(service)
  assert.equal(calls.length, 1)
  assert.equal(lookup.calls.length, DLMM_ADDRESSES.length)
  assert.deepEqual(second.pools, first.pools)

  t.mock.timers.tick(61_000)
  const third = await discovery_pools(service)
  assert.equal(calls.length, 2)
  assert.equal(lookup.calls.length, DLMM_ADDRESSES.length * 2)
  assert.ok(third.pools.filter((pool) => DLMM_ADDRESSES.includes(pool.address)).every((pool) => pool.inApp))
})

test('a failed read is not cached: the next request retries the upstream', async () => {
  const { client, calls } = fakeClient((call, callNo) => (callNo === 0
    ? { ok: false, reason: 'upstream_error', status: 500 }
    : ok(MEGAFILTER)))
  const lookup = fakeLookup(new Map())
  const service = createMeteoraDiscovery({ coingecko: client, getPool: lookup.getPool })

  const failed = await service.pools('trending')
  assert.equal(failed.ok, false)
  assert.ok(!failed.ok && failed.reason === 'upstream_error')
  assert.ok(!failed.ok)
  const retried = await service.pools('trending')
  assert.equal(calls.length, 2)
  assert.ok(retried.ok)
  assert.equal(retried.pools.length, EXPECTED_ADDRESSES.length)
})

test('client failures map to the route reasons, not_found becomes upstream_error, stale flows through', async () => {
  const cases: Array<{
    answer: CoingeckoResult<unknown>
    expected: string | null
    stale?: boolean
  }> = [
    { answer: { ok: false, reason: 'not_configured' }, expected: 'not_configured' },
    { answer: { ok: false, reason: 'rate_limited', status: 429 }, expected: 'rate_limited' },
    { answer: { ok: false, reason: 'plan_required', status: 401 }, expected: 'plan_required' },
    { answer: { ok: false, reason: 'timeout' }, expected: 'timeout' },
    { answer: { ok: false, reason: 'upstream_error', status: 500 }, expected: 'upstream_error' },
    { answer: { ok: false, reason: 'not_found' }, expected: 'upstream_error' },
    { answer: ok(MEGAFILTER, { stale: true }), expected: null, stale: true },
  ]
  for (const item of cases) {
    const { client } = fakeClient(() => item.answer)
    const service = createMeteoraDiscovery({
      coingecko: client,
      getPool: fakeLookup(new Map()).getPool,
    })
    const result = await service.pools('trending')
    if (item.expected === null) {
      assert.ok(result.ok)
      assert.equal(result.stale, true)
    } else {
      assert.ok(!result.ok)
      assert.equal(result.reason, item.expected)
    }
  }
})

test('the mapped pool carries the shared discovery shape end to end', async () => {
  const { service } = discoveryWith()
  const result = await discovery_pools(service)
  const pool: MeteoraDiscoveryPool | undefined = result.pools[0]
  assert.ok(pool)
  assert.equal(Object.keys(pool).length, 17)
  for (const key of Object.keys(pool) as Array<keyof MeteoraDiscoveryPool>) {
    assert.ok(pool[key] !== undefined)
  }
  const expected = MEGAFILTER.data.find((item) => item.attributes.address === pool?.address)
  assert.ok(expected)
  assert.equal(pool.dex, expected.relationships.dex.data.id)
  assert.equal(pool.createdAt, expected.attributes.pool_created_at)
})

test('non-DLMM kinds never reach getPool', async () => {
  const lookup = fakeLookup(new Map())
  const { service } = discoveryWith({ getPool: lookup.getPool })
  const result = await discovery_pools(service)
  const reached = new Set(lookup.calls)

  assert.equal(lookup.calls.length, DLMM_ADDRESSES.length)
  for (const pool of result.pools) {
    if (DLMM_ADDRESSES.includes(pool.address)) assert.ok(reached.has(pool.address))
    else assert.ok(!reached.has(pool.address))
  }
})
