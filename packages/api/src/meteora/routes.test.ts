// The mounted /meteora routes — status codes, the address and limit
// contracts, stale-flag passthrough and the 503 reasons, against fake clients
// only. #1191: the #1184 discovery list routes are gone; both answer 404
// like any unknown path.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Hono } from 'hono'
import { readFileSync } from 'node:fs'
import { createMeteoraRoutes } from './routes.js'
import type { CoingeckoClient, CoingeckoPolicy, CoingeckoResult } from '../coingecko/client.js'
import type {
  MeteoraPoolSafetyResponse,
  MeteoraPoolTradesResponse,
} from '@myboon/shared/meteora/discovery'

interface LoggedCall {
  path: string
  query: Record<string, string | number | boolean | undefined>
  policy: CoingeckoPolicy
}

function ok(data: unknown, overrides: { fetchedAt?: number; stale?: boolean } = {}): CoingeckoResult<unknown> {
  return { ok: true, data, fetchedAt: overrides.fetchedAt ?? 1_765_400_000_000, stale: overrides.stale ?? false }
}

function appWith(
  respond: (call: LoggedCall, callNo: number) => CoingeckoResult<unknown>,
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
  app.route('/meteora', createMeteoraRoutes({ coingecko: client }))
  return {
    request: (path: string) => app.request(path) as Response | Promise<Response> as Promise<Response>,
    calls,
  }
}

// --- #1191: the two #1184 list routes are gone ---

test('the removed trending list route answers 404 like any unknown path', async () => {
  const { request, calls } = appWith(() => ok({}))
  const response = await request('/meteora/pools/trending')
  assert.equal(response.status, 404)
  assert.equal(calls.length, 0, 'a removed list route must not read upstream')
})

test('the removed new list route answers 404 like any unknown path', async () => {
  const { request, calls } = appWith(() => ok({}))
  const response = await request('/meteora/pools/new')
  assert.equal(response.status, 404)
  assert.equal(calls.length, 0, 'a removed list route must not read upstream')
})

// --- #1185: GET /pools/:address/safety ---

const TOKEN_INFO = JSON.parse(
  readFileSync(new URL('./__fixtures__/token-info.json', import.meta.url), 'utf8'),
) as unknown
const POOL = JSON.parse(
  readFileSync(new URL('./__fixtures__/pool.json', import.meta.url), 'utf8'),
) as unknown

const POOL_ADDRESS = '8eZJxyZxZWyjdtekDhY9R4XGb7Kk85yAf9bJxtnW6SU1'
const AURA_MINT = 'AURA7HMWMRn7qrDYGPaN5LcQgXcpVV16ohCEnAebpURe'
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

const isPoolRead = (path: string) => path.startsWith('/onchain/networks/solana/pools/')
/** A 200 body, with the contract's ok shape narrowed for the assertions below. */
const asSafetyOk = (body: unknown) => body as Extract<MeteoraPoolSafetyResponse, { status: 'ok' }>

test('an invalid address answers 400 before any upstream call', async () => {
  for (const bad of ['abc', 'l'.repeat(44), '1'.repeat(43), '2'.repeat(32)]) {
    const { request, calls } = appWith(() => ok(POOL))
    const response = await request(`/meteora/pools/${bad}/safety`)
    assert.equal(response.status, 400, bad)
    assert.deepEqual(await response.json(), {
      error: 'Bad request',
      detail: 'address is not a valid Solana address',
    })
    assert.equal(calls.length, 0, `${bad} must not read upstream`)
  }
})

test('safety answers 200 ok with the fixture facts, the single low_score flag and both read paths', async () => {
  const { request, calls } = appWith((call) => (isPoolRead(call.path) ? ok(POOL) : ok(TOKEN_INFO)))
  const response = await request(`/meteora/pools/${POOL_ADDRESS}/safety`)

  assert.equal(response.status, 200)
  const body = asSafetyOk(await response.json())
  assert.deepEqual(Object.keys(body), ['status', 'fetchedAt', 'stale', 'safety'])
  assert.equal(body.status, 'ok')
  assert.equal(body.fetchedAt, 1_765_400_000_000)
  assert.equal(body.stale, false)
  assert.equal(body.safety.poolAddress, POOL_ADDRESS)
  assert.equal(body.safety.token.address, AURA_MINT)
  assert.equal(body.safety.risk, 'medium', 'the fixture token raises low_score (warn) only')
  assert.deepEqual(body.safety.flags, [{ code: 'low_score', severity: 'warn', label: 'Low GeckoTerminal score' }])
  assert.deepEqual(body.safety.facts, {
    holderCount: 517,
    top10HoldersPct: 24.5593,
    mintAuthority: false,
    freezeAuthority: false,
    isHoneypot: 'unknown',
    gtScore: 19.480519480519483,
    developerHoldingPct: 0.82,
    hasWebsite: true,
    hasTwitter: true,
    hasTelegram: false,
  })
  // The pool read carries the include and the token info follows the chosen base mint.
  assert.deepEqual(calls.map((call) => call.path), [
    `/onchain/networks/solana/pools/${POOL_ADDRESS}`,
    `/onchain/networks/solana/tokens/${AURA_MINT}/info`,
  ])
  assert.equal(calls[0].query.include, 'base_token,quote_token')
  assert.ok(!JSON.stringify(body).includes('api_key'))
})

test('a USDC-base pool assesses the long-tail quote token', async () => {
  const usdcBase = {
    data: {
      relationships: {
        base_token: { data: { id: `solana_${USDC_MINT}` } },
        quote_token: { data: { id: `solana_${AURA_MINT}` } },
      },
    },
  }
  const { request, calls } = appWith((call) => (isPoolRead(call.path) ? ok(usdcBase) : ok(TOKEN_INFO)))
  const response = await request(`/meteora/pools/${POOL_ADDRESS}/safety`)
  assert.equal(response.status, 200)
  assert.equal(asSafetyOk(await response.json()).safety.token.address, AURA_MINT)
  assert.deepEqual(calls[1].path, `/onchain/networks/solana/tokens/${AURA_MINT}/info`)
})

test('an upstream 404 for the pool or the token answers 404 not_found', async () => {
  const miss = { ok: false, reason: 'not_found' } as const
  const poolMiss = appWith(() => miss)
  const poolResponse = await poolMiss.request(`/meteora/pools/${POOL_ADDRESS}/safety`)
  assert.equal(poolResponse.status, 404)
  assert.deepEqual(await poolResponse.json(), { status: 'not_found' })

  const tokenMiss = appWith((call) => (isPoolRead(call.path) ? ok(POOL) : miss))
  const tokenResponse = await tokenMiss.request(`/meteora/pools/${POOL_ADDRESS}/safety`)
  assert.equal(tokenResponse.status, 404)
  assert.deepEqual(await tokenResponse.json(), { status: 'not_found' })
})

test('every other client failure answers 503 unavailable with its reason at both stages', async () => {
  const cases: Array<[CoingeckoResult<unknown>, string]> = [
    [{ ok: false, reason: 'not_configured' }, 'not_configured'],
    [{ ok: false, reason: 'rate_limited', status: 429 }, 'rate_limited'],
    [{ ok: false, reason: 'plan_required', status: 403 }, 'plan_required'],
    [{ ok: false, reason: 'upstream_error', status: 500 }, 'upstream_error'],
    [{ ok: false, reason: 'timeout' }, 'timeout'],
  ]
  for (const [answer, expected] of cases) {
    const { request } = appWith(() => answer)
    const response = await request(`/meteora/pools/${POOL_ADDRESS}/safety`)
    assert.equal(response.status, 503, `pool stage ${expected}`)
    assert.deepEqual(await response.json(), { status: 'unavailable', reason: expected })

    const tokenStage = appWith((call) => (isPoolRead(call.path) ? ok(POOL) : answer))
    const tokenResponse = await tokenStage.request(`/meteora/pools/${POOL_ADDRESS}/safety`)
    assert.equal(tokenResponse.status, 503, `token stage ${expected}`)
    assert.deepEqual(await tokenResponse.json(), { status: 'unavailable', reason: expected })
  }
})

test('a stale client answer answers 200 with stale true', async () => {
  const { request } = appWith((call) => ok(isPoolRead(call.path) ? POOL : TOKEN_INFO, { stale: true }))
  const response = await request(`/meteora/pools/${POOL_ADDRESS}/safety`)
  assert.equal(response.status, 200)
  assert.equal(asSafetyOk(await response.json()).stale, true)
})

// --- #1186: GET /pools/:address/trades ---

const TRADES_BODY = JSON.parse(
  readFileSync(new URL('./__fixtures__/trades.json', import.meta.url), 'utf8'),
) as unknown

const TRADES_ITEMS = (TRADES_BODY as { data: Array<{ attributes: Record<string, unknown> }> }).data
const KEPT_TRADES = TRADES_ITEMS.filter((item) => item.attributes.is_anomalous !== true)
const KEPT_HASHES = KEPT_TRADES.map((item) => item.attributes.tx_hash as string)

/** A 200 body, with the contract's ok shape narrowed for the assertions below. */
const asTradesOk = (body: unknown) => body as Extract<MeteoraPoolTradesResponse, { status: 'ok' }>

test('an invalid address answers 400 before any upstream call on the trades route', async () => {
  for (const bad of ['abc', 'l'.repeat(44), '1'.repeat(43), '2'.repeat(32)]) {
    const { request, calls } = appWith(() => ok(TRADES_BODY))
    const response = await request(`/meteora/pools/${bad}/trades`)
    assert.equal(response.status, 400, bad)
    assert.deepEqual(await response.json(), {
      error: 'Bad request',
      detail: 'address is not a valid Solana address',
    })
    assert.equal(calls.length, 0, `${bad} must not read upstream`)
  }
})

test('bad trade limits answer 400 with the trades message before any upstream call', async () => {
  for (const raw of ['0', '51', 'abc', '-1', '1.5', '']) {
    const { request, calls } = appWith(() => ok(TRADES_BODY))
    const response = await request(`/meteora/pools/${POOL_ADDRESS}/trades?limit=${raw}`)
    assert.equal(response.status, 400, `limit=${raw}`)
    assert.deepEqual(await response.json(), {
      error: 'Bad request',
      detail: 'limit must be an integer from 1 to 50',
    })
    assert.equal(calls.length, 0, `limit=${raw} must not read upstream`)
  }
})

test('limit slices the mapped trades; the default keeps up to 20; 50 passes', async () => {
  const { request } = appWith(() => ok(TRADES_BODY))
  const three = asTradesOk(await (await request(`/meteora/pools/${POOL_ADDRESS}/trades?limit=3`)).json())
  assert.deepEqual(three.trades.map((trade) => trade.txHash), KEPT_HASHES.slice(0, 3))
  const fifty = asTradesOk(await (await request(`/meteora/pools/${POOL_ADDRESS}/trades?limit=50`)).json())
  assert.equal(fifty.trades.length, 50)
  const none = asTradesOk(await (await request(`/meteora/pools/${POOL_ADDRESS}/trades`)).json())
  assert.equal(none.trades.length, 20, 'without limit the route answers up to 20')
  assert.deepEqual(none.trades.map((trade) => trade.txHash), KEPT_HASHES.slice(0, 20))
})

test('trades answers 200 ok with the contract body keys, the exact path and policy', async () => {
  const { request, calls } = appWith(() => ok(TRADES_BODY))
  const response = await request(`/meteora/pools/${POOL_ADDRESS}/trades`)

  assert.equal(response.status, 200)
  const body = asTradesOk(await response.json())
  assert.deepEqual(Object.keys(body), ['status', 'fetchedAt', 'stale', 'trades'])
  assert.equal(body.status, 'ok')
  assert.equal(body.fetchedAt, 1_765_400_000_000)
  assert.equal(body.stale, false)
  const first = body.trades[0]!
  assert.equal(first.txHash, KEPT_HASHES[0])
  assert.equal(first.side, TRADES_ITEMS[0]!.attributes.kind as string)
  assert.equal(first.at, TRADES_ITEMS[0]!.attributes.block_timestamp as string)
  assert.equal(first.trader, TRADES_ITEMS[0]!.attributes.tx_from_address as string)
  assert.ok(!JSON.stringify(body).includes('api_key'))
  // One client read per request, on the exact path with the exact policy.
  assert.equal(calls.length, 1)
  assert.equal(calls[0]!.path, `/onchain/networks/solana/pools/${POOL_ADDRESS}/trades`)
  assert.deepEqual(calls[0]!.query, {})
  assert.deepEqual(calls[0]!.policy, { freshMs: 15_000, staleMs: 120_000 })
})

test('an empty upstream trade list answers 200 with trades []', async () => {
  const { request } = appWith(() => ok({ data: [] }))
  const response = await request(`/meteora/pools/${POOL_ADDRESS}/trades`)
  assert.equal(response.status, 200)
  const body = asTradesOk(await response.json())
  assert.deepEqual(body.trades, [])
  assert.equal(body.stale, false)
})

test('an upstream 404 for the trades answers 404 not_found', async () => {
  const { request } = appWith(() => ({ ok: false, reason: 'not_found' }) as const)
  const response = await request(`/meteora/pools/${POOL_ADDRESS}/trades`)
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), { status: 'not_found' })
})

test('every other client failure answers 503 unavailable with its reason', async () => {
  const cases: Array<[CoingeckoResult<unknown>, string]> = [
    [{ ok: false, reason: 'not_configured' }, 'not_configured'],
    [{ ok: false, reason: 'rate_limited', status: 429 }, 'rate_limited'],
    [{ ok: false, reason: 'plan_required', status: 403 }, 'plan_required'],
    [{ ok: false, reason: 'upstream_error', status: 500 }, 'upstream_error'],
    [{ ok: false, reason: 'timeout' }, 'timeout'],
  ]
  for (const [answer, expected] of cases) {
    const { request } = appWith(() => answer)
    const response = await request(`/meteora/pools/${POOL_ADDRESS}/trades`)
    assert.equal(response.status, 503, expected)
    assert.deepEqual(await response.json(), { status: 'unavailable', reason: expected })
  }
})

test('a stale trades answer answers 200 with stale true', async () => {
  const { request } = appWith(() => ok(TRADES_BODY, { stale: true }))
  const response = await request(`/meteora/pools/${POOL_ADDRESS}/trades`)
  assert.equal(response.status, 200)
  assert.equal(asTradesOk(await response.json()).stale, true)
})
