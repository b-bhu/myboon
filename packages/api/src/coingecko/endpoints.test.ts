// #1207: Stage 1 endpoint functions against a mocked CoingeckoClient. The mock
// records every client.get call so tests assert the exact path, the encoded
// segments, the dropped undefined params and the applied policy, and that the
// 100-address limit rejects before any client call. No real network.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { CoingeckoClient, CoingeckoPolicy, CoingeckoResult } from './client.js'
import { COINGECKO_TOKEN_PRICE_POLICY, COINGECKO_SEARCH_POOLS_POLICY } from './policies.js'
import { COINGECKO_ATTRIBUTION, COINGECKO_DEFAULT_NETWORK, coingeckoAddressList, parseDecimal } from './helpers.js'
import { getTokenPrices } from './simple.js'
import { searchPools } from './search.js'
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

const TOKEN_PRICES = '/onchain/simple/networks/sol/token_price'

// --- getTokenPrices ---------------------------------------------------------

test('getTokenPrices builds the exact token_price path, encodes each segment and drops undefined params', async () => {
  const { client, calls } = mockClient()
  const result = await getTokenPrices(client, ['abc/def', 'ghi jkl'], {
    network: 'sol',
    includeMarketCap: true,
    include24hrPriceChange: false,
    mcapFdvFallback: undefined,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, `${TOKEN_PRICES}/abc%2Fdef,ghi%20jkl`)
  assert.deepEqual(calls[0].query, { include_market_cap: true, include_24hr_price_change: false })
})

test('getTokenPrices encodes the network segment and defaults to solana', async () => {
  const { client, calls } = mockClient()
  await getTokenPrices(client, ['a', 'b'], { network: 'net work' })
  assert.equal(calls[0].path, '/onchain/simple/networks/net%20work/token_price/a,b')
  await getTokenPrices(client, ['a'])
  assert.equal(calls[1].path, `/onchain/simple/networks/${COINGECKO_DEFAULT_NETWORK}/token_price/a`)
})

test('getTokenPrices applies its named policy: fresh 15s, stale 5m', async () => {
  const { client, calls } = mockClient()
  await getTokenPrices(client, ['a'])
  assert.deepEqual(calls[0].policy, COINGECKO_TOKEN_PRICE_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 15_000, staleMs: 300_000 })
})

test('getTokenPrices rejects more than 100 addresses before any client call', async () => {
  const { client, calls } = mockClient()
  const addresses = Array.from({ length: 101 }, (_, i) => `addr-${i}`)
  const result = await getTokenPrices(client, addresses)
  assert.deepEqual(result, { ok: false, reason: 'invalid_input' })
  assert.equal(calls.length, 0)
})

test('getTokenPrices accepts exactly 100 addresses on one path', async () => {
  const { client, calls } = mockClient()
  const addresses = Array.from({ length: 100 }, (_, i) => `addr-${i}`)
  await getTokenPrices(client, addresses, { network: 'sol' })
  assert.equal(calls.length, 1)
  assert.ok(calls[0].path.startsWith(`${TOKEN_PRICES}/addr-0,`) && calls[0].path.endsWith('addr-99'))
})

test('getTokenPrices passes failures through unchanged and tolerates empty/partial Beta payloads', async () => {
  const limited = mockClient({ ok: false, reason: 'rate_limited', status: 429 })
  const limitedResult = await getTokenPrices(limited.client, ['a'])
  assert.deepEqual(limitedResult, { ok: false, reason: 'rate_limited', status: 429 })

  const unconfigured = mockClient({ ok: false, reason: 'not_configured' })
  const unconfiguredResult = await getTokenPrices(unconfigured.client, ['a'])
  assert.deepEqual(unconfiguredResult, { ok: false, reason: 'not_configured' })

  const empty = mockClient({ ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getTokenPrices(empty.client, ['a']), { ok: true, data: {}, fetchedAt: 1, stale: false })

  // Live shape (2026-12-13): address -> decimal-string maps under data.attributes.
  const SOL = 'So11111111111111111111111111111111111111112'
  const live = {
    data: {
      id: 'b3c0d6a1-6c4b-4b5e-9a39-7c9f0f2b3b11',
      type: 'simple_token_price',
      attributes: {
        token_prices: { [SOL]: '134.2745123' },
        market_cap_usd: { [SOL]: '72981234567.12' },
        h24_volume_usd: { [SOL]: '2345678901.5' },
        h24_price_change_percentage: { [SOL]: '-1.87' },
        total_reserve_in_usd: { [SOL]: '987654321.0' },
      },
    },
  }
  const priced = mockClient({ ok: true, data: live, fetchedAt: 2, stale: false })
  const pricedResult = await getTokenPrices(priced.client, [SOL], {
    includeMarketCap: true,
    include24hrVol: true,
    include24hrPriceChange: true,
    includeTotalReserveInUsd: true,
  })
  assert.ok(pricedResult.ok)
  const attributes = pricedResult.data.data?.attributes
  assert.equal(parseDecimal(attributes?.token_prices?.[SOL]), 134.2745123)
  assert.equal(parseDecimal(attributes?.h24_price_change_percentage?.[SOL]), -1.87)
  assert.equal(parseDecimal(attributes?.market_cap_usd?.['unknown-mint']), null)
})

// --- searchPools ------------------------------------------------------------

test('searchPools builds the exact search path, joins include and drops undefined params', async () => {
  const { client, calls } = mockClient()
  const result = await searchPools(client, {
    query: 'meteora usdc',
    network: 'sol',
    include: ['base_token', 'dex'],
    page: 2,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/search/pools')
  assert.deepEqual(calls[0].query, {
    query: 'meteora usdc',
    network: 'sol',
    include: 'base_token,dex',
    page: 2,
  })
})

test('searchPools passes only the given params: an empty options bag sends an empty query', async () => {
  const { client, calls } = mockClient()
  await searchPools(client)
  assert.deepEqual(calls[0].query, {})
  await searchPools(client, { network: 'solana', page: 11 })
  assert.deepEqual(calls[1].query, { network: 'solana', page: 11 })
})

test('searchPools applies its named policy: fresh 60s, stale 10m', async () => {
  const { client, calls } = mockClient()
  await searchPools(client)
  assert.deepEqual(calls[0].policy, COINGECKO_SEARCH_POOLS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })
})

test('searchPools passes failures through unchanged and tolerates empty/partial Beta payloads', async () => {
  const plan = mockClient({ ok: false, reason: 'plan_required', status: 403 })
  const planResult = await searchPools(plan.client, { page: 11 })
  assert.deepEqual(planResult, { ok: false, reason: 'plan_required', status: 403 })

  const missing = mockClient({ ok: false, reason: 'not_found' })
  const missingResult = await searchPools(missing.client)
  assert.deepEqual(missingResult, { ok: false, reason: 'not_found' })

  const empty = mockClient({ ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await searchPools(empty.client), { ok: true, data: {}, fetchedAt: 1, stale: false })

  const partial = mockClient({ ok: true, data: { data: [{ id: 'pool-1' }] }, fetchedAt: 1, stale: false })
  const partialResult = await searchPools(partial.client)
  assert.deepEqual(partialResult, { ok: true, data: { data: [{ id: 'pool-1' }] }, fetchedAt: 1, stale: false })
})

// --- shared helpers and barrel ----------------------------------------------

test('coingeckoAddressList URL-encodes each address and keeps the comma separators', () => {
  assert.equal(coingeckoAddressList(['a,b', 'c d']), 'a%2Cb,c%20d')
  assert.equal(coingeckoAddressList([]), '')
})

test('the barrel re-exports the client, helpers, policies and endpoint functions', () => {
  assert.equal(barrel.COINGECKO_ATTRIBUTION, 'Data by Coingecko API')
  assert.equal(typeof barrel.createCoingeckoClient, 'function')
  assert.equal(typeof barrel.getTokenPrices, 'function')
  assert.equal(typeof barrel.searchPools, 'function')
  assert.deepEqual(barrel.COINGECKO_TOKEN_PRICE_POLICY, { freshMs: 15_000, staleMs: 300_000 })
  assert.deepEqual(barrel.COINGECKO_SEARCH_POOLS_POLICY, { freshMs: 60_000, staleMs: 600_000 })
})
