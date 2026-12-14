import test from 'node:test'
import assert from 'node:assert/strict'
import type { CoingeckoClient } from './client.js'
import { HOUR } from './market-reads.js'
import { createMarketReadRoutes } from './market-routes.js'
import { COINGECKO_OHLCV_POLICY } from './policies.js'

const midnight = Date.UTC(2026, 11, 12)
const time = (hours: number) => midnight + hours * HOUR
const row = (hours: number) => [time(hours), 10, 15, 8, 12]
const url = '/market/story-candles?instrumentId=coin:bitcoin&interval='
function fixture(data: unknown, now = time(0.5), stale = false) {
  const requests: unknown[] = []
  const client: CoingeckoClient = {
    async get<T>(path: string, query: object, policy: object) {
      requests.push({ path, query, policy })
      if (data === 'timeout' || data === 'plan_required') return { ok: false, reason: data, errorMessage: 'secret' }
      return { ok: true, data: data as T, stale, fetchedAt: now }
    },
  }
  const app = createMarketReadRoutes({ client, now: () => now, supabaseUrl: 'https://example.test', serviceRoleKey: 'fake' })
  return { requests, request: (path: string) => app.request(path) }
}

test('hourly USD OHLC uses exact global ID and closed bars oldest first, with open timestamps', async () => {
  const { request, requests } = fixture(Array.from({ length: 51 }, (_, i) => row(1 - i)))
  const response = await request(url + '1h&count=49')
  assert.deepEqual(requests, [{
    path: '/coins/bitcoin/ohlc/range',
    query: { vs_currency: 'usd', interval: 'hourly', from: time(-49) / 1000, to: midnight / 1000 },
    policy: COINGECKO_OHLCV_POLICY,
  }])
  assert.deepEqual(await response.json(), {
    symbol: 'coin:bitcoin', interval: '1h', attribution: 'Data by Coingecko API',
    candles: Array.from({ length: 49 }, (_, i) => ({
      timeMs: time(i - 49), open: 10, high: 15, low: 8, close: 12, volume: null,
    })),
  })
})

test('4h groups exactly four UTC hours and rejects interior gaps even with extra history', async () => {
  const rows = [-8, -7, -6, -5, -4, -3, -2, -1, 0, 1].map(row)
  rows[6] = [time(-2), 11, 30, 7, 23]
  rows[8] = [time(0), 12, 16, 9, 14]
  const path = url + '4h&count=2'
  const body = await (await fixture(rows, time(1.5)).request(path)).json()
  assert.deepEqual(body.candles, [
    { timeMs: time(-8), open: 10, high: 15, low: 8, close: 12, volume: null },
    { timeMs: time(-4), open: 10, high: 30, low: 7, close: 14, volume: null },
  ])
  rows.splice(6, 1)
  assert.equal((await fixture(rows, midnight).request(path)).status, 404)
})

test('daily defaults to 48 candles and retains the actual last close during publication lag', async () => {
  const rows = Array.from({ length: 48 }, (_, i) => row(-24 * (i + 1)))
  const { request, requests } = fixture(rows)
  const body = await (await request(url + '1d')).json()
  assert.equal(body.candles.length, 48)
  assert.equal(body.candles.at(-1).timeMs, time(-48))
  assert.deepEqual(requests, [{
    path: '/coins/bitcoin/ohlc/range',
    query: { vs_currency: 'usd', interval: 'daily', from: time(-49 * 24) / 1000, to: midnight / 1000 },
    policy: COINGECKO_OHLCV_POLICY,
  }])
  assert.equal((await fixture(rows, time(1)).request(url + '1d')).status, 404)
})

test('only one missing latest bar is tolerated during the short grace window', async () => {
  const path = url + '1h&count=2'
  const rows = [row(-2), row(-1)]
  const body = await (await fixture(rows, time(0.1)).request(path)).json()
  assert.equal(body.candles.at(-1).timeMs, time(-2))
  assert.equal((await fixture(rows).request(path)).status, 404)
  assert.equal((await fixture([row(-3), row(-2)], midnight).request(path)).status, 404)
})

test('invalid selectors never reach the provider', async () => {
  const { request, requests } = fixture([])
  for (const path of [url + '1m', url + '1h&count=1', url + '1h&count=51', url + '1h&count=2.5',
    url + '1h&interval=1d', url + '1h&currency=USD', ...['BTC', 'coin:Bitcoin', 'coin:../a', 'coin:a:b',
      'solana:token:So11111111111111111111111111111111111111112'].map(id => url.replace('coin:bitcoin', id) + '1h')]) {
    assert.equal((await request(path)).status, 400, path)
  }
  assert.deepEqual(requests, [])
})

test('invalid prices, timestamps, duplicates and upstream errors fail closed', async () => {
  const path = url + '1h&count=2'
  for (const data of [null, [], [row(0), row(0), row(-1)], [row(-1), row(-0.5)],
    [row(-1), [midnight, 10, 9, 8, 9]], [row(-1), [midnight, 10, 11, 0, 10]],
    [row(-1), [midnight, 10, 11, 8, NaN]], 'plan_required']) {
    assert.equal((await fixture(data).request(path)).status, 404)
  }
  for (const f of [fixture('timeout'), fixture([row(-1), row(0)], midnight, true)]) {
    const response = await f.request(path)
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { error: 'market_retry' })
  }
})
