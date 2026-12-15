import assert from 'node:assert/strict'
import test from 'node:test'
import type { CoingeckoClient } from '../coingecko/client.js'
import { createActivityEngine } from './engine.js'
import { wallets } from './wallets.js'

const now = Date.parse('2026-12-15T00:00:00Z')
const mint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
const wallet = 'W'.repeat(44)
const other = 'X'.repeat(44)
const quote = 'Q'.repeat(44)
const attrs = { tx_hash: 'B'.repeat(88), tx_from_address: wallet, block_timestamp: new Date(now - 60000).toISOString(),
  from_token_address: quote, to_token_address: mint, from_token_amount: '2', to_token_amount: '4', volume_in_usd: '100' }
const buys = Array.from({ length: 300 }, (_, i) => ({ id: String(i), attributes: attrs }))
const sell = { id: 'sell', attributes: { ...attrs, from_token_address: mint, to_token_address: quote, volume_in_usd: '70000' } }

function fixture(next: string | null, includeOther = false) {
  const calls: unknown[] = []
  const client: CoingeckoClient = {
    async get<T>(path: string, query: Parameters<CoingeckoClient['get']>[1]) {
      calls.push(query.cursor)
      const traders = includeOther ? [{ address: wallet }, { address: other }] : [{ address: wallet }]
      const data = !path.endsWith('/trades') ? { data: { id: 'solana_' + mint, attributes: { holders: [], traders } } }
        : path.includes(other) ? { data: [{ id: 'other', attributes: { ...attrs, tx_from_address: other, volume_in_usd: '45000' } }], meta: { next_cursor: null } }
        : query.cursor ? { data: [buys[299], sell], meta: { next_cursor: next } }
        : { data: buys, meta: { next_cursor: 'second' } }
      return { ok: true, stale: false, fetchedAt: now, data: data as T }
    },
  }
  return { calls, client }
}

test('a second page reverses the net, preserving separate swaps in a transaction and dropping the boundary duplicate', async () => {
  const { client, calls } = fixture(null)
  const result = await wallets(client, now)
  assert.equal(result[0].metric.value, -40000)
  assert.match(result[0].summary, /301 swaps/)
  assert.deepEqual(calls, [undefined, undefined, undefined, 'second'])
})

test('cursor repetition and page cap exclude the whole unknown net and mark engine coverage partial', async () => {
  for (const cursor of ['second', 'third']) {
    const { client, calls } = fixture(cursor, true)
    const result = await wallets(client, now)
    assert.equal(result.partial, true)
    assert.equal(result[0].metric.value, 45000)
    assert.match(result[0].coverage, /1 of 2/)
    assert.equal(calls.length, 5)
    await assert.rejects(wallets(fixture(cursor).client, now), /unavailable/)
  }
})

test('a missing trader list and complete empty holder windows yield partial coverage instead of a failed wallet timeline', async () => {
  const bonk = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
  const at = now + 900_000
  const client: CoingeckoClient = {
    async get<T>(path: string) {
      if (path.endsWith('/top_traders')) return { ok: false, reason: 'not_found' }
      const data = path.endsWith('/top_holders')
        ? { data: { id: 'solana_' + bonk, attributes: { holders: [wallet, other, quote].map(address => ({ address })) } } }
        : { data: [], meta: { next_cursor: null } }
      return { ok: true, stale: false, fetchedAt: at, data: data as T }
    },
  }
  const engine = createActivityEngine(client, [{ collect: wallets, kind: 'wallets' }], () => at)
  assert.deepEqual(await engine.timeline('wallets'), {
    items: [], nextCursor: null, asOf: new Date(at).toISOString(), partial: true,
  })
})
