import { readFileSync } from 'node:fs'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Hono } from 'hono'
import { getBase58Decoder } from '@solana/kit'
import { flight, PHOENIX_PROGRAM_ADDRESS } from '@ellipsis-labs/rise'
import { createPhoenixConfig, createPhoenixRoutes, createPhoenixUpstream } from './index.js'
import { sdkAuthority } from './sdk.js'

const b58 = (bytes: Uint8Array) => getBase58Decoder().decode(bytes)
const A = b58(Buffer.alloc(32, 11)),
  B = b58(Buffer.alloc(32, 12)),
  builder = b58(Buffer.alloc(32, 13))
const sig = (n = 1) => b58(Buffer.alloc(64, n))
const now = Date.parse('2026-01-02T00:07:00Z'),
  last = Date.parse('2026-01-02T00:00:00Z'),
  quarter = 900000
const open = last - 86400000
function bucket(at: number, realized: number, mark = 0, funding = 0, maker = 0, taker = 0) {
  return {
    timestamp: at / 1000,
    startTime: (at - quarter) / 1000,
    endTime: at / 1000 - 1,
    cumulativePnl: realized,
    unrealizedPnl: mark,
    cumulativeFundingPayment: funding,
    cumulativeMakerFee: maker,
    cumulativeTakerFee: taker,
  }
}
function fill(id: string, at = last - 1, from = '1', to = '0', delta = '-1') {
  return {
    fillId: id as string | null,
    userId: 10,
    traderId: 20,
    traderPdaIndex: 0,
    subaccountIndex: 0,
    marketSymbol: 'BTC',
    signature: null as string | null,
    timestamp: new Date(at).toISOString(),
    slot: 80,
    slotIndex: 7,
    eventIndex: 3,
    instructionIndex: 1,
    instructionType: 'PlaceMarketOrder',
    baseLotsBefore: from,
    baseLotsAfter: to,
    baseLotsDelta: delta,
    virtualQuoteLotsBefore: '-18',
    virtualQuoteLotsAfter: '0',
    virtualQuoteLotsDelta: '18',
    price: '20',
    realizedPnl: '2',
    fees: '0',
    liquidity: 'taker',
    tradeType: 'market',
  }
}
function payment(child = 0, symbol = 'BTC', fundingPayment = '-1.16', at = last - 1) {
  return {
    timestamp: new Date(at).toISOString(),
    symbol,
    fundingPayment,
    positionSize: '1',
    positionSide: 'long',
    fundingRatePercentage: '0.1',
    subaccountIndex: child,
  }
}
function flow(category = 'transfer', amount = -100000, eventIndex = 10) {
  return {
    slot: 80,
    slotIndex: 7,
    eventIndex,
    traderPdaIndex: 0,
    traderSubaccountIndex: 0,
    assetIndex: 0,
    symbol: 'USDC',
    category,
    amount,
    balanceAfter: 0,
    excess: 0,
    signature: sig(),
    timestamp: last - 1,
    valueUsd: null as number | null | undefined,
  }
}
function page(data: unknown[] = [], nextCursor?: string) {
  return { data, nextCursor, hasMore: !!nextCursor }
}
function rig(t: TestContext) {
  t.mock.method(Date, 'now', () => now)
  const up = createPhoenixUpstream(
    createPhoenixConfig({
      apiBase: 'https://api.invalid',
      rpcUrl: 'https://rpc.invalid',
      builderAuthority: builder,
      requestTimeoutMs: 1000,
    }),
  )
  const handlers: Record<string, (url: URL) => unknown> = {
    'trades-history': () => page(),
    'funding-history': () => ({ events: [], hasMore: false }),
    'collateral-history-v2': () => page(),
    assets: () => ({
      assets: [
        { assetIndex: 0, symbol: 'USDC', decimals: 6 },
        { assetIndex: 1, symbol: 'SOL', decimals: 9 },
      ],
    }),
    pnl: () => [],
  }
  const urls: URL[] = [],
    calls: string[] = []
  const rpc = new Map<string, unknown>()
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.hostname === 'rpc.invalid') {
      const { id, method, params } = JSON.parse(String(init?.body))
      if (method === 'getSlot') return Response.json({ jsonrpc: '2.0', id, result: 80 })
      if (method === 'getAccountInfo')
        return Response.json({ jsonrpc: '2.0', id, result: { context: { slot: 80 }, value: null } })
      assert.equal(method, 'getTransaction')
      calls.push(params[0])
      return Response.json({ jsonrpc: '2.0', id, result: rpc.get(params[0]) ?? null })
    }
    assert.equal(url.hostname, 'api.invalid')
    assert.equal(init?.method ?? 'GET', 'GET')
    urls.push(url)
    const data = handlers[url.pathname.split('/').pop()!](url)
    return data instanceof Response ? data : Response.json(data)
  })
  const app = new Hono().route('/perps/phoenix', createPhoenixRoutes({ upstream: up }))
  async function get(path: string, status = 200, authority = A) {
    const res = await app.request('/perps/phoenix/v2/accounts/' + authority + '/' + path)
    const body = await res.json()
    assert.equal(res.status, status, JSON.stringify(body).slice(0, 300))
    assert.equal(res.headers.get('Cache-Control'), 'private, no-store')
    assert.doesNotMatch(
      JSON.stringify(body),
      /equity|percentage|denominator|"roi"|api\.invalid|private-error/i,
    )
    return body
  }
  return { get, handlers, urls, rpc, up, calls, app }
}
type Rig = ReturnType<typeof rig>
async function route(r: Rig, n = 1, micro = 100000, change = '') {
  const pda = (a: string) =>
    r.up
      .getRawSdkClient()
      .pda.getTraderAddress({ authority: sdkAuthority(a), traderPdaIndex: 0, subaccountIndex: 0 })
  const payer = await pda(A),
    collector = await pda(builder)
  const prefix = (name: string) =>
    createHash('sha256')
      .update('global:' + name)
      .digest()
      .subarray(0, 8)
  const phoenix = PHOENIX_PROGRAM_ADDRESS
  const order = {
    programId: phoenix,
    accounts: [phoenix, B, B, A, payer],
    data: b58(prefix('place_market_order')),
    stackHeight: 2,
  }
  const value = Buffer.alloc(8)
  value.writeBigUInt64LE(BigInt(micro))
  const debit = {
    programId: phoenix,
    accounts: [phoenix, B, B, A, change === 'payer' ? B : payer, change === 'recipient' ? B : collector],
    data: b58(Buffer.concat([prefix('transfer_collateral'), value])),
    stackHeight: 2,
  }
  const proxy = {
    programId: flight.FLIGHT_PROGRAM_ADDRESS,
    accounts: [B, phoenix, builder, collector, B, A, ...order.accounts],
    data: b58(Buffer.concat([prefix('proxy_instruction'), prefix('place_market_order')])),
  }
  r.rpc.set(sig(n), {
    slot: 80,
    transaction: {
      signatures: [change === 'signature' ? sig(90) : sig(n)],
      message: { instructions: [order, change === 'plain' ? order : proxy] },
    },
    meta: {
      err: null,
      innerInstructions: [{ index: 1, instructions: change === 'execution' ? [debit] : [order, debit] }],
    },
  })
}

test('1,3,4,20: mounted ledger, authority-wide oracle and separate direct charge', async (t) => {
  const r = rig(t)
  const { get, handlers } = r
  handlers.pnl = () => [
    bucket(open, 100, 7, 3, 1, 2),
    bucket(open + quarter, 106, 5, 3.25, 0.9, 2.25),
    bucket(last, 110, 3, 2, 0.8, 2.5),
  ]
  handlers['trades-history'] = () => page([{ ...fill('x'), signature: sig() }])
  handlers['collateral-history-v2'] = () =>
    page([
      flow(),
      flow(),
      flow('transfer', -500000, 9),
      { ...flow('transfer', 100000, 8), traderPdaIndex: 1 },
    ])
  await route(r)
  const chart = await get('performance?period=1D')
  const { points: _points, ...published } = chart
  assert.deepEqual(published, examples[0])
  assert.equal(chart.scope, 'authority')
  assert.ok(r.urls.some((u) => u.pathname === '/v1/users/' + A + '/pnl'))
  assert.deepEqual(chart.coverage.flight.reasons, ['portfolio_0_only'])
  assert.deepEqual(
    chart.points.map((p: Record<string, string>) => Object.values(p)),
    [
      [open, '0.000000', '0.000000', '0.000000', '0.000000', '0.000000', '0.000000', '0.000000'],
      [open + quarter, '6.000000', '-2.000000', '0.250000', '-0.100000', '0.250000', null, '4.100000'],
      [last, '10.000000', '-4.000000', '-1.000000', '-0.200000', '0.500000', '0.100000', '4.600000'],
    ],
  )
  assert.deepEqual(chart.summary, chart.points.at(-1))
  const history = await get('history')
  assert.deepEqual(
    history.rows.map((e: { impactUsd: string }) => e.impactUsd),
    ['2.000000', '-0.100000'],
  )
  r.rpc.clear()
  const unknown = await get('performance?period=1D')
  assert.equal(unknown.summary.verifiedAdditionalFlightCostUsd, null)
  assert.equal(unknown.summary.pnlUsd, '4.700000')
  await route(r, 1, 0, 'plain')
  assert.equal((await get('performance?period=1D')).summary.verifiedAdditionalFlightCostUsd, '0.000000')
})

test('1,2,24: registration, validation, defaults and empty examples', async (t) => {
  const { app, get, urls, handlers } = rig(t)
  const legacy = await app.request('/perps/phoenix/health')
  assert.equal((await legacy.json()).status, 'ok')
  for (const authority of ['0'.repeat(44), 'z'.repeat(32), '1'.repeat(31)]) {
    for (const path of ['history', 'performance'])
      assert.deepEqual(await get(path, 400, authority), { code: 'INVALID_INPUT' })
  }
  for (const q of [
    'performance?period=1Y',
    'history?symbol=bad%20market',
    'history?cursor=broken',
    ...['0', '-1', '1.5', '101', 'text', ''].map((l) => 'history?limit=' + l),
  ]) {
    assert.deepEqual(await get(q, 400), { code: 'INVALID_INPUT' })
  }
  assert.equal(urls.length, 0)
  const empty = await get('performance')
  assert.equal(empty.period, '1M')
  assert.equal(empty.coverage.status, 'empty')
  assert.equal(empty.summary, null)
  assert.deepEqual((await get('history')).rows, [])
  handlers['trades-history'] = () => page(Array.from({ length: 100 }, (_, i) => fill(String(i), last - i)))
  for (const n of [30, 1, 100])
    assert.equal((await get('history' + (n === 30 ? '' : '?limit=' + n))).rows.length, n)
})

test('5,6,9: independent movements, UTC clock, dedup, precision and validation', async (t) => {
  const { get, urls, handlers } = rig(t)
  for (const [period, date] of Object.entries({
    '1D': '2026-01-01',
    '1W': '2025-12-26',
    '1M': '2025-12-03',
    '3M': '2025-10-04',
  })) {
    const start = Date.parse(date + 'T00:07Z')
    handlers.pnl = () => [
      bucket(last, 0, -2),
      bucket(start - 420000, 0, 7),
      bucket(last + quarter, 8),
      bucket(last, 0, -2),
    ]
    const body = await get('performance?period=' + period)
    assert.deepEqual(body.requested, { start, end: now })
    assert.deepEqual(body.effective, { start: start - 420000, end: last })
    assert.equal(body.asOf, last)
    assert.equal(body.timeUnit, 'unix_ms')
    assert.equal(body.points.length, 2)
    assert.equal(body.summary.pnlUsd, '-9.000000')
    const query = urls
      .slice()
      .reverse()
      .find((u) => u.pathname.endsWith('/pnl'))!.searchParams
    assert.ok(Number(query.get('startTime')) < start)
    assert.equal(Number(query.get('endTime')), now)
  }
  handlers.pnl = () => [bucket(open, 0), bucket(last, 0, 0, -1.16)]
  handlers['trades-history'] = () => page([fill('a'), fill('a')])
  handlers['collateral-history-v2'] = () =>
    page([flow('deposit', 500000000), flow('withdrawal', -50000000, 3), flow()])
  assert.equal((await get('performance?period=1D')).summary.pnlUsd, '-1.160000')
  handlers.pnl = () => [bucket(open, 0), bucket(last, 0.3, 0, 0, 0.2, 0.1)]
  assert.equal((await get('performance?period=1D')).summary.pnlUsd, '0.000000')
  handlers.pnl = () => [bucket(open, 0), bucket(last, 0.3, 0, 0, -0.000001, 0.3)]
  assert.equal((await get('performance?period=1D')).summary.pnlUsd, '0.000001')
  handlers.pnl = () => [{ ...bucket(last, 1), unrealizedPnl: 'bad' }]
  assert.deepEqual(await get('performance', 503), { status: 'unavailable', code: 'PHOENIX_UNAVAILABLE' })
})

test('7: inception, missing opening, gaps, conflicting buckets, empty window and unavailable', async (t) => {
  const { get, handlers } = rig(t)
  handlers.pnl = () => [bucket(last, 3)]
  const incomplete = await get('performance')
  assert.equal(incomplete.summary, null)
  assert.ok(incomplete.coverage.reasons.includes('incomplete_baseline'))
  handlers['collateral-history-v2'] = () =>
    page([{ ...flow('deposit', 20000000), balanceAfter: 20000000, timestamp: last - quarter + 1 }])
  const created = await get('performance')
  assert.equal(created.baseline, 'inception')
  assert.equal(created.summary.pnlUsd, '3.000000')
  handlers.pnl = () => [
    bucket(open, 2),
    bucket(open + quarter, 8),
    bucket(open + quarter, 10),
    bucket(last, 3),
  ]
  const conflict = await get('performance?period=1W')
  assert.ok(conflict.coverage.reasons.includes('conflicting_bucket'))
  assert.ok(conflict.coverage.reasons.includes('bucket_gap_or_overlap'))
  assert.equal(conflict.points.length, 2)
  handlers.pnl = () => []
  assert.deepEqual((await get('performance')).coverage.reasons, ['no_observations'])
  handlers.pnl = () => new Response('private-error', { status: 503 })
  await get('performance', 503)
})

test('8: All drains 1440 + overlap and tail, crosses silent year, caps work', async (t) => {
  const { get, handlers, urls } = rig(t)
  const year = 365 * 86400000
  const first = last - 2 * year - quarter
  const data = Array.from({ length: 1445 }, (_, i) => bucket(last - (1444 - i) * quarter, i + 4))
  handlers['collateral-history-v2'] = () =>
    page([{ ...flow('deposit', 10), balanceAfter: 10, timestamp: first - 1 }])
  handlers.pnl = (u) => {
    const end = Number(u.searchParams.get('endTime')),
      start = Number(u.searchParams.get('startTime'))
    assert.ok(end - start <= year)
    assert.equal(u.searchParams.get('limit'), '1440')
    if (end === now) return start === now - year ? data.slice(0, 1440) : data.slice(1439)
    return end === now - year ? [] : [bucket(first, 3)]
  }
  const result = await get('performance?period=All')
  assert.equal(result.points.length, 1447)
  assert.equal(result.points[1].pnlUsd, '3.000000')
  assert.equal(result.summary.pnlUsd, '1448.000000')
  assert.equal(result.asOf, last)
  assert.ok(result.coverage.reasons.includes('bucket_gap_or_overlap'))
  assert.equal(urls.filter((u) => u.pathname.endsWith('/pnl')).length, 4)
  handlers['collateral-history-v2'] = () => page()
  handlers.pnl = () => []
  urls.length = 0
  const limited = await get('performance?period=All')
  assert.ok(limited.coverage.reasons.includes('window_limit'))
  assert.equal(urls.filter((u) => u.pathname.endsWith('/pnl')).length, 12)
})

test('10,13,14,15: fees and funding filter, cash scales and cursors, children and delisted symbols', async (t) => {
  const { get, urls, handlers } = rig(t)
  const sol = { ...flow('deposit', 1250000000), assetIndex: 1, symbol: 'SOL', excess: 100, valueUsd: 150 }
  handlers['collateral-history-v2'] = (u) =>
    u.searchParams.get('nextCursor') === 'c'
      ? page([
          sol,
          { ...flow('withdrawal', -2500000, 2), traderSubaccountIndex: 2, valueUsd: -2.5 },
          { ...flow('deposit', 1, 4), traderSubaccountIndex: 7 },
          { ...flow('deposit', 1, 5), valueUsd: undefined },
          flow('swap', 1, 6),
          flow('liquidation', -1, 7),
          flow('transfer', -1, 8),
        ])
      : page([{ ...sol, traderPdaIndex: 1 }], 'c')
  handlers['funding-history'] = (u) =>
    u.searchParams.has('cursor')
      ? { events: [payment(0), payment(2), payment(0, 'ETH', '0.50')], hasMore: false }
      : { events: [payment(0)], hasMore: true, nextCursor: 'p' }
  handlers['trades-history'] = (u) =>
    u.searchParams.has('cursor') ? page([{ ...fill('x'), marketSymbol: 'OLD', fees: '0.13' }]) : page([], 'f')
  const all = (await get('history')).rows
  assert.equal(all.length, 9)
  assert.deepEqual(
    all
      .filter((e: { asset: string }) => e.asset)
      .map((e: Record<string, string>) => [e.amount, e.impactUsd, e.subaccountIndex, e.timestamp]),
    [
      ['1.25', '150.000000', 0, last - 1],
      ['0.000001', null, 0, last - 1],
      ['-2.5', '-2.500000', 2, last - 1],
      ['0.000001', null, 7, last - 1],
    ],
  )
  const payments = all.filter((e: { type: string }) => e.type === 'funding')
  assert.deepEqual(
    payments.map((e: { impactUsd: string }) => e.impactUsd),
    ['-1.160000', '0.500000', '-1.160000'],
  )
  assert.equal(all.find((e: { asset: string }) => e.asset === 'SOL').excessNative, '100')
  const flowRequest = urls.find((u) => u.searchParams.has('nextCursor'))!
  assert.deepEqual(Object.fromEntries(flowRequest.searchParams), { limit: '100', nextCursor: 'c' })
  urls.length = 0
  for (const [symbol, count] of [
    ['OLD', 2],
    ['BTC', 2],
    ['SOL', 0],
  ])
    assert.equal((await get('history?symbol=' + symbol)).rows.length, count)
  assert.ok(
    urls.some(
      (u) =>
        u.pathname.endsWith('/trades-history') &&
        u.searchParams.get('pdaIndex') === '0' &&
        u.searchParams.get('marketSymbol') === 'OLD' &&
        u.searchParams.get('cursor') === 'f',
    ),
  )
  assert.ok(
    urls.some(
      (u) =>
        u.pathname.endsWith('/funding-history') &&
        u.searchParams.get('traderPdaIndex') === '0' &&
        u.searchParams.get('symbol') === 'BTC' &&
        u.searchParams.get('cursor') === 'p',
    ),
  )
})

test('11,12,16: decimal HTTP units, action ledger and fallback identity', async (t) => {
  const { get, handlers } = rig(t)
  const trades = [
    fill('a', last, '0', '1', '1'),
    fill('b', last, '1', '1.5', '0.5'),
    fill('c', last, '1.5', '0.4', '-1.1'),
    fill('d', last, '0.4', '0', '-0.4'),
    { ...fill('e', last, '1', '-0.5', '-1.5'), virtualQuoteLotsAfter: '10', virtualQuoteLotsDelta: '28' },
  ]
  handlers['trades-history'] = () =>
    page([
      ...trades,
      ...trades.map((f) => ({
        ...f,
        fillId: f.fillId + 's',
        baseLotsBefore: String(-Number(f.baseLotsBefore)),
        baseLotsAfter: String(-Number(f.baseLotsAfter)),
        baseLotsDelta: String(-Number(f.baseLotsDelta)),
      })),
    ])
  const actions = (await get('history')).rows
  assert.deepEqual(
    actions.map((f: { action: string }) => f.action),
    ['open', 'open', 'increase', 'increase', 'reduce', 'reduce', 'close', 'close', 'flip', 'flip'],
  )
  const flip = actions[8]
  assert.deepEqual(
    [flip.from, flip.to, flip.side, flip.quantity, flip.grossUsd, flip.priceUsd, flip.impactUsd],
    ['long', 'short', 'sell', '1.5', '30', '20', '2.000000'],
  )
  assert.equal(actions[9].side, 'buy')
  const records = [
    { ...fill('close'), fees: '0.13', realizedPnl: '24.18' },
    { ...fill('other'), fees: '-0.02', realizedPnl: '-13.42' },
  ]
  handlers['trades-history'] = () => page(records)
  assert.deepEqual(
    (await get('history')).rows.map((f: { impactUsd: string }) => f.impactUsd),
    ['24.180000', '-0.130000', '-13.420000', '0.020000'],
  )
  const base = { ...fill('a'), fillId: null }
  handlers['trades-history'] = (u) =>
    u.searchParams.has('cursor')
      ? page([
          base,
          fill('a'),
          ...['slot', 'slotIndex', 'instructionIndex', 'eventIndex', 'subaccountIndex'].map((k) => ({
            ...base,
            [k]: 31,
          })),
        ])
      : page([base, fill('a')], 'p')
  const list = async () => (await get('history')).rows.map((e: { id: string }) => e.id)
  assert.equal(new Set(await list()).size, 7)
  assert.deepEqual(await list(), await list())
})

async function traverse(r: Rig, limit: number, filter = '', onFirst?: () => void) {
  const rows = []
  let cursor: string | null = null
  do {
    const body = await r.get('history?limit=' + limit + filter + (cursor ? '&cursor=' + cursor : ''))
    assert.ok(body.rows.length <= limit)
    if (!cursor) onFirst?.()
    rows.push(...body.rows)
    cursor = body.nextCursor
    assert.ok(rows.length < 250)
  } while (cursor)
  return rows
}

test('17,18: immutable continuation across mixed ties, insertion and wallet isolation', async (t) => {
  const r = rig(t)
  const first = [{ ...fill('a'), fees: '0.01' }, fill('b'), fill('c', last - 10)]
  r.handlers['trades-history'] = (u) =>
    u.pathname.includes(B)
      ? page([fill('private-b')])
      : u.searchParams.has('cursor')
        ? page([fill('c', last - 10), fill('d', last - 20)])
        : page(first, 'p')
  r.handlers['funding-history'] = () => ({ events: [payment(0)], hasMore: false })
  r.handlers['collateral-history-v2'] = () => page([flow('deposit', 1000)])
  const expected = [
    'fill:a',
    'fill:a:fee',
    'fill:b',
    'flow:0:0:80:7:10:0',
    'funding:0:0:' + String(last - 1) + ':BTC:long:1:-1.16:0.1',
    'fill:c',
    'fill:d',
  ]
  for (const n of [2, 30, 100, 1]) {
    const rows = await traverse(r, n, '', () => {
      if (n === 1) first.unshift(fill('new', last))
    })
    assert.deepEqual(
      rows.map((e) => e.id),
      expected,
    )
  }
  const head = await r.get('history?limit=1&symbol=BTC')
  assert.equal(head.rows[0].id, 'fill:new')
  const next = 'history?limit=1&cursor=' + head.nextCursor
  await r.get(next, 400)
  await r.get(next + '&symbol=ETH', 400)
  await r.get(next + '&symbol=BTC', 400, B)
  assert.equal((await r.get('history?limit=1&symbol=BTC', 200, B)).rows[0].id, 'fill:private-b')
  assert.deepEqual((await r.get(next + '&symbol=BTC')).rows, (await r.get(next + '&symbol=BTC')).rows)
})

test('18,19: stalls, cycles, bad money and retry from committed page', async (t) => {
  const { get, handlers, urls } = rig(t)
  for (const next of [undefined, 'x', 'cycle']) {
    handlers['trades-history'] = (u) => ({
      data: [],
      hasMore: true,
      nextCursor: next === 'cycle' && u.searchParams.get('cursor') === 'cycle' ? 'x' : next,
    })
    urls.length = 0
    await get('history', 503)
    assert.ok(urls.length <= 5)
  }
  handlers['trades-history'] = () => page([{ ...fill('bad'), fees: '' }])
  await get('history', 503)
  for (const source of ['trades-history', 'funding-history', 'collateral-history-v2']) {
    let fail = true
    handlers['trades-history'] = () => page()
    handlers['funding-history'] = () => ({ events: [], hasMore: false })
    handlers['collateral-history-v2'] = () => page()
    const make = (at: number, id: number) =>
      source === 'trades-history'
        ? fill(String(id), at)
        : source === 'funding-history'
          ? payment(0, 'BTC', '0.01', at)
          : { ...flow('deposit', 10, id), timestamp: at }
    handlers[source] = (u) => {
      const more = !u.searchParams.has('cursor') && !u.searchParams.has('nextCursor')
      if (!more && fail) throw new Error('private-error')
      const data = more ? [make(last, 1), make(last - 1, 2)] : [make(last - 2, 3)]
      return {
        [source === 'funding-history' ? 'events' : 'data']: data,
        hasMore: more,
        nextCursor: more ? 'next' : null,
      }
    }
    const next = 'history?cursor=' + (await get('history?limit=1')).nextCursor
    assert.deepEqual(await get(next, 503), { status: 'unavailable', code: 'PHOENIX_UNAVAILABLE' })
    fail = false
    assert.deepEqual(
      (await get(next)).rows.map((e: { timestamp: number }) => e.timestamp),
      [last - 1, last - 2],
    )
  }
})

test('21,22: missing or mismatched evidence, pending maker and shared cost at limit one', async (t) => {
  const r = rig(t)
  const trades = ['BTC', 'BTC', 'ETH'].map((marketSymbol, i) => ({
    ...fill(String(i)),
    marketSymbol,
    eventIndex: i,
    signature: sig(),
  }))
  r.handlers['trades-history'] = (u) =>
    page(
      trades.filter(
        (f) => !u.searchParams.has('marketSymbol') || u.searchParams.get('marketSymbol') === f.marketSymbol,
      ),
    )
  r.handlers['collateral-history-v2'] = () => page([flow()])
  r.handlers.pnl = () => [bucket(open, 0), bucket(last, 10)]
  for (const cause of ['payer', 'recipient', 'signature', 'execution', 'amount']) {
    await route(r, 1, cause === 'amount' ? 99999 : 100000, cause)
    const response = await r.get('history')
    assert.equal(response.rows.length, 3)
    assert.equal(response.coverage.status, 'partial')
    assert.equal((await r.get('performance?period=1D')).summary.verifiedAdditionalFlightCostUsd, null)
  }
  await route(r)
  for (const symbol of ['', 'BTC', 'ETH', 'SOL']) {
    const rows = await traverse(r, 1, symbol ? '&symbol=' + symbol : '')
    const costs = rows.filter((x) => x.type === 'flight_fee')
    assert.equal(costs.length, symbol === 'SOL' ? 0 : 1)
    if (costs.length) {
      assert.deepEqual(costs[0].symbols, ['BTC', 'ETH'])
      assert.equal(costs[0].scope, 'shared')
      assert.equal(costs[0].impactUsd, '-0.100000')
      assert.equal(costs[0].groupId, 'flight:flow:0:0:80:7:10:0')
      assert.deepEqual(costs[0].fillIds, ['fill:0', 'fill:1', 'fill:2'])
    }
  }
  assert.equal((await r.get('performance?period=1D')).summary.pnlUsd, '9.900000')
  trades[2].marketSymbol = 'BTC'
  assert.equal((await traverse(r, 1, '&symbol=BTC')).at(-1).scope, 'market')
  for (const f of trades) {
    f.liquidity = 'maker'
    f.fees = '0.05'
    f.instructionType = 'PlaceLimitOrder'
  }
  const pending = await r.get('history')
  assert.equal(pending.rows.length, 6)
  assert.deepEqual(pending.coverage.flight.reasons, ['pending_or_unverified'])
  trades[0].liquidity = 'taker'
  trades[0].instructionType = 'PlaceAttachedConditionalOrder'
  assert.equal((await r.get('history')).rows.length, 6)
})

test('23: half-open boundaries and eight-call RPC budget preserve verified partial work', async (t) => {
  const r = rig(t)
  const boundary = last - quarter
  const trades = [-1, 0, 1].map((offset, i) => ({
    ...fill('f' + i, boundary + offset),
    signature: sig(i + 1),
  }))
  const flows = [1, 2, 4].map((n, i) => ({
    ...flow('transfer', -10000 * n, i),
    signature: sig(i + 1),
    timestamp: boundary + i - 1,
  }))
  r.handlers['trades-history'] = () => page(trades)
  r.handlers['collateral-history-v2'] = () => page(flows)
  r.handlers.pnl = () => [bucket(open, 0), bucket(boundary, 0), bucket(last, 0)]
  for (const n of [1, 2, 3]) await route(r, n, 10000 * 2 ** (n - 1))
  const chart = await r.get('performance?period=1D')
  assert.deepEqual(
    chart.points.map((p: { pnlUsd: string }) => p.pnlUsd),
    ['0.000000', '-0.010000', '-0.070000'],
  )
  r.calls.length = 0
  for (let i = 4; i <= 10; i++) trades.push({ ...fill('f' + i), signature: sig(i) })
  r.rpc.delete(sig(2))
  const limited = await r.get('performance?period=1D')
  assert.equal(r.calls.length, 8)
  assert.equal(limited.summary.pnlUsd, '-0.050000')
  assert.ok(limited.coverage.flight.reasons.includes('rpc_limit'))
  assert.ok(limited.coverage.flight.reasons.includes('unverified_execution'))
})

test('1: legacy health and V2 account regression on synthetic unregistered ledger', async (t) => {
  const { app, handlers, up } = rig(t)
  handlers.snapshot = () => ({
    version: 1,
    slot: 80,
    slotIndex: 0,
    markets: [],
    exchange: {
      programId: PHOENIX_PROGRAM_ADDRESS,
      globalConfig: B,
      canonicalMint: B,
      usdcMint: B,
      globalVault: B,
      perpAssetMap: B,
      currentAuthorities: {
        rootAuthority: B,
        riskAuthority: B,
        marketAuthority: B,
        oracleAuthority: B,
        adlAuthority: B,
        cancelAuthority: B,
        backstopAuthority: B,
      },
      globalTraderIndex: [B],
      activeTraderBuffer: [B],
      withdrawQueue: B,
      exchangeStatusBits: 0,
      exchangeStatusFeatures: [],
      active: true,
      gated: false,
    },
  })
  const traderPda = await up
    .getRawSdkClient()
    .pda.getTraderAddress({ authority: sdkAuthority(A), traderPdaIndex: 0, subaccountIndex: 0 })
  assert.deepEqual(await (await app.request('/perps/phoenix/v2/accounts/' + A)).json(), {
    version: 1,
    authority: A,
    traderPdaIndex: 0,
    traderPda,
    head: 80,
    status: 'unregistered',
    pending: null,
    confirmation: null,
  })
  assert.deepEqual(await (await app.request('/perps/phoenix/health')).json(), {
    venueId: 'phoenix',
    status: 'ok',
    upstreamBase: 'https://api.invalid',
    readOnly: false,
    executionMode: 'solana_instruction_builder',
    depositBuilderAvailable: true,
    withdrawBuilderAvailable: true,
  })
})

test('19: timeouts, invalid SDK data and rate limits are redacted', async (t) => {
  const { handlers, get } = rig(t)
  for (const bad of [
    () => ({ events: 'private-error' }),
    () => {
      throw new DOMException('private-error', 'TimeoutError')
    },
    () => new Response('private-error', { status: 429, headers: { 'retry-after': '60' } }),
  ]) {
    handlers['funding-history'] = bad
    assert.deepEqual(await get('history', 503), { status: 'unavailable', code: 'PHOENIX_UNAVAILABLE' })
  }
})

test('9,11: 100 lots/base, USD quote units and repeated cents', async (t) => {
  const { get, handlers } = rig(t)
  // Construct the decimal HTTP fields from an independent raw execution.
  const lotsPerBase = 100,
    quoteLotsPerDollar = 1000000
  const quote = 30000000,
    size = 150 / lotsPerBase
  const price = quote / quoteLotsPerDollar / size
  const traded = {
    ...fill('scaled', last, String(100 / lotsPerBase), String(-50 / lotsPerBase), String(-size)),
    price: String(price),
    fees: String(10000 / quoteLotsPerDollar),
    realizedPnl: String(((price - 18) * 100) / lotsPerBase),
  }
  handlers['trades-history'] = () => page([traded])
  const [flip, fee] = (await get('history')).rows
  assert.deepEqual(
    [flip.quantity, flip.priceUsd, flip.grossUsd, flip.impactUsd, fee.impactUsd],
    ['1.5', '20', '30', '2.000000', '-0.010000'],
  )
  handlers['trades-history'] = () => page([{ ...traded, baseLotsDelta: undefined }])
  await get('history', 503)
  handlers['trades-history'] = () => page()
  handlers.pnl = () => Array.from({ length: 97 }, (_, i) => bucket(open + i * quarter, 0, 0, 0, 0, i / 100))
  const chart = await get('performance?period=1D')
  assert.equal(chart.summary.pnlUsd, '-0.960000')
  assert.equal(chart.points[30].pnlUsd, '-0.300000')
})

test('21: separate crossing fee and reported resting cost remain distinct', async (t) => {
  const r = rig(t)
  await route(r)
  const resting = {
    ...fill('resting'),
    signature: sig(),
    fees: '0.13',
    liquidity: 'maker',
    instructionType: 'PlaceLimitOrder',
    eventIndex: 4,
  }
  r.handlers['trades-history'] = () => page([resting, { ...fill('direct'), signature: sig() }])
  r.handlers['collateral-history-v2'] = () =>
    page([flow(), { ...flow('transfer', 100000, 90), signature: sig(5) }])
  r.handlers.pnl = () => [bucket(open, 0), bucket(last, 4, 0, 0, 0.13)]
  const body = await r.get('history')
  assert.deepEqual(
    body.rows.map((r: { impactUsd: string }) => r.impactUsd),
    ['2.000000', '2.000000', '-0.130000', '-0.100000'],
  )
  assert.equal((await r.get('performance?period=1D')).summary.pnlUsd, '3.770000')
})

test('23: annual window overlap preserves an exact boundary charge once', async (t) => {
  const r = rig(t)
  const boundary = now - 365 * 86400000
  r.handlers['trades-history'] = () => page([{ ...fill('year', boundary), signature: sig() }])
  r.handlers['collateral-history-v2'] = (u) =>
    u.searchParams.has('nextCursor')
      ? page([
          { ...flow(), timestamp: boundary },
          { ...flow('deposit', 12000000, 0), balanceAfter: 12000000, timestamp: boundary - 1 },
        ])
      : page([{ ...flow(), timestamp: boundary }], 'flow-tail')
  r.handlers.pnl = (u) =>
    Number(u.searchParams.get('endTime')) === now
      ? [bucket(boundary, 1), bucket(last, 2)]
      : [bucket(boundary, 1)]
  await route(r)
  const result = await r.get('performance?period=All')
  assert.equal(result.points.length, 3)
  assert.equal(result.points[1].pnlUsd, '1.000000')
  assert.equal(result.summary.pnlUsd, '1.900000')
  assert.equal(r.calls.length, 1)
})

test('10,18: a long run of excluded portfolios returns a resumable bounded page', async (t) => {
  const { get, handlers } = rig(t)
  handlers['collateral-history-v2'] = (u) => {
    const index = Number(u.searchParams.get('nextCursor'))
    if (index === 17) return page([{ ...flow('deposit', 10, index), timestamp: last - index }])
    return page(
      [{ ...flow('deposit', 10, index), traderPdaIndex: 1, timestamp: last - index }],
      String(index + 1),
    )
  }
  const first = await get('history')
  assert.deepEqual(first.rows, [])
  assert.ok(first.coverage.reasons.includes('page_limit'))
  const tail = await get('history?cursor=' + first.nextCursor)
  assert.equal(tail.rows.length, 1)
  assert.equal(tail.nextCursor, null)
})

const examples = Array.from(
  readFileSync(new URL('./PROFILE.md', import.meta.url), 'utf8')
    .replaceAll('\r', '')
    .matchAll(/```json\n([\s\S]*?)\n```/g),
  (m) => JSON.parse(m[1]),
)
test('24: published JSON projections match the SDK-backed routes', async (t) => {
  const { get, handlers } = rig(t)
  const { baseline, effective, asOf, points, summary, coverage } = await get('performance')
  assert.deepEqual({ baseline, effective, asOf, points, summary, coverage }, examples[1])
  const empty = await get('history')
  assert.deepEqual({ rows: empty.rows, nextCursor: empty.nextCursor, coverage: empty.coverage }, examples[3])
  handlers['funding-history'] = () => ({ events: [payment(0, 'ETH', '0.50')], hasMore: false })
  assert.deepEqual(await get('history?symbol=ETH'), examples[2])
  handlers['collateral-history-v2'] = () => page([flow('deposit', 1)])
  assert.deepEqual({ coverage: (await get('history')).coverage }, examples[4])
})

test('21: both evidence streams must finish the tie at the page cap or before a failure', async (t) => {
  const r = rig(t)
  await route(r)
  const trade = { ...fill('matched'), signature: sig() }
  r.handlers.pnl = () => [bucket(open, 0), bucket(last, 4.7)]
  for (const source of ['collateral-history-v2', 'trades-history']) {
    for (const mode of ['limited', 'failed', 'complete']) {
      r.handlers['trades-history'] = () => page([trade])
      r.handlers['collateral-history-v2'] = () => page([flow()])
      const cash = source === 'collateral-history-v2'
      const newer = Array.from({ length: 399 }, (_, i) =>
        cash
          ? { ...flow('transfer', -5, 100 + i), timestamp: last + 399 - i }
          : { ...fill('newer' + i, last + 399 - i), traderPdaIndex: 1 },
      )
      const entries = [
        ...newer,
        cash ? flow() : trade,
        cash ? flow('transfer', -100000, 45) : { ...trade, fillId: 'tie' },
      ]
      r.handlers[source] = (u) => {
        if (u.searchParams.has('marketSymbol')) return page([trade])
        const offset = Number(u.searchParams.get(cash ? 'nextCursor' : 'cursor'))
        if (mode === 'failed') {
          if (offset) throw new Error('timeout')
          return page(entries.slice(399, 400), '400')
        }
        return page(
          entries.slice(offset, offset + 100),
          offset < 300 || (offset === 300 && mode === 'limited') ? String(offset + 100) : undefined,
        )
      }
      const result = await r.get('performance?period=1D')
      const filtered = await r.get('history?symbol=BTC')
      assert.equal(result.summary.verifiedAdditionalFlightCostUsd, mode === 'complete' ? '0.100000' : null)
      assert.equal(result.summary.pnlUsd, mode === 'complete' ? '4.600000' : '4.700000')
      assert.equal(
        filtered.rows.filter((x: { type: string }) => x.type === 'flight_fee').length,
        mode === 'complete' ? 1 : 0,
      )
      if (mode !== 'complete')
        for (const body of [result, filtered])
          assert.ok(
            body.coverage.flight.reasons.includes(
              mode === 'limited' ? 'evidence_limit' : 'evidence_unavailable',
            ),
          )
    }
  }
})

test('7: a later conflicting bucket does not erase a verified inception gain', async (t) => {
  const r = rig(t)
  r.handlers['collateral-history-v2'] = () =>
    page([{ ...flow('deposit', 10000000), balanceAfter: 10000000, timestamp: last - 3 * quarter + 1 }])
  r.handlers.pnl = () => [
    bucket(last - 2 * quarter, 3),
    bucket(last - quarter, 5),
    bucket(last, 12),
    bucket(last - quarter, 8),
  ]
  const result = await r.get('performance?period=All')
  assert.equal(result.baseline, 'inception')
  assert.deepEqual(
    result.points.map((p: { pnlUsd: string }) => p.pnlUsd),
    ['0.000000', '3.000000', '12.000000'],
  )
  assert.ok(result.coverage.reasons.includes('conflicting_bucket'))
})

test('17,23: nine direct costs survive the RPC cap at distinct and tied times', async (t) => {
  const r = rig(t)
  for (let n = 1; n <= 9; n++) await route(r, n)
  for (const tied of [false, true]) {
    const trades = Array.from({ length: 9 }, (_, i) => ({
      ...fill('tx' + i, last - 1 - (tied ? 0 : i)),
      signature: sig(i + 1),
    }))
    const flows = trades.map((f, i) => ({
      ...flow('transfer', -100000, i),
      signature: f.signature,
      timestamp: Date.parse(f.timestamp),
    }))
    r.handlers['trades-history'] = () => page(trades)
    r.handlers['collateral-history-v2'] = () => page(flows)
    const expected = trades.flatMap((f, i) => ['fill:' + f.fillId, 'flight:flow:0:0:80:7:' + i + ':0'])
    if (tied) expected.sort()
    for (const filter of ['', '&symbol=BTC']) {
      for (const n of [1, 30, 100]) {
        let cursor = null,
          count = 0
        const ids: string[] = []
        do {
          r.calls.length = 0
          const result = await r.get('history?limit=' + n + filter + (cursor ? '&cursor=' + cursor : ''))
          assert.ok(r.calls.length <= 8)
          ids.push(...result.rows.map((e: { id: string }) => e.id))
          cursor = result.nextCursor
          assert.ok(++count <= 20)
          if (count === 1 && n > 1) {
            assert.ok(cursor)
            assert.ok(result.coverage.flight.reasons.includes('rpc_limit'))
          }
        } while (cursor)
        assert.deepEqual(ids, expected)
      }
    }
  }
})

test('4: later pending execution cannot change an earlier verified zero', async (t) => {
  const r = rig(t)
  await route(r, 1, 0, 'plain')
  r.handlers.pnl = () => [bucket(open, 0), bucket(last - quarter, 5), bucket(last, 10)]
  r.handlers['trades-history'] = () =>
    page([
      { ...fill('pending'), liquidity: 'maker' },
      { ...fill('plain', last - quarter - 1), signature: sig() },
    ])
  const result = await r.get('performance?period=1D')
  assert.deepEqual(
    result.points.map(
      (p: { verifiedAdditionalFlightCostUsd: string | null }) => p.verifiedAdditionalFlightCostUsd,
    ),
    ['0.000000', '0.000000', null],
  )
})

test('6,7: an open bucket is not an empty account', async (t) => {
  const r = rig(t)
  r.handlers.pnl = () => [bucket(last + quarter, 12)]
  const result = await r.get('performance?period=1D')
  assert.equal(result.coverage.status, 'partial')
  assert.ok(result.coverage.reasons.includes('no_closed_observations'))
  assert.deepEqual(result.points, [])
  assert.equal(result.summary, null)
})

test('SDK inclusive seconds and a deposit before the first trading interval retain the first gain', async (t) => {
  const { handlers, get } = rig(t)
  handlers['collateral-history-v2'] = () =>
    page([{ ...flow('deposit', 10758881), balanceAfter: 10758881, timestamp: last - 4 * quarter }])
  handlers.pnl = () => [
    bucket(last - quarter, -0.0032, 0, 0, 0, 0.003463),
    bucket(last, 0.0036, 0, 0, 0, 0.017321),
  ]
  const chart = await get('performance?period=1D')
  assert.equal(chart.baseline, 'inception')
  assert.equal(chart.coverage.status, 'complete')
  assert.deepEqual(
    chart.points.map((p: { pnlUsd: string }) => p.pnlUsd),
    ['0.000000', '-0.006663', '-0.013721'],
  )
  handlers['trades-history'] = () => page([fill('earlier', last - 3 * quarter)])
  const missing = await get('performance?period=1D')
  assert.equal(missing.baseline, 'first_available')
  assert.equal(missing.coverage.status, 'partial')
})
