import { exitSlippageBps } from './sdk.js'
import type { ProtectionMark } from './upstream.js'
import {
  Direction,
  Side,
  StopLossOrderKind,
  executionPriceFromSlippageBps,
  ticks,
  type ExchangeMarketSnapshot,
  type TriggerOrderParamsInput,
} from '@ellipsis-labs/rise'
import { check, type Account } from './accounts.js'
import type { Intent } from './orders.js'
import { parseUsdcAmountAtomic } from './request.js'

// The market precision guard allows down to 10^-18 USD. Keep decimal inputs
// and the one-sided cap on this grid until all comparisons have finished.
const scale = 10n ** 18n
function decimal(value: string | number) {
  const [digits, exp] = String(value).split('e')
  const [whole, fraction = ''] = digits.split('.')
  const power = 18 + Number(exp ?? 0) - fraction.length
  check(power >= 0 && power <= 60 && /^\d+$/.test(whole + fraction), 'PRICE_RANGE')
  return BigInt(whole + fraction) * 10n ** BigInt(power)
}
function usd(value: bigint) {
  return String(value / scale) + ('.' + String(value % scale).padStart(18, '0')).replace(/\.?0+$/, '')
}
function safe(n: bigint) {
  check(n > 0n && n <= BigInt(Number.MAX_SAFE_INTEGER), 'PRICE_RANGE')
  return Number(n)
}
export function verifiedMark(mark: ProtectionMark | undefined, symbol: string, head: number) {
  const now = Date.now()
  const freshTime = (ms: number) => Number.isSafeInteger(ms) && ms <= now && now - ms <= 10000
  check(
    mark?.markPrice &&
      mark.markPrice > 0 &&
      Number.isFinite(mark.markPrice) &&
      mark.symbol === symbol &&
      freshTime(mark.receivedAt) &&
      freshTime(mark.sourceMs) &&
      mark.sourceMs <= mark.receivedAt &&
      Number.isSafeInteger(mark.batchSlot) &&
      Number.isSafeInteger(mark.markSlot) &&
      mark.markSlot > 0 &&
      mark.markSlot <= mark.batchSlot &&
      mark.batchSlot - mark.markSlot <= 32 &&
      Math.abs(head - mark.batchSlot) <= 32 &&
      Math.abs(head - mark.markSlot) <= 32,
    'MARK_UNAVAILABLE',
    503,
  )
  return mark.markPrice
}
export function entry(i: Intent, m: ExchangeMarketSnapshot, top: number) {
  const unit = BigInt(m.tickSize) * 10n ** BigInt(m.baseLotsDecimals + 12)
  function parse(value: string | number) {
    const raw = decimal(value)
    check(raw % unit === 0n, 'OFF_TICK')
    return BigInt(safe(raw / unit))
  }
  const ref = parse(i.limitPrice ?? top)
  const buy = i.side === 'long'
  const bps = BigInt(i.slippageBps ?? 0)
  const cap = buy ? (ref * (10000n + bps)) / 10000n : (ref * (10000n - bps) + 9999n) / 10000n
  const priceTicks = safe(cap)
  const priceUsd = usd(cap * unit)
  return {
    priceTicks,
    priceUsd,
    lots() {
      const collateral = parseUsdcAmountAtomic((i.marginUsdc ?? i.notionalUsd)!)!
      return Number((collateral * decimal(i.leverage ?? 1)) / (scale * ref * BigInt(m.tickSize)))
    },
    protection(
      index: number,
      lots: number,
      account: Account | undefined,
      active: boolean,
      head: number,
      mark?: ProtectionMark,
    ) {
      const positions = account?.positions.filter((p) => p.symbol === i.symbol) ?? []
      const prior = Number(positions[0]?.basePositionLots ?? 0)
      check(
        !i.reduceOnly &&
          positions.length <= 1 &&
          (!positions.length || /^-?\d+$/.test(positions[0].basePositionLots)) &&
          Number.isSafeInteger(prior) &&
          (buy ? prior >= 0 : prior <= 0),
        'PROTECTION_EXPOSURE',
      )
      const exits = [...positions, ...(account?.triggers.filter((t) => t.symbol === i.symbol) ?? [])]
      for (const row of exits) {
        check(
          !row.takeProfitTriggers?.length &&
            !row.stopLossTriggers?.length &&
            ![...(row.conditionalTakeProfitTriggers ?? []), ...(row.conditionalStopLossTriggers ?? [])].some(
              (t) => t.trigger.usePercent,
            ),
          'PROTECTION_CONFLICT',
        )
      }
      check(
        !account?.orders.some(
          (group) =>
            group.symbol === i.symbol &&
            group.orders.some((o) => o.reduceOnly || o.side !== (buy ? 'bid' : 'ask')),
        ),
        'PROTECTION_CONFLICT',
      )
      const legs = (['takeProfit', 'stopLoss'] as const).flatMap((kind) => {
        const raw = i[kind]
        if (!raw) return []
        const tp = kind === 'takeProfit',
          greater = tp === buy
        const trigger = parse(raw)
        const beyond = (value: bigint) => (greater ? trigger * unit > value : trigger * unit < value)
        check(beyond((tp ? cap : ref) * unit), 'EXIT_PRICE')
        if (active) {
          check(beyond(decimal(verifiedMark(mark, i.symbol, head))), 'EXIT_MARK')
        }
        const toleranceBps = tp ? exitSlippageBps.tp : exitSlippageBps.sl
        check(!buy || trigger > 1n, 'PRICE_RANGE')
        const bound = executionPriceFromSlippageBps(ticks(trigger), buy ? Side.Ask : Side.Bid, toleranceBps)
        // Trigger and execution notional must both fit signed quote lots.
        check(
          (bound > trigger ? bound : trigger) * BigInt(m.tickSize) * BigInt(lots) <= (1n << 63n) - 1n,
          'PRICE_RANGE',
        )
        return [
          {
            kind,
            triggerUsd: usd(trigger * unit),
            triggerTicks: Number(trigger),
            executionUsd: usd(bound * unit),
            executionTicks: safe(bound),
            toleranceBps,
            direction: greater ? ('greater' as const) : ('less' as const),
            side: buy ? ('sell' as const) : ('buy' as const),
            orderKind: 'ioc' as const,
            reduceOnly: true as const,
          },
        ]
      })
      return {
        status: 'proposed' as const,
        attachment: i.orderType === 'limit' ? ('parent' as const) : ('position' as const),
        settlement: 'pending' as const,
        traderPdaIndex: 0,
        subaccountIndex: index,
        symbol: i.symbol,
        assetId: m.assetId,
        side: i.side,
        lots,
        priorLots: prior,
        entryTicks: priceTicks,
        entryUsd: priceUsd,
        legs,
      }
    },
  }
}
export type Protection = ReturnType<ReturnType<typeof entry>['protection']>
export function triggerOrders(plan: Protection) {
  function trigger(greater: boolean): TriggerOrderParamsInput | null {
    const leg = plan.legs.find((l) => (l.direction === 'greater') === greater)
    return leg
      ? {
          triggerDirection: greater ? Direction.GreaterThan : Direction.LessThan,
          tradeSide: leg.side === 'sell' ? Side.Ask : Side.Bid,
          orderKind: StopLossOrderKind.IOC,
          triggerPrice: ticks(BigInt(leg.triggerTicks)),
          executionPrice: ticks(BigInt(leg.executionTicks)),
        }
      : null
  }
  return { greaterTriggerOrder: trigger(true), lessTriggerOrder: trigger(false) }
}
