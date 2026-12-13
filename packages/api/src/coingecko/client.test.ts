// #1183: CoinGecko client behaviour. All upstream calls run against an
// injected fetchImpl and a fake clock; the timeout case advances
// node:test mock timers instead of waiting real seconds. No real network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createCoingeckoClient, type CoingeckoPolicy, type CoingeckoResult } from './client.js'

const KEY = 'test-coingecko-key'
const PRO_BASE = 'https://pro-api.coingecko.com/api/v3'
const TOKENS_PATH = '/onchain/networks/sol/tokens'
/** freshMs 1s, staleMs 10s; most tests advance the fake clock across freshMs. */
const POLICY: CoingeckoPolicy = { freshMs: 1000, staleMs: 10_000 }

function clock(start = 1_000_000) {
  let value = start
  return {
    now: () => value,
    advance: (ms: number) => { value += ms },
  }
}

interface RecordedCall {
  url: string
  init: RequestInit
  headers: Record<string, string>
}

function recorder(respond: (url: string) => Response): {
  calls: RecordedCall[]
  fetchImpl: typeof fetch
} {
  const calls: RecordedCall[] = []
  const fetchImpl = ((input: unknown, init?: RequestInit) => {
    const call: RecordedCall = {
      url: String(input),
      init: init ?? {},
      headers: (init?.headers ?? {}) as Record<string, string>,
    }
    calls.push(call)
    return Promise.resolve(respond(call.url))
  }) as typeof fetch
  return { calls, fetchImpl }
}

function json(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return Response.json(body, { status, headers })
}

function clientWith(
  fetchImpl: typeof fetch,
  now: () => number,
  overrides: { rpm?: number; apiBase?: string } = {},
) {
  return createCoingeckoClient({
    apiKey: KEY,
    apiBase: overrides.apiBase ?? PRO_BASE,
    rpm: overrides.rpm ?? 60,
    fetchImpl,
    now,
  })
}

test('no api key: not_configured and fetchImpl never called', async () => {
  const { calls, fetchImpl } = recorder(() => json({ value: 1 }))
  const value = clock().now
  const client = createCoingeckoClient({ apiBase: PRO_BASE, rpm: 60, fetchImpl, now: value })
  const result = await client.get(TOKENS_PATH, { address: 'a' }, POLICY)
  assert.deepEqual(result, { ok: false, reason: 'not_configured' })
  assert.equal(calls.length, 0)
})

test('pro host sends x-cg-pro-api-key and joins path with the sorted, defined query values', async () => {
  const { calls, fetchImpl } = recorder(() => json({ value: 1 }))
  const { now } = clock()
  const client = clientWith(fetchImpl, now)
  const result = await client.get(TOKENS_PATH, { sort: 'desc', address: 'abc', filter: undefined }, POLICY)
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(
    calls[0].url,
    'https://pro-api.coingecko.com/api/v3/onchain/networks/sol/tokens?address=abc&sort=desc',
  )
  assert.equal(calls[0].headers['x-cg-pro-api-key'], KEY)
  assert.equal(calls[0].init.method, 'GET')
  assert.equal(calls[0].headers['x-cg-demo-api-key'], undefined)
})

test('any other host sends x-cg-demo-api-key', async () => {
  const { calls, fetchImpl } = recorder(() => json({ value: 1 }))
  const { now } = clock()
  const client = clientWith(fetchImpl, now, { apiBase: 'https://cg.test/api/v3' })
  await client.get(TOKENS_PATH, {}, POLICY)
  assert.equal(calls[0].headers['x-cg-demo-api-key'], KEY)
  assert.equal(calls[0].headers['x-cg-pro-api-key'], undefined)
  assert.equal(calls[0].url, 'https://cg.test/api/v3/onchain/networks/sol/tokens')
})

test('a second identical call within freshMs is a cache hit with stale false', async () => {
  const { calls, fetchImpl } = recorder(() => json({ value: 7 }))
  const { now } = clock()
  const client = clientWith(fetchImpl, now)
  const first = await client.get<{ value: number }>(TOKENS_PATH, { address: 'abc' }, POLICY)
  const second = await client.get<{ value: number }>(TOKENS_PATH, { address: 'abc' }, POLICY)
  assert.equal(calls.length, 1)
  const expected: CoingeckoResult<{ value: number }> = {
    ok: true,
    data: { value: 7 },
    fetchedAt: now(),
    stale: false,
  }
  assert.deepEqual(second, expected)
  assert.deepEqual(first, expected)
})

test('two simultaneous identical calls share one upstream request', async () => {
  const { calls, fetchImpl } = recorder(() => json({ value: 42 }))
  const { now } = clock()
  const client = clientWith(fetchImpl, now)
  const [first, second] = await Promise.all([
    client.get<{ value: number }>(TOKENS_PATH, { address: 'abc' }, POLICY),
    client.get<{ value: number }>(TOKENS_PATH, { address: 'abc' }, POLICY),
  ])
  assert.equal(calls.length, 1)
  assert.deepEqual(first, second)
  assert.ok(second.ok && second.stale === false)
})

test('a 5xx between freshMs and staleMs serves the cache with stale true', async () => {
  let upcoming = json({ value: 1 })
  const { calls, fetchImpl } = recorder(() => upcoming)
  const time = clock()
  const client = clientWith(fetchImpl, time.now)
  const first = await client.get<{ value: number }>(TOKENS_PATH, { address: 'abc' }, POLICY)
  assert.ok(first.ok)
  time.advance(1001) // past freshMs, still inside staleMs
  upcoming = json('upstream exploded', 500)
  const second = await client.get<{ value: number }>(TOKENS_PATH, { address: 'abc' }, POLICY)
  assert.equal(calls.length, 2)
  assert.deepEqual(second, { ok: true, data: { value: 1 }, fetchedAt: first.fetchedAt, stale: true })
})

test('a 5xx with no usable cache returns upstream_error, not cached', async () => {
  const { calls, fetchImpl } = recorder(() => json('upstream exploded', 503))
  const { now } = clock()
  const client = clientWith(fetchImpl, now)
  const result = await client.get(TOKENS_PATH, { address: 'abc' }, POLICY)
  assert.deepEqual(result, { ok: false, reason: 'upstream_error', status: 503, errorMessage: 'upstream exploded' })
  await client.get(TOKENS_PATH, { address: 'abc' }, POLICY)
  assert.equal(calls.length, 2) // the failure was not cached: the retry reached upstream
})

test('a 5xx past staleMs returns upstream_error instead of the exhausted cache', async () => {
  let upcoming = json({ value: 1 })
  const { calls, fetchImpl } = recorder(() => upcoming)
  const time = clock()
  const client = clientWith(fetchImpl, time.now)
  await client.get(TOKENS_PATH, { address: 'abc' }, POLICY)
  time.advance(10_001) // older than staleMs
  upcoming = json('upstream exploded', 500)
  const result = await client.get(TOKENS_PATH, { address: 'abc' }, POLICY)
  assert.equal(calls.length, 2)
  assert.deepEqual(result, { ok: false, reason: 'upstream_error', status: 500, errorMessage: 'upstream exploded' })
})

test('a 400 keeps CoinGecko status.error_message so callers can tell an unsupported pool from bad input', async () => {
  // Live body captured 2026-12-13 from liquidity_events on an Orca pool.
  const body = {
    status: {
      timestamp: '2026-12-13T07:10:00.000+00:00',
      error_code: 400,
      error_message: 'Liquidity events are not tracked for this network or DEX.',
    },
  }
  const { fetchImpl } = recorder(() => json(body, 400))
  const client = clientWith(fetchImpl, clock().now)
  const result = await client.get(TOKENS_PATH, { address: 'abc' }, POLICY)
  assert.deepEqual(result, {
    ok: false,
    reason: 'upstream_error',
    status: 400,
    errorMessage: 'Liquidity events are not tracked for this network or DEX.',
  })
})

test('errorMessage falls back to error/errors strings, then plain text, collapsed and cut to 200 chars', async () => {
  const cases: { response: Response; expected: string | undefined }[] = [
    { response: json({ error: 'invalid vs_currency' }, 422), expected: 'invalid vs_currency' },
    { response: json({ errors: ['bad page', 'bad sort'] }, 400), expected: 'bad page; bad sort' },
    { response: new Response('  Bad\n\n   Gateway  ', { status: 502 }), expected: 'Bad Gateway' },
    { response: new Response(`<html>${'x'.repeat(500)}</html>`, { status: 500 }), expected: `<html>${'x'.repeat(194)}` },
    { response: new Response('', { status: 500 }), expected: undefined },
  ]
  for (const { response, expected } of cases) {
    const client = clientWith(recorder(() => response).fetchImpl, clock().now)
    const result = await client.get(TOKENS_PATH, { address: 'abc' }, POLICY)
    assert.ok(!result.ok)
    assert.equal(result.errorMessage, expected)
    if (expected === undefined) assert.ok(!('errorMessage' in result), 'an empty body omits errorMessage')
  }
})

test('errorMessage redacts the api key and an unreadable body never throws', async () => {
  const leaky = json({ status: { error_code: 401, error_message: `key ${KEY} is not on this plan` } }, 401)
  const client = clientWith(recorder(() => leaky).fetchImpl, clock().now)
  const result = await client.get(TOKENS_PATH, { address: 'abc' }, POLICY)
  assert.deepEqual(result, {
    ok: false,
    reason: 'plan_required',
    status: 401,
    errorMessage: 'key [redacted] is not on this plan',
  })
  assert.ok(!JSON.stringify(result).includes(KEY))

  const broken = new Response('boom', { status: 500 })
  Object.defineProperty(broken, 'text', { value: () => Promise.reject(new Error(`read failed ${KEY}`)) })
  const brokenClient = clientWith(recorder(() => broken).fetchImpl, clock().now)
  const brokenResult = await brokenClient.get(TOKENS_PATH, { address: 'abc' }, POLICY)
  assert.deepEqual(brokenResult, { ok: false, reason: 'upstream_error', status: 500 })
})

test('a thrown fetch error becomes upstream_error and never throws out of get', async () => {
  const { calls, fetchImpl } = recorder(() => {
    throw new Error('ECONNREFUSED')
  })
  const { now } = clock()
  const client = clientWith(fetchImpl, now)
  const result = await client.get(TOKENS_PATH, { address: 'abc' }, POLICY)
  assert.equal(calls.length, 1)
  assert.deepEqual(result, { ok: false, reason: 'upstream_error' })
})

test('a never-resolving upstream is reported as timeout after 5 mocked seconds', async (t) => {
  t.mock.timers.enable()
  const keyError = new Error(`aborted upstream ${KEY}`) // the message must never surface
  let signal: AbortSignal | undefined
  const fetchImpl = ((_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    signal = init?.signal ?? undefined
    signal?.addEventListener('abort', () => reject(keyError))
  })) as typeof fetch
  const client = clientWith(fetchImpl, () => 0)
  const pending = client.get(TOKENS_PATH, { address: 'abc' }, POLICY)
  assert.ok(signal, 'fetchImpl receives the abort signal')
  t.mock.timers.tick(5000)
  const result = await pending
  assert.deepEqual(result, { ok: false, reason: 'timeout' })
  assert.ok(signal.aborted, 'the 5s timer aborted the signal')
  assert.ok(!JSON.stringify(result).includes(KEY))
})

test('a 404 is remembered for notFoundMs (default 10 minutes)', async () => {
  const { calls, fetchImpl } = recorder(() => json('missing', 404))
  const time = clock()
  const client = clientWith(fetchImpl, time.now)
  const policy: CoingeckoPolicy = { freshMs: 1000, staleMs: 10_000 } // no notFoundMs: default applies
  const first = await client.get(TOKENS_PATH, { address: 'bad' }, policy)
  assert.deepEqual(first, { ok: false, reason: 'not_found' })
  await client.get(TOKENS_PATH, { address: 'bad' }, policy)
  assert.equal(calls.length, 1) // repeat inside notFoundMs: no upstream call
  time.advance(599_999)
  await client.get(TOKENS_PATH, { address: 'bad' }, policy)
  assert.equal(calls.length, 1)
  time.advance(1) // exactly 600_000 after the fetch: remembered value expired
  await client.get(TOKENS_PATH, { address: 'bad' }, policy)
  assert.equal(calls.length, 2)
  assert.deepEqual(await client.get(TOKENS_PATH, { address: 'bad' }, policy), { ok: false, reason: 'not_found' })
})

test('401 and 403 return plan_required with the status, are not cached and log once per minute', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  let upcoming = json('denied', 401)
  const { calls, fetchImpl } = recorder(() => upcoming)
  const time = clock()
  const client = clientWith(fetchImpl, time.now)
  const first = await client.get(TOKENS_PATH, { address: 'a' }, POLICY)
  assert.deepEqual(first, { ok: false, reason: 'plan_required', status: 401, errorMessage: 'denied' })
  upcoming = json('denied', 403)
  const second = await client.get(TOKENS_PATH, { address: 'b' }, POLICY)
  assert.deepEqual(second, { ok: false, reason: 'plan_required', status: 403, errorMessage: 'denied' })
  assert.equal(calls.length, 2) // not cached: both calls reached upstream
  assert.equal(warn.mock.calls.length, 1) // one line per minute at most
  const line = String(warn.mock.calls[0].arguments[0])
  assert.ok(line.includes(TOKENS_PATH), `log carries the path: ${line}`)
  assert.ok(line.includes('401'), `log carries the status: ${line}`)
  assert.ok(!line.includes(KEY), 'log never carries the key')
  time.advance(60_000)
  await client.get(TOKENS_PATH, { address: 'a' }, POLICY)
  assert.equal(warn.mock.calls.length, 2) // the next minute may log again
})

test('the rpm budget counts upstream calls only and stops at rpm with a sliding window', async () => {
  const { calls, fetchImpl } = recorder(() => json({ value: 1 }))
  const time = clock()
  const client = clientWith(fetchImpl, time.now, { rpm: 2 })
  await client.get(TOKENS_PATH, { address: 'A' }, POLICY)
  await client.get(TOKENS_PATH, { address: 'A' }, POLICY) // cache hit: not counted
  assert.equal(calls.length, 1)
  await client.get(TOKENS_PATH, { address: 'B' }, POLICY)
  assert.equal(calls.length, 2) // budget full
  const limited = await client.get(TOKENS_PATH, { address: 'C' }, POLICY)
  assert.deepEqual(limited, { ok: false, reason: 'rate_limited' })
  assert.equal(calls.length, 2) // the skipped call made no upstream request
  time.advance(60_001) // the window slides: A and B are older than 60s
  await client.get(TOKENS_PATH, { address: 'C' }, POLICY)
  assert.equal(calls.length, 3)
})

test('a budget-exhausted call falls back to a usable cached value with stale true', async () => {
  const { calls, fetchImpl } = recorder(() => json({ value: 1 }))
  const time = clock()
  const client = clientWith(fetchImpl, time.now, { rpm: 2 })
  const first = await client.get<{ value: number }>(TOKENS_PATH, { address: 'A' }, POLICY)
  assert.ok(first.ok)
  await client.get(TOKENS_PATH, { address: 'B' }, POLICY) // budget full
  time.advance(2000) // A is past freshMs, inside staleMs
  const result = await client.get<{ value: number }>(TOKENS_PATH, { address: 'A' }, POLICY)
  assert.equal(calls.length, 2)
  assert.deepEqual(result, { ok: true, data: { value: 1 }, fetchedAt: first.fetchedAt, stale: true })
})

test('a 429 starts a cooldown of Retry-After seconds and stale fallback applies', async () => {
  let upcoming = json({ value: 1 })
  const { calls, fetchImpl } = recorder(() => upcoming)
  const time = clock()
  const client = clientWith(fetchImpl, time.now, { rpm: 60 })
  const policy: CoingeckoPolicy = { freshMs: 1000, staleMs: 100_000 }
  const first = await client.get<{ value: number }>(TOKENS_PATH, { address: 'A' }, policy)
  assert.ok(first.ok)
  time.advance(2000) // A is past freshMs and still inside staleMs; B has no cache
  upcoming = json('slow down', 429, { 'retry-after': '30' })
  const throttled = await client.get<{ value: number }>(TOKENS_PATH, { address: 'B' }, policy)
  assert.deepEqual(throttled, { ok: false, reason: 'rate_limited', status: 429, errorMessage: 'slow down' })
  assert.equal(calls.length, 2)
  const stale = await client.get<{ value: number }>(TOKENS_PATH, { address: 'A' }, policy)
  assert.deepEqual(stale, { ok: true, data: { value: 1 }, fetchedAt: first.fetchedAt, stale: true })
  assert.equal(calls.length, 2) // inside the 30s cooldown: no upstream call
  const other = await client.get(TOKENS_PATH, { address: 'B' }, policy) // other key, no cache
  assert.deepEqual(other, { ok: false, reason: 'rate_limited' })
  assert.equal(calls.length, 2)
  time.advance(29_999) // 30s have not passed
  const stillBlocked = await client.get(TOKENS_PATH, { address: 'B' }, policy)
  assert.deepEqual(stillBlocked, { ok: false, reason: 'rate_limited' })
  assert.equal(calls.length, 2)
  time.advance(1) // 30s have passed: the cooldown is over
  await client.get(TOKENS_PATH, { address: 'B' }, policy)
  assert.equal(calls.length, 3)
})

test('a 429 without Retry-After cools down for the 60s default', async () => {
  const { calls, fetchImpl } = recorder(() => json('slow down', 429))
  const time = clock()
  const client = clientWith(fetchImpl, time.now, { rpm: 60 })
  const result = await client.get(TOKENS_PATH, { address: 'A' }, POLICY)
  assert.deepEqual(result, { ok: false, reason: 'rate_limited', status: 429, errorMessage: 'slow down' })
  time.advance(59_999)
  const blocked = await client.get(TOKENS_PATH, { address: 'A' }, POLICY)
  assert.deepEqual(blocked, { ok: false, reason: 'rate_limited' })
  assert.equal(calls.length, 1)
  time.advance(1)
  await client.get(TOKENS_PATH, { address: 'A' }, POLICY)
  assert.equal(calls.length, 2)
})

test('a Retry-After above 300 is capped at 300 seconds', async () => {
  let upcoming = json('slow down', 429, { 'retry-after': '600' })
  const { calls, fetchImpl } = recorder(() => upcoming)
  const time = clock()
  const client = clientWith(fetchImpl, time.now, { rpm: 60 })
  let result = await client.get(TOKENS_PATH, { address: 'A' }, POLICY)
  assert.equal(result.ok, false)
  assert.equal(calls.length, 1)
  time.advance(299_999)
  result = await client.get(TOKENS_PATH, { address: 'A' }, POLICY)
  assert.deepEqual(result, { ok: false, reason: 'rate_limited' })
  assert.equal(calls.length, 1)
  time.advance(1) // capped at 300s: released now, not at 600s
  await client.get(TOKENS_PATH, { address: 'A' }, POLICY)
  assert.equal(calls.length, 2)
})

test('501 distinct calls leave exactly 500 cached entries: the earliest is dropped', async () => {
  const { calls, fetchImpl } = recorder(() => json({ value: 1 }))
  const time = clock()
  const client = clientWith(fetchImpl, time.now, { rpm: 10_000 })
  // freshMs outlives the whole test so every entry stays a valid cache hit.
  const policy: CoingeckoPolicy = { freshMs: 1_000_000, staleMs: 2_000_000 }
  for (let index = 0; index < 501; index++) {
    await client.get(TOKENS_PATH, { address: `addr${index}` }, policy)
  }
  assert.equal(calls.length, 501)
  await client.get(TOKENS_PATH, { address: 'addr0' }, policy) // evicted: fetched earliest
  assert.equal(calls.length, 502)
  await client.get(TOKENS_PATH, { address: 'addr500' }, policy) // newest: still cached
  assert.equal(calls.length, 502)
})

test('the api key never appears in a result, an error message or a log line', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  let behavior: 'ok' | '401' | '429' | '500' | 'throw' = 'ok'
  const { calls, fetchImpl } = recorder(() => {
    if (behavior === 'ok') return json({ price: 1 })
    if (behavior === '401') return json('denied', 401)
    if (behavior === '429') return json('slow down', 429)
    if (behavior === '500') return json('upstream exploded', 500)
    throw new Error(`leaky upstream message ${KEY}`)
  })
  const { now } = clock()
  // A fresh client per step: the 429's cooldown must not swallow later steps.
  const results: CoingeckoResult<unknown>[] = []
  for (const step of ['ok', '401', '429', '500', 'throw'] as const) {
    behavior = step
    const stepClient = clientWith(fetchImpl, now)
    results.push(await stepClient.get(TOKENS_PATH, { address: step }, POLICY))
  }
  assert.equal(calls.length, 5)
  for (const result of results) {
    assert.ok(!JSON.stringify(result).includes(KEY), `leaked in ${JSON.stringify(result)}`)
  }
  for (const call of warn.mock.calls) {
    assert.ok(!String(call.arguments[0]).includes(KEY), `leaked in ${String(call.arguments[0])}`)
  }
  assert.equal(warn.mock.calls.length, 1) // only the 401 logs, path and status only
})
