// #1210: Stage 1 new/trending feed and category endpoint functions against a
// mocked CoingeckoClient. The mock records every client.get call so tests
// assert the exact path, the encoded segments, the dropped undefined params
// and the applied policy, plus the pre-call trending_search pool cap. No real
// network.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { CoingeckoClient, CoingeckoPolicy, CoingeckoResult } from './client.js'
import {
  COINGECKO_CATEGORIES_POLICY,
  COINGECKO_CATEGORY_POOLS_POLICY,
  COINGECKO_NEW_POOLS_POLICY,
  COINGECKO_TRENDING_POOLS_POLICY,
  COINGECKO_TRENDING_SEARCH_POLICY,
} from './policies.js'
import {
  COINGECKO_TRENDING_SEARCH_MAX_POOLS,
  getCategories,
  getCategoryPools,
  getNetworkNewPools,
  getNetworkTrendingPools,
  getNewPools,
  getTrendingPoolSearch,
  getTrendingPools,
} from './feeds.js'
import { parseDecimal } from './helpers.js'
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

// --- getNetworkNewPools --------------------------------------------------------

test('getNetworkNewPools builds the exact path, encodes the network and drops undefined params', async () => {
  const { client, calls } = mockClient()
  const result = await getNetworkNewPools(client, 'net work', {
    include: ['base_token', 'dex'],
    page: undefined,
    includeGtCommunityData: true,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/new_pools')
  assert.deepEqual(calls[0].query, { include: 'base_token,dex', include_gt_community_data: true })
})

test('getNetworkNewPools applies its named policy: fresh 30s, stale 5m', async () => {
  const { client, calls } = mockClient()
  await getNetworkNewPools(client, 'solana')
  assert.deepEqual(calls[0].policy, COINGECKO_NEW_POOLS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 30_000, staleMs: 300_000 })
  assert.deepEqual(calls[0].query, {})
})

// --- getNewPools ---------------------------------------------------------------

test('getNewPools builds the all-networks path, passes page only when given and applies 30s/5m', async () => {
  const { client, calls } = mockClient()
  const result = await getNewPools(client, { include: ['quote_token'], page: 3 })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/new_pools')
  assert.deepEqual(calls[0].query, { include: 'quote_token', page: 3 })
  assert.deepEqual(calls[0].policy, COINGECKO_NEW_POOLS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 30_000, staleMs: 300_000 })
  await getNewPools(client)
  assert.equal(calls[1].path, '/onchain/networks/new_pools')
  assert.deepEqual(calls[1].query, {})
})

// --- getNetworkTrendingPools ---------------------------------------------------

test('getNetworkTrendingPools builds the exact path, passes duration and applies 60s/10m', async () => {
  const { client, calls } = mockClient()
  const result = await getNetworkTrendingPools(client, 'net work', {
    include: ['base_token', 'quote_token', 'dex'],
    page: 2,
    duration: '6h',
    includeGtCommunityData: false,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/trending_pools')
  assert.deepEqual(calls[0].query, {
    include: 'base_token,quote_token,dex',
    page: 2,
    duration: '6h',
    include_gt_community_data: false,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_TRENDING_POOLS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })
})

// --- getTrendingPools ----------------------------------------------------------

test('getTrendingPools builds the all-networks path and drops undefined params', async () => {
  const { client, calls } = mockClient()
  const result = await getTrendingPools(client, { duration: '24h', includeGtCommunityData: true })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/trending_pools')
  assert.deepEqual(calls[0].query, { duration: '24h', include_gt_community_data: true })
  assert.deepEqual(calls[0].policy, COINGECKO_TRENDING_POOLS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })
  await getTrendingPools(client)
  assert.deepEqual(calls[1].query, {})
})

// --- getTrendingPoolSearch -----------------------------------------------------

test('getTrendingPoolSearch passes include and the pool count and applies 60s/10m', async () => {
  const { client, calls } = mockClient()
  const result = await getTrendingPoolSearch(client, { include: ['base_token'], pools: 7 })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/pools/trending_search')
  assert.deepEqual(calls[0].query, { include: 'base_token', pools: 7 })
  assert.deepEqual(calls[0].policy, COINGECKO_TRENDING_SEARCH_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })
  await getTrendingPoolSearch(client)
  assert.deepEqual(calls[1].query, {})
})

test('getTrendingPoolSearch rejects more than 10 pools before any client call', async () => {
  const { client, calls } = mockClient()
  const result = await getTrendingPoolSearch(client, { pools: COINGECKO_TRENDING_SEARCH_MAX_POOLS + 1 })
  assert.deepEqual(result, { ok: false, reason: 'invalid_input' })
  assert.equal(calls.length, 0)
  await getTrendingPoolSearch(client, { pools: COINGECKO_TRENDING_SEARCH_MAX_POOLS })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].query, { pools: 10 })
})

// --- getCategories -------------------------------------------------------------

test('getCategories passes page and sort and applies its named policy: fresh 10m, stale 6h', async () => {
  const { client, calls } = mockClient()
  const result = await getCategories(client, { page: 2, sort: 'h24_volume_usd_desc' })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/categories')
  assert.deepEqual(calls[0].query, { page: 2, sort: 'h24_volume_usd_desc' })
  assert.deepEqual(calls[0].policy, COINGECKO_CATEGORIES_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 600_000, staleMs: 21_600_000 })
  await getCategories(client)
  assert.deepEqual(calls[1].query, {})
})

// --- getCategoryPools ----------------------------------------------------------

test('getCategoryPools builds the exact path, encodes the category id and applies 5m/1h', async () => {
  const { client, calls } = mockClient()
  const result = await getCategoryPools(client, 'solana ecosystem/meme', {
    include: ['dex'],
    page: 1,
    sort: 'h24_trending',
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/categories/solana%20ecosystem%2Fmeme/pools')
  assert.deepEqual(calls[0].query, { include: 'dex', page: 1, sort: 'h24_trending' })
  assert.deepEqual(calls[0].policy, COINGECKO_CATEGORY_POOLS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 300_000, staleMs: 3_600_000 })
  await getCategoryPools(client, 'layer-1')
  assert.deepEqual(calls[1].query, {})
})

// --- failures and partial payloads ---------------------------------------------

test('failures pass through unchanged and empty/partial payloads do not throw', async () => {
  const rate = mockClient({ ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getNetworkNewPools(rate.client, 'solana'), { ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getTrendingPoolSearch(rate.client), { ok: false, reason: 'rate_limited', status: 429 })

  const plan = mockClient({ ok: false, reason: 'plan_required', status: 403 })
  assert.deepEqual(await getCategories(plan.client), { ok: false, reason: 'plan_required', status: 403 })
  assert.deepEqual(await getCategoryPools(plan.client, 'layer-1'), { ok: false, reason: 'plan_required', status: 403 })

  const missing = mockClient({ ok: false, reason: 'not_found' })
  assert.deepEqual(await getNetworkTrendingPools(missing.client, 'solana'), { ok: false, reason: 'not_found' })
  assert.deepEqual(await getNewPools(missing.client), { ok: false, reason: 'not_found' })

  const unconfigured = mockClient({ ok: false, reason: 'not_configured' })
  assert.deepEqual(await getTrendingPools(unconfigured.client), { ok: false, reason: 'not_configured' })
  assert.deepEqual(await getCategories(unconfigured.client), { ok: false, reason: 'not_configured' })

  const empty = mockClient({ ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getNewPools(empty.client), { ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getCategories(empty.client), { ok: true, data: {}, fetchedAt: 1, stale: false })

  const partial = mockClient({
    ok: true,
    data: {
      data: [
        { id: 'solana_a', type: 'pool', attributes: {} },
        { id: 'solana_b', type: 'pool' },
      ],
    },
    fetchedAt: 2,
    stale: false,
  })
  const feeds = await getNetworkTrendingPools(partial.client, 'solana')
  assert.equal(feeds.ok, true)
  if (feeds.ok) {
    const rows = feeds.data.data ?? []
    assert.equal(rows.length, 2)
    assert.equal(rows[1].attributes, undefined)
  }

  const categories = await getCategories(partial.client)
  assert.equal(categories.ok, true)
  if (categories.ok) {
    assert.deepEqual(categories.data.data, [
      { id: 'solana_a', type: 'pool', attributes: {} },
      { id: 'solana_b', type: 'pool' },
    ])
  }
})

// --- barrel --------------------------------------------------------------------

test('new-pool and category-pool payloads keep their live nulls and per-endpoint fields (2026-12-13 shapes)', async () => {
  // new_pools: brand-new pools answer null native prices, reserve and market cap; cross-network lists add relationships.network.
  const newPools = mockClient({
    ok: true,
    data: {
      data: [
        {
          id: 'solana_7Xk1pQ9wN3e5rT2yU8iO4aS6dF1gH3jK5lZ7xC9vB2nM',
          type: 'pool',
          attributes: {
            address: '7Xk1pQ9wN3e5rT2yU8iO4aS6dF1gH3jK5lZ7xC9vB2nM',
            name: 'NEWCOIN / SOL',
            base_token_price_usd: '0.0000123',
            base_token_price_native_currency: null,
            quote_token_price_native_currency: null,
            quote_token_price_base_token: null,
            pool_created_at: '2026-12-13T07:01:12Z',
            fdv_usd: null,
            market_cap_usd: null,
            price_change_percentage: { m5: '0', m15: '0', m30: '0', h1: '0', h6: '0', h24: '0' },
            transactions: { m5: { buys: 3, sells: 1, buyers: 3, sellers: 1, unique_traders: 4 } },
            volume_usd: { m5: '12.5', h24: '12.5' },
            reserve_in_usd: null,
          },
          relationships: {
            base_token: { data: { id: 'solana_newcoin', type: 'token' } },
            quote_token: { data: { id: 'solana_So11111111111111111111111111111111111111112', type: 'token' } },
            dex: { data: { id: 'pumpswap', type: 'dex' } },
            network: { data: { id: 'solana', type: 'network' } },
          },
        },
      ],
    },
    fetchedAt: 1,
    stale: false,
  })
  const fresh = await getNewPools(newPools.client)
  assert.ok(fresh.ok)
  const pool = fresh.data.data?.[0]
  assert.equal(pool?.attributes?.reserve_in_usd, null)
  assert.equal(parseDecimal(pool?.attributes?.market_cap_usd), null)
  assert.equal(pool?.attributes?.transactions?.['m5']?.unique_traders, 4)
  assert.equal(pool?.relationships?.network?.data?.id, 'solana')

  // category pools: h24_volume_usd / h24_tx_count instead of the volume_usd / transactions maps.
  const categoryPools = mockClient({
    ok: true,
    data: {
      data: [
        {
          id: 'solana_58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
          type: 'pool',
          attributes: {
            address: '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2',
            name: 'SOL / USDC',
            fdv_usd: '80123456789.1',
            market_cap_usd: null,
            reserve_in_usd: '12345678.9',
            h24_volume_usd: '45678901.23',
            h24_tx_count: 123456,
          },
          relationships: { network: { data: { id: 'solana', type: 'network' } } },
        },
      ],
    },
    fetchedAt: 1,
    stale: false,
  })
  const category = await getCategoryPools(categoryPools.client, 'meme')
  assert.ok(category.ok)
  const row = category.data.data?.[0]?.attributes
  assert.equal(parseDecimal(row?.h24_volume_usd), 45678901.23)
  assert.equal(row?.h24_tx_count, 123456)
  assert.equal(row?.transactions, undefined)
})

test('the barrel re-exports the feed and category functions, the pool cap and the policies', () => {
  assert.equal(typeof barrel.getNetworkNewPools, 'function')
  assert.equal(typeof barrel.getNewPools, 'function')
  assert.equal(typeof barrel.getNetworkTrendingPools, 'function')
  assert.equal(typeof barrel.getTrendingPools, 'function')
  assert.equal(typeof barrel.getTrendingPoolSearch, 'function')
  assert.equal(typeof barrel.getCategories, 'function')
  assert.equal(typeof barrel.getCategoryPools, 'function')
  assert.equal(barrel.COINGECKO_TRENDING_SEARCH_MAX_POOLS, 10)
  assert.deepEqual(barrel.COINGECKO_NEW_POOLS_POLICY, { freshMs: 30_000, staleMs: 300_000 })
  assert.deepEqual(barrel.COINGECKO_TRENDING_POOLS_POLICY, { freshMs: 60_000, staleMs: 600_000 })
  assert.deepEqual(barrel.COINGECKO_TRENDING_SEARCH_POLICY, { freshMs: 60_000, staleMs: 600_000 })
  assert.deepEqual(barrel.COINGECKO_CATEGORIES_POLICY, { freshMs: 600_000, staleMs: 21_600_000 })
  assert.deepEqual(barrel.COINGECKO_CATEGORY_POOLS_POLICY, { freshMs: 300_000, staleMs: 3_600_000 })
})
