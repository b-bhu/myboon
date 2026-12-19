import assert from 'node:assert/strict'
import test from 'node:test'
import type { Hono } from 'hono'
import type { FacilitatorClient } from '@x402/core/server'
import type { ApiConfig } from '../bootstrap/config.js'

test('routes catalog writes to their dedicated credential before broad internal read auth', async () => {
  // createApp composes the CLOB router, whose production session cleanup owns a
  // long-lived interval. Suppress only that import-time test handle.
  const originalSetInterval = globalThis.setInterval
  globalThis.setInterval = (() => 0) as unknown as typeof globalThis.setInterval
  const { createApp } = await import('../bootstrap/create-app.js')
  globalThis.setInterval = originalSetInterval

  const readToken = 'r'.repeat(48)
  const catalogWriteToken = 'w'.repeat(48)
  const config: ApiConfig = {
    supabaseUrl: 'https://project.supabase.co',
    supabaseServiceRoleKey: 'service-role-key',
    internalDashboardToken: readToken,
    internalPolymarketCatalogWriteToken: catalogWriteToken,
    port: 3000,
    host: '127.0.0.1',
    hyperliquidPricesTtlMs: 30_000,
    polymarketClobHost: 'https://clob.polymarket.com',
    polymarketRelayerUrl: 'https://relayer-v2.polymarket.com',
    polymarketBridgeUrl: 'https://bridge.polymarket.com',
    polymarketBuilderCode: '0xda0aa9e10ba50d0077e25e94cf9e4d9ef749821528acf6fc758df962d67b63ed',
    tokenIdentityEnabled: false,
    tokenRegistryEnabled: false,
    tokenRegistryLruMax: 100,
    tokenRegistryFoundTtlMs: 60_000,
    tokenRegistryMissTtlMs: 60_000,
    tokenRegistryStaleAfterMs: 60_000,
    tokenUpstreamMaxConcurrency: 1,
    tokenUpstreamRpm: 60,
    tokenUpstreamCooldownMs: 1_000,
    tokenUpstreamMaxPerRequest: 10,
    tokenUpstreamRequestBudgetMs: 1_000,
    tokenUpstreamQueueMax: 10,
    coingeckoApiBase: 'https://pro-api.coingecko.com/api/v3',
    coingeckoRpm: 60,
  }
  const app = createApp(config)

  const response = await app.request('/internal/polymarket/collections/featured/draft', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${catalogWriteToken}`,
      'Content-Type': 'application/json',
    },
    // Deliberately invalid after authentication: reaching catalog validation
    // proves the broad entity read-token middleware did not intercept the POST.
    body: JSON.stringify({ expectedRevision: null }),
  })

  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), {
    error: 'items must be an array.',
    code: 'catalog_validation_error',
  })
})

test('createApp mounts /internal/atlas behind caller keys (#958, #959 writes)', async () => {
  const originalSetInterval = globalThis.setInterval
  globalThis.setInterval = (() => 0) as unknown as typeof globalThis.setInterval
  const { createApp } = await import('../bootstrap/create-app.js')
  globalThis.setInterval = originalSetInterval

  const readToken = 'r'.repeat(48)
  const app = createApp({
    supabaseUrl: 'https://project.supabase.co',
    supabaseServiceRoleKey: 'service-role-key',
    internalDashboardToken: readToken,
    port: 3000,
    host: '127.0.0.1',
    hyperliquidPricesTtlMs: 30_000,
    polymarketClobHost: 'https://clob.polymarket.com',
    polymarketRelayerUrl: 'https://relayer-v2.polymarket.com',
    polymarketBridgeUrl: 'https://bridge.polymarket.com',
    polymarketBuilderCode: '0xda0aa9e10ba50d0077e25e94cf9e4d9ef749821528acf6fc758df962d67b63ed',
    tokenIdentityEnabled: false,
    tokenRegistryEnabled: false,
    tokenRegistryLruMax: 100,
    tokenRegistryFoundTtlMs: 60_000,
    tokenRegistryMissTtlMs: 60_000,
    tokenRegistryStaleAfterMs: 60_000,
    tokenUpstreamMaxConcurrency: 1,
    tokenUpstreamRpm: 60,
    tokenUpstreamCooldownMs: 1_000,
    tokenUpstreamMaxPerRequest: 10,
    tokenUpstreamRequestBudgetMs: 1_000,
    tokenUpstreamQueueMax: 10,
    coingeckoApiBase: 'https://pro-api.coingecko.com/api/v3',
    coingeckoRpm: 60,
  } satisfies ApiConfig)

  const anonymous = await app.request('/internal/atlas/signals')
  assert.equal(anonymous.status, 401)
  assert.deepEqual(await anonymous.json(), { error: 'Unauthorized' })
  const index = await app.request('/internal/atlas', { headers: { Authorization: `Bearer ${readToken}` } })
  assert.equal(index.status, 200)
  assert.equal(((await index.json()) as { resources: unknown[] }).resources.length, 7)
  // #959: writes are mounted on the same app; the shared read key is refused before any upstream call.
  const write = await app.request('/internal/atlas/actions/edit-entity', {
    method: 'POST',
    headers: { Authorization: `Bearer ${readToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug: 'aave', patch: { name: 'Aave' } }),
  })
  assert.equal(write.status, 403)
})

// --- x402 paid API wiring (#988) -------------------------------------------------

const X402_NETWORK = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'
const X402_PAY_TO = 'EJsTg56WsE9rtx1chzduaZvhRdKLZz7u92UztXjUg1hf'
// Nothing in these tests may reach the network: the facilitator only answers getSupported.
const offlineFacilitator: FacilitatorClient = {
  verify: async () => { throw new Error('no network in this test') },
  settle: async () => { throw new Error('no network in this test') },
  getSupported: async () => ({
    kinds: [{ x402Version: 2, scheme: 'exact', network: X402_NETWORK, extra: { feePayer: 'CKPKJWNdJEqa81x7CkZ14BVPiY6y16Sxs7owznqtWYp5' } }],
    extensions: [],
    signers: {},
  }),
}
const x402Offline = {
  options: {
    x402: {
      facilitator: offlineFacilitator,
      fetchImpl: (async () => { throw new Error('no network in this test') }) as typeof fetch,
    },
  },
}

async function loadCreateApp() {
  // Same import-time guard as the tests above: createApp composes the CLOB router.
  const originalSetInterval = globalThis.setInterval
  globalThis.setInterval = (() => 0) as unknown as typeof globalThis.setInterval
  const { createApp } = await import('../bootstrap/create-app.js')
  globalThis.setInterval = originalSetInterval
  return createApp
}

test('paused Meteora feeds are unregistered while wallet positions remain available', async () => {
  const createApp = await loadCreateApp()
  const { loadApiConfig } = await import('../bootstrap/config.js')
  const app = createApp(loadApiConfig({
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
    JUP_API_KEY: 'test',
    COINGECKO_API_KEY: 'test',
  }))
  const pool = '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6'
  for (const feed of ['trades', 'liquidity-activity']) {
    // Invalid limit keeps a mistakenly restored handler offline (400 instead of 404).
    assert.equal((await app.request(`/meteora/pools/${pool}/${feed}?limit=0`)).status, 404)
  }
  const wallet = await app.request('/wallet/meteora/positions')
  assert.equal(wallet.status, 200)
  assert.equal((await wallet.json()).status, 'not_connected')
})

function x402AppConfig(x402: Partial<ApiConfig>): ApiConfig {
  return {
    supabaseUrl: 'https://project.supabase.co',
    supabaseServiceRoleKey: 'service-role-key',
    port: 3000,
    host: '127.0.0.1',
    hyperliquidPricesTtlMs: 30_000,
    polymarketClobHost: 'https://clob.polymarket.com',
    polymarketRelayerUrl: 'https://relayer-v2.polymarket.com',
    polymarketBridgeUrl: 'https://bridge.polymarket.com',
    polymarketBuilderCode: '0xda0aa9e10ba50d0077e25e94cf9e4d9ef749821528acf6fc758df962d67b63ed',
    tokenIdentityEnabled: false,
    tokenRegistryEnabled: false,
    tokenRegistryLruMax: 100,
    tokenRegistryFoundTtlMs: 60_000,
    tokenRegistryMissTtlMs: 60_000,
    tokenRegistryStaleAfterMs: 60_000,
    tokenUpstreamMaxConcurrency: 1,
    tokenUpstreamRpm: 60,
    tokenUpstreamCooldownMs: 1_000,
    tokenUpstreamMaxPerRequest: 10,
    tokenUpstreamRequestBudgetMs: 1_000,
    tokenUpstreamQueueMax: 10,
    coingeckoApiBase: 'https://pro-api.coingecko.com/api/v3',
    coingeckoRpm: 60,
    ...x402,
  }
}

/** Lines written to one console method while `run` executes. */
async function consoleLines(method: 'log' | 'warn', run: () => Promise<void> | void): Promise<string[]> {
  const lines: string[] = []
  const saved = console[method]
  console[method] = (...args: unknown[]) => { lines.push(args.map(String).join(' ')) }
  try {
    await run()
  } finally {
    console[method] = saved
  }
  return lines
}

test('x402 off: /x402/v1 is 404, the app boots, and /x402 requests write no request log line (#988)', async () => {
  const createApp = await loadCreateApp()
  // Hono's logger captures console.log when createApp builds it, so the spy goes in first.
  const lines = await consoleLines('log', async () => {
    const app = createApp(x402AppConfig({}))
    assert.equal((await app.request('/x402/v1')).status, 404)
    assert.equal((await app.request('/x402/v1/entities')).status, 404)
    assert.equal((await app.request('/health')).status, 200)
  })
  assert.ok(lines.some((line) => line.includes('/health')), 'the request logger still logs other paths')
  assert.ok(!lines.some((line) => line.includes('/x402/')), 'no /x402 line in the request log')
})

test('x402 on with a bad pay-to: one warning, /x402/v1 is 404, and the API keeps running (#988)', async () => {
  const createApp = await loadCreateApp()
  let app: Hono | undefined
  const warnings = await consoleLines('warn', () => {
    app = createApp(x402AppConfig({ x402Enabled: true, x402PayTo: 'not-a-solana-address' }))
  })
  const x402Warnings = warnings.filter((line) => line.includes('X402'))
  assert.equal(x402Warnings.length, 1)
  assert.match(x402Warnings[0], /X402_PAY_TO/)
  assert.equal((await app!.request('/x402/v1/entities')).status, 404)
  assert.equal((await app!.request('/health')).status, 200)
})

test('x402 on with a valid pay-to: the index is free, the paid route is 402, and the request log skips /x402 (#988)', async () => {
  const createApp = await loadCreateApp()
  // The index is free and the paid call is unpaid, so nothing below needs the network.
  // Hono's logger captures console.log when createApp builds it, so the spy goes in first.
  const lines = await consoleLines('log', async () => {
    const app = createApp(x402AppConfig({ x402Enabled: true, x402PayTo: X402_PAY_TO, x402Network: X402_NETWORK }), x402Offline.options)
    const index = await app.request('/x402/v1')
    assert.equal(index.status, 200)
    assert.equal(((await index.json()) as { resources: unknown[] }).resources.length, 4)
    const paid = await app.request('/x402/v1/entities')
    assert.equal(paid.status, 402)
    assert.equal(paid.headers.get('cache-control'), 'no-store')
    assert.ok(paid.headers.get('payment-required'))
    assert.equal((await app.request('/health')).status, 200)
  })
  assert.ok(lines.some((line) => line.includes('/health')))
  assert.ok(!lines.some((line) => line.includes('/x402/')))
})

test('x402 on: /internal/atlas/entities with a valid key still returns internal columns (#988 must preserve)', async () => {
  const createApp = await loadCreateApp()
  const readToken = 'r'.repeat(48)
  const realFetch = globalThis.fetch
  const selects: Array<string | null> = []
  // createInternalAtlasRoutes captures globalThis.fetch when createApp builds it, so the stub goes in first.
  globalThis.fetch = (async (input: string | URL | Request) => {
    selects.push(new URL(String(input)).searchParams.get('select'))
    return Response.json([{ id: 'e1', slug: 'aave', status: 'active', entity_reviewed_at: null, updated_at: '2026-12-01T00:00:00.000Z' }])
  }) as typeof fetch
  try {
    const app = createApp(
      x402AppConfig({ x402Enabled: true, x402PayTo: X402_PAY_TO, x402Network: X402_NETWORK, internalDashboardToken: readToken }),
      x402Offline.options,
    )
    const res = await app.request('/internal/atlas/entities', { headers: { Authorization: `Bearer ${readToken}` } })
    assert.equal(res.status, 200)
    assert.ok(selects[selects.length - 1]?.includes('status'))
    assert.ok(selects[selects.length - 1]?.includes('entity_reviewed_at'))
    const body = await res.json() as { entities: Array<Record<string, unknown>> }
    assert.equal(body.entities[0].status, 'active')
    assert.ok(Object.hasOwn(body.entities[0], 'entity_reviewed_at'))
  } finally {
    globalThis.fetch = realFetch
  }
})

test('Feed, market, Activity and notification boundaries reject an unavailable subject without external reads', async () => {
  const createApp = await loadCreateApp()
  const original = globalThis.fetch
  const queried: string[] = []
  globalThis.fetch = async input => {
    const url = new URL(String(input))
    queried.push(url.pathname)
    if (url.hostname !== 'project.supabase.co' || !url.pathname.endsWith('/latest_update_timeline')) {
      throw new Error('Only the public timeline should be consulted')
    }
    return Response.json([])
  }
  try {
    const app = createApp(x402AppConfig({}))
    const id = '926c080d-627a-4574-9bc2-df9473a7a4fa'
    const result = await app.request('/latest-updates/timeline?ids=' + id)
    assert.equal(result.status, 200)
    assert.deepEqual(await result.json(), { updates: [], nextCursor: null })
    const routes = [
      '/market/history?updateId=' + id + '&assetKey=solana&view=at',
      '/latest-updates/' + id + '/activity?assetId=solana&view=at',
      '/feed/destinations?subjectType=update&subjectId=' + id + '&assetId=solana',
    ]
    for (const path of routes) {
      const response = await app.request(path)
      assert.equal(response.status, 404, path)
      assert.ok((await response.json() as { error: string }).error)
    }
    assert.equal(queried.length, 4)
    assert.equal((await app.request('/notifications/preferences', { method: 'PUT' })).status, 401)
  } finally { globalThis.fetch = original }
})
