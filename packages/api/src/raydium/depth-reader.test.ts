import assert from 'node:assert/strict'
import test from 'node:test'
import { address, getAddressEncoder } from '@solana/kit'
import { loadApiConfig } from '../bootstrap/config.js'
import { createEarnRoutes } from '../earn/routes.js'
import { createDepthReader } from './depth-reader.js'

// Independent web3.js PublicKey.findProgramAddressSync vectors for the legacy
// pool and signed big-endian starts -1800, -1200, -600, 0, 600.
const id = '2AXXcN6oN9bBT5owwmTH53C7QHUXvhLeu718Kqt8rvY2'
const arrays = [
  '8fF1xo8uvEqMvNk3EBCiqv7EgbcXfqJg1AKyXPtbS7xY',
  '5LQt6JT73UXTY9PvttbycGSuKVSqAhk7kMjTGQdpkh5',
  '2KmBCiR5QEYkYtFGHp9hEY4pm9aAHnc4BqyttnejJhth',
  '8mvqQvZtGi8kU7TwUMuPhhfVmtraB2AKFdGPiuWunzSU',
  'F5b6o5JdKjqD6gm1h7LnDr1eM4tkyAEctNir9TxZKtGC',
]
const row = {
  id, type: 'Concentrated', programId: 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK',
  mintA: { address: 'So11111111111111111111111111111111111111112', decimals: 9 },
  mintB: { address: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', decimals: 6 },
  config: { id: 'HfERMT5DRA6C1TAqecrJQFpmkf3wsWTMncqnj3RDg5aw', tickSpacing: 10, tradeFeeRate: 500 },
  feeRate: 0.0005,
}
const rpc = 'https://rpc.invalid/'
const path = '/raydium/pools/' + id + '/chart?window=24h&series=liquidity'
const key = (value: string) => Buffer.from(getAddressEncoder().encode(address(value)))

// Packed fixtures from raydium-clmm 7eb1844. No production codec or offsets imported.
function pool(tick: number, liquidity: bigint) {
  const b = Buffer.alloc(1544)
  b.set([247, 237, 227, 245, 215, 195, 222, 70, 254])
  key(row.config.id).copy(b, 9)
  key(row.mintA.address).copy(b, 73)
  key(row.mintB.address).copy(b, 105)
  b.set([9, 6, 10, 0], 233)
  b.writeBigUInt64LE(BigInt.asUintN(64, liquidity), 237)
  b.writeBigUInt64LE(liquidity >> 64n, 245)
  b.writeInt32LE(tick, 269)
  return b
}
function array(start: number, entries: [number, bigint][] = []) {
  const b = Buffer.alloc(10240)
  b.set([192, 155, 85, 205, 49, 249, 129, 42])
  key(id).copy(b, 8)
  b.writeInt32LE(start, 40)
  for (const [tick, net] of entries) {
    const offset = 44 + ((tick - start) / 10) * 168
    b.writeInt32LE(tick, offset)
    b.writeBigInt64LE(net, offset + 4)
    b.writeBigInt64LE(net < 0n ? -1n : 0n, offset + 12)
    b.writeBigUInt64LE(net < 0n ? -net : net, offset + 20)
    if (net === 0n) b.writeBigUInt64LE(10n, offset + 124) // order-only boundary
  }
  b[10124] = entries.length
  return b
}
function account(data: Buffer | null, owner = row.programId) {
  return data && { owner, executable: false, data: [data.toString('base64'), 'base64'] }
}
const result = (id: number, slot: number, value: unknown) =>
  Response.json({ jsonrpc: '2.0', id, result: { context: { slot }, value } })

function fixture() {
  const state = {
    first: pool(-5, 9n), second: pool(-30, 150n), slot: 73, poolOwner: row.programId, arrayOwner: row.programId,
    ticks: [array(-1800), array(-1200), array(-600, [[-120, 100n], [-60, 50n]]),
      array(0, [[0, -100n], [10, 0n], [60, -50n]]), array(600)] as (Buffer | null)[],
    calls: [] as { id: number; method: string; params: unknown[] }[], signals: [] as AbortSignal[],
  }
  const request: typeof fetch = async (url, options) => {
    assert.equal(url, rpc)
    assert.equal(options?.method, 'POST')
    state.signals.push(options!.signal!)
    const body = JSON.parse(String(options?.body))
    state.calls.push(body)
    if (body.method === 'getAccountInfo') return result(body.id, 71, account(state.first, state.poolOwner))
    return result(body.id, state.slot, [account(state.second), ...state.ticks.map(t => account(t, state.arrayOwner))])
  }
  function routes(fetchImpl = request, target = row) {
    return createEarnRoutes(async () => Response.json({ success: true, data: [target] }),
      () => 1000, { chart: { readDepth: createDepthReader(rpc, fetchImpl, () => 999) } })
  }
  return { state, routes, request }
}

test('two confirmed reads use signed PDA vectors, the second active amount and Raydium worked ranges', async () => {
  const { routes, state } = fixture()
  const response = await routes().request(path)
  const chart = await response.json()
  assert.equal(response.status, 200)
  const options = { encoding: 'base64', commitment: 'confirmed' }
  assert.deepEqual(state.calls, [
    { jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [id, options] },
    { jsonrpc: '2.0', id: 2, method: 'getMultipleAccounts', params: [[id, ...arrays], { ...options, minContextSlot: 71 }] },
  ])
  assert.equal(state.signals[0], state.signals[1])
  assert.equal(chart.asOf, 999)
  assert.equal(chart.coverage, 'complete')
  assert.deepEqual(chart.depth, [
    { lowerTick: -1800, upperTick: -120, liquidityRaw: '0' },
    { lowerTick: -120, upperTick: -60, liquidityRaw: '100' },
    { lowerTick: -60, upperTick: 0, liquidityRaw: '150' },
    { lowerTick: 0, upperTick: 60, liquidityRaw: '50' },
    { lowerTick: 60, upperTick: 1200, liquidityRaw: '0' },
  ])
})

test('invalid owners, layouts, PDAs, fields, slots and moved centers fail closed without more reads', async () => {
  const cases: ((s: ReturnType<typeof fixture>['state']) => void)[] = [
    s => { s.poolOwner = id }, s => { s.arrayOwner = id }, s => { s.slot = 70 },
    s => { s.slot = 71.1 }, s => { s.second = pool(0, 99n) }, s => { s.first = pool(-443637, 0n) },
    s => { s.first = s.first.subarray(0, 1543) }, s => { s.ticks[0] = s.ticks[0]!.subarray(1) },
    s => { s.ticks.pop() }, s => { s.ticks[0] = array(-600) },
    ...[0, 8, 9, 73, 105, 233, 234, 235, 391].map(offset => (s: ReturnType<typeof fixture>['state']) => {
      s.second[offset] ^= 1
    }),
    ...[0, 8, 40, 44, 64, 10124].map(offset => (s: ReturnType<typeof fixture>['state']) => {
      s.ticks[3]![offset] ^= 1
    }),
  ]
  for (const mutate of cases) {
    const { state, routes } = fixture()
    mutate(state)
    const response = await routes().request(path)
    assert.equal(response.status, 503, String(mutate))
    assert.deepEqual(await response.json(), { error: 'unavailable' })
    assert.ok(state.calls.length <= 2)
  }
})

test('clip at both protocol limits and preserve unsigned high bits, zero and missing center', async () => {
  for (const [tick, lowerTick, upperTick, liquidity] of [
    [-443636, -443636, -442200, 0n], [443636, 442200, 443636, (1n << 128n) - 1n],
  ] as const) {
    const { routes, state } = fixture()
    state.first = state.second = pool(tick, liquidity)
    const start = tick < 0 ? -444000 : 442200
    state.ticks = [array(start), array(start + 600), array(start + 1200)]
    const chart = await (await routes().request(path)).json()
    assert.equal(chart.coverage, 'complete')
    assert.deepEqual(chart.depth, [{ lowerTick, upperTick, liquidityRaw: String(liquidity) }])
    state.ticks[tick < 0 ? 0 : 2] = null
    const missing = await (await routes().request(path)).json()
    assert.deepEqual([missing.coverage, missing.depth, missing.bounds], ['unavailable', [], null])
  }
})

test('a custom pool seed index uses its two bytes and its own PDA', async () => {
  const { routes, state } = fixture()
  const custom = '7yeMjLBGj9DcpXnuh81g2e95wuXQMSLfAPYnyK2k1Uph'
  for (const bytes of [state.first, state.second]) {
    bytes[8] = 253
    bytes.set([17, 2], 391)
  }
  state.ticks.fill(null)
  const api = routes(undefined, { ...row, id: custom })
  assert.equal((await (await api.request(path.replace(id, custom))).json()).coverage, 'unavailable')
})

test('one 8s deadline across both RPC calls, late completion cannot replace caller retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { state, routes, request } = fixture()
  let release!: () => void, started!: () => void
  const delayed = new Promise<void>(resolve => { release = resolve })
  const batch = new Promise<void>(resolve => { started = resolve })
  const api = routes(async (url, options) => {
    const response = await request(url, options)
    if (state.calls.length === 1) t.mock.timers.tick(4000)
    if (state.calls.length === 2) { started(); await delayed }
    return response
  })
  const pending = api.request(path)
  await batch
  t.mock.timers.tick(3999)
  assert.equal(state.signals[1].aborted, false)
  t.mock.timers.tick(1)
  assert.equal(state.signals[1].aborted, true)
  assert.equal((await pending).status, 503)
  state.ticks = [-1800, -1200, -600, 0, 600].map(start => array(start))
  state.second = pool(-1, 0n)
  const fresh = await (await api.request(path)).json()
  release()
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.deepEqual(fresh.depth, [{ lowerTick: -1800, upperTick: 1200, liquidityRaw: '0' }])
  assert.deepEqual(await (await api.request(path)).json(), fresh)
  assert.equal(state.calls.length, 4)
})

test('bootstrap injects configured Solana transport and a shared, budgeted CoinGecko client', async t => {
  // As in internal/app-routing.test.ts, suppress the unrelated CLOB import-time cleanup interval.
  const interval = t.mock.method(globalThis, 'setInterval', () => 0)
  const { createApp } = await import('../bootstrap/create-app.js')
  interval.mock.restore()
  const { state, request } = fixture()
  let historyCalls = 0
  t.mock.method(globalThis, 'fetch', async (input: string, options?: RequestInit) => {
    const url = new URL(input)
    if (url.href === rpc) return request(input, options)
    if (url.hostname === 'api-v3.raydium.io') return Response.json({ success: true, data: [row] })
    assert.equal(url.hostname, 'history.invalid')
    historyCalls++
    return Response.json({ data: { id: 'request', type: 'ohlcv_request_response', attributes: { ohlcv_list: [] } },
      meta: { base: row.mintA, quote: row.mintB } })
  })
  const app = createApp(loadApiConfig({
    SUPABASE_URL: 'https://db.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test', JUP_API_KEY: 'test',
    SOLANA_RPC_URL: rpc, HELIUS_RPC_URL: 'https://other.invalid', COINGECKO_API_KEY: 'test',
    COINGECKO_API_BASE: 'https://history.invalid', COINGECKO_RPM: '1',
  }))
  assert.equal((await app.request(path)).status, 200)
  assert.equal(state.calls.length, 2)
  assert.equal((await app.request(path.replace('liquidity', 'price'))).status, 200)
  assert.equal((await app.request(path.replace('liquidity', 'volume'))).status, 503)
  assert.equal(historyCalls, 1)
})
