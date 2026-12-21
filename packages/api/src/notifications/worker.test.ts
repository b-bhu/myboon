import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Pool } from 'pg'
import { SOL_MINT, SOL_POOL } from '@myboon/shared/latest-updates'
import type { ActivityEvent } from '@myboon/shared/activity-engine'
import { createCoingeckoClient } from '../coingecko/client.js'
import { crossings, hour, localTime, minute, reviewedActivity, sampleSpots, selectEditorial,
  type Device, type Candidate } from './policy.js'
import { expoProvider } from './expo.js'
import { dispatch, settle, type Worker } from './worker.js'

const now = Date.UTC(2026, 11, 16, 12)
const reader: Device = { installation: 'a', owner_id: 'user', since: new Date(now - hour * 2),
  preferences: { general: true, stories: false, entities: [], activity: false } }
const publicNews: Candidate = { importance: 80, slug: 'solana', audience: 'general', development_id: 'sol',
  batch_id: 'pass', headline: 'Solana', body: 'Observation', update_id: 'one',
  published_at: new Date(now - minute), published_exact: new Date(now - minute).toISOString(), completed_at: new Date(now) }
const follower: Device = { ...reader, installation: 'b',
  preferences: { ...reader.preferences, stories: true, entities: ['bitcoin'] } }
const btc: Candidate = { ...publicNews, slug: 'bitcoin', audience: 'followers', update_id: 'two',
  importance: 72, development_id: 'btc' }

test('one winning public development per reader even across installations and follow overlap', () => {
  const batch = [btc, publicNews]
  assert.equal(selectEditorial([reader], batch, now)?.alert.data.updateId, 'one')
  assert.equal(selectEditorial([reader, follower], batch, now)?.alert.data.updateId, 'two')
  assert.equal(selectEditorial([follower], [btc, { ...publicNews, importance: 95 }], now)?.alert.data.updateId, 'one')
  assert.equal(selectEditorial([reader], [btc], now), undefined)
  assert.equal(selectEditorial([{ ...reader, preferences: { ...reader.preferences, general: false } }], batch, now), undefined)
})

test('stale, incomplete, weak, pre-consent and quiet-hour publications are never replayed', () => {
  for (const fields of [{ importance: 64 }, { completed_at: new Date(now + minute) },
    { published_at: new Date(now - hour) }, { body: '' }, { audience: 'none' as never }]) {
    assert.equal(selectEditorial([reader], [{ ...publicNews, ...fields }], now), undefined)
  }
  assert.equal(selectEditorial([{ ...reader, since: publicNews.published_at }], [publicNews], now), undefined)
  assert.ok(localTime(now, 'Pacific/Auckland').quiet)
  assert.equal(localTime(now, 'Asia/Kolkata').quiet, false)
  const morning = now - 5 * hour
  assert.equal(selectEditorial([{ ...reader, since: new Date(morning - hour) }],
    [{ ...publicNews, published_at: new Date(morning - minute), completed_at: new Date(morning) }], morning), undefined)
})

test('one shared spot request uses global USD, rejects future or stale quotes', async () => {
  let calls = 0
  const client = createCoingeckoClient({ apiBase: 'https://example.test', apiKey: 'fixture', rpm: 1,
    now: () => now, fetchImpl: async url => {
      calls++
      assert.equal(new URL(String(url)).pathname, '/simple/price')
      assert.equal(new URL(String(url)).searchParams.get('ids'), 'bitcoin,solana')
      return Response.json({ bitcoin: { usd: 56001, last_updated_at: now / 1000 },
        solana: { usd: 120, last_updated_at: now / 1000 - 260 } })
    } })
  assert.deepEqual(await sampleSpots(client, () => now), [{ asset: 'BTC', usd: 56001, at: now }])
  assert.deepEqual(await sampleSpots(client, () => now - minute), [])
  assert.equal(calls, 1)
})

test('crossings only, same boundary collapses under a common key and a fired rule needs explicit rearm', () => {
  const rule = { id: 'uuid', asset: 'BTC' as const, direction: 'above' as const, usd: 50000, armed: true }
  const device = { ...reader, preferences: { ...reader.preferences, prices: true, rules: [rule] } }
  const prev = { asset: rule.asset, usd: 49990, at: now - minute }
  const next = { ...prev, usd: 50000, at: now }
  const hit = crossings(device, prev, next, now)
  assert.deepEqual(hit.consumed, [rule.id])
  assert.equal(new Set(hit.events.map(e => e.development)).size, 1)
  assert.equal(crossings(device, next, prev, now).events.length, 0)
  assert.equal(crossings(device, prev, next, now + 3 * minute).events.length, 0)
  assert.equal(crossings(device, { ...prev, usd: 50001 }, { ...next, usd: 50002 }, now).events.length, 0)
  assert.equal(crossings(device, { ...prev, at: now - 6 * minute }, next, now).events.length, 0)
  assert.equal(crossings({ ...device, since: new Date(now - 10) }, prev, next, now).events.length, 0)
  rule.armed = false
  assert.equal(crossings(device, prev, next, now).consumed.length, 0)
  const down = crossings(device, { ...prev, asset: 'SOL', usd: 71 }, { ...next, asset: 'SOL', usd: 58 }, now)
  assert.equal(down.events.length, 1)
  assert.match(down.events[0].title, /below \$60/)
})

test('activity allows only a fresh verified pool with sufficient turnover and pressure', () => {
  const signal = 'trades_' + SOL_POOL + '_Sell'
  const event = { id: signal + '_' + now, signal, kind: 'trades', mint: SOL_MINT, pool: SOL_POOL, window: '1h',
    observedAt: new Date(now).toISOString(), pressure: { buyUsd: 90000, sellUsd: 200000 } } as ActivityEvent
  assert.equal(reviewedActivity(event, now)?.data.activityEventId, event.id)
  assert.equal(reviewedActivity(event, now + 20 * minute), undefined)
  assert.equal(reviewedActivity({ ...event, pool: 'other' }, now), undefined)
  assert.equal(reviewedActivity({ ...event, pressure: { buyUsd: 1, sellUsd: 5 } }, now), undefined)
})

test('Expo distinguishes ticket, receipt, invalid device, retryable rejection and ambiguous transport', async () => {
  const message = { title: 'headline', body: 'text', expiration: 123, data: { kind: 'latest' } }
  const offer = (fn: typeof fetch) => expoProvider(undefined, fn).send('fixture', message)
  assert.deepEqual(await offer(async () => Response.json({ data: [{ status: 'ok', id: 'ticket' }] })),
    { state: 'ticket', ticket: 'ticket' })
  assert.equal((await offer(async () => new Response('', { status: 429 }))).state, 'retry')
  assert.equal((await offer(async () => { throw Error('timeout') })).state, 'unknown')
  assert.equal((await offer(async () => new Response('', { status: 502 }))).state, 'unknown')
  const receipts = await expoProvider(undefined, async () => Response.json({ data: {
    ok: { status: 'ok' }, invalid: { status: 'error', details: { error: 'DeviceNotRegistered' } },
  } })).receipts(['ok', 'invalid', 'pending'])
  assert.equal(receipts.get('invalid')?.state, 'invalid')
  assert.equal(receipts.get('ok')?.state, 'confirmed')
  assert.equal(receipts.has('pending'), false)
})

test('a stale binding between claim and send skips delivery, retries respect expiry and attempts', async () => {
  const writes: unknown[][] = []
  const pool = { query: async (_sql: string, args: unknown[]) => { writes.push(args); return { rows: [] } } } as unknown as Pool
  const row = { id: 'one', data: { kind: 'latest' }, expires_at: new Date(now + hour), attempts: 1,
    ticket: null, title: 'headline', body: 'text' }
  await dispatch({pool} as Worker, row)
  assert.equal(writes.length, 2)
  await settle(pool, row, { state: 'retry' }, now)
  assert.equal(writes.at(-1)?.[1], 'pending')
  await settle(pool, { ...row, attempts: 3 }, { state: 'retry' }, now)
  assert.equal(writes.at(-1)?.[1], 'failed')
  await settle(pool, row, { state: 'retry' }, now + hour - 1)
  assert.equal(writes.at(-1)?.[1], 'failed')
})
