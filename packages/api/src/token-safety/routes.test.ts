// The mounted /tokens/:mint/safety route — status codes, the mint contract,
// the exact single upstream call (never a pool call), stale-flag passthrough
// and the 503 reasons, against fake clients only. Same mount shape as
// bootstrap/create-app.ts.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Hono } from 'hono'
import { readFileSync } from 'node:fs'
import { createTokenSafetyRoutes } from './routes.js'
import type { CoingeckoClient, CoingeckoPolicy, CoingeckoResult } from '../coingecko/client.js'
import type { TokenSafetyResponse } from '@myboon/shared/tokens'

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
  app.route('/tokens', createTokenSafetyRoutes({ coingecko: client }))
  return {
    request: (path: string) => app.request(path) as Response | Promise<Response> as Promise<Response>,
    calls,
  }
}

// --- #1192: GET /tokens/:mint/safety ---

const TOKEN_INFO = JSON.parse(
  readFileSync(new URL('./__fixtures__/token-info.json', import.meta.url), 'utf8'),
) as unknown

const AURA_MINT = 'AURA7HMWMRn7qrDYGPaN5LcQgXcpVV16ohCEnAebpURe'
const TOKEN_INFO_PATH = `/onchain/networks/solana/tokens/${AURA_MINT}/info`
const TOKEN_INFO_POLICY = { freshMs: 21_600_000, staleMs: 86_400_000, notFoundMs: 600_000 }

const isPoolRead = (path: string) => path.startsWith('/onchain/networks/solana/pools/')
/** A 200 body, with the contract's ok shape narrowed for the assertions below. */
const asSafetyOk = (body: unknown) => body as Extract<TokenSafetyResponse, { status: 'ok' }>

test('an invalid mint answers 400 with the contract message before any upstream call', async () => {
  for (const bad of ['abc', 'l'.repeat(44), '1'.repeat(43), '2'.repeat(32)]) {
    const { request, calls } = appWith(() => ok(TOKEN_INFO))
    const response = await request(`/tokens/${bad}/safety`)
    assert.equal(response.status, 400, bad)
    assert.deepEqual(await response.json(), {
      error: 'Bad request',
      detail: 'mint is not a valid Solana address',
    })
    assert.equal(calls.length, 0, `${bad} must not read upstream`)
  }
})

test('a valid mint answers 200 ok from exactly one token info read, never a pool call', async () => {
  const { request, calls } = appWith(() => ok(TOKEN_INFO))
  const response = await request(`/tokens/${AURA_MINT}/safety`)

  assert.equal(response.status, 200)
  const body = asSafetyOk(await response.json())
  assert.deepEqual(Object.keys(body), ['status', 'fetchedAt', 'stale', 'safety'])
  assert.equal(body.status, 'ok')
  assert.equal(body.fetchedAt, 1_765_400_000_000)
  assert.equal(body.stale, false)
  assert.ok(!JSON.stringify(body).includes('poolAddress'), 'the response carries no poolAddress')
  assert.equal(body.safety.token.address, AURA_MINT, 'token.address is the requested mint')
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
  // Exactly one upstream call, on the exact path with the exact policy; never a pool call.
  assert.equal(calls.length, 1)
  assert.equal(calls[0]!.path, TOKEN_INFO_PATH)
  assert.deepEqual(calls[0]!.query, {})
  assert.deepEqual(calls[0]!.policy, TOKEN_INFO_POLICY)
  assert.equal(calls.some((call) => isPoolRead(call.path)), false, 'never a pool call')
  assert.ok(!JSON.stringify(body).includes('api_key'))
})

test('an upstream 404 answers 404 not_found', async () => {
  const { request, calls } = appWith(() => ({ ok: false, reason: 'not_found' }) as const)
  const response = await request(`/tokens/${AURA_MINT}/safety`)
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), { status: 'not_found' })
  assert.equal(calls.length, 1, 'the single upstream read still happened')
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
    const response = await request(`/tokens/${AURA_MINT}/safety`)
    assert.equal(response.status, 503, expected)
    assert.deepEqual(await response.json(), { status: 'unavailable', reason: expected })
  }
})

test('a stale client answer answers 200 with stale true', async () => {
  const { request, calls } = appWith(() => ok(TOKEN_INFO, { stale: true }))
  const response = await request(`/tokens/${AURA_MINT}/safety`)
  assert.equal(response.status, 200)
  assert.equal(asSafetyOk(await response.json()).stale, true)
  assert.equal(calls.length, 1)
})
