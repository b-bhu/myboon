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
