import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEarnRoutes, parseListings } from './routes.js'

const sol = { address: 'So11111111111111111111111111111111111111112', decimals: 9 }
const usdc = { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6 }
const id = '9RqDTfwCx2SgxsvKpspQHc38HUo3B6hRd3oR9JR966Ps'
const pool = { address: id, whirlpoolsConfig: '2LecshUwdy9xi7meFgHtFJQNSKk4KdTrcpvaB56dP2NQ',
  tokenA: sol, tokenB: usdc, tokenMintA: sol.address, tokenMintB: usdc.address, poolType: 'whirlpool',
  hasWarning: false, price: '123', tickSpacing: 16, feeRate: 300, tvlUsdc: '123', stats: { '24h': { volume: '42' } } }

test('Orca and Raydium require the supported pool family, configuration and corresponding mints', () => {
  const orca = parseListings('orca', { data: [pool, { ...pool, tokenMintB: sol.address }, { ...pool, hasWarning: true }] })
  assert.equal(orca.length, 1)
  const ray = { type: 'Concentrated', programId: 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK', id,
    mintA: sol, mintB: usdc, config: { id: pool.whirlpoolsConfig, tradeFeeRate: 100, tickSpacing: 1 },
    price: 123, feeRate: 0.0001, tvl: 50, day: { volume: 10 } }
  assert.equal(parseListings('raydium', { success: true, data: { data: [ray,
    { ...ray, programId: id }, { ...ray, type: 'Standard' }, { ...ray, feeRate: 0.005 }] } }).length, 1)
})

test('Kamino accepts a known mint, rejects malformed addresses and falls back only to bounded stale reads', async () => {
  let now = 0
  const api = createEarnRoutes(async () => now === 0 ? Response.json([{ reserve: id,
    liquidityTokenMint: sol.address, totalSupply: '5', totalBorrow: '1', supplyApy: '0.05' }])
    : new Response(null, { status: 503 }), () => now)
  const root = '/kamino/reserves/'
  assert.equal((await api.request(root + 'invalid')).status, 400)
  assert.equal((await api.request(root + id)).status, 200)
  assert.equal((await api.request(root + sol.address)).status, 404)
  now = 40_000
  assert.equal((await (await api.request(root + id)).json()).stale, true)
  now = 300_000
  assert.equal((await api.request(root + id)).status, 503)
})
