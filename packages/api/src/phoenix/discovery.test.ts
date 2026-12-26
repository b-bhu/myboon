import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate as flush } from 'node:timers/promises'
import { Hono } from 'hono'
import {
  createPhoenixConfig,
  createPhoenixRoutes,
  createPhoenixUpstream,
  type PhoenixUpstream,
} from './index.js'
import { catalog, stats } from './discovery-data.js'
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
test('daily stats use native day volume and prev day mark, including zero, without synthetic values', () => {
  const daily = (patch: Record<string, unknown>) =>
    stats(
      {
        markets: [
          {
            symbol: 'SOL',
            timestamp_ms: now,
            mark_price: 90,
            prev_day_mark_price: 100,
            day_volume_usd: 0,
            ...patch,
          },
        ],
      },
      now,
    ).get('SOL')!.windows
  assert.deepEqual(daily({}), { '24h': { changePct: -10, volumeUsd: 0, coverage: 'complete' } })
  assert.deepEqual(daily({ prev_day_mark_price: '0', day_volume_usd: '345.1' })['24h'], {
    changePct: null,
    volumeUsd: 345.1,
    coverage: 'partial',
  })
  assert.deepEqual(daily({ mark_price: 100, day_volume_usd: -1 })['24h'], {
    changePct: 0,
    volumeUsd: null,
    coverage: 'partial',
  })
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
  assert.deepEqual(calls, ['/v1/view/exchange/markets', '/v1/markets/stats/latest'])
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
      const expected =
        ref.currentFundingRatePercentage * (ref.fundingPeriodSeconds / ref.fundingIntervalSeconds)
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
  const a = {
    symbol: 'kBONK',
    marketPubkey: 'A',
    leverageTiers: [{ maxLeverage: 2 }, { maxLeverage: 15 }, null],
  }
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

for (const count of [1, 124])
  test('coalesced daily reads, expiry, relisting and recovery for ' + count + ' markets', async (t) => {
    const advance = clock(t)
    const up = createPhoenixUpstream(createPhoenixConfig({ discovery: { catalogFreshMs: 15000 } }))
    const paths: string[] = []
    let offline = false,
      relisted = false,
      stamp = now
    up.fetchJson = async <R>(url: string) => {
      paths.push(url)
      if (url === '/v1/view/exchange/markets')
        return Array.from({ length: count }, (_, i) => ({
          symbol: 'SYM' + i,
          marketPubkey: (relisted ? 'new' : 'old') + i,
          marketStatus: 'active',
        })) as R
      if (offline) throw Error('stats unavailable')
      return {
        markets: Array.from({ length: count }, (_, i) => ({
          symbol: 'SYM' + i,
          timestamp_ms: stamp,
          mark_price: 10,
          prev_day_mark_price: 8,
          day_volume_usd: 125,
        })),
      } as R
    }
    const service = discovery(up)
    const responses = await Promise.all(Array.from({ length: 20 }, () => service.read()))
    assert.deepEqual(paths, ['/v1/view/exchange/markets', '/v1/markets/stats/latest'])
    for (const res of responses) {
      assert.equal(res?.markets.length, count)
      assert.ok(
        res?.markets.every((m) => m.windows['24h'].changePct === 25 && m.windows['24h'].volumeUsd === 125),
      )
    }
    offline = true
    await advance(31000)
    assert.equal((await service.read())?.markets[0].statsFreshness, 'stale')
    await advance(90000)
    assert.equal((await service.read())?.markets[0].windows['24h'].volumeUsd, null)
    offline = false
    relisted = true
    await advance(65000)
    assert.equal((await service.read())?.markets[0].statsAsOfMs, null)
    stamp = Date.now()
    await advance(16000)
    assert.equal((await service.read())?.markets[0].windows['24h'].changePct, 25)
    assert.ok(paths.every((p) => ['/v1/view/exchange/markets', '/v1/markets/stats/latest'].includes(p)))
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
  assert.ok(result.markets.every((m) => m.statsAsOfMs === null && m.windows['24h'].coverage === 'missing'))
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

test('upstream Retry-After response is preserved, daily reads require no historical requests', async (t) => {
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
  assert.equal(first.comparisonAsOfMs, first.markets[0].statsAsOfMs)
  assert.equal(fake.mock.callCount(), 3)
})
