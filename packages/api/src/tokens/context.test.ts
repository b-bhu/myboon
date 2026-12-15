import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createContextRoutes } from './context.js'
import type { CoingeckoClient } from '../coingecko/client.js'

const mint = 'So11111111111111111111111111111111111111112'
const get = (payload: unknown, part = 'overview') => createContextRoutes({ get: async () =>
  payload ? { ok: true, stale: true, fetchedAt: 1000, data: payload } : { ok: false, reason: 'plan_required' }
} as CoingeckoClient).request('/' + mint + '/context?part=' + part)

test('mismatched addresses and unavailable trader entitlements cannot appear as empty or zero', async () => {
  assert.equal((await get({ data: { attributes: { symbol: 'SOL', address: 'wrong' } } })).status, 503)
  assert.equal((await get(null, 'traders')).status, 503)
  const ok = await get({ data: { attributes: { address: mint, symbol: 'SOL' } } })
  const data = await ok.json()
  assert.equal(data.stale, true)
  assert.equal(data.rows[0].value, 'Unavailable')
})

test('holder gaps are not interpolated', async () => {
  const response = await get({ data: { attributes: { token_holders_list: [
    ['2026-01-01', 4], ['2026-01-02', null], ['2026-01-03', 8],
  ] } } }, 'holders')
  assert.equal((await response.json()).rows.length, 2)
})

test('holder snapshot UUID is not a token address and requires matching metadata', async () => {
  const data = { id: '028abe73-b97b-46b6-807b-8284176149b2', attributes: { token_holders_list: [['2026-12-10', 17]] } }
  const snapshot = (address?: string) => get({ data, meta: { token: { address } } }, 'holders')
  assert.equal((await snapshot(mint)).status, 200)
  assert.equal((await snapshot('wrong')).status, 503)
  assert.equal((await snapshot()).status, 503)
})

const address = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
const resource = (attributes: unknown) => ({ data: { id: 'solana_' + mint, attributes } })

test('concentration loads separately and retains provider percentages without deriving missing shares', async () => {
  const calls: string[] = []
  const app = createContextRoutes({ get: async (path: string) => {
    calls.push(path)
    return { ok: true, stale: false, fetchedAt: 2000, data: resource({ holders: [
      { rank: 1, label: 'Example', address, percentage: '10.6207' },
      { address: mint, amount: '3' },
    ] }) }
  } } as CoingeckoClient)
  const result = await (await app.request('/' + mint + '/context?part=concentration')).json()
  assert.deepEqual(calls, ['/onchain/networks/solana/tokens/' + mint + '/top_holders'])
  assert.equal(result.stale, false)
  assert.equal(result.fetchedAt, 2000)
  assert.match(result.note, /total supply/)
  assert.deepEqual(result.rows, [
    { address, name: '#1 · Example', value: '10.6207%' },
    { address: mint, name: 'Holder', value: 'Unavailable' },
  ])
})

test('trader totals retain measured zero, unknown values, wallet and provider window', async () => {
  const response = await get(resource({ traders: [
    { address, total_buy_usd: '12', total_sell_usd: '0' },
    { address: mint, label: 'Example', total_sell_usd: '10' },
  ] }), 'traders')
  const result = await response.json()
  assert.match(result.note, /does not specify/)
  assert.equal(result.stale, true)
  assert.deepEqual(result.rows, [
    { name: 'Trader', address, value: 'Bought $12 · Sold $0' },
    { name: 'Example', address: mint, value: 'Bought Unavailable · Sold $10' },
  ])
})

test('empty lists, malformed lists and mismatched resources have distinct results', async () => {
  for (const [part, key] of Object.entries({ holders: 'token_holders_list', traders: 'traders', concentration: 'holders' })) {
    assert.deepEqual((await (await get(resource({ [key]: [] }), part)).json()).rows, [])
    assert.equal((await get(resource({ [key]: [{}] }), part)).status, 503)
    assert.equal((await get(resource({}), part)).status, 503)
  }
  for (const part of ['traders', 'concentration', 'holders']) {
    assert.equal((await get({ data: { id: 'solana_' + address, attributes: { holders: [], traders: [], token_holders_list: [] } } }, part)).status, 503)
  }
  assert.equal((await get({ data: [] }, 'pools')).status, 200)
})

test('pool identities require selected mint, valid address and consistent resource id', async () => {
  const pool = {
    id: 'solana_' + address,
    attributes: { name: 'X / SOL', address, reserve_in_usd: '200', transactions: { h24: { buys: 3, sells: 1 } } },
    relationships: { quote_token: { data: { id: 'solana_' + mint } } },
  }
  const invalid = [{ ...pool, relationships: {} }, { ...pool, id: 'solana_' + mint }, { ...pool, attributes: { address: 'bad' } }]
  assert.equal((await get({ data: invalid }, 'pools')).status, 503)
  const included = [...invalid, pool]
  const result = await (await get({ data: included }, 'pools')).json()
  assert.deepEqual(result.rows, [{ name: 'X / SOL', address, value: '$200' }])
  const overview = async () => (await get({ ...resource({ address: mint }), included })).json()
  assert.equal((await overview()).rows[3].value, 'Unavailable')
  included.push({ ...pool, relationships: { base_token: pool.relationships.quote_token } })
  assert.equal((await overview()).rows[3].value, '3 / 1')
})

test('SOL chart pool counts require the live reviewed base, quote and venue and fail independently of the quote', async () => {
  const { SOL_POOL } = await import('@myboon/shared/latest-updates')
  const { USDC_MINT } = await import('../coingecko/market-reads.js')
  const leg = (id: string) => ({ data: { id } })
  const pair = {
    id: 'solana_' + SOL_POOL, attributes: { address: SOL_POOL, transactions: { h24: { buys: 7, sells: 9 } } },
    relationships: { dex: leg('orca'), base_token: leg('solana_' + mint), quote_token: leg('solana_' + USDC_MINT) },
  }
  let stale = false
  const app = createContextRoutes({ get: async (url: string) => {
    if (url.endsWith(SOL_POOL)) return { ok: true, stale, fetchedAt: 900, data: { data: pair } }
    return { ok: true, stale: false, fetchedAt: 1000, data: resource({ address: mint, price_usd: '55' }) }
  } } as CoingeckoClient)
  const read = async () => (await app.request('/' + mint + '/context')).json()
  const overview = await read()
  assert.equal(overview.rows[3].value, '7 / 9')
  assert.equal(overview.rows[3].address, SOL_POOL)
  assert.equal(overview.fetchedAt, 900)
  stale = true
  assert.equal((await read()).rows[3].value, 'Unavailable')
  stale = false
  pair.relationships.quote_token = leg('solana_' + address)
  const changed = await read()
  assert.equal(changed.rows[3].value, 'Unavailable')
  assert.equal(changed.rows[0].value, '$55')
})
