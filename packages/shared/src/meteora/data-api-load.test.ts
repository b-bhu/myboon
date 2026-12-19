import assert from 'node:assert/strict'
import test from 'node:test'
import { MeteoraDataApiClient } from './data-api.js'
import { retryAfterMs } from './retry-after.js'

test('public reads share an in-flight call and old pages are evicted', async () => {
  let calls = 0
  const client = new MeteoraDataApiClient({ fetch: async () => {
    calls++
    return Response.json({ data: [], total: 0, pages: 1, current_page: 1, page_size: 20 })
  } })
  await Promise.all(Array.from({ length: 2000 }, () => client.listPools()))
  assert.equal(calls, 1)
  for (let page = 2; page <= 129; page++) await client.listPools({ page })
  await client.listPools()
  assert.equal(calls, 130)
})

test('honors provider retry hints without holding callers for long cooldowns', async () => {
  assert.equal(retryAfterMs('2'), 2000)
  assert.ok(retryAfterMs(new Date(Date.now() + 60_000).toUTCString()) > 55_000)
  let calls = 0
  const client = new MeteoraDataApiClient({ fetch: async () => {
    calls++
    return new Response('', { status: 429, headers: { 'Retry-After': '60' } })
  } })
  await assert.rejects(client.getProtocolMetrics(), /rate limit reached/)
  assert.equal(calls, 1)
})

test('cache invalidation detaches older public loads', async () => {
  let release!: (response: Response) => void
  let calls = 0
  const client = new MeteoraDataApiClient({ fetch: async () => ++calls === 1
    ? new Promise<Response>(resolve => { release = resolve })
    : Response.json({ total_pools: 2 }) })
  const before = client.getProtocolMetrics()
  client.clearCache()
  await client.getProtocolMetrics()
  release(Response.json({ total_pools: 1 }))
  await before
  assert.equal((await client.getProtocolMetrics()).data.totalPools, 2)
})
