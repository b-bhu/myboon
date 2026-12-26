import { z } from 'zod'
import { check, type snapshot } from './accounts.js'
import { sdkAuthority, sdkSymbol } from './sdk.js'
import type { PhoenixUpstream } from './upstream.js'

const positiveU64 = z.string().refine((s) => /^[1-9]\d{0,19}$/.test(s) && BigInt(s) <= 0xffffffffffffffffn)
export const cancellation = z
  .object({
    authority: z.string().min(32).max(44),
    subaccountIndex: z.number().int().min(0).max(255),
    symbol: z.string().regex(/^[A-Z0-9._-]{1,32}$/),
    side: z.enum(['bid', 'ask']),
    orderSequenceNumber: positiveU64,
    priceTicks: positiveU64,
    sizeRemainingLots: positiveU64,
  })
  .strict()

export async function cancelLimit(
  up: PhoenixUpstream,
  state: ReturnType<typeof snapshot>,
  input: z.infer<typeof cancellation>,
) {
  const { authority, subaccountIndex, symbol, side, orderSequenceNumber, priceTicks, sizeRemainingLots } =
    input
  check(
    state.authority === authority && state.traderPdaIndex === 0 && state.status === 'ready',
    'ACCOUNT_MISMATCH',
    409,
  )
  const matches = state.accounts
    .filter((a) => a.subaccountIndex === subaccountIndex)
    .flatMap((a) => a.orders)
    .filter((m) => m.symbol === symbol)
    .flatMap((m) => m.orders)
    .filter((o) => o.orderSequenceNumber === orderSequenceNumber)
  const row = matches[0]
  check(
    matches.length === 1 &&
      row &&
      row.change !== 'closed' &&
      ['open', 'active', 'resting', 'partiallyfilled', 'live'].includes(
        row.status?.toLowerCase().replace(/[_ -]/g, ''),
      ) &&
      row.side === side &&
      row.priceTicks === priceTicks &&
      row.sizeRemainingLots === sizeRemainingLots,
    'ORDER_CHANGED',
    409,
  )
  const client = up.getRawSdkClient()
  await client.exchange.ready()
  return client.ixs.buildCancelOrdersById({
    authority: sdkAuthority(authority),
    symbol: sdkSymbol(symbol),
    traderPdaIndex: 0,
    traderSubaccountIndex: subaccountIndex,
    orders: [{ priceInTicks: priceTicks, orderSequenceNumber }],
  })
}
