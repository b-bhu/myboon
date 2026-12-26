import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RaydiumDiscoveryResult } from '@myboon/shared/earn'
import { createEarnRoutes } from '../earn/routes.js'
import { createRaydiumRoutes } from './discovery.js'

const path = '/raydium/pools'
const sol = { symbol: 'SOL', address: 'So11111111111111111111111111111111111111112', decimals: 9 }
const ray = { symbol: 'RAY', address: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', decimals: 6 }
const usdc = { symbol: 'USDC', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 }
const id = (ch: string) => '1'.repeat(31) + ch
const pool = {
  id: id('2'), type: 'Concentrated', programId: 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK',
  mintA: sol, mintB: ray, config: { id: id('Z'), tickSpacing: 7, tradeFeeRate: 123 },
  price: 4, feeRate: 0.000123, tvl: 100_000, day: { volume: 20, volumeFee: 5 },
}

const page = (data: unknown[], hasNextPage = false) => Response.json({ success: true, data: { data, hasNextPage } })
const detail = (row: unknown) => Response.json({ success: true, data: [row] })
async function list(api: ReturnType<typeof createEarnRoutes>, query: string) {
  const response = await api.request(path + query)
  assert.equal(response.status, 200, query)
  return await response.json() as RaydiumDiscoveryResult
}

test('legacy pages accept missing pagination metadata but reject duplicate numeric targets', async () => {
  const row = { ...pool, mintB: usdc }
  for (const duplicate of [row, { ...row, config: { ...pool.config, tickSpacing: 10 } }]) {
    let now = 0
    let rows = [row, duplicate]
    const api = createEarnRoutes(async () => Response.json({ success: true, data: { data: rows } }), () => now)
    assert.equal((await api.request(path)).status, 503)
    rows = [row]
    const fresh = await list(api, '')
    assert.deepEqual(fresh.items.map(p => p.address), [pool.id])
    assert.equal((await api.request(path + '?window=24h')).status, 503)
    rows = [row, duplicate]
    now = 30_000
    assert.deepEqual(await list(api, ''), { ...fresh, stale: true })
  }
})

test('trusted symbol collision requires a choice and the selected mints are ordered by public key bytes', async () => {
  const tokens = [sol, { ...usdc, symbol: 'RAY' }]
  const calls: URL[] = []
  const api = createRaydiumRoutes(async input => {
    calls.push(new URL(String(input)))
    return page([pool])
  }, () => 0, new Map(tokens.map(t => [t.address, t])))
  for (const q of ['ray', 'sol/ray']) {
    const out = await list(api, '?q=' + q)
    assert.deepEqual(out.ambiguousMints, [tokens[1], ray])
    assert.deepEqual(out.items, [])
    assert.equal(out.nextCursor, null)
    assert.equal(out.coverage, 'partial')
  }
  assert.equal(calls.length, 0)
  const out = await list(api, '?mintA=' + ray.address + '&mintB=' + sol.address)
  assert.equal(out.items[0].quote.address, ray.address)
  assert.equal(calls[0].searchParams.get('mint1'), sol.address)
  assert.equal(calls[0].searchParams.get('mint2'), ray.address)
})

test('every sort uses its own units, with address ties and nulls last in both directions', async () => {
  const api = createEarnRoutes(async () => page([
    { ...pool, id: id('a') }, { ...pool, id: id('A') },
    { ...pool, id: id('B'), tvl: 1_000_000, day: { volume: 2, volumeFee: 6 } },
    { ...pool, id: id('C'), tvl: 25_000, day: { volume: 10, volumeFee: 7 } },
    { ...pool, id: id('D'), tvl: -1, day: null, price: 0, farmOngoingCount: 0.5, hasDynamicFee: 1 },
  ]))
  const orders = {
    tvl: ['CAaBD', 'BAaCD'], fees: ['AaBCD', 'CBAaD'],
    feeTvl: ['BAaCD', 'CAaBD'], volume: ['BCAaD', 'AaCBD'],
  }
  for (const [sort, expected] of Object.entries(orders)) {
    for (const [i, direction] of ['asc', 'desc'].entries()) {
      const { items } = await list(api, '?sort=' + sort + '&direction=' + direction)
      assert.deepEqual(items.map(p => p.address), [...expected[i]].map(id))
      assert.equal(items.find(p => p.address === id('a'))?.feeTvl, 0.00005)
      const unknown = items.at(-1)!
      assert.equal(unknown.price, null)
      assert.equal(unknown.hasDynamicFee, null)
      assert.equal(unknown.hasRewards, null)
    }
  }
})

test('LRU eviction invalidates the oldest unused cursor while retaining the recently replayed one', async () => {
  let calls = 0
  const rows = [...'23456789ABCDEFGHJKLMN'].map(ch => ({ ...pool, id: id(ch) }))
  const api = createEarnRoutes(async () => page(++calls <= 2 ? rows : []), () => 0)
  const cursor = async (n: number) => {
    const query = '?minTvl=' + n
    return query + '&cursor=' + (await list(api, query)).nextCursor
  }
  const kept = await cursor(1), evicted = await cursor(2)
  for (let i = 3; i <= 128; i++) await list(api, '?minTvl=' + i)
  assert.equal((await list(api, kept)).items.length, 1)
  await list(api, '?minTvl=129')
  assert.equal((await api.request(path + evicted)).status, 400)
  assert.equal((await list(api, kept)).items.length, 1)
  assert.equal(calls, 129)
})

test('an older pending detail cannot overwrite a newer lookup after a confirmed ID miss', async () => {
  let finish!: (r: Response) => void
  const delayed = new Promise<Response>(resolve => { finish = resolve })
  let calls = 0
  const api = createEarnRoutes(async () => {
    calls++
    if (calls === 1) return delayed
    if (calls === 2) return detail(null)
    return detail({ ...pool, price: 8 })
  })
  const query = '/' + pool.id + '?window=24h'
  const pending = api.request(path + query)
  assert.deepEqual((await list(api, '?q=' + pool.id)).items, [])
  assert.equal((await list(api, query)).items[0].price, 8)
  finish(detail(pool))
  assert.equal((await pending).status, 503)
  assert.equal((await list(api, query)).items[0].price, 8)
  assert.equal(calls, 3)
})

test('a superseded miss cannot evict a newer confirmed read of the same ID', async () => {
  let finish!: (r: Response) => void
  const delayed = new Promise<Response>(resolve => { finish = resolve })
  let calls = 0
  const api = createEarnRoutes(async () => {
    if (++calls === 1) return delayed
    if (calls === 2) return detail(pool)
    return new Response(null, { status: 503 })
  })
  const pending = api.request(path + '?q=' + pool.id)
  const query = '/' + pool.id + '?window=24h'
  const fresh = await list(api, query)
  finish(detail(null))
  assert.equal((await pending).status, 503)
  assert.deepEqual(await list(api, query), fresh)
  assert.equal(calls, 2)
})

test('a stalled fetch is aborted at the deadline and a new request can succeed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let signal: AbortSignal | undefined
  const api = createEarnRoutes(async (_, options) => {
    if (signal) return page([pool])
    signal = options?.signal ?? undefined
    return new Promise<Response>(() => {})
  }, () => 0)
  const pending = api.request(path + '?q=RAY')
  t.mock.timers.tick(7999)
  assert.equal(signal?.aborted, false)
  t.mock.timers.tick(1)
  assert.equal(signal?.aborted, true)
  assert.equal((await pending).status, 503)
  assert.equal((await list(api, '?q=RAY')).items[0].address, pool.id)
})

test('a late body cannot add evidence to the current scan', async () => {
  let now = 0
  let calls = 0
  const api = createEarnRoutes(async () => {
    if (++calls === 1) return page([pool], true)
    const late = page([{ ...pool, id: id('A') }])
    const json = late.json.bind(late)
    late.json = async () => { now = 8000; return json() }
    return late
  }, () => now)
  const result = await list(api, '?window=24h')
  assert.equal(result.coverage, 'partial')
  assert.deepEqual(result.items.map(p => p.address), [pool.id])
})

test('overlapping throttles keep the longest HTTP date and isolate other venues and fresh hits', async () => {
  let now = 0, calls = 0
  const api = createEarnRoutes(async input => {
    const url = new URL(String(input))
    if (url.hostname === 'api.kamino.finance') {
      return Response.json([usdc, ray].map(m => ({ reserve: pool.id, liquidityTokenMint: m.address,
        supplyApy: '0.1', totalSupply: '100', totalBorrow: '50' })))
    }
    calls++
    if (calls === 1 || calls >= 4) return page([pool])
    return new Response(null, { status: 429, headers: { 'Retry-After': calls === 2 ? new Date(20000).toUTCString() : '5' } })
  }, () => now)
  await list(api, '?window=24h')
  const both = await Promise.all([api.request(path + '?q=RAY'), api.request(path + '?q=SOL')])
  assert.deepEqual(both.map(r => r.status), [503, 503])
  now = 19999
  assert.equal((await api.request(path)).status, 503)
  assert.equal((await api.request(path + '/' + pool.id)).status, 503)
  assert.equal((await list(api, '?window=24h')).stale, false)
  const kamino = await api.request('/kamino/reserves')
  assert.deepEqual((await kamino.json()).items.map((p: typeof pool & { asset: typeof sol }) => p.asset), [usdc])
  assert.equal(calls, 3)
  now++
  assert.equal((await api.request(path)).status, 200)
  assert.equal(calls, 4)
})

test('strict decimal and detail opt-in syntax, empty symbol results, and exact ID post-filtering', async () => {
  let calls = 0
  const api = createEarnRoutes(async () => { calls++; return detail(pool) })
  for (const query of ['?fee=0.0000001', '?fee=1.00000000000000001', '?fee=1e-4', '?minTvl=+10',
    '?minTvl=.2', '?q=SOL/WSOL', '?q=' + '0'.repeat(44), '/' + pool.id + '?sort=tvl']) {
    assert.equal((await api.request(path + query)).status, 400)
  }
  assert.equal((await list(api, '?q=UNKNOWN')).coverage, 'complete')
  assert.equal(calls, 0)
  const exact = '?q=' + pool.id
  assert.deepEqual((await list(api, exact + '&fee=0.000124')).items, [])
  const out = await list(api, exact + '&fee=0.0001230')
  assert.equal(out.items[0].tierCount, null)
  assert.equal(out.items[0].tickSpacing, 7)
  assert.equal(calls, 2)
})
