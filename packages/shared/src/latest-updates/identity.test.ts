import test from 'node:test'
import assert from 'node:assert/strict'
import { coinIdentity, editorialCandidates, eligibleActionKinds, reviewedPhoenixSymbol } from './index.js'

test('only reviewed IDs confer route eligibility, independently of historical chart coverage', () => {
  assert.deepEqual(eligibleActionKinds('solana'), ['swap', 'spot', 'perps'])
  for (const key of ['bitcoin', 'ethereum']) assert.deepEqual(eligibleActionKinds(key), ['perps'])
  for (const key of ['BTC', 'eth', 'wrapped-bitcoin', 'hyperliquid', 'sol', 'toString']) {
    assert.deepEqual(eligibleActionKinds(key), [])
    assert.equal(reviewedPhoenixSymbol(key), undefined)
  }
})

test('shortlist metadata is display-only and cannot change reviewed identity or substitute a ticker', async () => {
  const request = async () => Response.json({
    asOf: '2026-01-01', expiresAt: '2026-01-02',
    assets: [
      { coinId: 'bitcoin', name: 'Fake', symbol: 'fake' },
      { coinId: 'wrapped-bitcoin', name: ' Wrapped Bitcoin ', symbol: 'btc', mint: 'spoof' },
      { coinId: 'wrapped-bitcoin', name: 'Duplicate' },
      { coinId: 'other', name: 'bad\nname', symbol: '<b>' },
    ],
  })
  const list = await editorialCandidates('url', 'test', request, Date.parse('2026-01-01'))
  assert.deepEqual(list, [coinIdentity('bitcoin'), {
    assetKey: 'wrapped-bitcoin', coinId: 'wrapped-bitcoin', name: 'Wrapped Bitcoin', symbol: 'BTC',
    instrumentId: 'coin:wrapped-bitcoin', mint: null,
  }, coinIdentity('other')])
  assert.deepEqual(eligibleActionKinds(list[1]!.assetKey), [])
  await assert.rejects(editorialCandidates('url', 'test', request, Date.parse('2026-01-02')))
})
