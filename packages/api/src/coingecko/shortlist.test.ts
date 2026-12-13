import test from 'node:test'
import assert from 'node:assert/strict'
import { createCoingeckoClient } from './client.js'
import { createEditorialShortlist } from './shortlist.js'
import { buildCallerRegistry } from '../internal/callers.js'
import { createInternalAtlasRoutes } from '../internal/atlas-routes.js'

const coin = (id: string, cap: number) => ({ id, name: id, symbol: 'same', market_cap: cap })
function fixture() {
  const state = { now: 1_800_000_000_000, calls: 0, category: true, fail: false, partial: false }
  const coins = Array.from({length: 112}, (_, i) => coin('asset' + i, 200 - i))
  const client = createCoingeckoClient({
    apiBase: 'https://pro-api.coingecko.com/api/v3', apiKey: 'mock', rpm: 60, now: () => state.now,
    fetchImpl: async (url) => {
      state.calls++
      const u = new URL(String(url))
      if (u.pathname.endsWith('/categories/list')) return Response.json(state.category ? [{ category_id: 'stablecoins' }] : [])
      if (u.searchParams.get('category') === 'stablecoins') {
        if (state.fail) return new Response(null, {status: 500})
        return Response.json([coins[0], coins[3]])
      }
      return Response.json(state.partial ? coins.slice(0, 4) : [coins[0], coin('invalid', 0), ...coins, coins[2]])
    },
  })
  return { state, load: createEditorialShortlist(client, () => state.now) }
}

test('editorial ranking coalesces, filters stablecoins before slicing, deduplicates by ID, and expires', async () => {
  const { state, load } = fixture()
  const [a,b] = await Promise.all([load(), load()])
  assert.equal(state.calls, 3)
  assert.equal(a,b)
  assert.equal(a?.assets.length, 100)
  assert.equal(a?.assets[0].coinId, 'asset1')
  assert.equal(a?.assets.at(-1)?.coinId, 'asset101')
  assert.equal(a?.assets.at(-1)?.rank, 100)
  state.now += 86_399_999
  assert.equal(await load(), a)
  state.now++
  state.fail = true
  assert.equal(await load(), null)
  const calls = state.calls
  assert.equal(await load(), null)
  assert.equal(state.calls, calls)
  state.fail = false
  state.now += 5000
  assert.notEqual((await load())?.asOf, a?.asOf)
})

test('missing category or truncated universe does not publish partial lists', async () => {
  for (const mode of ['category','partial'] as const) {
    const {state,load} = fixture()
    state[mode] = mode === 'partial'
    assert.equal(await load(), null)
  }
})

test('internal auth runs before upstream access, returns private data or 503', async () => {
  const {state,load} = fixture()
  const token = 't'.repeat(48)
  const app = createInternalAtlasRoutes({supabaseUrl:'https://example.invalid', serviceRoleKey:'fake',
    callers:buildCallerRegistry({ legacyToken:token }), editorialAssets:load,log:()=>{} })
  const auth = { headers: {authorization:'Bearer ' + token} }
  assert.equal((await app.request('/editorial-assets')).status, 401)
  assert.equal(state.calls,0)
  const r = await app.request('/editorial-assets',auth)
  assert.equal(r.status,200)
  assert.match(r.headers.get('cache-control') ?? '',/no-store/)
  state.now += 86_400_000
  state.partial = true
  assert.equal((await app.request('/editorial-assets',auth)).status,503)
})
