// #1184: the mounted /meteora routes — status codes, the limit contract,
// stale-flag passthrough and the 503 reasons, against fake clients only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Hono } from 'hono'
import { readFileSync } from 'node:fs'
import { createMeteoraRoutes } from './routes.js'
import type { MeteoraPoolLookup } from './discovery.js'
import type { CoingeckoClient, CoingeckoPolicy, CoingeckoResult } from '../coingecko/client.js'
import type { MeteoraDiscoveryResponse } from '@myboon/shared/meteora/discovery'

const MEGAFILTER = JSON.parse(
  readFileSync(new URL('./__fixtures__/megafilter-trending.json', import.meta.url), 'utf8'),
) as unknown

const EXPECTED_POOLS = (MEGAFILTER as { data: Array<{ relationships: { dex: { data: { id: string } } }; attributes: { address: string; name: string; pool_created_at?: string } }> }).data
  .filter((pool) => ['meteora', 'meteora-dlmm-pro', 'meteora-damm-v2', 'meteora-dbc'].includes(pool.relationships.dex.data.id)
    && pool.attributes.name !== ''
    && typeof pool.attributes.pool_created_at === 'string'
    && pool.attributes.pool_created_at !== '')
  .map((pool) => pool.attributes.address)

interface LoggedCall {
  path: string
  query: Record<string, string | number | boolean | undefined>
  policy: CoingeckoPolicy
}

function fakeClient(respond: (call: LoggedCall, callNo: number) => CoingeckoResult<unknown>): CoingeckoClient {
  const recorded: LoggedCall[] = []
  return {
    get(path, query, policy) {
      recorded.push({ path, query, policy })
      return Promise.resolve(respond(recorded[recorded.length - 1]!, recorded.length - 1)) as unknown as Promise<CoingeckoResult<never>>
    },
  }
}

function ok(data: unknown, overrides: { fetchedAt?: number; stale?: boolean } = {}): CoingeckoResult<unknown> {
  return { ok: true, data, fetchedAt: overrides.fetchedAt ?? 1_765_400_000_000, stale: overrides.stale ?? false }
}

/** Every DLMM pool of the fixture resolves; other kinds never call getPool. */
const ALWAYS_ENRICH: MeteoraPoolLookup = async () => ({ data: { baseFeePct: '0.25', binStep: 10 } })

/** A 200 body, with the contract's ok shape narrowed for the assertions below. */
const asOk = (body: unknown) => body as Extract<MeteoraDiscoveryResponse, { status: 'ok' }>

function appWith(
  respond: (call: LoggedCall, callNo: number) => CoingeckoResult<unknown>,
  getPool: MeteoraPoolLookup = ALWAYS_ENRICH,
): { request: (path: string) => Promise<Response>; calls: LoggedCall[] } {
  const calls: LoggedCall[] = []
  const client: CoingeckoClient = {
    get(path, query, policy) {
      calls.push({ path, query, policy })
      return Promise.resolve(respond(calls[calls.length - 1]!, calls.length - 1)) as unknown as Promise<CoingeckoResult<never>>
    },
  }
  const app = new Hono()
  // Same mount shape as bootstrap/create-app.ts.
  app.route('/meteora', createMeteoraRoutes({ coingecko: client, getPool }))
  return {
    request: (path: string) => app.request(path) as Response | Promise<Response> as Promise<Response>,
    calls,
  }
}

test('trending answers 200 with the mapped list and no key anywhere', async () => {
  const { request, calls } = appWith(() => ok(MEGAFILTER))
  const response = await request('/meteora/pools/trending')

  assert.equal(response.status, 200)
  const body = asOk(await response.json())
  assert.equal(body.status, 'ok')
  assert.equal(body.list, 'trending')
  assert.equal(body.fetchedAt, 1_765_400_000_000)
  assert.equal(body.stale, false)
  assert.deepEqual(Object.keys(body), ['status', 'list', 'fetchedAt', 'stale', 'pools'])
  assert.equal(body.pools.length, EXPECTED_POOLS.length)
  assert.deepEqual(body.pools.map((pool) => pool.address), EXPECTED_POOLS)
  const dammV2 = body.pools.find((pool) => pool.dex === 'meteora-damm-v2')
  assert.ok(dammV2)
  assert.deepEqual(
    { inApp: dammV2.inApp, feeTierPct: dammV2.feeTierPct, binStep: dammV2.binStep },
    { inApp: false, feeTierPct: null, binStep: null },
  )
  const dlmm = body.pools.find((pool) => pool.dex === 'meteora')
  assert.ok(dlmm)
  assert.deepEqual(
    { inApp: dlmm.inApp, feeTierPct: dlmm.feeTierPct, binStep: dlmm.binStep },
    { inApp: true, feeTierPct: 0.25, binStep: 10 },
  )
  assert.ok(!body.pools.some((pool) => (pool.dex as string) === 'orca'))
  assert.ok(!JSON.stringify(body).includes('api_key'))
  assert.ok(calls.length === 1 && calls[0].path === '/onchain/pools/megafilter')
  assert.ok(!('x-cg-pro-api-key' in calls[0].query) && !('x-cg-demo-api-key' in calls[0].query))
})

test('the new route is the new contract query; both routes share the discovery service', async () => {
  const { request, calls } = appWith(() => ok(MEGAFILTER))
  const first = await request('/meteora/pools/new')
  assert.equal(first.status, 200)
  assert.deepEqual(((await first.json()) as { list: string }).list, 'new')
  assert.equal(calls[0].query.sort, 'pool_created_at_desc')
  assert.equal(calls[0].query.pool_created_hour_max, '72')

  const second = await request('/meteora/pools/new')
  assert.equal(second.status, 200)
  // Inside 60 seconds the second read repeats neither the megafilter call nor the enrichment.
  assert.equal(calls.length, 1)
})

test('limit slices the cached list; the default keeps all of it', async () => {
  const { request } = appWith(() => ok(MEGAFILTER))
  const five = asOk(await (await request('/meteora/pools/trending?limit=5')).json())
  assert.equal(five.pools.length, 5)
  assert.deepEqual(five.pools.map((pool) => pool.address), EXPECTED_POOLS.slice(0, 5))
  const one = asOk(await (await request('/meteora/pools/trending?limit=1')).json())
  assert.deepEqual(one.pools.map((pool) => pool.address), EXPECTED_POOLS.slice(0, 1))
  const all = asOk(await (await request('/meteora/pools/trending')).json())
  assert.equal(all.pools.length, EXPECTED_POOLS.length)
})

test('bad limits answer 400 with the contract message before any upstream call', async () => {
  for (const raw of ['0', '21', 'abc', '-1', '1.5', '']) {
    const { request, calls } = appWith(() => ok(MEGAFILTER))
    const response = await request(`/meteora/pools/trending?limit=${raw}`)
    assert.equal(response.status, 400, `limit=${raw}`)
    assert.deepEqual(await response.json(), { error: 'Bad request', detail: 'limit must be an integer from 1 to 20' })
    assert.equal(calls.length, 0, `limit=${raw} must not read upstream`)
  }
})

test('stale answers stay 200 with stale: true', async () => {
  const { request } = appWith(() => ok(MEGAFILTER, { stale: true }))
  const response = await request('/meteora/pools/trending')
  assert.equal(response.status, 200)
  assert.equal(((await response.json()) as { stale: boolean }).stale, true)
})

test('every failure reason answers 503 unavailable with its own reason', async () => {
  const cases: Array<[CoingeckoResult<unknown>, string]> = [
    [{ ok: false, reason: 'not_configured' }, 'not_configured'],
    [{ ok: false, reason: 'rate_limited', status: 429 }, 'rate_limited'],
    [{ ok: false, reason: 'plan_required', status: 403 }, 'plan_required'],
    [{ ok: false, reason: 'upstream_error', status: 500 }, 'upstream_error'],
    [{ ok: false, reason: 'timeout' }, 'timeout'],
    [{ ok: false, reason: 'not_found' }, 'upstream_error'],
  ]
  for (const [answer, expected] of cases) {
    const { request } = appWith(() => answer)
    const response = await request('/meteora/pools/new')
    assert.equal(response.status, 503, String(expected))
    assert.deepEqual(await response.json(), { status: 'unavailable', reason: expected })
  }
})
