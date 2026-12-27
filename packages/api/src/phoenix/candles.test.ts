import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { Hono } from 'hono'
import { createPhoenixConfig, createPhoenixRoutes, createPhoenixUpstream } from './index.js'

const day = 'symbol=BTC&interval=5m&count=289&enableExternalSource=false&startTime=1797768000000&endTime=1797854400000'
const native = {
  symbol: 'BTC', timeframe: '5m', limit: '289', enableExternalSource: 'false',
  startTime: '1797768000000', endTime: '1797854400000',
}
const intervals = ['1m', '5m', '15m', '30m', '1h', '4h', '1d']

const a = {
  time: '1797768000000', open: '110', high: '190', low: '40', close: '125',
  volume: '0', volumeQuote: '12.5', tradeCount: '3',
  markOpen: '101', markHigh: '118', markLow: '95', markClose: '109',
}
const expectedA = {
  time: 1797768000000, open: 110, close: 125, high: 190, low: 40,
  volume: 0, volumeQuote: 12.5, tradeCount: 3,
  mark: { open: 101, high: 118, low: 95, close: 109 }, externalSource: null,
}
const b = { ...a, time: '1797768300000', markHigh: '112', markLow: '89' }
const expectedB = { ...expectedA, time: 1797768300000, mark: { ...expectedA.mark, high: 112, low: 89 } }
const external = { ...b, externalSource: 'binance', markHigh: '999', markLow: '1' }
const expectedExternal = {
  ...expectedB, externalSource: 'binance', mark: { ...expectedB.mark, high: 999, low: 1 },
}

type Reply = () => Response | Promise<Response>

function harness(t: TestContext, replies: Reply[], overrides: { maxCandleLimit?: number; candlesCacheTtlMs?: number } = {}) {
  const apiBase = 'https://phoenix.invalid'
  const upstream = createPhoenixUpstream(createPhoenixConfig({ apiBase, ...overrides }))
  const app = new Hono().route('/perps/phoenix', createPhoenixRoutes({ upstream }))
  const calls: unknown[] = []
  let index = 0
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit = {}) => {
    const { origin, pathname, searchParams } = new URL(url)
    calls.push([init.method ?? 'GET', origin, pathname, [...searchParams].sort()])
    assert.equal(origin, apiBase)
    assert.equal(init.method ?? 'GET', 'GET')
    if (pathname === '/exchange/markets') return Response.json([{ symbol: 'BTC', marketStatus: 'active' }])
    assert.equal(pathname, '/candles')
    const reply = replies[index++]
    assert.ok(reply, 'unexpected candle fetch')
    return reply()
  })

  async function check(query: string, body: unknown, status = 200) {
    const response = await app.request('/perps/phoenix/candles?' + query)
    assert.equal(response.status, status)
    assert.deepEqual(await response.json(), body)
  }

  function expectReads(...queries: Record<string, string>[]) {
    assert.deepEqual(calls, [
      ['GET', apiBase, '/exchange/markets', []],
      ...queries.map(query => ['GET', apiBase, '/candles', Object.entries(query).sort()]),
    ])
  }
  return { check, expectReads, calls }
}

for (const symbol of ['BTC', 'btc-perp', '%20btc-perp%20']) {
  test(`signed-out day marks forward the exact native window for ${symbol}`, async t => {
    const { check, expectReads } = harness(t, [() => Response.json([a])])
    await check(day.replace('BTC', symbol), [expectedA])
    expectReads(native)
  })
}

for (const [suffix, limit] of [
  ['', '100'], ['&count=499', '499'], ['&count=500', '500'], ['&count=501', '500'],
  ['&count=0', '100'], ['&count=-1', '100'], ['&count=bad', '100'], ['&count=18.9', '18'],
  ['&limit=17', '17'], ['&count=18&limit=17', '18'], ['&count=bad&limit=17', '100'],
  ['&startTime=&endTime=%20&enableExternalSource=%20', '100'],
]) {
  test(`legacy candle query symbol=BTC${suffix} uses 1h and limit ${limit}`, async t => {
    const { check, expectReads } = harness(t, [() => Response.json([])])
    await check('symbol=BTC' + suffix, [])
    expectReads({ symbol: 'BTC', timeframe: '1h', limit })
  })
}

for (const timeframe of intervals) {
  test(`accepts ${timeframe} and respects the configured candle cap`, async t => {
    const { check, expectReads } = harness(t, [() => Response.json([])], { maxCandleLimit: 20 })
    await check(`symbol=BTC&interval=${timeframe}&count=21`, [])
    expectReads({ symbol: 'BTC', timeframe, limit: '20' })
  })
}

test('invalid candle syntax fails before any provider read', async t => {
  const { check, calls } = harness(t, [])
  await check('interval=5m', { error: 'Missing or invalid symbol' }, 400)
  await check('symbol=BTC/USDT', { error: 'Missing or invalid symbol' }, 400)
  await check('symbol=BTC&interval=2m', {
    error: 'Unsupported Phoenix candle interval', code: 'UNSUPPORTED_INTERVAL', supportedIntervals: intervals,
  }, 400)
  assert.deepEqual(calls, [])
})

test('an unknown market stops after the catalog read', async t => {
  const { check, expectReads } = harness(t, [])
  await check('symbol=ETH', { error: 'Phoenix market not found' }, 404)
  expectReads()
})

const { markHigh, ...withoutHigh } = a
const { markOpen, markLow, markClose, ...withoutMarks } = withoutHigh
const { volume, volumeQuote, tradeCount, ...withoutVolume } = a
const { close, ...withoutClose } = a
const nullHigh = { ...expectedA, mark: { ...expectedA.mark, high: null } }

for (const [name, rows, expected] of [
  ['empty history', [], []],
  ['independent trade and mark extremes', [a, b], [expectedA, expectedB]],
  ['null mark high', [{ ...a, markHigh: null }], [nullHigh]],
  ['missing mark high', [withoutHigh], [nullHigh]],
  ['invalid mark open', [{ ...a, markOpen: 'bad' }], [{ ...expectedA, mark: { ...expectedA.mark, open: null } }]],
  ['missing mark low', [{ ...a, markLow: undefined }], [{ ...expectedA, mark: { ...expectedA.mark, low: null } }]],
  ['null mark close', [{ ...a, markClose: null }], [{ ...expectedA, mark: { ...expectedA.mark, close: null } }]],
  ['zero mark high', [{ ...a, markHigh: 0 }], [{ ...expectedA, mark: { ...expectedA.mark, high: 0 } }]],
  ['absent marks', [withoutMarks], [{ ...expectedA, mark: { open: null, high: null, low: null, close: null } }]],
  ['absent volumes and count', [withoutVolume], [{ ...expectedA, volumeQuote: null, tradeCount: null }]],
  ['invalid volume', [{ ...a, volume: 'bad' }], [expectedA]],
  ['positive volume', [{ ...a, volume: '2.5' }], [{ ...expectedA, volume: 2.5 }]],
  ['seconds timestamp', [{ ...a, time: 1797768000 }], [{ ...expectedA, time: 1797768000 }]],
  ['missing trade close', [withoutClose, b], [expectedB]],
  ['other invalid trade fields', [{ ...a, open: null }, b, { ...a, high: 'bad' }, { ...a, low: undefined }], [expectedB]],
  ['invalid timestamp', [a, { ...b, time: 'bad' }], [expectedA]],
  ['out-of-order duplicates', [b, a, a], [expectedB, expectedA, expectedA]],
  ['external and inclusive end rows', [a, b, external, { ...a, time: native.endTime }],
    [expectedA, expectedB, expectedExternal, { ...expectedA, time: 1797854400000 }]],
  ['external row without a native counterpart', [a, external], [expectedA, expectedExternal]],
] as const) {
  test(`native window preserves the provider evidence for ${name}`, async t => {
    const { check, expectReads } = harness(t, [() => Response.json(rows)])
    await check(day, expected)
    expectReads(native)
  })
}

test('the request limit does not truncate the provider response', async t => {
  const { check, expectReads } = harness(t, [() => Response.json([a, b])])
  await check(day.replace('count=289', 'count=1'), [expectedA, expectedB])
  expectReads({ ...native, limit: '1' })
})

for (const [name, fail, status, body] of [
  ['429', () => Response.json({ error: 'slow down' }, { status: 429 }),
    429, { error: 'slow down', upstreamStatus: 429 }],
  ['503', () => Response.json({ error: 'temporarily unavailable' }, { status: 503 }),
    502, { error: 'temporarily unavailable', upstreamStatus: 503 }],
  ['transport error', () => { throw new Error('connection lost') },
    502, { error: 'Phoenix candles unavailable' }],
] as const) {
  test(`candle ${name} is reported and the identical request can immediately recover`, async t => {
    const { check, expectReads } = harness(t, [fail, () => Response.json([a])])
    await check(day, body, status)
    await check(day, [expectedA])
    expectReads(native, native)
  })
}

function deferredResponse() {
  let resolve!: (response: Response) => void
  const pending = new Promise<Response>(done => { resolve = done })
  return { reply: () => pending, resolve }
}

for (const chartFirst of [true, false]) {
  test(`overlapping sources stay isolated when ${chartFirst ? 'chart' : 'native'} finishes first`, async t => {
    const marks = deferredResponse()
    const chart = deferredResponse()
    const { check, expectReads } = harness(t, [marks.reply, chart.reply])
    const chartQuery = day.replace('false', 'true')
    const chartParams = { ...native, enableExternalSource: 'true' }
    const readMarks = () => check(day, [expectedA])
    const readChart = () => check(chartQuery, [expectedExternal])
    const marksResult = readMarks()
    await flush() // Let the catalog resolve and hold the first candle fetch open.
    const chartResult = readChart()
    await flush()
    expectReads(native, chartParams)
    if (chartFirst) {
      chart.resolve(Response.json([external]))
      await chartResult
      marks.resolve(Response.json([a]))
      await marksResult
    } else {
      marks.resolve(Response.json([a]))
      await marksResult
      chart.resolve(Response.json([external]))
      await chartResult
    }
    await readMarks()
    await readChart()
    expectReads(native, chartParams)
  })
}

test('each bound isolates cached windows and the original expires exactly at its configured TTL', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1797854400000 })
  const candlesCacheTtlMs = 2500
  const { check, expectReads } = harness(t, [
    () => Response.json([a]), () => Response.json([b]), () => Response.json([a, b]), () => Response.json([]),
  ], { candlesCacheTtlMs })
  const laterStart = { ...native, startTime: '1797768300000' }
  const earlierEnd = { ...native, endTime: '1797854100000' }
  await check(day, [expectedA])
  await check(day.replace(native.startTime, laterStart.startTime), [expectedB])
  await check(day.replace(native.endTime, earlierEnd.endTime), [expectedA, expectedB])
  t.mock.timers.tick(candlesCacheTtlMs - 1)
  await check(day, [expectedA])
  expectReads(native, laterStart, earlierEnd)
  t.mock.timers.tick(1)
  await check(day, [])
  expectReads(native, laterStart, earlierEnd, native)
})
