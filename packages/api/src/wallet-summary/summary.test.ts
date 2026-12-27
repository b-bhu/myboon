import assert from 'node:assert/strict'
import test from 'node:test'
import { createPhoenixUpstream, createPhoenixConfig } from '../phoenix/index.js'
import { createPhoenixVenue } from './venues/phoenix.js'
import { Hono } from 'hono'
import type { WalletSummary } from '@myboon/shared/wallet-summary'
import { APP_FAILED_ERROR, APP_TIMED_OUT_ERROR, notConnectedApp, type WalletVenue } from './service.js'

// These route tests make no upstream calls either: spot is a real venue as
// of #742, so every test that reaches the service injects the venue list
// without it (its own venue is covered in venues/spot.test.ts); the
// throwing-venue case is injected through the service's venues option.
const { createWalletSummaryRoutes } = await import('./routes.js')
const { createWalletSummaryService } = await import('./service.js')
const { walletVenues } = await import('./venues/index.js')

// Valid base58 (32-44 chars, as /spot accepts) and a valid EVM address.
const SOL = '7iNJ7CLNT8UBPANxkkrsURjzaktbomCVa93N1sKcVo9C'
const EVM = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'

function app(service = createWalletSummaryService({ now: () => new Date('2026-11-21T12:34:56.789Z') })) {
  const routes = new Hono()
  routes.route('/wallet', createWalletSummaryRoutes({ service }))
  return routes
}

const unavailable = {
  status: 'unavailable',
  valueUsd: null,
  summary: null,
  error: 'not_available_yet',
} as const

const appFailed = {
  status: 'unavailable',
  valueUsd: null,
  summary: null,
  error: APP_FAILED_ERROR,
} as const

const appTimedOut = {
  status: 'unavailable',
  valueUsd: null,
  summary: null,
  error: APP_TIMED_OUT_ERROR,
} as const

const ok = { status: 'ok', valueUsd: 42, summary: null } as const

// The other four venues for full-registry tests: not_connected keeps a
// summary healthy ('ok' or 'not_connected' => 15 second TTL, #1011), so a
// 15 second or eviction test cannot rely on missing-registry stub seeds.
const notConnectedVenues: WalletVenue[] = [
  { id: 'polymarket', fetch: async () => notConnectedApp() },
  { id: 'phoenix', fetch: async () => notConnectedApp() },
  { id: 'pacifica', fetch: async () => notConnectedApp() },
  { id: 'meteora', fetch: async () => notConnectedApp() },
]

test('GET /wallet/summary without any address returns 400', async () => {
  const response = await app().request('/wallet/summary')
  assert.equal(response.status, 400)
  const body = await response.json() as { error: string; code: string }
  assert.ok(body.error.length > 0)
  assert.equal(body.code, 'MISSING_ADDRESS')
})

test('GET /wallet/summary with a bad address returns 400', async () => {
  // Solana pattern is the base58 one from spot.ts: length 32-44, no 0/O/I/l.
  for (const query of [
    `solana=${'short'}`,
    `solana=${'l0Oa1b2c3d4e5f6g7h8i9j0k1l2m3456'}`, // 32-44 chars but not all in the alphabet
    `evm=${'0x1234'}`,
    `evm=${'0xzzdA6BF26964aF9D7eEd9e03E53415D37aA96045'}`, // 40 chars but not hex
  ]) {
    const response = await app().request(`/wallet/summary?${query}`)
    assert.equal(response.status, 400, query)
    const body = await response.json() as { error: string; code: string }
    assert.ok(body.error.length > 0, query)
    assert.equal(body.code, 'INVALID_ADDRESS', query)
  }
})

test('GET /wallet/summary with only solana returns stubs and Polymarket not_connected', async () => {
  // #742 / #726 / #744 / #728: spot, meteora, phoenix and pacifica are real now and would
  // call their upstreams here; the stub check is about the wiring, so the
  // registry is injected without them (their own venues are covered in
  // venues/*.test.ts).
  const service = createWalletSummaryService({
    now: () => new Date('2026-11-21T12:34:56.789Z'),
    venues: walletVenues().filter(
      (venue) => venue.id !== 'spot' && venue.id !== 'meteora' && venue.id !== 'phoenix' && venue.id !== 'pacifica',
    ),
  })
  const response = await app(service).request(`/wallet/summary?solana=${SOL}`)
  assert.equal(response.status, 200)
  const body = await response.json() as WalletSummary
  assert.equal(body.solana, SOL)
  assert.equal(body.evm, null)
  // ISO-8601 (shape is final as of #722).
  assert.equal(body.fetchedAt, new Date('2026-11-21T12:34:56.789Z').toISOString())
  assert.deepEqual(body.apps.polymarket, { status: 'not_connected', valueUsd: null, summary: null })
  for (const id of ['phoenix', 'pacifica', 'meteora', 'spot'] as const) {
    assert.deepEqual(body.apps[id], unavailable)
  }
})

test('GET /wallet/summary still answers when one venue throws', async () => {
  // Replace phoenix with a venue that throws; the others must still return.
  // The real spot (#742), meteora (#726), pacifica (#728) and polymarket
  // (#745) venues are left out too, so their upstream calls cannot log a
  // failure into this test's console-error count (each is covered in its
  // own venues/*.test.ts).
  const venues: WalletVenue[] = walletVenues().filter(
    (venue) =>
      venue.id !== 'phoenix' && venue.id !== 'spot' && venue.id !== 'meteora' &&
      venue.id !== 'pacifica' && venue.id !== 'polymarket',
  )
  venues.push({ id: 'phoenix', fetch: async () => { throw new Error('phoenix upstream 503') } })

  const consoleErrors: string[] = []
  const originalConsoleError = console.error
  console.error = (...parts: unknown[]) => { consoleErrors.push(parts.map(String).join(' ')) }
  try {
    const service = createWalletSummaryService({ venues, now: () => new Date('2026-11-21T12:34:56.789Z') })
    const response = await app(service).request(`/wallet/summary?solana=${SOL}&evm=${EVM}`)
    assert.equal(response.status, 200)
    const body = await response.json() as WalletSummary
    assert.equal(body.solana, SOL)
    assert.equal(body.evm, EVM)
    // The wire gets the short reason; the raw thrown message never leaves.
    assert.deepEqual(body.apps.phoenix, appFailed)
    assert.ok(!JSON.stringify(body).includes('phoenix upstream 503'))
    // The failing app is one slot among five — never the whole response.
    // Polymarket has an evm address here, so it answers unavailable too.
    assert.deepEqual(body.apps.polymarket, unavailable)
    assert.deepEqual(body.apps.spot, unavailable)
    // Rule: log detail carries the [api] prefix, wire stays short.
    assert.equal(consoleErrors.length, 1)
    assert.match(consoleErrors[0], /\[api\] wallet-summary phoenix failed:.*phoenix upstream 503/)
  } finally {
    console.error = originalConsoleError
  }
})

test('a second call inside 15 seconds does not call upstream, and same-key calls share one fetch', async () => {
  const clock = { ms: 0 }
  const calls: string[] = []
  // A healthy summary (every app ok or not_connected — stub seeds count as
  // unavailable #1011, so the injected registry must be full): 15 seconds.
  const venues: WalletVenue[] = [
    ...notConnectedVenues,
    { id: 'spot', fetch: async (ctx) => { calls.push(ctx.solana ?? ''); return ok } },
  ]
  const service = createWalletSummaryService({ venues, now: () => new Date(clock.ms) })

  // Two requests for the same key at the same time share one fetch.
  const [first, shared] = await Promise.all([
    service.getSummary({ solana: SOL, evm: null }),
    service.getSummary({ solana: SOL, evm: null }),
  ])
  assert.equal(calls.length, 1)
  assert.equal(shared.fetchedAt, first.fetchedAt)
  // The whole summary is cached: a repeat inside the 15s TTL is the stored
  // response (same fetchedAt), not a refetch.
  const second = await service.getSummary({ solana: SOL, evm: null })
  assert.equal(calls.length, 1)
  assert.equal(second.fetchedAt, first.fetchedAt)
  // Keyed by both addresses: the other address pair is its own entry.
  await service.getSummary({ solana: SOL, evm: EVM })
  assert.equal(calls.length, 2)
  // After 15 seconds the entry has expired and the upstream is called again.
  clock.ms = 15_001
  await service.getSummary({ solana: SOL, evm: null })
  assert.equal(calls.length, 3)
})

test('one unavailable app: stored summary at 2,999 ms, rebuilt after 3 seconds', async () => {
  const clock = { ms: 0 }
  const calls: string[] = []
  // Full registry, exactly one app unavailable (the seeded stubs count as
  // unavailable too #1011, so this builds a production-shaped summary).
  const venues: WalletVenue[] = [
    ...notConnectedVenues,
    { id: 'spot', fetch: async (ctx) => { calls.push(ctx.solana ?? ''); return { status: 'unavailable', valueUsd: null, summary: null, error: 'spot down' } } },
  ]
  const service = createWalletSummaryService({ venues, now: () => new Date(clock.ms) })

  const first = await service.getSummary({ solana: SOL, evm: null })
  assert.equal(calls.length, 1)
  // Inside the 3 second window the stored summary answers (no new venue call).
  clock.ms = 2_999
  const inside = await service.getSummary({ solana: SOL, evm: null })
  assert.equal(calls.length, 1)
  assert.equal(inside.fetchedAt, first.fetchedAt)
  // After it the venue runs again: the retry sees a fresh answer (#1011).
  clock.ms = 3_001
  const rebuilt = await service.getSummary({ solana: SOL, evm: null })
  assert.equal(calls.length, 2)
  assert.notEqual(rebuilt.fetchedAt, inside.fetchedAt)
})

test('a healthy summary is still served at 14,999 ms and rebuilt after 15 seconds', async () => {
  const clock = { ms: 0 }
  const calls: string[] = []
  // A healthy registry (stub seeds count as unavailable #1011), so the
  // healthy TTL did not shrink with the unavailable one.
  const venues: WalletVenue[] = [
    ...notConnectedVenues,
    { id: 'spot', fetch: async (ctx) => { calls.push(ctx.solana ?? ''); return ok } },
  ]
  const service = createWalletSummaryService({ venues, now: () => new Date(clock.ms) })

  const first = await service.getSummary({ solana: SOL, evm: null })
  assert.equal(calls.length, 1)
  clock.ms = 14_999
  const inside = await service.getSummary({ solana: SOL, evm: null })
  assert.equal(calls.length, 1)
  assert.equal(inside.fetchedAt, first.fetchedAt)
  clock.ms = 15_001
  const rebuilt = await service.getSummary({ solana: SOL, evm: null })
  assert.equal(calls.length, 2)
  assert.notEqual(rebuilt.fetchedAt, inside.fetchedAt)
})

test('the 501st key evicts the oldest cache entry', async () => {
  const hits = new Map<string, number>()
  // Healthy entries (stub seeds count as unavailable #1011): the 500 entry
  // cap with oldest-first eviction is about the cache size, not the TTL.
  const venues: WalletVenue[] = [
    ...notConnectedVenues,
    {
      id: 'spot',
      fetch: async (ctx) => {
        const key = ctx.solana ?? ''
        hits.set(key, (hits.get(key) ?? 0) + 1)
        return ok
      },
    },
  ]
  const service = createWalletSummaryService({ venues, now: () => new Date(0) })
  const key = (index: number) => `address-${index}`

  for (let index = 1; index <= 500; index++) await service.getSummary({ solana: key(index), evm: null })
  // The 501st key pushes the cache past its cap and drops the oldest entry.
  await service.getSummary({ solana: key(501), evm: null })
  // The next-oldest entry survived the eviction of key(1).
  await service.getSummary({ solana: key(2), evm: null })
  assert.equal(hits.get(key(2)), 1)
  // The evicted oldest is recomputed on its next request (and re-inserted
  // as the newest, which evicts key(2) — not asserted here).
  await service.getSummary({ solana: key(1), evm: null })
  assert.equal(hits.get(key(1)), 2)
})

test('a slow app becomes unavailable and the others return', async () => {
  const consoleErrors: string[] = []
  const originalConsoleError = console.error
  console.error = (...parts: unknown[]) => { consoleErrors.push(parts.map(String).join(' ')) }
  try {
    const venues: WalletVenue[] = [
      { id: 'phoenix', fetch: () => new Promise<never>(() => {}) }, // slower than any real deadline
      { id: 'spot', fetch: async () => ({ status: 'unavailable', valueUsd: null, summary: null, error: 'spot answered' }) },
    ]
    const service = createWalletSummaryService({ venues, now: () => new Date(0), timeoutMs: 20 })
    const response = await app(service).request(`/wallet/summary?solana=${SOL}&evm=${EVM}`)
    assert.equal(response.status, 200)
    const body = await response.json() as WalletSummary
    // The timed-out app is the only `unavailable` slot; the others returned.
    assert.deepEqual(body.apps.phoenix, appTimedOut)
    assert.equal(body.apps.spot.error, 'spot answered')
    // Apps absent from the injected registry list stay the seeded stub.
    assert.deepEqual(body.apps.pacifica, unavailable)
    // Rule: log detail carries the [api] prefix, wire stays short.
    assert.equal(consoleErrors.length, 1)
    assert.match(consoleErrors[0], /\[api\] wallet-summary phoenix failed:.*timed out/)
  } finally {
    console.error = originalConsoleError
  }
})

test('V2 timeout is isolated for 3s, a late failure cannot overwrite the healthy retry', async () => {
  let now = 0, calls = 0
  let reject!: (error: Error) => void
  const phoenix = createPhoenixVenue(createPhoenixUpstream(createPhoenixConfig()), async (_, authority) => {
    if (++calls === 1) return new Promise<never>((_, fail) => { reject = fail })
    return { status: 'unregistered', version: 1, traderPda: SOL, authority, traderPdaIndex: 0, head: 100 }
  })
  const service = createWalletSummaryService({
    venues: [...notConnectedVenues.filter((v) => v.id !== 'phoenix'), phoenix, { id: 'spot', fetch: async () => ok }],
    timeoutMs: 20, now: () => new Date(now),
  })
  const read = async () => {
    const response = await app(service).request('/wallet/summary?solana=' + SOL)
    assert.equal(response.status, 200)
    const data = await response.json() as WalletSummary
    assert.equal(data.apps.spot.valueUsd, 42)
    return data.apps.phoenix
  }
  assert.deepEqual(await read(), appTimedOut)
  now = 2999
  assert.deepEqual(await read(), appTimedOut)
  now = 3000
  assert.equal((await read()).valueUsd, 0)
  reject(Error('private failure'))
  await new Promise((resolve) => setImmediate(resolve))
  now = 17999
  assert.equal((await read()).valueUsd, 0)
  assert.equal(calls, 2)
})
