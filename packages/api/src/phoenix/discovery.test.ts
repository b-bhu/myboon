import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate as flush } from 'node:timers/promises'
import { Hono } from 'hono'
import { createPhoenixConfig, createPhoenixRoutes, createPhoenixUpstream, type PhoenixUpstream } from './index.js'
import { catalog, key, minute, ranking, stats } from './discovery-data.js'
import { type Discovery, discovery } from './discovery.js'
import { PhoenixUpstreamError } from './upstream.js'

const fixture = JSON.parse(readFileSync(new URL('./discovery.fixture.json', import.meta.url), 'utf8')) as {
  start: number
  end: number
  markets: {
    symbol: string
    marketPubkey: string
    metadata: { name: string }
    baseLotsDecimals: number
    statsSnapshot: { openInterestBaseLots: string }
  }[]
  batch: {
    symbol: string
    mark_price: number
    open_interest: number
    eight_hour_funding_rate: number
    current_funding_rate: number
    annualized_funding_rate: number
    timestamp_ms: string
  }[]
  views: {
    symbol: string
    fundingPeriodSeconds: number
    fundingIntervalSeconds: number
    currentFundingRatePercentage: number
    openInterest: { ui: string }
    markPrice: { price: number }
  }[]
}
const T = Date.parse('2026-12-21T12:37:00Z'),
  now = T + 42000
const path = '/perps/phoenix/discovery'
type Payload = NonNullable<Awaited<ReturnType<Discovery['read']>>>
type Market = Payload['markets'][number]
function clock(t: TestContext, start = now) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: start })
  return async (ms: number, step = 100) => {
    for (let i = 0; i < ms; i += step) {
      t.mock.timers.tick(Math.min(ms - i, step))
      await flush()
    }
  }
}
function app(upstream: PhoenixUpstream) {
  const routes = new Hono().route('/perps/phoenix', createPhoenixRoutes({ upstream }))
  return {
    routes,
    read: async () => {
      const r = await routes.request(path)
      assert.equal(r.status, 200)
      return r.json() as Promise<Payload>
    },
  }
}
function minutes(end = T) {
  return Array.from({ length: 1442 }, (_, i) => ({
    time: end + (i - 1441) * 60000,
    markClose: i === 0 ? 200 : i === 720 ? 80 : i === 1080 ? 100 : i === 1440 ? 110 : i === 1441 ? 999 : 101,
    volumeQuote: i === 0 || i === 1441 ? 1e12 : i <= 720 ? 1 : i <= 1080 ? 2 : 3,
    volume: 5000,
    close: 50000,
  }))
}

test('completed minutes, three distinct baselines, gaps, conflicting duplicates and no leakage', () => {
  const rows = minutes()
  const result = ranking([...rows.reverse(), ...rows], T)
  assert.deepEqual(result.windows, {
    '6h': { changePct: 10, volumeUsd: 1080, coverage: 'complete' },
    '12h': { changePct: 37.5, volumeUsd: 1800, coverage: 'complete' },
    '24h': { changePct: -45, volumeUsd: 2520, coverage: 'complete' },
  })
  assert.equal(result.markSeries.length, 25)
  assert.equal(result.markSeries.at(-1), 110)
  assert.deepEqual(
    [7, 13, 25].map((n) => result.markSeries.at(-n)),
    [100, 80, 200],
  )
  const original = minutes()
  const omit = (i: number) =>
    ranking(
      original.filter((_, j) => j !== i),
      T,
    ).windows['6h']
  assert.deepEqual(omit(1080), { coverage: 'partial', volumeUsd: 1080, changePct: null })
  assert.deepEqual(omit(1440), { coverage: 'partial', volumeUsd: null, changePct: null })
  assert.deepEqual(omit(1300), { coverage: 'partial', volumeUsd: null, changePct: 10 })
  const broken = (i: number, change: object) =>
    ranking([...original, { ...original[i], ...change }], T).windows['6h']
  assert.deepEqual(broken(1320, { markClose: 102 }), { coverage: 'partial', volumeUsd: 1080, changePct: 10 })
  assert.equal(broken(1270, { volumeQuote: 0 }).volumeUsd, null)
  original[1080].markClose = 0
  assert.equal(ranking(original, T).windows['6h'].changePct, null)
  assert.equal(ranking([], T).windows['6h'].coverage, 'missing')
  assert.equal(ranking(original, T, T - minute * 10).windows['6h'].volumeUsd, null)
  assert.equal(ranking([{ time: T + 1, markClose: 10 }], T).windows['6h'].coverage, 'missing')
})

test('real catalog and batch via public HTTP route; independent OI lots and funding percentages', async (t) => {
  clock(t, fixture.end)
  const up = createPhoenixUpstream(createPhoenixConfig())
  assert.equal(up.config.journalPath, undefined)
  const calls: string[] = []
  const data = [...fixture.markets, { symbol: 'NEW', marketPubkey: 'new-id', marketStatus: 'paused' }]
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(new Headers(init.headers).has('Authorization'), false)
    const p = new URL(url).pathname
    calls.push(p)
    if (p === '/v1/view/exchange/markets') return Response.json(data)
    if (p === '/v1/markets/stats/latest') return Response.json({ markets: fixture.batch })
    return Response.json([])
  })
  const { markets } = await app(up).read()
  assert.deepEqual(calls.slice(0, 2), ['/v1/view/exchange/markets', '/v1/markets/stats/latest'])
  assert.equal(markets.length, 9)
  const by = (n: string) => markets.find((x) => x.venueSymbol === n)!
  for (const [n, name, cls, lev] of [
    ['BTC', 'Bitcoin', 'crypto', 40],
    ['kBONK', 'Bonk', 'crypto', 10],
    ['AAPL', 'Apple', 'stocks', 20],
    ['USDJPY', 'Yen', 'fx', 100],
    ['GOLD', 'Gold', 'commodities', 25],
  ] as const) {
    const m = by(n)
    assert.deepEqual([m.name, m.assetClass, m.maxLeverage, m.marketStatus], [name, cls, lev, 'active'])
  }
  assert.equal(by('kBONK').symbol, 'KBONK-PERP')
  assert.equal(by('BTC').marketId, 'phoenix:AXFz1MuzMUBHi5UKJuK3FDCQ73o3rSzubGU2mPr4LLU7')
  assert.equal(by('BTC').isolatedOnly, false)
  assert.equal(by('kBONK').displaySymbol, 'kBONK')
  assert.equal(by('USDJPY').displaySymbol, 'USD/JPY')
  assert.equal(by('NEW').marketStatus, 'paused')
  assert.equal(by('NEW').assetClass, 'unknown')
  assert.equal(by('NEW').statsAsOfMs, null)
  assert.equal(by('NEW').isolatedOnly, null)
  for (const ref of fixture.views) {
    const row = by(ref.symbol),
      m = fixture.markets.find((r) => r.symbol === ref.symbol)!
    const base = Number(m.statsSnapshot.openInterestBaseLots) / 10 ** m.baseLotsDecimals
    assert.equal(base, Number(ref.openInterest.ui))
    assert.equal(row.openInterestUsd, base * row.latestMark!)
    assert.equal(row.statsAsOfMs, 1797958349000)
    if (['AAPL', 'ETH', 'kBONK'].includes(ref.symbol)) {
      assert.equal(row.latestMark, ref.markPrice.price)
      const expected = ref.currentFundingRatePercentage * (ref.fundingPeriodSeconds / ref.fundingIntervalSeconds)
      assert.ok(Math.abs(row.funding8hPct! - expected) < 1e-14)
    }
  }
  assert.equal(by('NEAR').funding8hPct, -0.00824600340957)
  assert.equal(by('USDJPY').funding8hPct, 0)
  assert.equal(by('AAPL').funding8hPct!.toFixed(4), '0.0047')
  assert.equal(by('NEAR').funding8hPct!.toFixed(4), '-0.0082')
  assert.equal(by('BTC').funding8hPct, 0.00993540080143)
})

test('malformed, ambiguous and missing metadata do not manufacture values', () => {
  const a = { symbol: 'kBONK', marketPubkey: 'A', leverageTiers: [{ maxLeverage: 2 }, { maxLeverage: 15 }, null] }
  const b = { symbol: 'KBONK', marketPubkey: 'B' }
  const rows = catalog([a, b], now)
  assert.ok(rows.every((x) => x.ambiguous))
  assert.equal(rows[0].details.maxLeverage, 15)
  assert.throws(() => catalog([a, a], now))
  assert.throws(() => catalog([], now))
  assert.throws(() =>
    catalog(
      Array.from({ length: 257 }, (_, i) => ({ ...a, marketPubkey: String(i) })),
      now,
    ),
  )
  const item = { timestamp_ms: String(now), symbol: 'USD/JPY', open_interest: 0, eight_hour_funding_rate: 0 }
  const live = (...markets: unknown[]) => stats({ markets }, now).get('USDJPY')
  assert.equal(live(item)?.openInterestUsd, null)
  assert.equal(live({ ...item, mark_price: 150 })?.openInterestUsd, 0)
  assert.equal(live({ ...item, mark_price: 150, open_interest: -1 })?.openInterestUsd, null)
  assert.equal(live({ ...item, timestamp_ms: now + 1 }), undefined)
  assert.equal(live({ ...item, timestamp_ms: 'broken' }), undefined)
  assert.equal(live(item, item), undefined)
  assert.equal(live({ ...item, mark_price: null, eight_hour_funding_rate: null }), undefined)
  assert.equal(live({ ...item, mark_price: 100, eight_hour_funding_rate: '4%' })?.funding8hPct, null)
})

function rig(count = 1, policy: Parameters<typeof createPhoenixConfig>[0] = {}) {
  const up = createPhoenixUpstream(createPhoenixConfig(policy))
  const config = {
    count,
    delay: 100,
    failCatalog: false,
    failStats: false,
    omit: -1,
    failSymbol: -1,
    rateLimit: false,
    firstError: 0,
    relist: false,
    stale: false,
  }
  const calls = { catalog: 0, batch: 0, history: 0, active: 0, peak: 0, starts: [] as number[] }
  const rows = Array.from({ length: count }, (_, i) => ({
    ...fixture.markets[i % fixture.markets.length],
    symbol: 'SYM' + i,
    marketPubkey: 'pubkey' + String(i).padStart(36, '0'),
  }))
  up.fetchJson = async <R>(path: string) => {
    const wait = async (n = 100) => new Promise<void>((resolve) => setTimeout(resolve, n))
    if (path === '/v1/view/exchange/markets') {
      calls.catalog++
      await wait()
      if (config.failCatalog) throw Error('timeout')
      return rows.map((r, i) => (config.relist && i === 0 ? { ...r, marketPubkey: 'relisted' } : r)) as R
    }
    if (path === '/v1/markets/stats/latest') {
      calls.batch++
      await wait()
      if (config.failStats) throw Error('timeout')
      return {
        markets: rows
          .map((r, i) => ({
            symbol: r.symbol,
            timestamp_ms: String(config.stale ? now : Date.now()),
            mark_price: 112 + i,
            open_interest: 50,
            eight_hour_funding_rate: 0.008,
          }))
          .filter((_, i) => i !== config.omit),
      } as R
    }
    const u = new URL('https://fixture.test' + path)
    const index = Number(u.pathname.slice('/v1/candles/SYM'.length))
    const end = Number(u.searchParams.get('endTime'))
    assert.equal(u.searchParams.get('timeframe'), '1m')
    assert.equal(u.searchParams.get('enableExternalSource'), 'false')
    assert.equal(Number(u.searchParams.get('startTime')), end - 1441 * 60000)
    calls.history++
    calls.starts.push(Date.now())
    calls.peak = Math.max(calls.peak, ++calls.active)
    await wait(config.delay)
    calls.active--
    if (config.firstError && calls.history === 1)
      throw new PhoenixUpstreamError(config.firstError, '', config.firstError === 429 ? '1' : null)
    if (config.rateLimit) throw new PhoenixUpstreamError(429, '', '25')
    if (config.failSymbol === index) throw Error('timeout')
    const candles = minutes(end)
    if (index === 1)
      for (const row of candles) {
        row.volumeQuote = 0
        row.markClose = 100
      }
    if (index === 2) {
      for (const row of candles) row.volumeQuote = 100
      candles[1440].markClose = 50
    }
    return candles as R
  }
  return { ...app(up), config, calls, up }
}

for (const readers of [1, 100])
  test('public discovery load, recovery and restart with ' + readers + ' readers', async (t) => {
    const advance = clock(t)
    const { read, calls, config, up } = rig(124)
    const started = performance.now()
    const pending = Promise.all(Array.from({ length: readers }, () => read()))
    await advance(100)
    const [cold] = await pending
    const coldMs = performance.now() - started
    assert.equal(cold.comparisonAsOfMs, null)
    assert.equal(cold.markets[0].latestMark, 112)
    assert.ok(
      cold.markets.every(
        (m) =>
          m.markSeries.length === 25 &&
          m.markSeries.every((x) => x === null) &&
          m.windows['24h'].coverage === 'missing',
      ),
    )
    assert.equal(calls.batch, 1)
    assert.equal(calls.catalog, 1)
    assert.equal(calls.history, 1)
    await advance(50_000)
    const full = await read()
    assert.equal(full.comparisonAsOfMs, T)
    assert.equal(full.markets.length, 124)
    assert.ok(full.markets.every((m) => Object.values(m.windows).every((x) => x.coverage === 'complete')))
    assert.equal(full.markets[0].markSeries[24], 110)
    assert.equal(full.markets[0].latestMark, 112)
    assert.equal(calls.history, 124)
    assert.ok(calls.peak <= 4)
    assert.ok(calls.starts.every((x, i) => i === 0 || x - calls.starts[i - 1] >= 400))
    const times = []
    const bytes = Buffer.byteLength(JSON.stringify(full))
    for (let i = 0; i < 100; i++) {
      const start = performance.now()
      await read()
      times.push(performance.now() - start)
    }
    const p95 = times.sort((a, b) => a - b)[94]
    const start = performance.now()
    await Promise.all(Array.from({ length: readers }, () => read()))
    const concurrent = performance.now() - start
    assert.equal(calls.history, 124)
    console.log({
      readers,
      coldMs,
      concurrent,
      p95,
      bytes,
      history: calls.history,
      batch: calls.batch,
      catalog: calls.catalog,
    })
    assert.ok(p95 <= 250)
    assert.ok(bytes <= 512 * 1024)
    assert.equal(discovery(up), discovery(up))
    if (readers === 1) {
      config.failSymbol = 3
      config.omit = 4
      await advance(80_000)
      assert.equal((await read()).comparisonAsOfMs, T)
      await advance(50_000)
      const degraded = await read()
      assert.equal(degraded.comparisonAsOfMs, T + 120000)
      assert.equal(degraded.markets[3].windows['6h'].coverage, 'missing')
      assert.equal(degraded.markets[2].windows['6h'].coverage, 'complete')
      assert.equal(degraded.markets[4].statsFreshness, 'missing')
      assert.equal(calls.history, 249)
      config.failSymbol = -1
      config.omit = -1
      await advance(120000)
      const recovered = await read()
      assert.equal(calls.history, 373)
      assert.ok(
        recovered.markets.every((m) => m.statsFreshness === 'fresh' && m.windows['24h'].coverage === 'complete'),
      )
      const restart = rig(124)
      const first = restart.read()
      await advance(100)
      assert.equal((await first).comparisonAsOfMs, null)
      await advance(50000)
      assert.equal(restart.calls.history, 124)
      assert.ok((await restart.read()).markets.every((m) => m.windows['24h'].coverage === 'complete'))
    }
  })

test('one consumer response supports pinned, saved and movers views without additional market requests', async (t) => {
  const advance = clock(t)
  const { read, config, calls } = rig(4)
  config.failSymbol = 3
  const pending = read()
  await advance(3000)
  await pending
  const { markets } = await read()
  function select(
    w: '6h' | '12h' | '24h' = '24h',
    tab: 'markets' | 'movers' | 'saved' = 'markets',
    direction: 'both' | 'gainers' | 'losers' = 'both',
    min = 0,
  ) {
    const val = (m: Market) =>
      tab === 'movers' ? Math.abs(m.windows[w].changePct!) : (m.windows[w].volumeUsd ?? -1)
    return markets
      .filter((m) => {
        const { volumeUsd, changePct } = m.windows[w]
        if (tab === 'saved' && !['SYM1', 'SYM2'].includes(m.venueSymbol)) return false
        if (min > 0 && (volumeUsd === null || volumeUsd < min)) return false
        if (changePct === null) return tab !== 'movers' && direction === 'both'
        return direction === 'both' || (direction === 'gainers' ? changePct > 0 : changePct < 0)
      })
      .sort((a, b) => val(b) - val(a))
      .map((x) => x.venueSymbol)
  }
  assert.deepEqual(select(), ['SYM2', 'SYM0', 'SYM1', 'SYM3'])
  assert.deepEqual(select('24h', 'saved'), ['SYM2', 'SYM1'])
  assert.deepEqual(select('6h', 'movers'), ['SYM2', 'SYM0', 'SYM1'])
  assert.equal(markets[2].windows['6h'].changePct, -50)
  assert.deepEqual(select('6h', 'markets', 'gainers'), ['SYM0'])
  assert.deepEqual(select('6h', 'markets', 'losers'), ['SYM2'])
  assert.deepEqual(select('6h', 'markets', 'both', 36000), ['SYM2'])
  assert.deepEqual(select('12h', 'markets', 'both', 100000), [])
  assert.deepEqual(select('24h', 'markets', 'both', 100000), ['SYM2'])
  assert.deepEqual(select('24h', 'markets', 'both', 1000000), [])
  const search = (query: string) =>
    markets.filter((m) => [m.name, m.displaySymbol, m.symbol].some((s) => key(s).includes(key(query))))
  assert.equal(search('sym-2')[0].assetClass, 'stocks')
  assert.equal(search('apple')[0].venueSymbol, 'SYM2')
  assert.equal(key('USD/JPY'), key('USDJPY-PERP'))
  assert.equal(markets.filter((m) => m.assetClass === 'crypto').length, 3)
  const sorted = (metric: (m: Market) => number | null) =>
    [...markets].sort((a, b) => (metric(b) ?? -Infinity) - (metric(a) ?? -Infinity)).map((m) => m.venueSymbol)
  assert.deepEqual(
    sorted((m) => m.latestMark),
    ['SYM3', 'SYM2', 'SYM1', 'SYM0'],
  )
  assert.deepEqual(
    sorted((m) => m.openInterestUsd),
    ['SYM3', 'SYM2', 'SYM1', 'SYM0'],
  )
  assert.deepEqual(
    sorted((m) => m.funding8hPct),
    ['SYM0', 'SYM1', 'SYM2', 'SYM3'],
  )
  assert.deepEqual(
    sorted((m) => m.maxLeverage),
    ['SYM0', 'SYM3', 'SYM2', 'SYM1'],
  )
  assert.deepEqual(
    sorted((m) => m.windows['6h'].changePct),
    ['SYM0', 'SYM1', 'SYM2', 'SYM3'],
  )
  assert.deepEqual(
    markets.map((m) => m.openInterestUsd),
    [5600, 5650, 5700, 5750],
  )
  assert.deepEqual(
    markets.map((m) => m.latestMark),
    [112, 113, 114, 115],
  )
  assert.equal(calls.history, 5)
})

test('source times survive failure, rolling data expires, 503 is retryable and recovery is complete', async (t) => {
  const advance = clock(t)
  const { read, routes, config } = rig()
  const cold = read()
  await advance(500)
  const first = await cold
  const source = first.markets[0].statsAsOfMs!
  config.failCatalog = true
  config.failStats = true
  config.failSymbol = 0
  await advance(source + 30000 - Date.now())
  assert.equal((await read()).markets[0].statsFreshness, 'fresh')
  await advance(1)
  let row = (await read()).markets[0]
  assert.equal(row.statsFreshness, 'stale')
  assert.equal(row.statsAsOfMs, source)
  await advance(90000)
  row = (await read()).markets[0]
  assert.equal(row.statsFreshness, 'missing')
  assert.equal(row.openInterestUsd, null)
  assert.equal(row.funding8hPct, null)
  await advance(T + 300000 - Date.now())
  assert.equal((await read()).comparisonAsOfMs, T)
  await advance(1)
  const expired = await read()
  assert.equal(expired.comparisonAsOfMs, null)
  assert.deepEqual(expired.markets[0].windows['6h'], { changePct: null, volumeUsd: null, coverage: 'missing' })
  assert.ok(expired.markets[0].markSeries.every((m) => m === null))
  await advance(60000)
  assert.equal((await read()).catalogFreshness, 'stale')
  assert.equal((await read()).catalogAsOfMs, first.catalogAsOfMs)
  await advance(1500000, 500)
  const p = routes.request(path)
  await advance(200)
  const response = await p
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('Retry-After'), '5')
  assert.equal((await response.json()).retryable, true)
  config.failCatalog = false
  config.failStats = false
  config.failSymbol = -1
  await advance(80000)
  const recovered = await read()
  assert.equal(recovered.catalogFreshness, 'fresh')
  assert.equal(recovered.markets[0].statsFreshness, 'fresh')
  assert.equal(recovered.markets[0].windows['24h'].coverage, 'complete')
})

test('429 stops the entire shared sweep, then the full catalog recovers in one cycle', async (t) => {
  const advance = clock(t)
  const { config, calls, read } = rig(124)
  config.rateLimit = true
  const first = read()
  await advance(2000)
  await first
  config.rateLimit = false
  assert.equal(calls.history, 1)
  await advance(23000)
  assert.equal(calls.history, 1)
  assert.equal(calls.batch, 1)
  assert.equal((await read()).comparisonAsOfMs, null)
  await advance(53000)
  assert.equal(calls.history, 125)
  assert.ok((await read()).markets.every((m) => m.windows['24h'].coverage === 'complete'))
})

test('late candles and stale batch do not migrate to a replacement listing', async (t) => {
  const advance = clock(t)
  const { read, config } = rig(1, { discovery: { catalogFreshMs: 1000 } })
  config.delay = 4000
  const initial = read()
  await advance(500)
  const original = await initial
  config.relist = true
  config.stale = true
  await advance(5500)
  const updated = await read()
  assert.notEqual(original.markets[0].marketId, updated.markets[0].marketId)
  assert.equal(updated.comparisonAsOfMs, null)
  assert.equal(updated.markets[0].latestMark, null)
  assert.equal(updated.markets[0].windows['24h'].volumeUsd, null)
  config.delay = 100
  await advance(120000)
  const next = await read()
  assert.equal(next.markets[0].windows['6h'].coverage, 'partial')
  assert.equal(next.markets[0].markSeries.filter((n) => n !== null).length, 1)
  assert.equal(next.markets[0].windows['6h'].changePct, null)
})

test('many moving cutoffs keep one summary per id and no query cache', async (t) => {
  const advance = clock(t)
  const { read, up, calls } = rig(2)
  const first = read()
  await advance(3000)
  await first
  const service = discovery(up)
  for (let i = 1; i <= 30; i++) {
    await advance(120000, 500)
    const snapshot = await read()
    assert.equal(snapshot.markets.length, 2)
    assert.equal(snapshot.comparisonAsOfMs, T + i * 120000)
    assert.equal(service['snapshot']?.values.size, 2)
    assert.equal(service['live'].size, 2)
    assert.equal(service['rows'].length, 2)
  }
  assert.equal(calls.history, 62)
})

test('legacy list, symbol, status and candles retain their original contract', async () => {
  const up = createPhoenixUpstream(createPhoenixConfig())
  const cache = { fetchedAt: now, expiresAt: now + 1000 }
  const market = { symbol: 'BTC', marketStatus: 'active' }
  up.getRawMarkets = async () => ({ ...cache, data: [market] })
  up.getMarketByVenueSymbol = async () => ({ market, fetchedAt: now })
  up.getMarketStats = async () =>
    new Map([
      ['BTC', { symbol: 'BTC', markPrice: 120, openInterest: 5, fundingRate: -0.1234, receivedAt: now }],
    ]) as Awaited<ReturnType<typeof up.getMarketStats>>
  up.getExchangeSnapshot = async () => ({ ...cache, data: { exchange: { active: true }, slot: 123 } })
  up.getCandles = async () => ({
    ...cache,
    data: [{ open: 1, high: 2, low: 1, close: 2, time: T, markClose: 20 }],
  })
  const { routes } = app(up)
  const get = async (s: string) => {
    const res = await routes.request('/perps/phoenix/' + s)
    assert.equal(res.status, 200)
    return res.json()
  }
  assert.equal((await get('markets'))[0].fundingRate, -0.1234)
  assert.equal((await get('markets/BTC')).fundingRate, -0.1234)
  assert.equal((await get('status')).active, true)
  assert.equal((await get('candles?symbol=BTC'))[0].close, 2)
})

test('ambiguous ticker stays visible with neither guessed history nor guessed stats; only vetted venue artwork is served', async (t) => {
  clock(t)
  const logo = 'https://phoenixcdn.trade/logos/XYZ/' + 'a'.repeat(64) + '.svg'
  const up = createPhoenixUpstream(createPhoenixConfig())
  let requests = 0
  const rows = [
    { symbol: 'xyz', marketPubkey: 'listing1', metadata: { logoUri: logo } },
    {
      symbol: 'XYZ',
      marketPubkey: 'listing2',
      metadata: { logoUri: logo.replace('phoenixcdn.trade', 'unknown.test') },
    },
  ]
  up.fetchJson = async <R>(path: string) => {
    requests++
    if (path.includes('/exchange/markets')) return rows as R
    return { markets: [{ symbol: 'XYZ', timestamp_ms: String(now), mark_price: 40 }] } as R
  }
  const { read, routes } = app(up)
  const result = await read()
  assert.equal(result.markets.length, 2)
  assert.equal(requests, 2)
  assert.ok(result.markets.every((m) => m.statsAsOfMs === null && m.windows['6h'].coverage === 'missing'))
  assert.equal(result.markets[1].iconPath, null)
  const logos: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    logos.push(url)
    return new Response('<svg />', { headers: { 'Content-Type': 'image/svg+xml' } })
  })
  assert.equal((await routes.request(result.markets[0].iconPath!)).status, 200)
  assert.equal((await routes.request(path + '/icons/listing2')).status, 404)
  assert.deepEqual(logos, [logo])
})

test('upstream Retry-After response is preserved, timed out history never stalls live rows', async (t) => {
  const up = createPhoenixUpstream(createPhoenixConfig({ requestTimeoutMs: 10 }))
  const fake = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('', { status: 429, headers: { 'Retry-After': '30' } }),
  )
  await assert.rejects(
    up.fetchJson('/v1/markets/stats/latest'),
    (e: unknown) => e instanceof PhoenixUpstreamError && e.retryAfter === '30',
  )
  fake.mock.mockImplementation(async (_url: unknown, init: RequestInit = {}) => {
    if (String(_url).includes('/exchange/markets')) return Response.json(fixture.markets.slice(0, 1))
    if (String(_url).includes('/stats/latest'))
      return Response.json({ markets: [{ ...fixture.batch[0], timestamp_ms: String(Date.now()) }] })
    return new Promise<Response>((_, reject) =>
      init.signal?.addEventListener('abort', () => reject(Error('timeout'))),
    )
  })
  const { read } = app(up)
  const first = await read()
  assert.equal(first.markets[0].statsFreshness, 'fresh')
  await new Promise((r) => setTimeout(r, 25))
  assert.equal((await read()).comparisonAsOfMs, null)
})

for (const code of [429, 503])
  test('one early ' + code + ' recovers all 124 listings before the next cycle', async (t) => {
    const advance = clock(t)
    t.mock.method(Math, 'random', () => 0.1)
    const { config, calls, read } = rig(124)
    config.firstError = code
    const cold = read()
    await advance(60_000)
    await cold
    const ready = await read()
    assert.equal(ready.markets.filter((m) => m.windows['24h'].coverage === 'complete').length, 124)
    assert.equal(calls.history, 125)
    assert.ok(calls.starts.every((x, i) => !i || x - calls.starts[i - 1] >= 400))
    if (code === 429) assert.ok(calls.starts[1] - calls.starts[0] >= 1100)
    else assert.equal(ready.comparisonAsOfMs, T)
  })

test('external candles cannot contribute or invalidate a native sample at the same timestamp', () => {
  const native = minutes()
  const foreign = { ...native[1440], externalSource: 'binance', markClose: 5000, volumeQuote: 1_000_000 }
  const mixed = ranking([foreign, ...native], T)
  assert.deepEqual(mixed, ranking(native, T))
  const gap = ranking([...native.slice(0, 1440), foreign], T)
  assert.equal(gap.markSeries.at(-1), null)
  assert.deepEqual(gap.windows['6h'], { changePct: null, volumeUsd: null, coverage: 'partial' })
})
