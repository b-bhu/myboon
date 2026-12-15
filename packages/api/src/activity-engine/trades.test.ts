import test from 'node:test'
import assert from 'node:assert/strict'
import { SOL_MINT, SOL_POOL } from '@myboon/shared/latest-updates'
import type { CoingeckoClient } from '../coingecko/client.js'
import { USDC_MINT } from '../coingecko/market-reads.js'
import { collectTrades } from './trades.js'
import { activityRoutes } from './routes.js'

function pool(buy: number, sell: number, address: string = SOL_POOL, base: string = SOL_MINT, quote = USDC_MINT) {
  return {
    id: 'solana_' + address,
    attributes: { address, buy_volume_usd: { h1: String(buy) }, sell_volume_usd: { h1: String(sell) } },
    relationships: {
      base_token: { data: { id: 'solana_' + base } },
      quote_token: { data: { id: 'solana_' + quote } },
    },
  }
}

function fixture() {
  const state = {
    at: Date.now(), stale: false, data: [pool(95_000, 155_000)], trending: [] as ReturnType<typeof pool>[],
    paths: [] as string[],
  }
  const client: CoingeckoClient = {
    async get<T>(path: string, query: Record<string, unknown>) {
      state.paths.push(path)
      const multi = path.includes('/pools/multi/')
      if (multi) assert.equal(query.include_volume_breakdown, true)
      if (!multi && !path.endsWith('/trending_pools')) return { ok: false, reason: 'not_found' }
      return { ok: true, fetchedAt: state.at, stale: state.stale,
        data: { data: multi ? state.data : state.trending } as T }
    },
  }
  return { client, state }
}

test('one trending read and one batch, verified mints only, stable evidence', async () => {
  const { client, state } = fixture()
  const mint = 'B'.repeat(43), address = 'C'.repeat(43)
  state.trending = [pool(0, 0, address, mint), pool(0, 0, SOL_POOL, mint), pool(0, 0, 'invalid')]
  state.data.push(pool(200_000, 50_000, address, mint), pool(200_000, 50_000, address),
    pool(200_000, 50_000, SOL_POOL, mint), pool(200_000, 50_000, 'D'.repeat(43), mint),
    pool(200_000, 50_000, address, mint, SOL_MINT))
  const events = await collectTrades(client, state.at)
  assert.equal(state.paths.length, 2)
  assert(state.paths[1].endsWith(SOL_POOL + ',' + address))
  assert.deepEqual(events.map(e => e.mint), [SOL_MINT, mint])
  assert.equal(events[0].metric.value, 155_000)
  assert.equal(events[0].pressure?.previousSellPct, undefined)
  assert.deepEqual(await collectTrades(client, state.at), events)
})

test('a trending failure keeps the canonical pool with partial coverage', async () => {
  const { client, state } = fixture()
  const get = client.get
  client.get = (path, query, policy) => path.endsWith('/trending_pools')
    ? Promise.reject(new Error('offline')) : get(path, query, policy)
  const events = await collectTrades(client, state.at)
  assert.equal(events.partial, true)
  assert.equal(events[0].pool, SOL_POOL)
})

test('skip ordinary flow, low volume, malformed and stale data', async () => {
  const { client, state } = fixture()
  state.data = [pool(500_000, 500_000), pool(249_999, 0), pool(-1, 500_000), pool(NaN, 500_000)]
  assert.deepEqual(await collectTrades(client, state.at), [])
  state.stale = true
  await assert.rejects(collectTrades(client, state.at))
  state.stale = false
  await assert.rejects(collectTrades(client, state.at + 90_000))
})

test('compare only matching, non-overlapping windows for pressure shifts and spikes', async () => {
  for (const [buys, sells, label] of [[55_000, 45_000, 'Buy volume'], [75_000, 75_000, 'Turnover']] as const) {
    const { client, state } = fixture()
    state.data = [pool(15_000, 35_000)]
    assert.deepEqual(await collectTrades(client, state.at), [])
    state.at += 300_000
    state.data = [pool(buys, sells)]
    assert.deepEqual(await collectTrades(client, state.at), [])
    state.at += 3_300_000
    const [item] = await collectTrades(client, state.at)
    assert.equal(item.pressure?.previousSellPct, 70)
    assert.equal(item.metric.label, label)
    state.at += 70 * 60_000
    assert.deepEqual(await collectTrades(client, state.at), [])
  }
})

test('Hono returns the same stored detail across route mounts without another refresh', async () => {
  const { client, state } = fixture()
  const app = activityRoutes(client)
  const url = '/market/activity/timeline'
  assert.equal((await app.request(url + '?kind=unknown')).status, 400)
  assert.equal((await app.request(url + '?cursor=bad')).status, 400)
  assert.equal(state.paths.length, 0)
  const response = await app.request(url + '?kind=trades')
  assert.equal(response.status, 200)
  const { items } = await response.json()
  const count = state.paths.length
  const detail = '/market/activity/events/'
  const second = activityRoutes(client)
  assert.deepEqual(await (await second.request(detail + items[0].id)).json(), items[0])
  assert.equal((await second.request(detail + 'missing')).status, 404)
  await second.request(url)
  assert.equal(state.paths.length, count)
})
