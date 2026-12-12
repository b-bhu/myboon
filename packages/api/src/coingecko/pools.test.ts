// #1209: Stage 1 pool & megafilter endpoint functions against a mocked
// CoingeckoClient. The mock records every client.get call so tests assert the
// exact path, the encoded segments, the dropped undefined params and the
// applied policy, plus the pre-call limits (50 pool addresses, 50 quote token
// addresses, dexes on a single network). No real network.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { CoingeckoClient, CoingeckoPolicy, CoingeckoResult } from './client.js'
import {
  COINGECKO_DEX_POOLS_POLICY,
  COINGECKO_MEGAFILTER_POLICY,
  COINGECKO_NETWORK_POOLS_POLICY,
  COINGECKO_POOL_INFO_POLICY,
  COINGECKO_POOL_POLICY,
} from './policies.js'
import {
  COINGECKO_MEGAFILTER_MAX_QUOTE_TOKEN_ADDRESSES,
  COINGECKO_POOLS_MULTI_MAX_ADDRESSES,
  getDexPools,
  getMegafilterPools,
  getNetworkPools,
  getPool,
  getPoolInfo,
  getPoolsMulti,
} from './pools.js'
import * as barrel from './index.js'

interface RecordedCall {
  path: string
  query: Record<string, string | number | boolean | undefined>
  policy: CoingeckoPolicy
}

function mockClient(result: CoingeckoResult<unknown> = { ok: true, data: {}, fetchedAt: 1, stale: false }): {
  client: CoingeckoClient
  calls: RecordedCall[]
} {
  const calls: RecordedCall[] = []
  const client: CoingeckoClient = {
    async get<T>(
      path: string,
      query: Record<string, string | number | boolean | undefined>,
      policy: CoingeckoPolicy,
    ): Promise<CoingeckoResult<T>> {
      calls.push({ path, query, policy })
      return result as CoingeckoResult<T>
    },
  }
  return { client, calls }
}

// --- getPool -----------------------------------------------------------------

test('getPool builds the exact path, encodes both segments and drops undefined params', async () => {
  const { client, calls } = mockClient()
  const result = await getPool(client, 'net work', 'abc/def', {
    include: ['base_token', 'dex'],
    includeComposition: undefined,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/pools/abc%2Fdef')
  assert.deepEqual(calls[0].query, { include: 'base_token,dex' })
})

test('getPool passes volume breakdown and composition only when given and applies 30s/10m', async () => {
  const { client, calls } = mockClient()
  await getPool(client, 'sol', 'addr', { includeVolumeBreakdown: false, includeComposition: true })
  assert.deepEqual(calls[0].query, { include_volume_breakdown: false, include_composition: true })
  assert.deepEqual(calls[0].policy, COINGECKO_POOL_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 30_000, staleMs: 600_000 })
  await getPool(client, 'sol', 'addr')
  assert.deepEqual(calls[1].query, {})
})

// --- getPoolsMulti -----------------------------------------------------------

test('getPoolsMulti builds the exact multi path, encodes each address and applies 30s/10m', async () => {
  const { client, calls } = mockClient()
  await getPoolsMulti(client, 'sol', ['abc/def', 'ghi jkl'], { includeComposition: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/sol/pools/multi/abc%2Fdef,ghi%20jkl')
  assert.deepEqual(calls[0].query, { include_composition: true })
  assert.deepEqual(calls[0].policy, COINGECKO_POOL_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 30_000, staleMs: 600_000 })
})

test('getPoolsMulti rejects more than 50 addresses before any client call', async () => {
  const { client, calls } = mockClient()
  const addresses = Array.from({ length: COINGECKO_POOLS_MULTI_MAX_ADDRESSES + 1 }, (_, i) => `pool-${i}`)
  const result = await getPoolsMulti(client, 'sol', addresses)
  assert.deepEqual(result, { ok: false, reason: 'upstream_error' })
  assert.equal(calls.length, 0)
})

test('getPoolsMulti accepts exactly 50 addresses on one path', async () => {
  const { client, calls } = mockClient()
  const addresses = Array.from({ length: COINGECKO_POOLS_MULTI_MAX_ADDRESSES }, (_, i) => `pool-${i}`)
  await getPoolsMulti(client, 'sol', addresses)
  assert.equal(calls.length, 1)
  assert.ok(calls[0].path.startsWith('/onchain/networks/sol/pools/multi/pool-0,') && calls[0].path.endsWith('pool-49'))
})

// --- getPoolInfo -------------------------------------------------------------

test('getPoolInfo builds the exact info path, passes only include and applies 1h/24h', async () => {
  const { client, calls } = mockClient()
  const result = await getPoolInfo(client, 'sol', 'abc/def')
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/sol/pools/abc%2Fdef/info')
  assert.deepEqual(calls[0].query, {})
  assert.deepEqual(calls[0].policy, COINGECKO_POOL_INFO_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 3_600_000, staleMs: 86_400_000 })
  await getPoolInfo(client, 'net work', 'addr', { include: 'pool' })
  assert.equal(calls[1].path, '/onchain/networks/net%20work/pools/addr/info')
  assert.deepEqual(calls[1].query, { include: 'pool' })
})

// --- getNetworkPools ---------------------------------------------------------

test('getNetworkPools joins include, passes page/sort and drops undefined params', async () => {
  const { client, calls } = mockClient()
  const result = await getNetworkPools(client, 'sol', {
    include: ['base_token', 'dex'],
    page: 2,
    sort: 'h24_volume_usd_desc',
    includeGtCommunityData: undefined,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/sol/pools')
  assert.deepEqual(calls[0].query, { include: 'base_token,dex', page: 2, sort: 'h24_volume_usd_desc' })
})

test('getNetworkPools applies its named policy: fresh 60s, stale 10m', async () => {
  const { client, calls } = mockClient()
  await getNetworkPools(client, 'sol')
  assert.deepEqual(calls[0].policy, COINGECKO_NETWORK_POOLS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })
  assert.deepEqual(calls[0].query, {})
})

// --- getDexPools -------------------------------------------------------------

test('getDexPools builds the exact dex path, encodes the dex segment and applies 60s/10m', async () => {
  const { client, calls } = mockClient()
  const result = await getDexPools(client, 'net work', 'dex name', {
    include: ['quote_token'],
    page: 1,
    sort: 'h24_tx_count_desc',
    includeGtCommunityData: true,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/dexes/dex%20name/pools')
  assert.deepEqual(calls[0].query, {
    include: 'quote_token',
    page: 1,
    sort: 'h24_tx_count_desc',
    include_gt_community_data: true,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_DEX_POOLS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })
})

// --- getMegafilterPools ------------------------------------------------------

test('getMegafilterPools maps lists, ranges and durations onto the documented params and drops undefined', async () => {
  const { client, calls } = mockClient()
  const result = await getMegafilterPools(client, {
    networks: ['sol', 'eth'],
    quoteTokenAddresses: ['a', 'b'],
    quoteTokenPreset: 'rwa_stock',
    include: ['base_token', 'network'],
    page: 2,
    sort: 'h24_volume_usd_desc',
    fdvUsd: { min: 1_000 },
    reserveInUsd: { max: 500 },
    h24VolumeUsd: { min: 10, max: 20 },
    poolCreatedHour: { min: 1, max: 10 },
    txCount: { min: 3 },
    txCountDuration: '1h',
    buys: { min: 5, max: 6 },
    buysDuration: '5m',
    sells: { max: 9 },
    sellsDuration: '24h',
    priceChangePercentage: { min: 0 },
    priceChangePercentageDuration: '6h',
    buyTaxPercentage: { max: 3 },
    sellTaxPercentage: { min: 1 },
    holderCount: { min: 10, max: 20 },
    top10HoldersPercentage: { max: 50 },
    checks: ['no_honeypot', 'good_gt_score'],
    includeUnknownHoneypotTokens: true,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/pools/megafilter')
  assert.deepEqual(calls[0].query, {
    networks: 'sol,eth',
    quote_token_addresses: 'a,b',
    quote_token_preset: 'rwa_stock',
    include: 'base_token,network',
    page: 2,
    sort: 'h24_volume_usd_desc',
    fdv_usd_min: 1_000,
    reserve_in_usd_max: 500,
    h24_volume_usd_min: 10,
    h24_volume_usd_max: 20,
    pool_created_hour_min: 1,
    pool_created_hour_max: 10,
    tx_count_min: 3,
    tx_count_duration: '1h',
    buys_min: 5,
    buys_max: 6,
    buys_duration: '5m',
    sells_max: 9,
    sells_duration: '24h',
    price_change_percentage_min: 0,
    price_change_percentage_duration: '6h',
    buy_tax_percentage_max: 3,
    sell_tax_percentage_min: 1,
    holder_count_min: 10,
    holder_count_max: 20,
    top_10_holders_percentage_max: 50,
    checks: 'no_honeypot,good_gt_score',
    include_unknown_honeypot_tokens: true,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_MEGAFILTER_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })
})

test('getMegafilterPools sends no params when called without options', async () => {
  const { client, calls } = mockClient()
  await getMegafilterPools(client)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].query, {})
  await getMegafilterPools(client, { dexes: ['orca'], networks: ['solana'] })
  assert.deepEqual(calls[1].query, { networks: 'solana', dexes: 'orca' })
})

test('getMegafilterPools rejects more than 50 quote token addresses before any client call', async () => {
  const { client, calls } = mockClient()
  const addresses = Array.from({ length: COINGECKO_MEGAFILTER_MAX_QUOTE_TOKEN_ADDRESSES + 1 }, (_, i) => `tok-${i}`)
  const result = await getMegafilterPools(client, { quoteTokenAddresses: addresses })
  assert.deepEqual(result, { ok: false, reason: 'upstream_error' })
  assert.equal(calls.length, 0)

  const accepted = Array.from({ length: COINGECKO_MEGAFILTER_MAX_QUOTE_TOKEN_ADDRESSES }, (_, i) => `tok-${i}`)
  await getMegafilterPools(client, { quoteTokenAddresses: accepted })
  assert.equal(calls.length, 1)
})

test('getMegafilterPools rejects dexes filtered across more than one network before any client call', async () => {
  const { client, calls } = mockClient()
  const rejected = await getMegafilterPools(client, { dexes: ['orca'], networks: ['sol', 'eth'] })
  assert.deepEqual(rejected, { ok: false, reason: 'upstream_error' })
  assert.equal(calls.length, 0)
  await getMegafilterPools(client, { dexes: ['orca'], networks: ['solana'] })
  assert.equal(calls.length, 1)
  // dexes without an explicit network stays pass-through (upstream owns the default).
  await getMegafilterPools(client, { dexes: ['orca'] })
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1].query, { dexes: 'orca' })
})

// --- failures and partial payloads -------------------------------------------

test('failures pass through unchanged and empty/partial payloads do not throw', async () => {
  const rate = mockClient({ ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getPool(rate.client, 'solana', 'a'), { ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getPoolsMulti(rate.client, 'solana', ['a']), { ok: false, reason: 'rate_limited', status: 429 })

  const plan = mockClient({ ok: false, reason: 'plan_required', status: 403 })
  assert.deepEqual(await getMegafilterPools(plan.client), { ok: false, reason: 'plan_required', status: 403 })

  const missing = mockClient({ ok: false, reason: 'not_found' })
  assert.deepEqual(await getPoolInfo(missing.client, 'solana', 'a'), { ok: false, reason: 'not_found' })
  assert.deepEqual(await getDexPools(missing.client, 'solana', 'orca'), { ok: false, reason: 'not_found' })

  const unconfigured = mockClient({ ok: false, reason: 'not_configured' })
  assert.deepEqual(await getPoolInfo(unconfigured.client, 'solana', 'a'), { ok: false, reason: 'not_configured' })
  assert.deepEqual(await getNetworkPools(unconfigured.client, 'solana'), { ok: false, reason: 'not_configured' })
  assert.deepEqual(await getMegafilterPools(unconfigured.client), { ok: false, reason: 'not_configured' })

  const empty = mockClient({ ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getPoolInfo(empty.client, 'solana', 'a'), { ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getNetworkPools(empty.client, 'solana'), { ok: true, data: {}, fetchedAt: 1, stale: false })

  const partial = mockClient({
    ok: true,
    data: {
      data: { id: 'solana_a', type: 'pool', relationships: { dex: { data: { id: 'orca' } } } },
      included: [{ id: 'orca', type: 'dex' }],
    },
    fetchedAt: 2,
    stale: false,
  })
  assert.deepEqual(await getPool(partial.client, 'solana', 'a'), {
    ok: true,
    data: {
      data: { id: 'solana_a', type: 'pool', relationships: { dex: { data: { id: 'orca' } } } },
      included: [{ id: 'orca', type: 'dex' }],
    },
    fetchedAt: 2,
    stale: false,
  })
})

// --- barrel ------------------------------------------------------------------

test('the barrel re-exports the pool and megafilter functions, limits and policies', () => {
  assert.equal(typeof barrel.getPool, 'function')
  assert.equal(typeof barrel.getPoolsMulti, 'function')
  assert.equal(typeof barrel.getPoolInfo, 'function')
  assert.equal(typeof barrel.getNetworkPools, 'function')
  assert.equal(typeof barrel.getDexPools, 'function')
  assert.equal(typeof barrel.getMegafilterPools, 'function')
  assert.equal(barrel.COINGECKO_POOLS_MULTI_MAX_ADDRESSES, 50)
  assert.equal(barrel.COINGECKO_MEGAFILTER_MAX_QUOTE_TOKEN_ADDRESSES, 50)
  assert.deepEqual(barrel.COINGECKO_POOL_POLICY, { freshMs: 30_000, staleMs: 600_000 })
  assert.deepEqual(barrel.COINGECKO_POOL_INFO_POLICY, { freshMs: 3_600_000, staleMs: 86_400_000 })
  assert.deepEqual(barrel.COINGECKO_NETWORK_POOLS_POLICY, { freshMs: 60_000, staleMs: 600_000 })
  assert.deepEqual(barrel.COINGECKO_DEX_POOLS_POLICY, { freshMs: 60_000, staleMs: 600_000 })
  assert.deepEqual(barrel.COINGECKO_MEGAFILTER_POLICY, { freshMs: 60_000, staleMs: 600_000 })
})
