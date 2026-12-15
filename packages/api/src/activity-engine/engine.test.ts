import assert from 'node:assert/strict'
import test from 'node:test'
import type { ActivityEvent, ActivityPage } from '@myboon/shared/activity-engine'
import type { CoingeckoClient } from '../coingecko/client.js'
import { createActivityEngine } from './engine.js'

const client: CoingeckoClient = { async get() { throw new Error('unexpected') } }
const start = Date.UTC(2026, 11, 11)
const cadence = 300_000
function event(id: string, time: number, signal = id): ActivityEvent {
  return {
    id, signal, kind: 'trades', observedAt: new Date(time).toISOString(),
    headline: 'Example', subject: 'pool', summary: '', window: '1h', facts: [], coverage: '',
    metric: { label: 'Turnover', value: 100_000, unit: 'usd' }, attribution: 'sample',
  }
}
function page(result: ActivityPage | string) {
  assert(typeof result !== 'string')
  return result
}

test('shared refresh, custom source cadence, duplicate IDs, rolling signals and expiry', async () => {
  let now = start, calls = 0, rare = 0
  const engine = createActivityEngine(client, [
    async () => {
      calls++
      return [event('a' + calls, now, 'buys'), event('a' + calls, now, 'buys')]
    },
    { collect: async () => { rare++; return [] }, cadenceMs: 3_600_000 },
  ], () => now)
  const pages = await Promise.all(Array.from({ length: 20 }, () => engine.timeline()))
  assert.equal(calls, 1)
  assert(pages.every(p => page(p).items.length === 1))
  now += cadence - 1
  await engine.timeline('macro')
  assert.equal(calls, 1)
  now++
  assert.deepEqual(page(await engine.timeline()).items.map(e => e.id), ['a1'])
  assert.equal(rare, 1)
  now = start + 3_600_000
  assert.equal(page(await engine.timeline()).items[0].id, 'a3')
  assert.equal(rare, 2)
  assert.equal(engine.detail('a1')?.observedAt, new Date(start).toISOString())
  now += 86_400_000
  assert.equal(engine.detail('a1'), undefined)
})

test('partial coverage and outages follow the selected sources without starting new scans', async () => {
  let called = 0
  const failed = async () => { called++; throw Error('upstream unavailable') }
  const engine = createActivityEngine(client, [
    { kind: 'trades', collect: async () => [] },
    { kind: 'discovery', collect: async () => [] },
    { kind: 'discovery', collect: failed },
    { kind: 'wallets', collect: failed },
  ], () => start)
  assert.equal(page(await engine.timeline()).partial, true)
  assert.equal(page(await engine.timeline('trades')).partial, false)
  assert.equal(page(await engine.timeline('discovery')).partial, true)
  assert.equal(await engine.timeline('wallets'), 'unavailable')
  assert.equal(called, 2)
})

test('filtered page cursor excludes late inserts, rejects cross-filter reuse and expires', async () => {
  let now = start
  const engine = createActivityEngine(client, [async () => now === start
    ? [...Array.from({ length: 14 }, (_, i) => event(String(i), start - i)),
      { ...event('sector', start), kind: 'sectors' }]
    : [event('late', start - 500)]], () => now)
  const first = page(await engine.timeline('trades'))
  assert.equal(first.items.length, 12)
  assert.equal(page(await engine.timeline('sectors')).items.length, 1)
  const cursor = first.nextCursor!
  assert.equal(await engine.timeline('macro', cursor), 'invalid')
  assert.equal(await engine.timeline('trades', 'x'), 'invalid')
  now += cadence
  await engine.timeline()
  const next = page(await engine.timeline('trades', cursor))
  assert.deepEqual(next.items.map(e => e.id), ['12', '13'])
  assert.equal(next.asOf, first.asOf)
  assert.equal(next.nextCursor, null)
  // Even if the anchor is retained, losing just the final item invalidates the snapshot.
  now = start + 86_400_000 - 13
  assert.equal(await engine.timeline('trades', cursor), 'expired')
})

test('timeouts and failures leave healthy observations available with diagnostics', async () => {
  const engine = createActivityEngine(client, [
    async () => { throw new Error('offline') },
    async () => new Promise(() => {}),
    async () => [event('ok', start), event('future', start + 1), event('old', start - 86_400_000)],
  ], () => start, 5)
  const result = page(await engine.timeline())
  assert.equal(result.partial, true)
  assert.deepEqual(result.items.map(e => e.id), ['ok'])
  assert.equal(engine.diagnostics().failed, 2)
  assert.equal(engine.diagnostics().rejected, 2)
  const failed = createActivityEngine(client, [async () => { throw new Error() }], () => start)
  assert.equal(await failed.timeline(), 'unavailable')
  assert.equal(await failed.timeline(), 'unavailable')
  assert.equal(failed.diagnostics().attempts, 1)
})

test('history is bounded across refreshes', async () => {
  let now = start
  const engine = createActivityEngine(client, [async () =>
    Array.from({ length: 300 }, (_, i) => event(now + '_' + i, now - i))], () => now)
  await engine.timeline()
  now += cadence
  await engine.timeline()
  assert.equal(engine.diagnostics().retained, 500)
  assert.equal(engine.detail(start + '_299'), undefined)
})

test('Exact reverse links use newest retained observations without collecting or matching tickers', async () => {
  let now = start
  const mint = 'So11111111111111111111111111111111111111112'
  const engine = createActivityEngine(client, [async () => [
    { ...event('first', start - 10), mint },
    { ...event('latest', start - 1), mint },
    { ...event('lookalike', start), symbol: 'SOL', mint: mint.toLowerCase() },
  ]], () => now)
  assert.equal(engine.latestByMint(mint), undefined)
  await engine.timeline()
  assert.equal(engine.latestByMint(mint), 'latest')
  assert.equal(engine.latestByMint('SOL'), undefined)
  now += 86_400_000 - 1
  assert.equal(engine.latestByMint(mint), undefined)
  assert.equal(engine.diagnostics().attempts, 1)
})

test('failed long cadence retries once at the shared refresh, then resumes its normal cadence', async () => {
  let now = start, calls = 0
  const engine = createActivityEngine(client, [{
    kind: 'sectors', cadenceMs: 3_600_000,
    collect: async () => {
      if (++calls === 1) throw Error('temporary')
      return []
    },
  }], () => now)
  assert.equal(await engine.timeline('sectors'), 'unavailable')
  now += cadence - 1
  assert.equal(await engine.timeline('sectors'), 'unavailable')
  assert.equal(calls, 1)
  now++
  const rows = await Promise.all([engine.timeline(), engine.timeline('sectors')])
  assert.ok(rows.every(p => !page(p).partial))
  now += cadence
  await engine.timeline()
  assert.equal(calls, 2)
})
