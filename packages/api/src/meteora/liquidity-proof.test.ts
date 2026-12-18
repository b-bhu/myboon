import assert from 'node:assert/strict'
import test from 'node:test'
import type { MeteoraLiquidityEvent as Event } from '@myboon/shared/meteora/discovery'
import { classifyPoolFlow, classifyTransaction, type PoolEvidence } from './liquidity-proof.js'

// Field map checked against GET https://dlmm.datapi.meteora.ag/api-docs/openapi.json
// (components.schemas.PositionEvent and PositionPnLData), and
// https://solana.com/docs/rpc/json-structures (transaction status metadata).
// Reproduce by comparing these fields to PoolEvidence. No provider qualifies.
// /positions/{address}/historical -> events[].poolAddress, positionAddress,
// signature, slot, ixIndex and amountX/Y describe a known position. userAddress
// does not certify ownership across all positions. /positions/{pool_address}/pnl
// -> positions[], hasNext is paginated, with aggregate amounts and no per-leg shares.
// getTransaction -> meta.innerInstructions and logMessages identify DLMM events.
// pre/postTokenBalances are token units. Neither they nor sender "from" prove
// position shares, ownership continuity or absence of other funded positions.
// Missing index: replay finalized position writes for every pool from inception
// or a certified complete checkpoint, ordered by slot, transaction, instruction
// and event. Emit PoolEvidence only with gap-free coverage through the last leg.
const deposit: Event = {
  id: 'a', signature: 'sig', slot: 10, at: null, actor: 'relay', owner: 'wallet',
  positionAddress: 'first', kind: 'deposit', mintX: 'x', mintY: 'y', amountX: '1', amountY: '0', valueUsd: null,
}
const withdrawal: Event = { ...deposit, kind: 'withdrawal' }
const proof: PoolEvidence = {
  owner: 'wallet', signature: 'sig', slot: 10, poolAddress: 'pool',
  complete: true, ownershipUnchanged: true, before: {}, steps: [{ eventId: 'a', after: { first: 1n } }],
}

test('all positions determine whether a single flow crosses the funded boundary', () => {
  assert.equal(classifyPoolFlow('pool', [deposit], proof), 'entered')
  assert.equal(classifyPoolFlow('pool', [withdrawal], {
    ...proof, before: { first: 2n }, steps: [{ eventId: 'a', after: {} }],
  }), 'exited')
  assert.equal(classifyPoolFlow('pool', [deposit], {
    ...proof, before: { other: 10n }, steps: [{ eventId: 'a', after: { first: 1n, other: 10n } }],
  }), 'added')
  assert.equal(classifyPoolFlow('pool', [withdrawal], {
    ...proof, before: { first: 2n, other: 1n }, steps: [{ eventId: 'a', after: { other: 1n } }],
  }), 'reduced')
})

test('only the last leg carries the transition, and every step must match in order', () => {
  const second = { ...deposit, id: 'b', positionAddress: 'second' }
  const both = { ...proof, steps: [...proof.steps, { eventId: 'b', after: { first: 1n, second: 3n } }] }
  const result = classifyTransaction('pool', [deposit, second], [both])
  assert.deepEqual(result.map(event => event.classification), [null, 'entered'])
  assert.equal(classifyPoolFlow('pool', [second, deposit], both), null)
  assert.equal(classifyPoolFlow('pool', [deposit], both), null)
  assert.equal(classifyPoolFlow('pool', [deposit, { ...withdrawal, id: 'b' }], {
    ...proof, steps: [...proof.steps, { eventId: 'b', after: {} }],
  }), null)
})

test('unavailable history, ownership changes, unmatched balances and relayers stay generic', () => {
  assert.equal(classifyPoolFlow('pool', [deposit], null), null)
  assert.equal(classifyPoolFlow('pool', [{ ...deposit, owner: null }], { ...proof, owner: 'relay' }), null)
  const patches: Partial<PoolEvidence>[] = [{ complete: false }, { ownershipUnchanged: false }, { before: { other: 1n } },
    { before: { first: 2n } }, { signature: 'other' }, { slot: 9 }, { poolAddress: 'elsewhere' }]
  for (const patch of patches) {
    assert.equal(classifyPoolFlow('pool', [deposit], { ...proof, ...patch }), null)
  }
  assert.deepEqual(classifyTransaction('pool', [deposit], []), [{ ...deposit, classification: null }])
})
