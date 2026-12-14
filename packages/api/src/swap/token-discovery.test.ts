import { test } from 'node:test'
import assert from 'node:assert/strict'
import { poolCandidates, compareSearch } from './token-discovery.js'

const sol = 'So11111111111111111111111111111111111111112'
const stable = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const uncommon = 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn'
const ref = (address: string) => ({ data: { id: 'solana_' + address } })
const pair = { relationships: { base_token: ref(sol), quote_token: ref(stable) } }
const fixture = {
  data: [pair, pair],
  included: [
    { ...ref(sol).data, attributes: { address: sol, symbol: 'SOL', name: 'Wrapped Solana' } },
    // Simulate an unverified duplicate symbol from the other side of the pool.
    { ...ref(stable).data, attributes: { address: stable, symbol: 'SOL', name: 'Duplicate' } },
  ],
}
test('frozen candidates expose omitted exact matches and duplicate ticker noise, so Jupiter remains authoritative', () => {
  for (const query of [sol, 'Wrapped', 'solana']) assert.deepEqual(poolCandidates(fixture, query), [sol])
  assert.deepEqual(poolCandidates(fixture, stable), [stable])
  for (const query of ['', 'unsupported', sol.toLowerCase()]) assert.deepEqual(poolCandidates(fixture, query), [])
  assert.deepEqual(compareSearch(poolCandidates(fixture, 'SOL'), [sol]), { missing: [], falseMatches: [stable] })
  for (const query of [uncommon, 'JitoSOL'])
    assert.deepEqual(compareSearch(poolCandidates(fixture, query), [uncommon]), { missing: [uncommon], falseMatches: [] })
})
