import assert from 'node:assert/strict'
import test from 'node:test'
import type { CoingeckoClient } from '../coingecko/client.js'
import { discovery } from './discovery.js'
import { liquidity } from './liquidity.js'
import { wallets } from './wallets.js'

const now = Date.parse('2026-12-15T00:00:00Z')
const stamp = new Date(now - 60_000).toISOString()
const base = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
const quote = 'Q'.repeat(44)
const pool = 'P'.repeat(44)
const resource = (id: string) => ({ data: { id } })
const row = {
  id: 'solana_' + pool,
  attributes: { address: pool, name: 'JUP / SOL', reserve_in_usd: '250000', volume_usd: { h24: '450000' }, pool_created_at: stamp },
  relationships: { base_token: resource('solana_' + base), quote_token: resource('solana_' + quote), dex: resource('pumpswap') },
}

function stub(read: (path: string, query: Parameters<CoingeckoClient['get']>[1]) => unknown) {
  const calls: string[] = []
  const client: CoingeckoClient = {
    async get<T>(path: string, query: Parameters<CoingeckoClient['get']>[1]) {
      calls.push(path)
      return { ok: true as const, data: read(path, query) as T, stale: false, fetchedAt: now }
    },
  }
  return { client, calls }
}

test('Discovery preserves original rank, validates identity and dates, and distinguishes pool creation', async () => {
  const thin = { ...row, attributes: { ...row.attributes, reserve_in_usd: '20' } }
  const { client, calls } = stub(path => ({ data: path.endsWith('new_pools') ? [row, row] :
    [{ ...row, id: 'eth_' + pool }, row, row] }))
  const events = await discovery(client, now)
  assert.equal(calls.length, 2)
  assert.equal(events.length, 2)
  assert.match(events[0].headline, /#2/)
  assert.match(events[1].headline, /new JUP\/SOL pool/)
  assert.equal(events[1].observedAt, stamp)
  for (const invalid of [thin, { ...row, attributes: { ...row.attributes, pool_created_at: null } }]) {
    assert.deepEqual(await discovery(stub(path => ({ data: path.endsWith('new_pools') ? [invalid] : [] })).client, now), [])
  }
})

test('Liquidity counts each event once and never nets incomplete pages or reads DLMM', async () => {
  const add = { id: 'a', attributes: { base_token_address: base, quote_token_address: quote,
    block_timestamp: stamp, volume_in_usd: '95000', kind: 'add' } }
  const remove = { id: 'b', attributes: { ...add.attributes, volume_in_usd: '30000', kind: 'remove' } }
  for (const next_cursor of [null, 'more', undefined]) {
    const excluded = { ...row, id: 'solana_' + quote, attributes: { ...row.attributes, address: quote },
      relationships: { ...row.relationships, quote_token: resource('solana_' + pool), dex: resource('meteora-dlmm') } }
    const { client, calls } = stub(path => path.endsWith('trending_pools') ? { data: [excluded, row, row] } :
      { data: [add, add, remove], meta: { next_cursor } })
    const events = await liquidity(client, now)
    assert.equal(calls.length, 2)
    assert.equal(events.length, 1)
    assert.equal(events[0].metric.value, next_cursor === null ? 65000 : 95000)
    assert.equal(events[0].metric.label, next_cursor === null ? 'Net liquidity' : 'Deposit')
  }
})

test('Wallet sample deduplicates roles and swaps, preserves distinct legs and omits incomplete wallets', async () => {
  const wallet = 'W'.repeat(44)
  const buy = { id: 'buy', attributes: { tx_hash: 'A'.repeat(88), tx_from_address: wallet, block_timestamp: stamp,
    from_token_address: quote, to_token_address: base, from_token_amount: '2', to_token_amount: '4', volume_in_usd: '90000' } }
  const sell = { id: 'sell', attributes: { ...buy.attributes, from_token_address: base, to_token_address: quote, volume_in_usd: '30000' } }
  const { client, calls } = stub((path, query) => {
    if (path.endsWith('/trades')) {
      assert.equal(query.token, base)
      assert.equal(Number(query.to) - Number(query.from), 3600)
      return path.includes(wallet) ? { data: [buy, buy, sell], meta: { next_cursor: null } } :
        { data: [], meta: { next_cursor: 'more' } }
    }
    return { data: { id: 'solana_' + base, attributes: {
      holders: [{ address: wallet }, { address: quote }], traders: [{ address: wallet }],
    } } }
  })
  const [event] = await wallets(client, now)
  assert.equal(calls.length, 4)
  assert.ok(!calls.some(path => path.includes('transfers')))
  assert.equal(event.metric.value, 60000)
  assert.match(event.coverage, /Partial sample · 1 of 2/)
  assert.match(event.facts[0].label, /trader\/holder/)
})

test('A missing trade value, foreign signer or ambiguous direction invalidates that wallet window', async () => {
  const wallet = 'W'.repeat(44)
  const attributes = { tx_hash: 'B'.repeat(88), tx_from_address: wallet, block_timestamp: stamp,
    from_token_address: quote, to_token_address: base, from_token_amount: '2', to_token_amount: '4', volume_in_usd: '90000' }
  for (const invalid of [{ volume_in_usd: null }, { tx_from_address: quote }, { from_token_address: base }]) {
    const { client } = stub(path => path.endsWith('/trades') ?
      { data: [{ id: 'a', attributes }, { id: 'b', attributes: { ...attributes, ...invalid } }], meta: { next_cursor: null } } :
      { data: { id: 'solana_' + base, attributes: { holders: [], traders: [{ address: wallet }] } } })
    await assert.rejects(wallets(client, now), /unavailable/)
  }
})

test('A failed new pool read keeps the independent trending signal and discloses the gap', async () => {
  const { client } = stub(path => path.endsWith('new_pools') ? {} : { data: [row] })
  const [event] = await discovery(client, now)
  assert.match(event.coverage, /Partial/)
  assert.match(event.headline, /trending/)
})
