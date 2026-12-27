import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import type { EarnToken, RaydiumDetailResult, RaydiumDiscoveryResult, RaydiumPool } from '@myboon/shared/earn'
import { capabilities, parseQuery, selectPools, type Query, type Registry } from './query.js'
import { numericListing, resolvePool, sameIdentity, scan } from './pools.js'
import { chartQuery, createCharts, type ChartDependencies } from './chart.js'
import { createActivityRoutes, type ActivityDependencies } from './activity.js'

const freshFor = 30_000
const maxAge = 300_000
const deadline = 8_000
const pageSize = 20
const ray: EarnToken = { address: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', symbol: 'RAY', decimals: 6 }

type Snapshot = {
  key: string
  generation: symbol
  id?: string
  items: RaydiumPool[]
  fetchedAt: number
  complete: boolean
  interrupted: boolean
  cursors: string[]
}
type Result = { snapshot: Snapshot; stale: boolean }
type Flight = { id?: string; job: Promise<Result>; newerHit?: RaydiumPool }

function retryAt(header: string | null, now: number) {
  if (header && /^\d+$/.test(header)) {
    const end = now + Number(header) * 1000
    if (Number.isSafeInteger(end)) return end
  }
  if (header && header.endsWith(' GMT')) {
    const date = Date.parse(header)
    if (date > now && new Date(date).toUTCString() === header) return date
  }
  return now + freshFor
}

export type RaydiumDependencies = {
  chart?: ChartDependencies
  activity?: ActivityDependencies
}

export function createRaydiumRoutes(
  request: typeof fetch, clock: () => number, earnTokens: Registry, dependencies: RaydiumDependencies = {},
) {
  const charts = createCharts(dependencies.chart, clock, freshFor, deadline)
  const activity = createActivityRoutes(request, clock, freshPool, dependencies.activity)
  const registry = new Map(earnTokens).set(ray.address, ray)
  const flights = new Map<string, Flight>()
  const latest = new Map<string, Snapshot>()
  // A pending consumer needs the identity even if the detail leaves the LRU.
  // This guard never supplies a cache hit or extends discovery freshness.
  const activeDetails = new Map<string, { users: number; snapshot?: Snapshot }>()
  // Retain older generations for cursor replay, without ever promoting them back to latest.
  const history = new Set<Snapshot>()
  let cooldown = 0

  function remove(s: Snapshot) {
    history.delete(s)
    if (latest.get(s.key) === s) latest.delete(s.key)
  }

  function touch(s: Snapshot) {
    history.delete(s)
    history.add(s)
    if (history.size > 128) remove(history.values().next().value!)
  }

  function recordIdentity(id: string, current: Flight, pool?: RaydiumPool) {
    // Flights are inserted in request order, even when the injected clock stands still.
    // A miss can supersede older reads, but cannot erase a newer successful lookup.
    if (current.newerHit && (!pool || !sameIdentity(current.newerHit, pool))) throw Error('Superseded identity')
    for (const [key, flight] of flights) {
      if (flight === current) break
      if (flight.id !== id) continue
      if (!pool) flights.delete(key)
      else flight.newerHit = pool
    }
    const active = activeDetails.get(id)
    if (active?.snapshot && (!pool || !sameIdentity(active.snapshot.items[0], pool))) active.snapshot = undefined
    for (const s of history) {
      if (s.id === id && (!pool || (s.items[0] && !sameIdentity(s.items[0], pool)))) remove(s)
    }
    charts.reconcile(id, pool)
    activity.reconcile(id, pool)
  }

  async function load(query: Query) {
    const controller = new AbortController()
    const { signal } = controller
    const end = clock() + deadline
    let timer: ReturnType<typeof setTimeout>
    const aborted = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(signal.reason)
      }, deadline)
    })
    function checkTime() {
      if (clock() >= end) controller.abort()
      signal.throwIfAborted()
    }
    async function read(path: string, params: URLSearchParams) {
      if (clock() < cooldown) throw Error('Throttled')
      checkTime()
      const url = 'https://api-v3.raydium.io/pools/info/' + path + '?' + params
      const response = await Promise.race([request(url, { signal, redirect: 'error' }), aborted])
      checkTime()
      if (response.status === 429) {
        cooldown = Math.max(cooldown, retryAt(response.headers.get('retry-after'), clock()))
      }
      if (!response.ok) throw Error('Upstream failure')
      const payload: unknown = await Promise.race([response.json(), aborted])
      checkTime()
      return payload
    }
    try {
      if (query.id) {
        const pool = await resolvePool(query.id, read, registry)
        if (!pool) return null
        if (query.mode === 'legacyDetail' && !numericListing(pool)) throw Error('Missing numeric fields')
        return { items: [pool], complete: true, interrupted: false }
      }
      return await scan(query, read, query.mode === 'legacy' ? earnTokens : registry)
    } finally {
      clearTimeout(timer!)
    }
  }

  async function firstPage(key: string, query: Query): Promise<Result> {
    const cached = latest.get(key)
    if (cached && !cached.interrupted && clock() - cached.fetchedAt < freshFor) {
      touch(cached)
      return { snapshot: cached, stale: false }
    }
    const prior = flights.get(key)
    if (prior) return prior.job

    const job = load(query).then(result => {
      if (flights.get(key) !== flight) throw Error('Obsolete read')
      if (query.id) recordIdentity(query.id, flight, result?.items[0])
      const { items, complete, interrupted } = result ?? { items: [], complete: true, interrupted: false }
      const selected = query.mode === 'list' ? selectPools(items, query, complete) : items
      const active = query.mode === 'detail' && query.id ? activeDetails.get(query.id) : undefined
      const snapshot: Snapshot = {
        key, id: query.id, items: selected, complete, interrupted, fetchedAt: clock(),
        generation: active?.snapshot?.generation ?? Symbol(),
        cursors: Array.from({ length: Math.max(0, Math.ceil(selected.length / pageSize) - 1) }, () => randomUUID()),
      }
      if (result !== null) {
        if (active) active.snapshot = snapshot
        latest.set(key, snapshot)
        touch(snapshot)
      }
      return { snapshot, stale: false }
    }).catch(error => {
      if (flights.get(key) === flight && cached && latest.get(key) === cached &&
          clock() - cached.fetchedAt < maxAge) {
        touch(cached)
        return { snapshot: cached, stale: true }
      }
      throw error
    }).finally(() => {
      if (flights.get(key) === flight) flights.delete(key)
    })
    const flight: Flight = { id: query.id, job }
    flights.set(key, flight)
    return job
  }

  function resume(key: string, cursor: string) {
    for (const snapshot of history) {
      if (snapshot.key !== key) continue
      const index = snapshot.cursors.indexOf(cursor)
      if (index === -1) continue
      const age = clock() - snapshot.fetchedAt
      if (age >= maxAge) {
        remove(snapshot)
        return null
      }
      touch(snapshot)
      return { snapshot, stale: age >= freshFor, page: index + 1 }
    }
    return null
  }

  async function freshPool<T>(address: string, read: (pool: RaydiumPool) => Promise<T>): Promise<T | null> {
    const query = parseQuery(new URLSearchParams({ window: '24h' }), address, registry)
    if (typeof query === 'string' || 'empty' in query) throw Error('Invalid address')
    const key = JSON.stringify(query)
    const active = activeDetails.get(address) ?? { users: 0, snapshot: latest.get(key) }
    active.users++
    activeDetails.set(address, active)
    try {
      const { snapshot, stale } = await firstPage(key, query)
      if (stale) throw Error('Stale pool')
      const pool = snapshot.items[0]
      if (!pool) return null
      function assertCurrent() {
        if (active.snapshot?.generation !== snapshot.generation) throw Error('Superseded pool')
      }
      assertCurrent()
      const result = await read(pool)
      assertCurrent()
      return result
    } finally {
      if (--active.users === 0) activeDetails.delete(address)
    }
  }

  const app = new Hono()
  app.route('/', activity.app)
  app.get('/raydium/pools/:address?', async c => {
    const params = new URL(c.req.url).searchParams
    const query = parseQuery(params, c.req.param('address'), registry)
    const cursor = params.get('cursor')
    if (query === 'invalid_request' || (cursor && (query === 'not_found' || 'empty' in query))) {
      return c.json({ error: 'invalid_request' }, 400)
    }
    if (query === 'not_found') return c.json({ error: 'not_found' }, 404)
    if ('empty' in query) {
      return c.json({ ...capabilities, items: [], stale: false, fetchedAt: clock(), nextCursor: null,
        coverage: query.ambiguousMints ? 'partial' : 'complete', ambiguousMints: query.ambiguousMints })
    }
    const key = JSON.stringify(query)
    try {
      const result = cursor ? resume(key, cursor) : { ...await firstPage(key, query), page: 0 }
      if (!result) return c.json({ error: 'invalid_request' }, 400)
      const { snapshot, page, stale } = result
      const { items, fetchedAt } = snapshot
      if (query.mode === 'list') {
        return c.json({
          ...capabilities, items: items.slice(page * pageSize, (page + 1) * pageSize), fetchedAt, stale,
          coverage: snapshot.complete ? 'complete' : 'partial', nextCursor: snapshot.cursors[page] ?? null,
        } satisfies RaydiumDiscoveryResult)
      }
      if (query.id && !items.length) return c.json({ error: 'not_found' }, 404)
      if (query.mode === 'detail') {
        return c.json({ items: [items[0]], fetchedAt, stale } satisfies RaydiumDetailResult)
      }
      return c.json({ items: items.map(numericListing).filter(Boolean), fetchedAt, stale })
    } catch {
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  app.get('/raydium/pools/:address/chart', async c => {
    const started = clock()
    const address = c.req.param('address')
    const query = chartQuery(address, new URL(c.req.url).searchParams)
    if (!query) return c.json({ error: 'invalid_request' }, 400)
    try {
      const chart = await freshPool(address, pool => charts.read(pool, query.series, query.window, started))
      if (!chart) return c.json({ error: 'not_found' }, 404)
      return c.json(chart)
    } catch {
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  return app
}
