// #1208: Stage 1 token & holder endpoint functions against a mocked
// CoingeckoClient. The mock records every client.get call so tests assert the
// exact path, the encoded segments, the dropped undefined params and the
// applied policy, plus the pre-call batch limits (50 addresses, 40/50
// holders). No real network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseDecimal } from './helpers.js'
import type { CoingeckoClient, CoingeckoPolicy, CoingeckoResult } from './client.js'
import {
  COINGECKO_TOKEN_HOLDERS_CHART_POLICY,
  COINGECKO_TOKEN_INFO_POLICY,
  COINGECKO_TOKEN_POOLS_POLICY,
  COINGECKO_TOKEN_POLICY,
  COINGECKO_TOKEN_RECENTLY_UPDATED_POLICY,
  COINGECKO_TOKEN_TOP_HOLDERS_POLICY,
} from './policies.js'
import { COINGECKO_TOKENS_MULTI_MAX_ADDRESSES } from './tokens.js'
import {
  getToken,
  getTokenHoldersChart,
  getTokenInfo,
  getTokenPools,
  getTokenTopHolders,
  getTokensInfoRecentlyUpdated,
  getTokensMulti,
} from './tokens.js'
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

// --- getToken ----------------------------------------------------------------

test('getToken builds the exact token path, encodes both segments and drops undefined params', async () => {
  const { client, calls } = mockClient()
  const result = await getToken(client, 'sol', 'abc/def', {
    include: 'top_pools',
    includeInactiveSource: false,
    includeComposition: undefined,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/sol/tokens/abc%2Fdef')
  assert.deepEqual(calls[0].query, { include: 'top_pools', include_inactive_source: false })
})

test('getToken encodes the network segment and passes include_composition through as given', async () => {
  const { client, calls } = mockClient()
  await getToken(client, 'net work', 'addr', { include: 'top_pools', includeComposition: true })
  assert.equal(calls[0].path, '/onchain/networks/net%20work/tokens/addr')
  assert.deepEqual(calls[0].query, { include: 'top_pools', include_composition: true })
  await getToken(client, 'sol', 'addr')
  assert.deepEqual(calls[1].query, {})
})

test('getToken applies its named policy: fresh 30s, stale 10m', async () => {
  const { client, calls } = mockClient()
  await getToken(client, 'sol', 'addr')
  assert.deepEqual(calls[0].policy, COINGECKO_TOKEN_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 30_000, staleMs: 600_000 })
})

// --- getTokensMulti ----------------------------------------------------------

test('getTokensMulti builds the exact multi path, encodes each address and drops undefined params', async () => {
  const { client, calls } = mockClient()
  await getTokensMulti(client, 'sol', ['abc/def', 'ghi jkl'], { includeInactiveSource: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/sol/tokens/multi/abc%2Fdef,ghi%20jkl')
  assert.deepEqual(calls[0].query, { include_inactive_source: true })
  assert.deepEqual(calls[0].policy, COINGECKO_TOKEN_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 30_000, staleMs: 600_000 })
})

test('getTokensMulti rejects more than 50 addresses before any client call', async () => {
  const { client, calls } = mockClient()
  const addresses = Array.from({ length: COINGECKO_TOKENS_MULTI_MAX_ADDRESSES + 1 }, (_, i) => `addr-${i}`)
  const result = await getTokensMulti(client, 'sol', addresses)
  assert.deepEqual(result, { ok: false, reason: 'invalid_input' })
  assert.equal(calls.length, 0)
})

test('getTokensMulti accepts exactly 50 addresses on one path', async () => {
  const { client, calls } = mockClient()
  const addresses = Array.from({ length: COINGECKO_TOKENS_MULTI_MAX_ADDRESSES }, (_, i) => `addr-${i}`)
  await getTokensMulti(client, 'sol', addresses)
  assert.equal(calls.length, 1)
  assert.ok(calls[0].path.startsWith('/onchain/networks/sol/tokens/multi/addr-0,') && calls[0].path.endsWith('addr-49'))
})

// --- getTokenInfo ------------------------------------------------------------

test('getTokenInfo builds the exact info path, sends an empty query and applies 1h/24h', async () => {
  const { client, calls } = mockClient()
  const result = await getTokenInfo(client, 'sol', 'abc/def')
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/sol/tokens/abc%2Fdef/info')
  assert.deepEqual(calls[0].query, {})
  assert.deepEqual(calls[0].policy, COINGECKO_TOKEN_INFO_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 3_600_000, staleMs: 86_400_000 })
})

// --- getTokensInfoRecentlyUpdated -------------------------------------------

test('getTokensInfoRecentlyUpdated builds the exact path and passes only the given params', async () => {
  const { client, calls } = mockClient()
  await getTokensInfoRecentlyUpdated(client, { include: 'network', network: 'sol' })
  assert.equal(calls[0].path, '/onchain/tokens/info_recently_updated')
  assert.deepEqual(calls[0].query, { include: 'network', network: 'sol' })
  await getTokensInfoRecentlyUpdated(client)
  assert.deepEqual(calls[1].query, {})
})

test('getTokensInfoRecentlyUpdated applies its named policy: fresh 5m, stale 1h', async () => {
  const { client, calls } = mockClient()
  await getTokensInfoRecentlyUpdated(client)
  assert.deepEqual(calls[0].policy, COINGECKO_TOKEN_RECENTLY_UPDATED_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 300_000, staleMs: 3_600_000 })
})

// --- getTokenPools -----------------------------------------------------------

test('getTokenPools joins include, passes page/sort and drops undefined params', async () => {
  const { client, calls } = mockClient()
  const result = await getTokenPools(client, 'sol', 'abc/def', {
    include: ['base_token', 'dex'],
    page: 2,
    sort: 'h24_tx_count_desc',
    includeGtCommunityData: undefined,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/sol/tokens/abc%2Fdef/pools')
  assert.deepEqual(calls[0].query, { include: 'base_token,dex', page: 2, sort: 'h24_tx_count_desc' })
})

test('getTokenPools applies its named policy: fresh 60s, stale 10m', async () => {
  const { client, calls } = mockClient()
  await getTokenPools(client, 'sol', 'addr')
  assert.deepEqual(calls[0].policy, COINGECKO_TOKEN_POOLS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })
})

// --- getTokenTopHolders ------------------------------------------------------

test('getTokenTopHolders rejects more than 40 holders on Solana before any client call', async () => {
  const { client, calls } = mockClient()
  const result = await getTokenTopHolders(client, 'solana', 'addr', { holders: 41 })
  assert.deepEqual(result, { ok: false, reason: 'invalid_input' })
  assert.equal(calls.length, 0)
})

test('getTokenTopHolders rejects more than 50 holders elsewhere and accepts the limit', async () => {
  const rejected = mockClient()
  const rejectedResult = await getTokenTopHolders(rejected.client, 'eth', 'addr', { holders: 51 })
  assert.deepEqual(rejectedResult, { ok: false, reason: 'invalid_input' })
  assert.equal(rejected.calls.length, 0)

  const accepted = mockClient()
  await getTokenTopHolders(accepted.client, 'eth', 'addr', { holders: 50 })
  await getTokenTopHolders(accepted.client, 'solana', 'addr', { holders: 40 })
  await getTokenTopHolders(accepted.client, 'solana', 'addr') // unset holders is fine
  assert.equal(accepted.calls.length, 3)
  assert.deepEqual(accepted.calls[2].query, {})
})

test('getTokenTopHolders builds the exact path, passes the given params and applies 5m/1h', async () => {
  const { client, calls } = mockClient()
  await getTokenTopHolders(client, 'net work', 'addr/1', { holders: 40, includePnlDetails: true })
  assert.equal(calls[0].path, '/onchain/networks/net%20work/tokens/addr%2F1/top_holders')
  assert.deepEqual(calls[0].query, { holders: 40, include_pnl_details: true })
  assert.deepEqual(calls[0].policy, COINGECKO_TOKEN_TOP_HOLDERS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 300_000, staleMs: 3_600_000 })
})

// --- getTokenHoldersChart ----------------------------------------------------

test('getTokenHoldersChart builds the exact path, passes days and applies 1h/24h', async () => {
  const { client, calls } = mockClient()
  const result = await getTokenHoldersChart(client, 'sol', 'abc/def', { days: 'max' })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/sol/tokens/abc%2Fdef/holders_chart')
  assert.deepEqual(calls[0].query, { days: 'max' })
  await getTokenHoldersChart(client, 'sol', 'abc/def')
  assert.deepEqual(calls[1].query, {})
  assert.deepEqual(calls[1].policy, COINGECKO_TOKEN_HOLDERS_CHART_POLICY)
  assert.deepEqual(calls[1].policy, { freshMs: 3_600_000, staleMs: 86_400_000 })
})

// --- failures and Beta payloads ---------------------------------------------

test('failures pass through unchanged and empty/partial Beta payloads do not throw', async () => {
  const rate = mockClient({ ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getToken(rate.client, 'sol', 'a'), { ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getTokenTopHolders(rate.client, 'solana', 'a'), {
    ok: false,
    reason: 'rate_limited',
    status: 429,
  })

  const plan = mockClient({ ok: false, reason: 'plan_required', status: 403 })
  assert.deepEqual(await getTokenHoldersChart(plan.client, 'solana', 'a'), {
    ok: false,
    reason: 'plan_required',
    status: 403,
  })

  const missing = mockClient({ ok: false, reason: 'not_found' })
  assert.deepEqual(await getTokenInfo(missing.client, 'solana', 'a'), { ok: false, reason: 'not_found' })

  const unconfigured = mockClient({ ok: false, reason: 'not_configured' })
  assert.deepEqual(await getTokensInfoRecentlyUpdated(unconfigured.client), { ok: false, reason: 'not_configured' })
  assert.deepEqual(await getTokenPools(unconfigured.client, 'solana', 'a'), { ok: false, reason: 'not_configured' })
  assert.deepEqual(await getTokensMulti(unconfigured.client, 'solana', ['a']), { ok: false, reason: 'not_configured' })

  const empty = mockClient({ ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getTokenTopHolders(empty.client, 'solana', 'a'), { ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getTokenHoldersChart(empty.client, 'solana', 'a'), { ok: true, data: {}, fetchedAt: 1, stale: false })

  // Live shapes (BONK, 2026-12-13): holders and the chart sit under data.attributes.
  const holders = mockClient({
    ok: true,
    data: {
      data: {
        id: 'solana_DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
        type: 'top_holder',
        attributes: {
          last_updated_at: '2026-12-13T06:58:41Z',
          holders: [
            {
              rank: 1,
              address: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
              label: 'Binance',
              amount: '9312345678901.12',
              percentage: '10.5234',
              value: '312345678.91',
              average_buy_price_usd: null,
              total_buy_count: null,
              total_sell_count: null,
              unrealized_pnl_usd: null,
              unrealized_pnl_percentage: null,
              realized_pnl_usd: null,
              realized_pnl_percentage: null,
              explorer_url: 'https://solscan.io/account/9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
            },
            { rank: 2 },
          ],
        },
      },
    },
    fetchedAt: 2,
    stale: false,
  })
  const holdersResult = await getTokenTopHolders(holders.client, 'solana', 'a')
  assert.ok(holdersResult.ok)
  const rows = holdersResult.data.data?.attributes?.holders ?? []
  assert.equal(rows.length, 2)
  assert.equal(parseDecimal(rows[0]?.percentage), 10.5234)
  assert.equal(rows[0]?.realized_pnl_usd, null)
  assert.equal(rows[1]?.address, undefined)

  const chart = mockClient({
    ok: true,
    data: {
      data: {
        id: 'solana_DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
        type: 'token_holders_snapshot',
        attributes: {
          token_holders_list: [
            ['2026-12-06T07:00:00.000Z', 981234],
            ['2026-12-06T07:15:00.000Z', 981302],
          ],
        },
      },
      meta: { token: { name: 'Bonk', symbol: 'Bonk', coingecko_coin_id: 'bonk', address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' } },
    },
    fetchedAt: 3,
    stale: false,
  })
  const chartResult = await getTokenHoldersChart(chart.client, 'solana', 'a', { days: '7' })
  assert.ok(chartResult.ok)
  const points = chartResult.data.data?.attributes?.token_holders_list ?? []
  assert.deepEqual(points[1], ['2026-12-06T07:15:00.000Z', 981302])
  assert.equal(chartResult.data.meta?.token?.symbol, 'Bonk')
})

test('the barrel re-exports the token and holder functions with their policies', () => {
  assert.equal(typeof barrel.getToken, 'function')
  assert.equal(typeof barrel.getTokensMulti, 'function')
  assert.equal(typeof barrel.getTokenInfo, 'function')
  assert.equal(typeof barrel.getTokensInfoRecentlyUpdated, 'function')
  assert.equal(typeof barrel.getTokenPools, 'function')
  assert.equal(typeof barrel.getTokenTopHolders, 'function')
  assert.equal(typeof barrel.getTokenHoldersChart, 'function')
  assert.equal(barrel.COINGECKO_TOKENS_MULTI_MAX_ADDRESSES, 50)
  assert.deepEqual(barrel.COINGECKO_TOKEN_POLICY, { freshMs: 30_000, staleMs: 600_000 })
  assert.deepEqual(barrel.COINGECKO_TOKEN_INFO_POLICY, { freshMs: 3_600_000, staleMs: 86_400_000 })
  assert.deepEqual(barrel.COINGECKO_TOKEN_RECENTLY_UPDATED_POLICY, { freshMs: 300_000, staleMs: 3_600_000 })
  assert.deepEqual(barrel.COINGECKO_TOKEN_POOLS_POLICY, { freshMs: 60_000, staleMs: 600_000 })
  assert.deepEqual(barrel.COINGECKO_TOKEN_TOP_HOLDERS_POLICY, { freshMs: 300_000, staleMs: 3_600_000 })
  assert.deepEqual(barrel.COINGECKO_TOKEN_HOLDERS_CHART_POLICY, { freshMs: 3_600_000, staleMs: 86_400_000 })
})
