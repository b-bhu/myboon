import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cancellation, cancelLimit } from './cancel.js'
import type { PhoenixUpstream } from './upstream.js'

const input = {
  authority: '11111111111111111111111111111111',
  symbol: 'BTC',
  subaccountIndex: 5,
  side: 'bid' as const,
  orderSequenceNumber: '18446744073709551612',
  priceTicks: '420005',
  sizeRemainingLots: '7',
}
const resting = { ...input, status: 'partially_filled' }
function fixture(rows: object[]) {
  return {
    authority: input.authority,
    traderPdaIndex: 0,
    status: 'ready',
    accounts: [{ subaccountIndex: 5, orders: [{ symbol: 'BTC', orders: rows }] }],
  } as unknown as Parameters<typeof cancelLimit>[1]
}

test('cancel one resting limit on the selected child, preserving native u64 strings', async () => {
  let sent: unknown
  const up = {
    getRawSdkClient: () => ({
      exchange: { ready: async () => {} },
      ixs: {
        buildCancelOrdersById: (params: unknown) => {
          sent = params
        },
      },
    }),
  } as unknown as PhoenixUpstream
  await cancelLimit(
    up,
    fixture([resting, { ...resting, orderSequenceNumber: '1' }]),
    cancellation.parse(input),
  )
  assert.deepEqual(sent, {
    authority: input.authority,
    symbol: 'BTC',
    traderPdaIndex: 0,
    traderSubaccountIndex: 5,
    orders: [{ priceInTicks: '420005', orderSequenceNumber: input.orderSequenceNumber }],
  })
})

test('reject stale, ambiguous or mismatched orders before calling the SDK', async () => {
  const up = {} as PhoenixUpstream
  for (const change of [
    { authority: '2'.repeat(32) },
    { subaccountIndex: 0 },
    { symbol: 'ETH' },
    { side: 'ask' as const },
    { priceTicks: '420006' },
    { sizeRemainingLots: '8' },
    { orderSequenceNumber: '18446744073709551613' },
  ])
    await assert.rejects(
      cancelLimit(up, fixture([resting]), { ...input, ...change }),
      /ORDER_CHANGED|ACCOUNT_MISMATCH/,
    )
  for (const rows of [
    [],
    [resting, resting],
    [{ ...resting, status: 'filled' }],
    [{ ...resting, change: 'closed' }],
  ])
    await assert.rejects(cancelLimit(up, fixture(rows), input), /ORDER_CHANGED/)
  for (const orderSequenceNumber of [123, '18446744073709551616', '0', 'abc', '-1', '1.2'])
    assert.equal(cancellation.safeParse({ ...input, orderSequenceNumber }).success, false)
  assert.equal(cancellation.safeParse({ ...input, orders: [input] }).success, false)
})
