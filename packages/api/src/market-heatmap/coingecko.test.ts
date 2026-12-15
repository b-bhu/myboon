import test from 'node:test'
import assert from 'node:assert/strict'
import type { CoingeckoClient } from '../coingecko/client.js'
import { createCoinHeatmap } from './coingecko.js'

const a = 'A'.repeat(44)
const b = 'B'.repeat(44)
const x = 'X'.repeat(44)
const y = 'Y'.repeat(44)
const now = Date.UTC(2026, 11, 10)
const ref = (address: string, type = 'token') => ({ id: 'solana_' + address, type })
const volumes = { m5: '10', h1: '20', h6: '30', h24: '40' }
const changes = { m5: '-0.07', h1: '0', h6: '+4.25', h24: '185' }
const pool = (address = x, base = a, quote = b) => ({
  ...ref(address, 'pool'),
  attributes: { address, volume_usd: volumes, price_change_percentage: changes },
  relationships: { base_token: { data: ref(base) }, quote_token: { data: ref(quote) } },
})
const token = (address = a, links = [x]) => ({
  ...ref(address),
  attributes: { address, symbol: 'SAME', price_usd: '2' },
  relationships: { top_pools: { data: links.map(id => ref(id, 'pool')) } },
})

function fixture(data: unknown[], included: unknown, trending = [pool()], stale?: 'pools' | 'tokens') {
  const calls: string[] = []
  const client: CoingeckoClient = {
    async get<T>(path: string, query: Parameters<CoingeckoClient['get']>[1]) {
      calls.push(path)
      const pools = path.includes('trending_pools')
      if (!pools) assert.deepEqual(query, { include: 'top_pools' })
      const body = pools ? { data: trending } : { data, included }
      return {
        ok: true, data: body as T, fetchedAt: pools ? now : now - 1000,
        stale: stale === (pools ? 'pools' : 'tokens'),
      }
    },
  }
  return { ...createCoinHeatmap(client), calls }
}

test('linked top pool supplies signed percentage points for exactly the requested interval', async () => {
  for (const [interval, expected] of [['5m', -0.07], ['1h', 0], ['6h', 4.25], ['24h', 185]] as const) {
    const service = fixture([token(a, [x, y])], [
      { ...pool(y), attributes: { address: y, price_change_percentage: { m5: '50' } } },
      pool(),
    ])
    const page = await service.getHeatmap(interval)
    assert.equal(page.status, 'ready')
    assert.equal(page.fetchedAt, new Date(now - 1000).toISOString())
    assert.equal(page.tokens[0].priceChangePct, expected)
    assert.equal(page.tokens[0].changeScope, 'top pool')
    assert.equal(service.calls.length, 2)
  }
})

test('token zero wins, sampled volume deduplicates pools and ranking stays independent of change', async () => {
  const direct = { ...token(b, [y]), attributes: {
    ...token(b).attributes, price_change_percentage: { m5: '0' }, volume_usd: { m5: '15' },
  } }
  const service = fixture([token(), direct, direct], [pool(), pool(y, b, a)], [pool(), pool(), pool(y, b, a)])
  const page = await service.getHeatmap('5m')
  assert.equal(page.status, 'ready')
  assert.deepEqual(page.tokens.map(t => [t.address, t.volumeUsd, t.volumeScope, t.priceChangePct, t.changeScope]), [
    [b, 15, 'token', 0, 'token'],
    [a, 10, 'sampled pools', -0.07, 'top pool'],
  ])
})

test('no unlinked, second-ranked, mismatched, quote-side or other-window substitute', async () => {
  for (const included of [
    undefined, [], [pool(y)], [pool(x, b, a)], [pool(x, b, y)],
    [{ ...pool(), type: 'token' }],
    [{ ...pool(), attributes: { ...pool().attributes, address: y } }],
    [{ ...pool(), attributes: { address: x, price_change_percentage: { h24: '4' } } }, pool(y)],
  ]) {
    const page = await fixture([token(a, [x, y])], included).getHeatmap('5m')
    assert.equal(page.status, 'partial')
    assert.equal(page.tokens[0].priceChangePct, null)
    assert.equal('changeScope' in page.tokens[0], false)
  }
  const unlinked = await fixture([token(a, [])], [pool()]).getHeatmap('5m')
  assert.equal(unlinked.tokens[0].priceChangePct, null)
})

test('invalid values fall back only to valid changes, never to a fabricated zero', async () => {
  for (const m5 of [null, '', ' ', '-100.1', 'NaN', 'Infinity', '0x10', '1%', false]) {
    const invalid = { ...token(), attributes: { ...token().attributes, price_change_percentage: { m5 } } }
    const invalidPool = { ...pool(), attributes: { address: x, price_change_percentage: { m5 } } }
    const missing = await fixture([invalid], [invalidPool]).getHeatmap('5m')
    assert.equal(missing.tokens[0].priceChangePct, null)
    assert.equal(missing.partial, true)
    const fallback = await fixture([invalid], [pool()]).getHeatmap('5m')
    assert.equal(fallback.tokens[0].priceChangePct, -0.07)
  }
})

test('either stale input hides prices and change provenance while preserving volume and timestamp', async () => {
  for (const stale of ['tokens', 'pools'] as const) {
    const page = await fixture([token()], [pool()], [pool()], stale).getHeatmap('5m')
    assert.equal(page.status, 'stale')
    assert.equal(page.fetchedAt, new Date(now - 1000).toISOString())
    assert.equal(page.tokens[0].volumeUsd, 10)
    assert.equal(page.tokens[0].priceUsd, null)
    assert.equal(page.tokens[0].priceChangePct, null)
    assert.equal('changeScope' in page.tokens[0], false)
  }
})

test('partial coverage keeps missing changes ranked and rejects conflicting token identity', async () => {
  const direct = { ...token(b), attributes: {
    ...token(b).attributes, price_change_percentage: { m5: '-100' }, volume_usd: { m5: '5' },
  } }
  const conflict = { ...direct, attributes: { ...direct.attributes, address: a } }
  const page = await fixture([conflict, direct, token()], [], [pool(), pool(y, b, a)]).getHeatmap('5m')
  assert.equal(page.status, 'partial')
  assert.deepEqual(page.tokens.map(t => [t.address, t.priceChangePct, t.changeScope]), [
    [a, null, undefined],
    [b, -100, 'token'],
  ])
})

test('ambiguous trending pool identity is partial and cannot contribute turnover', async () => {
  for (const trending of [
    [{ ...pool(), id: 'ethereum_' + x }],
    [{ ...pool(), type: 'token' }],
    [pool(x, a, a)],
    [pool(), pool(x, b, a)],
    [pool(x, b, a), pool()],
    [{ ...pool(), relationships: { ...pool().relationships, base_token: { data: ref(a, 'pool') } } }],
  ]) {
    const service = fixture([token(), token(b)], [], trending)
    const result = await service.getHeatmap('24h')
    assert.equal(result.status, 'partial')
    assert.deepEqual(result.tokens, [])
    assert.equal(service.calls.length, 1)
  }
})
