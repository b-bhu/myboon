import { address, createSolanaRpc } from '@solana/kit'
import {
  decodeConditionalOrderCollection,
  PHOENIX_PROGRAM_ADDRESS,
  Side,
  StopLossOrderKind,
  Direction,
} from '@ellipsis-labs/rise'
import { check, fresh, type Account } from './accounts.js'
import type { Protection } from './protection.js'

type Rpc = ReturnType<typeof createSolanaRpc>
type Collection = ReturnType<typeof decodeConditionalOrderCollection>
export type Evidence = {
  plan: Protection
  trader: string
  collection: string
  priorIds: string[]
  observed?: {
    id: string
    slot: number
    parent?: string
    detached?: boolean
    disappearedAt?: number
  }
}

// Rise 0.16.2 ConditionalOrderCollection codec includes the 8-byte discriminator.
export const collectionBytes = (capacity: number) => 96 + 112 * capacity
export async function collectionState(rpc: Rpc, trader: string, key: string, slot: number) {
  const info = await rpc
    .getAccountInfo(address(key), {
      encoding: 'base64',
      commitment: 'confirmed',
      minContextSlot: BigInt(slot),
    })
    .send()
  fresh(Number(info.context.slot), slot)
  check(Number(info.context.slot) >= slot, 'STALE_SNAPSHOT', 503)
  if (info.value === null) return null
  check(info.value.owner === PHOENIX_PROGRAM_ADDRESS, 'CONDITIONAL_ACCOUNT_INVALID', 503)
  const bytes = Buffer.from(info.value.data[0], 'base64')
  const result = decodeConditionalOrderCollection(bytes)
  check(
    result.header.traderKey === trader &&
      result.header.len <= result.header.capacity &&
      bytes.length === collectionBytes(result.header.capacity),
    'CONDITIONAL_ACCOUNT_INVALID',
    503,
  )
  return result
}

export function checkCapacity(c: Collection | null, plan: Protection, account?: Account) {
  const active = c?.activeOrderIndices.map((index) => c.orders[index]) ?? []
  if (c)
    check(active.length < c.header.capacity - 1 && c.header.len < c.header.capacity, 'CONDITIONAL_CAPACITY')
  const same = active.filter((o) => o.assetId === plan.assetId)
  const reported = [...(account?.positions ?? []), ...(account?.triggers ?? [])].filter(
    (p) => p.symbol === plan.symbol,
  )
  for (const row of reported) {
    const tp = row.conditionalTakeProfitTriggers ?? [],
      sl = row.conditionalStopLossTriggers ?? []
    check(Math.max(tp.length, sl.length) <= same.length, 'PROTECTION_CONFLICT')
  }
  let reserved = 0n
  for (const order of same) {
    check(
      !order.usePercent &&
        !order.orderId &&
        order.maxSize > 0n &&
        order.maxSize >= order.fillableSize &&
        order.fillableSize >= order.filledSize,
      'PROTECTION_CONFLICT',
    )
    for (const leg of [order.greaterTriggerOrder, order.lessTriggerOrder])
      check(
        !leg.isActive || leg.tradeSide === (plan.side === 'long' ? Side.Ask : Side.Bid),
        'PROTECTION_CONFLICT',
      )
    reserved += order.maxSize - order.filledSize
  }
  check(reserved <= BigInt(Math.abs(plan.priorLots)), 'PROTECTION_CONFLICT')
  return active.map((o) => String(o.sequenceNumber))
}

// A V1 trigger id alone does not bind a conditional to the wallet's message.
// Require a new sequence on the target PDA in the execution slot, and prove
// no other successful transaction touched that PDA in that slot.
export async function coverage(
  rpc: Rpc,
  evidence: Evidence,
  signature: string,
  txSlot: number,
  slot: number,
  account?: Account,
) {
  const unknown = { status: 'unknown' as const }
  const { plan, trader, collection, priorIds } = evidence
  if (!account || account.subaccountIndex !== plan.subaccountIndex || slot < txSlot) return unknown
  if (evidence.observed && slot < evidence.observed.slot) return unknown
  try {
    const [c, history] = await Promise.all([
      collectionState(rpc, trader, collection, slot),
      rpc
        .getSignaturesForAddress(address(collection), {
          commitment: 'finalized',
          minContextSlot: BigInt(txSlot),
        })
        .send(),
    ])
    const successful = history.filter((t) => Number(t.slot) === txSlot && t.err === null)
    if (
      !c ||
      successful.length !== 1 ||
      successful[0].signature !== signature ||
      (history.length === 1000 && Number(history.at(-1)?.slot) >= txSlot) ||
      c.header.sequenceNumber.lastUpdateSlot > BigInt(slot)
    )
      return unknown
    const matches = c.activeOrderIndices.filter((index) => {
      const o = c.orders[index]
      return (
        o.assetId === plan.assetId &&
        o.slot === BigInt(txSlot) &&
        !priorIds.includes(String(o.sequenceNumber))
      )
    })
    // Missing before first identification could be either an execution or
    // cancellation. Only report absence after a later complete collection.
    const seen = evidence.observed
    if (
      seen &&
      (seen.disappearedAt !== undefined || slot > seen.slot) &&
      !c.activeOrderIndices.some((n) => String(c.orders[n].sequenceNumber) === seen.id)
    ) {
      return {
        status: 'absent' as const,
        conditionalId: seen.id,
        lots: 0,
        legs: plan.legs.map((l) => ({ kind: l.kind, status: 'absent', lots: 0 })),
      }
    }
    if (seen?.disappearedAt !== undefined || matches.length !== 1) return unknown
    const index = matches[0],
      row = c.orders[index]
    if (
      (seen && String(row.sequenceNumber) !== seen.id) ||
      row.usePercent ||
      row.maxSize !== BigInt(plan.lots) ||
      row.fillableSize > row.maxSize ||
      row.filledSize > row.fillableSize
    )
      return unknown
    const lots = Number(row.fillableSize - row.filledSize)
    const position = account.positions.find((p) => p.symbol === plan.symbol)
    if (Number(position?.basePositionLots ?? 0) !== plan.priorLots + (plan.side === 'long' ? lots : -lots))
      return unknown
    const parent = row.orderId?.orderSequenceNumber.toString()
    const openOrders = account.orders.filter((g) => g.symbol === plan.symbol).flatMap((g) => g.orders)
    const side = plan.side === 'long' ? 'bid' : 'ask'
    if (parent) {
      const open = openOrders.filter((o) => o.orderSequenceNumber === parent)
      if (
        plan.attachment !== 'parent' ||
        seen?.detached ||
        (seen?.parent !== undefined && seen.parent !== parent) ||
        row.orderId?.priceInTicks !== BigInt(plan.entryTicks) ||
        row.fillableSize === row.maxSize ||
        open.length !== 1 ||
        Number(open[0].sizeRemainingLots) !== plan.lots - Number(row.fillableSize) ||
        Number(open[0].priceTicks) !== plan.entryTicks ||
        open[0].side !== side
      )
        return unknown
    } else {
      if (row.fillableSize !== row.maxSize) return unknown
      if (
        plan.attachment === 'parent' &&
        openOrders.some((o) =>
          seen?.parent !== undefined
            ? o.orderSequenceNumber === seen.parent
            : o.side === side && Number(o.priceTicks) === plan.entryTicks,
        )
      )
        return unknown
    }
    const legs = plan.legs.map((l) => {
      const greater = l.direction === 'greater'
      const t = greater ? row.greaterTriggerOrder : row.lessTriggerOrder
      if (!t.isActive) return { kind: l.kind, status: 'absent', lots: 0 }
      check(
        t.tradeSide === (l.side === 'sell' ? Side.Ask : Side.Bid) &&
          t.orderKind === StopLossOrderKind.IOC &&
          t.executionDirection === (greater ? Direction.GreaterThan : Direction.LessThan) &&
          Number(t.triggerPrice) === l.triggerTicks &&
          Number(t.executionPrice) === l.executionTicks &&
          (!lots || Number(position?.positionSequenceNumber) === t.positionSequenceNumber),
        'AMBIGUOUS_PROTECTION',
      )
      return { kind: l.kind, status: 'confirmed', lots }
    })
    if (!legs.some((l) => l.status === 'confirmed')) return unknown
    return {
      status: legs.every((l) => l.status === 'confirmed') ? 'confirmed' : 'incomplete',
      trader,
      symbol: plan.symbol,
      index,
      conditionalId: String(row.sequenceNumber),
      parent: parent ?? null,
      attachment: parent ? (lots ? 'partial' : 'resting') : 'detached',
      lots,
      legs,
    }
  } catch {
    return unknown
  }
}
