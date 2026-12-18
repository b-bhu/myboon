import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizePositionLedger } from './position-ledger.js'
import type { PositionLedgerEvent, PositionLedgerInput } from './types.js'

function event(time: number, eventType: PositionLedgerEvent['eventType'], totalUsd: string | null,
  patch: Partial<PositionLedgerEvent> = {}): PositionLedgerEvent {
  return {
    walletAddress: 'owner', poolAddress: 'pool', positionAddress: 'position',
    signature: String(time), instructionIndex: 0, eventId: null, slot: time, blockTime: time, eventType,
    mintX: 'x', mintY: 'y', amountX: null, amountY: null, amountXUsd: null, amountYUsd: null,
    totalUsd, removalFraction: null, ...patch,
  }
}

const claim = event(4, 'claim', '5')
const fixture: PositionLedgerInput = {
  wallet: 'owner', pool: 'pool', position: 'position', coverage: 'complete', remaining: null,
  events: [
    event(1, 'open', '900'), // refundable rent is excluded
    event(1, 'add', '30', { amountX: '2', amountY: '10', instructionIndex: 1 }),
    event(2, 'add', '30', { amountX: '1', amountY: '10' }),
    event(3, 'remove', '55', { removalFraction: '0.5' }),
    claim, { ...claim }, event(4, 'reward', '3', { instructionIndex: 1 }),
    event(5, 'remove', '70', { removalFraction: '1' }),
    event(5, 'close', '970', { instructionIndex: 1 }),
  ],
  marks: [1, 2, 3, 4, 5].flatMap(blockTime => [
    { blockTime, mint: 'x', usd: String(blockTime === 5 ? 40 : 10 * blockTime) },
    { blockTime, mint: 'y', usd: '1' },
    { blockTime, mint: 'So11111111111111111111111111111111111111112', usd: '100' },
  ]),
  feeEvidence: [1, 2, 3, 4, 5].map(blockTime => ({
    signature: String(blockTime), blockTime, payer: 'owner', allocated: true, feeLamports: '1000000',
  })),
}
test('top-up, partial removal, claims and full close reconcile independently', () => {
  const result = summarizePositionLedger(fixture)
  assert.equal(result.events.length, 8)
  assert.equal(result.depositsUsd, '60')
  assert.equal(result.returnedUsd, '133')
  assert.equal(result.networkSol, '0.005')
  assert.equal(result.networkUsd, '0.5')
  assert.equal(result.lpResultUsd, '72.5')
  // 1.5 X and 10 Y sold at each of $30 and $40, less the $60 basis.
  assert.equal(result.holdingResultUsd, '65')
  assert.equal(result.versusHoldingUsd, '7.5')
  assert.equal(result.closed, true)
})

test('an open flat price position with verified zero fees has real zero results', () => {
  const result = summarizePositionLedger({
    ...fixture, events: fixture.events.slice(0, 2),
    feeEvidence: fixture.feeEvidence.map(f => ({ ...f, feeLamports: '0' })),
    remaining: { principalUsd: '29', unclaimedUsd: '1', blockTime: 1 },
  })
  assert.equal(result.closed, false)
  assert.equal(result.lpResultUsd, '0')
  assert.equal(result.holdingResultUsd, '0')
  assert.equal(result.versusHoldingUsd, '0')
})

test('missing prices, fee allocation and removal fractions affect only dependent totals', () => {
  const noFx = summarizePositionLedger({ ...fixture, marks: fixture.marks.filter(m => m.mint.length === 1) })
  assert.equal(noFx.networkSol, '0.005')
  assert.equal(noFx.networkUsd, null)
  assert.equal(noFx.lpResultUsd, null)
  assert.equal(noFx.holdingResultUsd, '65')
  const sparse = summarizePositionLedger({ ...fixture,
    events: fixture.events.map(e => ({ ...e, removalFraction: null })) })
  assert.equal(sparse.lpResultUsd, '72.5')
  assert.equal(sparse.holdingResultUsd, null)
  assert.ok(sparse.reasons.includes('missing_removal_fraction'))
  const uncertain = summarizePositionLedger({ ...fixture,
    feeEvidence: fixture.feeEvidence.map(f => ({ ...f, allocated: false })) })
  assert.equal(uncertain.networkSol, null)
  assert.equal(uncertain.holdingResultUsd, '65')
  const partial = summarizePositionLedger({ ...fixture, coverage: 'partial' })
  assert.equal(partial.versusHoldingUsd, null)
  assert.equal(partial.events.length, 8)
  assert.throws(() => summarizePositionLedger({ ...fixture, wallet: 'other' }), { code: 'INVALID_ARGUMENT' })
})
