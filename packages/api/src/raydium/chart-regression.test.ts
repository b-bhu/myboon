import assert from 'node:assert/strict'
import test from 'node:test'
import { getAddressDecoder } from '@solana/kit'
import { createEarnRoutes } from '../earn/routes.js'
import { createCoingeckoClient } from '../coingecko/client.js'
import type { DepthSnapshot } from './depth.js'

const id = 'oHUAYU6sz3wbAJD29U7rYpiZsdgFauVig45btw9tKzV'
const mintA = { address: 'So11111111111111111111111111111111111111112', decimals: 9 }
const mintB = { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 }
const row = {
  id, type: 'Concentrated', programId: 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK', mintA, mintB,
  config: { id: 'HfERMT5DRA6C1TAqecrJQFpmkf3wsWTMncqnj3RDg5aw', tradeFeeRate: 500, tickSpacing: 10 },
  feeRate: 0.0005, price: null, tvl: null, day: null,
}
const epoch = Date.UTC(2026, 1, 2)
const last = epoch / 1000 - 3600
const bar = [last, 3, 8388608, 1e-8, 7, 1e-12]
const payload = (rows: unknown[] = [bar], reverse = false) => ({
  data: { id: 'request', type: 'ohlcv_request_response', attributes: { ohlcv_list: rows } },
  meta: reverse ? { base: mintB, quote: mintA } : { base: mintA, quote: mintB },
})
const success = (rows?: unknown[], reverse = false) => ({
  ok: true, stale: false, fetchedAt: epoch, data: payload(rows, reverse),
})
const snapshot = (): DepthSnapshot => ({
  currentTick: 0, liquidityRaw: '0', asOf: epoch,
  arrays: [-1200, -600, 0, 600, 1200].map(startTick => ({ startTick, ticks: [] })),
})
function rig() {
  const s = {
    now: epoch, ids: 0, prices: 0, reads: 0,
    lookup: (id: string) => Response.json({ success: true, data: [{ ...row, id }] }),
    source: async (): Promise<any> => success(),
    depth: async () => snapshot(),
  }
  const api = createEarnRoutes(async input => {
    s.ids++
    return s.lookup(new URL(String(input)).searchParams.get('ids')!)
  }, () => s.now, { chart: {
    coingecko: { get: async () => { s.prices++; return s.source() } },
    readDepth: async () => { s.reads++; return s.depth() },
  } })
  async function get(series = 'price', status = 200, pool = id) {
    const response = await api.request('/raydium/pools/' + pool + '/chart?series=' + series + '&window=24h')
    const body = await response.json()
    assert.equal(response.status, status)
    if (status !== 200) assert.deepEqual(body, { error: status === 404 ? 'not_found' : 'unavailable' })
    return body
  }
  return { api, s, get }
}

test('unsupported family and stale exact lookup stop a chart hit, cooldown preserves retry', async () => {
  const { s, get } = rig()
  const lookup = s.lookup
  s.lookup = () => Response.json({ success: true, data: [{ id, type: 'Standard' }] })
  await get('price', 404)
  s.lookup = lookup
  const chart = await get() // nullable metrics are supported
  s.now += 30000
  s.lookup = () => new Response('private', { status: 429, headers: { 'retry-after': '5' } })
  await get('price', 503)
  s.lookup = lookup
  s.now += 4999
  await get('price', 503)
  assert.deepEqual([s.ids, s.prices], [3, 1])
  s.now++
  assert.deepEqual(await get(), chart)
  assert.deepEqual([s.ids, s.prices], [4, 1])
})

test('a newer exact miss revokes even a pending chart and recovery to the original identity starts fresh', async () => {
  const { s, api, get } = rig()
  let started!: () => void, release!: () => void
  const entered = new Promise<void>(resolve => { started = resolve })
  const pending = new Promise<void>(resolve => { release = resolve })
  const lookup = s.lookup
  s.source = async () => { started(); await pending; return success() }
  const obsolete = get('price', 503)
  await entered
  s.lookup = () => Response.json({ success: true, data: [null] })
  assert.deepEqual((await (await api.request('/raydium/pools?q=' + id)).json()).items, [])
  s.lookup = lookup
  s.source = async () => success([[last, 6, 6, 6, 6]])
  const fresh = await get()
  release()
  await obsolete
  assert.equal(fresh.points[23].close, '6')
  assert.deepEqual(await get(), fresh)
  assert.equal(s.prices, 2)
})

test('changes to pool identity invalidate chart and detail, unrelated metrics preserve both', async () => {
  const { s, get, api } = rig()
  const first = await get()
  s.lookup = () => Response.json({ success: true, data: [{ ...row, tvl: 15 }] })
  await api.request('/raydium/pools?q=' + id)
  assert.deepEqual(await get(), first)
  assert.equal(s.prices, 1)
  s.lookup = () => Response.json({ success: true, data: [{ ...row, config: { ...row.config, tickSpacing: 20 } }] })
  await api.request('/raydium/pools?q=' + id + '&minTvl=0')
  await get()
  assert.deepEqual([s.ids, s.prices], [4, 2])
})

test('chart LRU holds 128 measured results and updates recency on a hit', async () => {
  const { s, get } = rig()
  const poolId = (i: number) => getAddressDecoder().decode(new Uint8Array(32).fill(i))
  for (let i = 1; i <= 128; i++) await get('price', 200, poolId(i))
  await get('price', 200, poolId(1))
  await get('price', 200, poolId(129))
  await get('price', 200, poolId(1))
  assert.equal(s.prices, 129)
  await get('price', 200, poolId(2))
  assert.equal(s.prices, 130)
})

test('missing credentials and plan limits are isolated, unsupported responses have no chart TTL', async () => {
  const api = createEarnRoutes(async () => Response.json({ success: true, data: [row] }), () => epoch, {
    chart: { coingecko: createCoingeckoClient({ apiBase: 'https://invalid.test', rpm: 1 }) },
  })
  for (const series of ['price', 'liquidity', 'fees']) {
    const response = await api.request('/raydium/pools/' + id + '/chart?window=24h&series=' + series)
    assert.equal(response.status, series === 'fees' ? 200 : 503)
  }
  const { s, get } = rig()
  s.source = async () => ({ ok: false, reason: 'plan_required', errorMessage: 'private' })
  const chart = await get()
  assert.equal(chart.coverage, 'unavailable')
  assert.ok(chart.points.every((p: { close: string | null }) => p.close === null))
  assert.equal(JSON.stringify(chart).includes('private'), false)
  s.source = async () => success([])
  assert.equal((await get()).coverage, 'unavailable')
  s.source = async () => success()
  assert.equal((await get()).coverage, 'partial')
  assert.equal(s.prices, 3)
})

test('malformed envelopes, times and amounts are failures, absent volume is a gap', async () => {
  const { s, get } = rig()
  const five = bar.slice(0, 5)
  for (const bad of [
    { ...success(), fetchedAt: epoch - 1 }, { ...success(), fetchedAt: epoch + 1 },
    { ...success(), data: { ...payload(), data: { ...payload().data, id: '' } } },
    { ...success(), data: { ...payload(), data: { ...payload().data, type: 'other' } } },
    { ...success(), data: { data: payload().data } }, success([null]), success([[last]]),
    success([[Number.MAX_SAFE_INTEGER + 1, 1, 2, 1, 1]]), success([[last, 3, 2, 1, 2]]),
  ]) {
    s.source = async () => bad
    await get('price', 503)
  }
  for (const bad of [-1, '3', NaN, Infinity, false]) {
    s.source = async () => success([[...five, bad]])
    await get('volume', 503)
  }
  s.source = async () => success([five, [last - 3600, 1, 1, 1, 1, null]])
  assert.equal((await get('volume')).coverage, 'unavailable')
  assert.equal((await get()).points[23].low, '0.00000001')
  s.source = async () => success()
  assert.equal((await get('volume')).points[23].value, '0.000000000001')
})

test('reverse prices use 16 significant decimal digits including an exact half-up tie', async () => {
  const { s, get } = rig()
  s.source = async () => success([bar], true)
  assert.deepEqual((await get()).points[23], {
    time: last * 1000, open: '0.3333333333333333', close: '0.1428571428571429',
    high: '100000000', low: '0.0000001192092895507813',
  })
})

test('depth coalesces and expires from the snapshot time, even before discovery expires', async () => {
  const { s, get } = rig()
  s.now += 5000
  const [a, b] = await Promise.all([get('liquidity'), get('liquidity')])
  assert.deepEqual(a, b)
  s.now = epoch + 29999
  assert.deepEqual(await get('liquidity'), a)
  assert.equal(s.reads, 1)
  s.now++
  s.depth = async () => ({ ...snapshot(), asOf: s.now })
  assert.equal((await get('liquidity')).asOf, s.now)
  assert.deepEqual([s.ids, s.reads], [1, 2])
})

test('reject misaligned, duplicate or out-of-range deltas, overflow and corrupt arrays beyond a hole', async () => {
  const { s, get } = rig()
  for (const d of [
    { tick: 1, liquidityNet: '0' }, { tick: 600, liquidityNet: '0' }, { tick: 20, liquidityNet: '1.1' },
    { tick: 10, liquidityNet: String(1n << 127n) }, { tick: 0, liquidityNet: '1' },
    { tick: 20, liquidityNet: '-1' },
  ]) {
    const value = snapshot()
    value.arrays[2]!.ticks.push(d)
    s.depth = async () => value
    await get('liquidity', 503)
  }
  const value = snapshot()
  s.depth = async () => value
  value.liquidityRaw = String((1n << 128n) - 1n)
  value.arrays[2]!.ticks.push({ tick: 20, liquidityNet: '1' })
  await get('liquidity', 503)
  value.liquidityRaw = '0'
  value.arrays[2]!.ticks.push({ tick: 20, liquidityNet: '1' })
  await get('liquidity', 503)
  value.arrays[2]!.ticks = []
  value.arrays[1] = null
  value.arrays[0]!.startTick++
  await get('liquidity', 503)
})

test('a shared upstream client cannot reissue a revoked pending response through its own cache', async () => {
  let now = epoch, available = true, calls = 0
  let release!: () => void, started!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  const entered = new Promise<void>(resolve => { started = resolve })
  const coingecko = createCoingeckoClient({
    apiBase: 'https://example.invalid', apiKey: 'fixture', rpm: 10, now: () => now,
    fetchImpl: async () => {
      calls++
      started()
      await wait
      return Response.json(payload())
    },
  })
  const api = createEarnRoutes(async () => Response.json({ success: true, data: [available ? row : null] }),
    () => now, { chart: { coingecko } })
  const path = '/raydium/pools/' + id + '/chart?series=price&window=24h'
  const pending = api.request(path)
  await entered
  available = false
  await api.request('/raydium/pools?q=' + id)
  release()
  assert.equal((await pending).status, 503)
  available = true
  assert.equal((await api.request(path)).status, 503)
  assert.equal(calls, 1)
  now += 60000
  assert.equal((await api.request(path)).status, 200)
  assert.equal(calls, 2)
})

test('an exact miss between cold lookup and chart registration revokes the pending detail', async () => {
  const replies: ((value: Response) => void)[] = []
  let prices = 0, release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  const api = createEarnRoutes(() => new Promise<Response>(resolve => { replies.push(resolve) }),
    () => epoch, { chart: { coingecko: { get: async (): Promise<any> => {
      prices++
      await wait
      return success()
    } } } })
  const path = '/raydium/pools/' + id + '/chart?series=price&window=24h'
  const pending = api.request(path)
  const miss = api.request('/raydium/pools?q=' + id)
  assert.equal(replies.length, 2)
  replies[0](Response.json({ success: true, data: [row] }))
  replies[1](Response.json({ success: true, data: [null] }))
  assert.deepEqual((await (await miss).json()).items, [])
  release()
  const obsolete = await pending
  assert.equal(obsolete.status, 503)
  assert.deepEqual(await obsolete.json(), { error: 'unavailable' })
  assert.equal(prices, 0)
  const next = api.request(path)
  replies[2](Response.json({ success: true, data: [null] }))
  assert.equal((await next).status, 404)
})

for (const count of [127, 128]) {
  test('a miss revokes shared history after ' + count + ' unrelated depth results', async () => {
    let now = epoch, available = true, calls = 0
    const coingecko = createCoingeckoClient({
      apiBase: 'https://example.invalid', apiKey: 'fixture', rpm: 1, now: () => now,
      fetchImpl: async () => {
        calls++
        return Response.json(payload([[last, 3, 10, 1, calls === 1 ? 7 : 9, 2]]))
      },
    })
    const api = createEarnRoutes(async input => {
      const address = new URL(String(input)).searchParams.get('ids')
      return Response.json({ success: true, data: [available ? { ...row, id: address } : null] })
    }, () => now, { chart: { coingecko, readDepth: async () => snapshot() } })
    const path = '/raydium/pools/' + id + '/chart?series=price&window=24h'
    assert.equal((await (await api.request(path)).json()).points[23].close, '7')
    for (let n = 1; n <= count; n++) {
      const other = getAddressDecoder().decode(new Uint8Array(32).fill(n))
      const response = await api.request('/raydium/pools/' + other + '/chart?series=liquidity&window=24h')
      assert.equal(response.status, 200)
    }
    now += 1000
    available = false
    assert.deepEqual((await (await api.request('/raydium/pools?q=' + id)).json()).items, [])
    available = true
    now += 1000
    const revoked = await api.request(path)
    assert.equal(revoked.status, 503)
    assert.deepEqual(await revoked.json(), { error: 'unavailable' })
    assert.equal(calls, 1)
    now = epoch + 60000
    assert.equal((await (await api.request(path)).json()).points[23].close, '9')
    assert.equal(calls, 2)
  })
}

test('an equivalent detail refresh preserves an already running chart', async () => {
  const { s, get, api } = rig()
  await get('fees')
  s.now += 29999
  let started!: () => void, release!: () => void
  const entered = new Promise<void>(resolve => { started = resolve })
  const gate = new Promise<void>(resolve => { release = resolve })
  s.source = async () => { started(); await gate; return success() }
  const pending = get()
  await entered
  s.now++
  s.lookup = () => Response.json({ success: true, data: [{ ...row, tvl: 42 }] })
  const detail = await api.request('/raydium/pools/' + id + '?window=24h')
  assert.equal((await detail.json()).items[0].liquidityUsd, 42)
  release()
  assert.equal((await pending).points[23].close, '7')
  assert.deepEqual([s.ids, s.prices], [2, 1])
})

for (const scenario of ['retained', 'evicted', 'evicted then missing', 'evicted then changed']) {
  test('a pending chart follows identity when its detail is ' + scenario, async () => {
    const { s, get, api } = rig()
    let started!: () => void, release!: () => void
    const entered = new Promise<void>(resolve => { started = resolve })
    const gate = new Promise<void>(resolve => { release = resolve })
    s.source = async () => { started(); await gate; return success() }
    const revoked = scenario.includes('then')
    const pending = get('price', revoked ? 503 : 200)
    await entered
    const count = scenario === 'retained' ? 127 : 128
    for (let n = 1; n <= count; n++) {
      const other = getAddressDecoder().decode(new Uint8Array(32).fill(n))
      assert.equal((await api.request('/raydium/pools/' + other + '?window=24h')).status, 200)
    }
    s.now += 1000
    if (revoked) {
      const changed = { ...row, config: { ...row.config, tickSpacing: 20 } }
      const replacement = scenario.endsWith('missing') ? null : changed
      s.lookup = () => Response.json({ success: true, data: [replacement] })
      const search = await api.request('/raydium/pools?q=' + id)
      assert.equal((await search.json()).items.length, replacement ? 1 : 0)
    }
    release()
    const result = await pending
    if (!revoked) {
      assert.equal(result.points[23].close, '7')
      assert.deepEqual(await get(), result)
      assert.equal(s.ids, count + 1 + (count === 128 ? 1 : 0))
    }
    assert.equal(s.prices, 1)
  })
}

test('the request hour is fixed even if detail resolves in the next hour', async () => {
  const { s, get } = rig()
  s.now = epoch - 1
  const lookup = s.lookup
  s.lookup = id => {
    s.now = epoch
    return lookup(id)
  }
  const prior = await get()
  assert.equal(prior.points[23].time, (last - 3600) * 1000)
  assert.equal(prior.coverage, 'unavailable')
  assert.equal((await get()).points[23].time, last * 1000)
})

test('chart success and failure leave legacy and expanded responses and other venues unchanged', async () => {
  const fixture = { ...row, price: 11, tvl: 3, day: { volume: 1234, volumeFee: 42 } }
  const api = createEarnRoutes(async input => {
    const url = new URL(String(input))
    if (url.hostname === 'api.kamino.finance') return Response.json([{
      reserve: id, liquidityTokenMint: mintA.address, supplyApy: '0.1', totalSupply: '100', totalBorrow: '50',
    }])
    if (url.hostname === 'api.orca.so') return Response.json({ data: [] })
    return Response.json({ success: true,
      data: url.searchParams.has('ids') ? [fixture] : { data: [fixture], hasNextPage: false } })
  }, () => epoch)
  const paths = ['/raydium/pools', '/raydium/pools?window=24h', '/raydium/pools/' + id,
    '/raydium/pools/' + id + '?window=24h', '/kamino/reserves', '/orca/pools']
  const responses = () => Promise.all(paths.map(async path => {
    const response = await api.request(path)
    assert.equal(response.status, 200)
    return response.text()
  }))
  const before = await responses()
  const path = '/raydium/pools/' + id + '/chart?window=24h&series='
  assert.equal((await api.request(path + 'fees')).status, 200)
  assert.equal((await api.request(path + 'liquidity')).status, 503)
  assert.deepEqual(await responses(), before)
})
