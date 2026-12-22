/** Folds the v1 trader-state trigger rows into the legacy trader-state answer (#831). */

import {
  asRecordLoose,
  asStringRaw,
  normalizeVenueSymbol,
  parseFiniteJsonNumber,
  parseNullableInt,
  parseNullableNumber,
} from './parse.js'
import type { PhoenixPositionTriggerEnrichment } from './types.js'

export function triggerRecordPriceUsd(
  triggerRecord: Record<string, unknown>,
  positionRecord: Record<string, unknown>,
): number | null {
  const trigger = asRecordLoose(triggerRecord.trigger)
  if (!trigger) return null

  const directPrice = parseNullableNumber(
    trigger.triggerPriceUsd ?? trigger.priceUsd ?? trigger.triggerPrice ?? trigger.price,
  )
  if (directPrice !== null) return directPrice

  const triggerTicks = parseNullableNumber(trigger.triggerPriceTicks)
  if (triggerTicks === null) return null

  const entryTicks = parseNullableNumber(positionRecord.entryPriceTicks)
  const entryUsd = parseNullableNumber(positionRecord.entryPriceUsd)
  const tickDivisor = entryTicks !== null && entryUsd !== null && entryUsd > 0 ? entryTicks / entryUsd : 1000

  return tickDivisor > 0 ? triggerTicks / tickDivisor : null
}

export function activeTriggerRows(input: unknown): Record<string, unknown>[] {
  if (!Array.isArray(input)) return []

  return input
    .map((item) => asRecordLoose(item))
    .filter((item): item is Record<string, unknown> => {
      if (!item) return false
      const status = asStringRaw(item.status)?.toLowerCase()
      return status === null || status === 'active' || status === 'open'
    })
}

export function enrichTriggerPriceRows(
  rows: Record<string, unknown>[],
  positionRecord: Record<string, unknown>,
): unknown[] {
  return rows.map((row) => {
    const trigger = asRecordLoose(row.trigger)
    const triggerPriceUsd = triggerRecordPriceUsd(row, positionRecord)

    if (!trigger || triggerPriceUsd === null) {
      return row
    }

    return {
      ...row,
      trigger: {
        ...trigger,
        triggerPriceUsd,
      },
    }
  })
}

export function firstTriggerPriceUsd(
  rows: Record<string, unknown>[],
  positionRecord: Record<string, unknown>,
): number | null {
  for (const row of rows) {
    const price = triggerRecordPriceUsd(row, positionRecord)
    if (price !== null) return price
  }

  return null
}

export function syntheticOrderFromTrigger(
  symbol: string,
  kind: 'take_profit' | 'stop_loss',
  row: Record<string, unknown>,
  positionRecord: Record<string, unknown>,
): Record<string, unknown> | null {
  const trigger = asRecordLoose(row.trigger)
  if (!trigger) return null

  const price = triggerRecordPriceUsd(row, positionRecord)
  if (price === null) return null

  const positionLots = Math.abs(parseNullableNumber(positionRecord.basePositionLots) ?? 0)
  const positionDecimals = parseNullableInt(positionRecord.baseLotsDecimals) ?? 2
  const sizeUi =
    positionLots > 0
      ? positionLots / 10 ** positionDecimals
      : parseNullableNumber(asRecordLoose(positionRecord.positionSize)?.ui)
  const percent = parseNullableNumber(trigger.percent)
  const id =
    asStringRaw(row.conditionalTakeProfitId) ??
    asStringRaw(row.conditionalStopLossId) ??
    asStringRaw(row.orderId) ??
    `${symbol}-${kind}-${price}`
  const cancelMeta = conditionalTriggerCancelMeta(row, id)

  return {
    orderSequenceNumber: id,
    symbol,
    side: asStringRaw(trigger.side),
    price,
    triggerPrice: price,
    tradeSizeRemaining: sizeUi === null ? null : { value: sizeUi, decimals: 0, ui: String(sizeUi) },
    initialTradeSize: sizeUi === null ? null : { value: sizeUi, decimals: 0, ui: String(sizeUi) },
    isReduceOnly: true,
    isConditionalOrder: true,
    conditionalOrderKind: kind,
    conditionalOrderIndex: cancelMeta.conditionalOrderIndex,
    executionDirection: cancelMeta.executionDirection,
    status: asStringRaw(row.status) ?? 'active',
    percent,
    raw: row,
  }
}

export function conditionalTriggerCancelMeta(
  row: Record<string, unknown>,
  id: string,
): { conditionalOrderIndex: number | null; executionDirection: string | null } {
  const directIndex = parseNullableInt(row.conditionalOrderIndex ?? row.index)
  const directDirection = asStringRaw(row.executionDirection ?? row.triggerDirection)
  if (directIndex !== null && directDirection !== null) {
    return { conditionalOrderIndex: directIndex, executionDirection: directDirection }
  }

  const match = id.match(/-(\d+)-(gt|lt)$/i)
  return {
    conditionalOrderIndex: directIndex ?? (match ? Number.parseInt(match[1], 10) : null),
    executionDirection: directDirection ?? (match ? match[2].toLowerCase() : null),
  }
}

export function buildPhoenixTriggerEnrichment(v1Raw: unknown): Map<string, PhoenixPositionTriggerEnrichment> {
  const result = new Map<string, PhoenixPositionTriggerEnrichment>()
  const v1Record = asRecordLoose(v1Raw)
  const snapshot = asRecordLoose(v1Record?.snapshot)
  const subaccounts = Array.isArray(snapshot?.subaccounts) ? snapshot.subaccounts : []

  for (const rawSubaccount of subaccounts) {
    const subaccount = asRecordLoose(rawSubaccount)
    if (!subaccount) continue

    const subaccountIndex = parseNullableInt(subaccount.subaccountIndex) ?? 0
    const positions = Array.isArray(subaccount.positions) ? subaccount.positions : []

    for (const rawPosition of positions) {
      const position = asRecordLoose(rawPosition)
      const venueSymbol = normalizeVenueSymbol(asStringRaw(position?.symbol))
      if (!position || !venueSymbol) continue

      const takeProfitRows = activeTriggerRows(position.takeProfitTriggers)
      const stopLossRows = activeTriggerRows(position.stopLossTriggers)
      const conditionalTakeProfitRows = activeTriggerRows(position.conditionalTakeProfitTriggers)
      const conditionalStopLossRows = activeTriggerRows(position.conditionalStopLossTriggers)
      const allTakeProfitRows = [...conditionalTakeProfitRows, ...takeProfitRows]
      const allStopLossRows = [...conditionalStopLossRows, ...stopLossRows]
      const syntheticOrders = [
        ...allTakeProfitRows.map((row) => syntheticOrderFromTrigger(venueSymbol, 'take_profit', row, position)),
        ...allStopLossRows.map((row) => syntheticOrderFromTrigger(venueSymbol, 'stop_loss', row, position)),
      ].filter((order): order is Record<string, unknown> => order !== null)

      result.set(`${subaccountIndex}:${venueSymbol}`, {
        takeProfitPrice: firstTriggerPriceUsd(allTakeProfitRows, position),
        stopLossPrice: firstTriggerPriceUsd(allStopLossRows, position),
        takeProfitTriggers: enrichTriggerPriceRows(takeProfitRows, position),
        stopLossTriggers: enrichTriggerPriceRows(stopLossRows, position),
        conditionalTakeProfitTriggers: enrichTriggerPriceRows(conditionalTakeProfitRows, position),
        conditionalStopLossTriggers: enrichTriggerPriceRows(conditionalStopLossRows, position),
        syntheticOrders,
      })
    }
  }

  return result
}

type Row = Record<string, unknown>
function ui(value: unknown) {
  return parseFiniteJsonNumber(asRecordLoose(value)?.ui ?? value)
}

// Rise 0.16.2 computeMarketMarginFromInputs calculates signed position value
// at the mark, then adds virtual quote lots to get PnL (funding is separate).
// Leverage is a display field, not inferable from the tier or required margin.
function walletPosition(p: Row, risk: Row | null, legacy: unknown[]) {
  const symbol = normalizeVenueSymbol(asStringRaw(p.symbol))
  const lots = String(p.basePositionLots)
  if (!symbol || !/^[-]?\d+$/.test(lots)) throw Error('Invalid Phoenix position')
  const sign = Math.sign(Number(lots))
  if (!sign) return { ...p, positionSize: 0 }
  const size = ui(p.basePositionUnits)
  const entry = ui(p.entryPriceUsd)
  const matches = legacy.map(asRecordLoose).filter((old): old is Row => {
    if (!old || normalizeVenueSymbol(asStringRaw(old.symbol)) !== symbol) return false
    if (
      old.positionSequenceNumber != null &&
      String(old.positionSequenceNumber) !== String(p.positionSequenceNumber)
    )
      return false
    if (old.basePositionLots != null && String(old.basePositionLots) !== lots) return false
    const sameSequence =
      p.positionSequenceNumber != null && String(old.positionSequenceNumber) === String(p.positionSequenceNumber)
    const sameUnits = size !== null && size === ui(old.positionSize)
    if (size !== null && !sameUnits) return false
    if (entry !== null && entry !== ui(old.entryPrice)) return false
    return (sameSequence && (sameUnits || String(old.basePositionLots) === lots)) || (sameUnits && entry !== null)
  })
  const old = matches.length === 1 ? matches[0] : undefined
  const quantity = size ?? ui(old?.positionSize)
  if (quantity === null || Math.sign(quantity) !== sign) throw Error('Phoenix position size unavailable')
  const value = ui(risk?.positionValue)
  const signedValue = value === null ? null : sign * Math.abs(value)
  const quote = String(p.virtualQuotePositionLots)
  const mark = signedValue === null ? null : signedValue / quantity
  const valueLots = signedValue === null ? null : Math.round(signedValue * 1e6)
  const pnl =
    valueLots === null
      ? null
      : /^-?\d+$/.test(quote) && Number.isSafeInteger(valueLots)
        ? Number(BigInt(valueLots) + BigInt(quote)) / 1e6
        : ui(old?.unrealizedPnl)
  const leverage = ui(old?.leverage)
  return {
    ...p,
    ...risk,
    positionSize: String(quantity),
    entryPrice: entry === null ? old?.entryPrice : { ui: String(entry) },
    markPrice: mark === null ? null : { ui: String(mark) },
    unrealizedPnl: pnl === null ? null : { ui: String(pnl) },
    leverage: value !== null && leverage && leverage > 0 ? leverage : null,
  }
}

export function mergePhoenixTraderState(
  raw: unknown,
  v1Raw: unknown | null,
): { traders: unknown[]; triggerSource: 'v1' | 'legacy' } {
  const rawRecord = asRecordLoose(raw)
  const legacy = Array.isArray(rawRecord?.traders) ? rawRecord.traders : []
  const v1 = asRecordLoose(v1Raw)
  const accounts = asRecordLoose(v1?.snapshot)?.subaccounts
  // Choose one coherent snapshot. Legacy may predate an internal transfer
  // or a cancellation and must never patch current V1 balances or exits.
  if (!Array.isArray(accounts)) {
    if (v1Raw != null) throw Error('Incomplete Phoenix snapshot')
    return { traders: legacy, triggerSource: 'legacy' }
  }
  const ids = new Set<number>()
  const portfolio = parseNullableInt(v1?.traderPdaIndex) ?? 0
  const sameSlot =
    Number.isSafeInteger(v1?.slot) &&
    Number(v1?.slot) > 0 &&
    v1?.slot === rawRecord?.slot &&
    (v1?.slotIndex == null || rawRecord?.slotIndex == null || v1.slotIndex === rawRecord.slotIndex) &&
    (rawRecord?.authority == null || rawRecord.authority === v1?.authority)
  const traders = accounts.map((raw) => {
    const row = asRecordLoose(raw) ?? {}
    const id = row.subaccountIndex
    if (
      typeof id !== 'number' ||
      !Number.isSafeInteger(id) ||
      id < 0 ||
      ids.has(id) ||
      !Array.isArray(row.positions)
    )
      throw Error('Incomplete Phoenix subaccounts')
    ids.add(id)
    const margin = row.marginError ? null : asRecordLoose(row.margin)
    const prior = sameSlot
      ? legacy
          .map(asRecordLoose)
          .filter((t) => t && (t.traderPdaIndex ?? 0) === portfolio && (t.traderSubaccountIndex ?? 0) === id)
      : []
    const display = prior.length === 1 && Array.isArray(prior[0]?.positions) ? prior[0].positions : []
    const positions = row.positions.map((item: unknown) => {
      const p = asRecordLoose(item) ?? {}
      const risk = asRecordLoose(asRecordLoose(margin?.positions)?.[String(p.symbol)])
      return walletPosition(p, risk, display)
    })
    const limitOrders: Record<string, unknown[]> = {}
    for (const group of Array.isArray(row.orders) ? row.orders : []) {
      const symbol = normalizeVenueSymbol(asStringRaw(group.symbol))
      if (symbol && Array.isArray(group.orders)) limitOrders[symbol] = group.orders
    }
    return {
      ...margin,
      positions,
      limitOrders,
      marginUnavailable: ui(margin?.portfolioValue) === null,
      traderPdaIndex: portfolio,
      traderSubaccountIndex: id,
      collateralBalance: row.collateral == null ? null : { ui: String(Number(row.collateral) / 1e6) },
    }
  })
  if (!ids.has(0)) throw Error('Missing Phoenix cross account')
  const enrichment = buildPhoenixTriggerEnrichment(v1Raw)
  if (enrichment.size === 0) return { traders, triggerSource: 'v1' }

  const enrichedTraders = traders.map((rawTrader) => {
    const trader = asRecordLoose(rawTrader)
    if (!trader) return rawTrader

    const traderSubaccountIndex = parseNullableInt(trader.traderSubaccountIndex) ?? 0
    const positions = Array.isArray(trader.positions)
      ? trader.positions.map((rawPosition) => {
          const position = asRecordLoose(rawPosition)
          const venueSymbol = normalizeVenueSymbol(asStringRaw(position?.symbol))
          const trigger = venueSymbol ? enrichment.get(`${traderSubaccountIndex}:${venueSymbol}`) : undefined
          if (!position || !trigger) return rawPosition

          return {
            ...position,
            takeProfitPrice: trigger.takeProfitPrice,
            stopLossPrice: trigger.stopLossPrice,
            takeProfitTriggers: trigger.takeProfitTriggers,
            stopLossTriggers: trigger.stopLossTriggers,
            conditionalTakeProfitTriggers: trigger.conditionalTakeProfitTriggers,
            conditionalStopLossTriggers: trigger.conditionalStopLossTriggers,
          }
        })
      : trader.positions

    const limitOrders = asRecordLoose(trader.limitOrders) ? { ...asRecordLoose(trader.limitOrders) } : {}
    for (const [key, trigger] of enrichment.entries()) {
      const [subaccountIndex, venueSymbol] = key.split(':')
      if (Number(subaccountIndex) !== traderSubaccountIndex || trigger.syntheticOrders.length === 0) continue

      const existing = Array.isArray(limitOrders[venueSymbol]) ? (limitOrders[venueSymbol] as unknown[]) : []
      const existingIds = new Set(
        existing
          .map((order) => asStringRaw(asRecordLoose(order)?.orderSequenceNumber))
          .filter((id): id is string => id !== null),
      )
      const newOrders = trigger.syntheticOrders.filter((order) => {
        const id = asStringRaw(asRecordLoose(order)?.orderSequenceNumber)
        return id === null || !existingIds.has(id)
      })
      limitOrders[venueSymbol] = [...existing, ...newOrders]
    }

    return { ...trader, positions, limitOrders }
  })

  return { traders: enrichedTraders, triggerSource: 'v1' }
}
