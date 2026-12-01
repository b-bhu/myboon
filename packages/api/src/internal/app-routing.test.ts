import assert from 'node:assert/strict'
import test from 'node:test'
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
