import { randomUUID } from 'node:crypto'
import { isAddress, isSignature } from '@solana/kit'
import { Hono } from 'hono'
import { z } from 'zod'
import type { RaydiumPool } from '@myboon/shared/earn'
import type { RaydiumActivity } from '@myboon/shared/raydium/activity'
import { transactionError } from './activity-trace.js'
import { sameIdentity } from './pools.js'
import { decodeActivity } from './activity-decoder.js'

export type ActivityDependencies = { solanaRpcUrl?: string }
type Kind = 'swaps' | 'liquidity'
type Interval = Pick<RaydiumActivity, 'items' | 'coverage' | 'asOf'> & {
  before?: string
  slot?: number
  boundarySignatures?: Set<string>
}
type Continuation = {
  pool: RaydiumPool
  kind: Kind
  expires: number
  interval: Interval
  offset: number
  completed?: RaydiumActivity
}
const limit = 20
const deadline = 8_000
const capacity = 128
const signatures = z.array(z.object({
  signature: z.string().min(64).max(88).refine(isSignature),
  slot: z.number().int().safe().nonnegative(),
  err: transactionError,
  confirmationStatus: z.enum(['confirmed', 'finalized']).optional(),
})).max(limit)

function retain<T>(store: Map<string, T>, key: string, value: T) {
  store.delete(key)
  store.set(key, value)
  if (store.size > capacity) store.delete(store.keys().next().value!)
}

// A permit covers the response body too. Aborted waiters must never start a fetch.
function transactionQueue() {
  let active = 0
  const waiting = new Set<() => void>()
  return async function read(signal: AbortSignal, run: () => Promise<unknown>) {
    signal.throwIfAborted()
    if (active >= 4) {
      await new Promise<void>((resolve, reject) => {
        function abort() {
          waiting.delete(grant)
          reject(signal.reason)
        }
        function grant() {
          waiting.delete(grant)
          signal.removeEventListener('abort', abort)
          resolve()
        }
        waiting.add(grant)
        signal.addEventListener('abort', abort, { once: true })
      })
    } else active++
    try {
      signal.throwIfAborted()
      return await run()
    } finally {
      const next = waiting.values().next().value
      if (next) next()
      else active--
    }
  }
}

function scanner(request: typeof fetch, clock: () => number, url?: string) {
  const read = transactionQueue()
  return async (pool: RaydiumPool, kind: Kind, prior?: Interval): Promise<Interval> => {
    const controller = new AbortController()
    const { signal } = controller
    const end = clock() + deadline
    const timer = setTimeout(() => controller.abort(), deadline)
    const timeout = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    function check() {
      if (clock() >= end) controller.abort()
      signal.throwIfAborted()
    }
    async function rpc(method: string, params: unknown[]) {
      check()
      const id = randomUUID()
      const response = await Promise.race([request(url!, {
        method: 'POST', signal, redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      }), timeout])
      check()
      if (!response.ok) throw Error('RPC unavailable')
      const payload = await Promise.race([response.json(), timeout])
      check()
      if (payload?.jsonrpc !== '2.0' || payload.id !== id || 'error' in payload || !('result' in payload)) {
        throw Error('Invalid RPC reply')
      }
      return payload.result as unknown
    }
    try {
      const rows = signatures.parse(await rpc('getSignaturesForAddress', [
        pool.address, { commitment: 'confirmed', limit, before: prior?.before },
      ]))
      const distinct = new Map<string, typeof rows[number]>()
      // The provider's final signature is the next exclusive boundary.
      // Sorting a malformed interval locally would make that boundary unsafe.
      let maximumSlot = prior?.slot ?? Number.MAX_SAFE_INTEGER
      for (const row of rows) {
        const duplicate = distinct.get(row.signature)
        if (prior?.boundarySignatures?.has(row.signature) || row.slot > maximumSlot ||
            (duplicate && (duplicate.slot !== row.slot || !!duplicate.err !== !!row.err))) {
          throw Error('Inconsistent interval')
        }
        maximumSlot = row.slot
        distinct.set(row.signature, row)
      }
      const candidates = [...distinct.values()].filter(row => !row.err)
      const results = await Promise.allSettled(candidates.map(async ({ signature, slot }) => {
        const detail = await read(signal, () => rpc('getTransaction', [
          signature, { commitment: 'confirmed', encoding: 'json', maxSupportedTransactionVersion: 0 },
        ]))
        return decodeActivity(detail, pool, kind, signature, slot)
      }))
      if (results.length && results.every(r => r.status === 'rejected')) throw Error('No readable details')
      const interval: Interval = { items: [], coverage: 'complete', asOf: clock() }
      for (const result of results) {
        if (result.status === 'rejected' || result.value.partial) interval.coverage = 'partial'
        if (result.status === 'fulfilled') interval.items.push(...result.value.items)
      }
      if (rows.length === limit) {
        interval.before = rows.at(-1)!.signature
        interval.slot = rows.at(-1)!.slot
        // The same slot can span many intervals. Never discard older members
        // within it to make room for another page, as that can admit a cycle.
        const seen = new Set(prior?.slot === interval.slot ? prior.boundarySignatures : undefined)
        for (const row of rows) if (row.slot === interval.slot) seen.add(row.signature)
        if (seen.size > capacity * limit) throw Error('Boundary slot too large')
        interval.boundarySignatures = seen
      }
      return interval
    } finally {
      clearTimeout(timer)
    }
  }
}

export function createActivityRoutes(
  request: typeof fetch, clock: () => number,
  freshPool: <T>(address: string, read: (pool: RaydiumPool) => Promise<T>) => Promise<T | null>,
  { solanaRpcUrl }: ActivityDependencies = {},
) {
  const scan = scanner(request, clock, solanaRpcUrl)
  const cursors = new Map<string, Continuation>()
  const pages = new Map<string, { pool: RaydiumPool; result: RaydiumActivity }>()
  const flights = new Map<string, { pool: RaydiumPool; job: Promise<RaydiumActivity> }>()

  function reconcile(id: string, pool?: RaydiumPool) {
    for (const store of [pages, flights, cursors]) {
      for (const [key, previous] of store) {
        if (previous.pool.address === id && (!pool || !sameIdentity(previous.pool, pool))) store.delete(key)
      }
    }
  }

  function valid(token: string) {
    const state = cursors.get(token)
    if (state && state.expires > clock()) return state
    cursors.delete(token)
  }

  async function page(pool: RaydiumPool, kind: Kind, cursor: string | null, state?: Continuation) {
    if (state && !sameIdentity(state.pool, pool)) throw Error('Changed identity')
    const key = JSON.stringify([pool.address, kind, cursor])
    // A completed continuation belongs to its cursor's immutable history.
    // Only the live head is subject to the short freshness window.
    if (state?.completed) return state.completed
    const cached = pages.get(key)?.result
    if (cached && clock() - cached.asOf < 15_000 && (!cached.nextCursor || valid(cached.nextCursor))) return cached
    const flight = flights.get(key)
    if (flight) return flight.job
    if (flights.size >= capacity) throw Error('Busy')

    async function load() {
      // An offset is into a fixed execution-ordered array, even mid-instruction.
      const draining = state && state.offset < state.interval.items.length
      const offset = draining ? state.offset : 0
      const interval = draining ? state.interval : await scan(pool, kind, state?.interval)
      if (flights.get(key)?.job !== job) throw Error('Obsolete scan')
      const { asOf, coverage } = interval
      const items = interval.items.slice(offset, offset + limit)
      let nextCursor = null
      if (offset + items.length < interval.items.length || interval.before) {
        // Overflow belongs to the issued snapshot. Replaying it after the
        // page TTL must not mint duplicate child cursors or extend their life.
        const nextOffset = offset + items.length
        const existing = [...cursors].find(([, c]) =>
          c.interval === interval && c.offset === nextOffset && c.expires > clock())
        nextCursor = existing?.[0] ?? randomUUID()
        if (!existing) retain(cursors, nextCursor, {
          pool, kind, interval, offset: nextOffset, expires: clock() + 300_000,
        })
      }
      const result = { items, nextCursor, coverage, asOf }
      if (coverage === 'complete') {
        if (state) state.completed = result
        else retain(pages, key, { pool, result })
      }
      return result
    }
    const job: Promise<RaydiumActivity> = Promise.resolve().then(load).finally(() => {
      if (flights.get(key)?.job === job) flights.delete(key)
    })
    flights.set(key, { pool, job })
    return job
  }

  const app = new Hono()
  app.get('/raydium/pools/:address/activity', async c => {
    const address = c.req.param('address')
    const params = new URL(c.req.url).searchParams
    const kind = params.get('kind')
    const cursor = params.get('cursor')
    const state = cursor ? valid(cursor) : undefined
    if (!isAddress(address) || (kind !== 'swaps' && kind !== 'liquidity') ||
        params.size !== (cursor === null ? 1 : 2) ||
        (cursor !== null && (!state || state.kind !== kind || state.pool.address !== address))) {
      return c.json({ error: 'invalid_request' }, 400)
    }
    try {
      if (!solanaRpcUrl?.trim()) throw Error('Missing RPC')
      const result = await freshPool(address, pool => page(pool, kind, cursor, state))
      if (!result) return c.json({ error: 'not_found' }, 404)
      return c.json(result)
    } catch {
      return c.json({ error: 'unavailable' }, 503)
    }
  })
  return { app, reconcile }
}
