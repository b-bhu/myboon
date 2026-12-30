import assert from 'node:assert/strict'
import test from 'node:test'
import { createPolymarketMarketRoutes } from './markets.js'
import { createPolymarketSportsRoutes } from './sports.js'

type FetchStub = (url: string) => Response | Promise<Response>

async function withFetch<T>(stub: FetchStub, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => stub(String(input))) as typeof fetch
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

const json = (body: unknown, status = 200) => Response.json(body, { status })

test('market price route reads token ids from Gamma and prices from CLOB', async () => {
  const app = createPolymarketMarketRoutes()
  const res = await withFetch(
    (url) => {
      if (url.includes('gamma-api.polymarket.com/markets?slug=demo')) {
        return json([{ clobTokenIds: '["yes-token","no-token"]' }])
      }
      if (url.includes('price?token_id=yes-token')) return json({ price: '0.62' })
      if (url.includes('price?token_id=no-token')) return json({ price: '0.38' })
      return json({}, 404)
    },
    () => Promise.resolve(app.request('/markets/demo/price')),
  )
  assert.equal(res.status, 200)
  const body = await res.json() as Record<string, unknown>
  assert.equal(body.slug, 'demo')
  assert.equal(body.yesPrice, 0.62)
  assert.equal(body.noPrice, 0.38)
})

test('market price route returns 404 when Gamma has no such market', async () => {
  const app = createPolymarketMarketRoutes()
  const res = await withFetch(() => json([]), () => Promise.resolve(app.request('/markets/missing/price')))
  assert.equal(res.status, 404)
})

test('trending route stays an empty list', async () => {
  const app = createPolymarketMarketRoutes()
  const res = await app.request('/trending')
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), [])
})

test('sports list maps Gamma events and drops more-markets events', async () => {
  const app = createPolymarketSportsRoutes()
  const res = await withFetch(
    (url) => {
      if (url.includes('gamma-api.polymarket.com/events?series_id=10204')) {
        return json([
          { slug: 'ucl-a-b', title: 'A vs B', markets: [{ groupItemTitle: 'A', outcomePrices: '["0.5","0.5"]', clobTokenIds: '["t1","t2"]', conditionId: 'c1' }] },
          { slug: 'ucl-a-b-more-markets', title: 'More', markets: [] },
        ])
      }
      return json({}, 404)
    },
    () => Promise.resolve(app.request('/sports/ucl')),
  )
  assert.equal(res.status, 200)
  const body = await res.json() as Array<Record<string, unknown>>
  assert.equal(body.length, 1)
  assert.equal(body[0].slug, 'ucl-a-b')
  assert.equal(body[0]._source, 'gamma')
})

test('sports list rejects an unsupported sport', async () => {
  const app = createPolymarketSportsRoutes()
  const res = await app.request('/sports/curling')
  assert.equal(res.status, 400)
})

const HISTORY_NOW_MS = 1_800_000_000_000
const HISTORY_END_TS = 1_800_000_000
const HISTORY_START_TS = HISTORY_END_TS - 7 * 24 * 60 * 60
const SPORTS_TOKEN = '1252925080554872703035542194822115848059114244512852445344885593455483421184'
const POLITICS_TOKEN = '54533043819946592547517511176940999955633860128497669742211153063842200957669'

async function withHistoryClock<T>(run: () => Promise<T>): Promise<T> {
  const originalNow = Date.now
  Date.now = () => HISTORY_NOW_MS
  try {
    return await run()
  } finally {
    Date.now = originalNow
  }
}

function historyUrl(tokenId: string, bucketSeconds: number, cursor?: string): string {
  const url = new URL('https://data-api.polymarket.com/v2/prices-history')
  url.searchParams.set('token_id', tokenId)
  url.searchParams.set('start', String(HISTORY_START_TS))
  url.searchParams.set('end', String(HISTORY_END_TS))
  url.searchParams.set('bucket_seconds', String(bucketSeconds))
  url.searchParams.set('limit', '10000')
  if (cursor) url.searchParams.set('cursor', cursor)
  return url.toString()
}

test('history route reads Data API v2 for a sports token and a politics token', async () => {
  const app = createPolymarketMarketRoutes()
  const requested: string[] = []
  const sportsSeries = [
    { timestamp: HISTORY_START_TS + 3600, price: 0.405, resolution_seconds: 3600 },
    { timestamp: HISTORY_END_TS - 10, price: '0.365', resolution_seconds: 0 },
  ]
  const politicsSeries = [
    { timestamp: HISTORY_START_TS + 7200, price: 0.14, resolution_seconds: 3600 },
  ]

  await withHistoryClock(async () => {
    for (const [tokenId, series] of [[SPORTS_TOKEN, sportsSeries], [POLITICS_TOKEN, politicsSeries]] as const) {
      const res = await withFetch(
        (url) => {
          requested.push(url)
          if (url.includes('clob.polymarket.com/prices-history')) {
            return json({ error: 'CLOB price history has been retired' }, 410)
          }
          if (url === historyUrl(tokenId, 3600)) {
            return json({ data: series, pagination: { has_more: false, next_cursor: null } })
          }
          return json({}, 404)
        },
        () => Promise.resolve(app.request(`/history/${tokenId}?interval=1h`)),
      )
      assert.equal(res.status, 200)
      assert.deepEqual(await res.json(), {
        history: series.map((point) => ({ t: point.timestamp, p: Number(point.price) })),
      })
    }
  })

  assert.deepEqual(requested, [historyUrl(SPORTS_TOKEN, 3600), historyUrl(POLITICS_TOKEN, 3600)])
})

test('history route defaults to hourly fidelity and maps each supported interval', async () => {
  const app = createPolymarketMarketRoutes()
  const expected: Record<string, number> = { '1m': 60, '5m': 300, '1h': 3600, '1d': 86400 }
  const requested: string[] = []

  await withHistoryClock(async () => {
    const omitted = await withFetch(
      (url) => {
        requested.push(url)
        return json({ data: [], pagination: { has_more: false, next_cursor: null } })
      },
      () => Promise.resolve(app.request(`/history/${SPORTS_TOKEN}`)),
    )
    assert.equal(omitted.status, 200)
    assert.deepEqual(await omitted.json(), { history: [] })

    for (const interval of Object.keys(expected)) {
      const res = await withFetch(
        (url) => {
          requested.push(url)
          return json({
            data: [{ timestamp: HISTORY_END_TS - 1, price: 0.5 }],
            pagination: { has_more: false, next_cursor: null },
          })
        },
        () => Promise.resolve(app.request(`/history/${SPORTS_TOKEN}?interval=${interval}`)),
      )
      assert.equal(res.status, 200)
    }
  })

  assert.equal(requested[0], historyUrl(SPORTS_TOKEN, 3600))
  assert.deepEqual(
    requested.slice(1),
    Object.values(expected).map((bucket) => historyUrl(SPORTS_TOKEN, bucket)),
  )
})

test('history route rejects blank tokens and invalid intervals before fetching', async () => {
  const app = createPolymarketMarketRoutes()
  let fetches = 0
  const blank = await withFetch(
    () => {
      fetches += 1
      return json({}, 500)
    },
    () => Promise.resolve(app.request('/history/%20')),
  )
  assert.equal(blank.status, 400)
  assert.deepEqual(await blank.json(), { error: 'Bad request' })

  const invalid = await withFetch(
    () => {
      fetches += 1
      return json({}, 500)
    },
    () => Promise.resolve(app.request(`/history/${SPORTS_TOKEN}?interval=2h`)),
  )
  assert.equal(invalid.status, 400)
  assert.deepEqual(await invalid.json(), {
    error: 'Bad request',
    detail: 'interval must be one of: 1m, 5m, 1h, 1d',
  })
  assert.equal(fetches, 0)
})

test('history route treats an empty series as success and upstream failure as 500', async () => {
  const app = createPolymarketMarketRoutes()

  await withHistoryClock(async () => {
    const empty = await withFetch(
      (url) => {
        assert.equal(url, historyUrl(SPORTS_TOKEN, 3600))
        return json({ data: [], pagination: { has_more: false, next_cursor: null } })
      },
      () => Promise.resolve(app.request(`/history/${SPORTS_TOKEN}`)),
    )
    assert.equal(empty.status, 200)
    assert.deepEqual(await empty.json(), { history: [] })

    const rejected = await withFetch(
      () => json({ error: 'unavailable', trace_id: 'secret-trace' }, 503),
      () => Promise.resolve(app.request(`/history/${SPORTS_TOKEN}`)),
    )
    assert.equal(rejected.status, 500)
    assert.deepEqual(await rejected.json(), { error: 'Internal server error' })

    const malformed = await withFetch(
      () => json({ history: [{ t: HISTORY_END_TS, p: 0.4 }] }),
      () => Promise.resolve(app.request(`/history/${SPORTS_TOKEN}`)),
    )
    assert.equal(malformed.status, 500)
    assert.deepEqual(await malformed.json(), { error: 'Internal server error' })

    const timeout = await withFetch(
      () => Promise.reject(new Error('upstream timeout')),
      () => Promise.resolve(app.request(`/history/${SPORTS_TOKEN}`)),
    )
    assert.equal(timeout.status, 500)
    assert.deepEqual(await timeout.json(), { error: 'Internal server error' })
  })
})

test('history route recovers on retry after an upstream failure', async () => {
  const app = createPolymarketMarketRoutes()
  let calls = 0

  await withHistoryClock(async () => {
    const first = await withFetch(
      () => {
        calls += 1
        return json({ error: 'temporary' }, 503)
      },
      () => Promise.resolve(app.request(`/history/${POLITICS_TOKEN}?interval=1h`)),
    )
    assert.equal(first.status, 500)
    assert.deepEqual(await first.json(), { error: 'Internal server error' })

    const second = await withFetch(
      (url) => {
        calls += 1
        assert.equal(url, historyUrl(POLITICS_TOKEN, 3600))
        return json({
          data: [{ timestamp: HISTORY_END_TS - 5, price: 0.11 }],
          pagination: { has_more: false, next_cursor: null },
        })
      },
      () => Promise.resolve(app.request(`/history/${POLITICS_TOKEN}?interval=1h`)),
    )
    assert.equal(second.status, 200)
    assert.deepEqual(await second.json(), { history: [{ t: HISTORY_END_TS - 5, p: 0.11 }] })
  })

  assert.equal(calls, 2)
})
