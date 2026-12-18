import Decimal from 'decimal.js'
import { MeteoraClientError } from './errors.js'
import type { PositionLedgerInput, PositionLedgerEvent } from './types.js'

const Money = Decimal.clone({ precision: 80 })
const SOL = 'So11111111111111111111111111111111111111112'
export type LedgerReason = 'incomplete_history' | 'missing_event_value' | 'missing_amount' | 'missing_price'
  | 'missing_fee' | 'unallocated_fee' | 'missing_removal_fraction' | 'missing_valuation' | 'missing_event_order'

function amount(value?: string | null): Decimal | null {
  if (!value?.trim()) return null
  try {
    const n = new Money(value)
    return n.isFinite() && !n.isNegative() ? n : null
  } catch { return null }
}

const zero = new Money(0)
const plus = (a: Decimal | null, b: Decimal | null) => a && b ? a.plus(b) : null
const value = (n: Decimal | null) => n?.toFixed() ?? null

export function summarizePositionLedger(input: PositionLedgerInput) {
  const reasons = new Set<LedgerReason>()
  const seen = new Set<string>()
  const events: PositionLedgerEvent[] = []
  let complete = input.coverage === 'complete' && input.events.length > 0
  for (const event of input.events) {
    if (!input.wallet || !input.pool || !input.position || (event.walletAddress && event.walletAddress !== input.wallet)
      || (event.positionAddress && event.positionAddress !== input.position) || (event.poolAddress && event.poolAddress !== input.pool)) {
      throw new MeteoraClientError('INVALID_ARGUMENT', 'Mismatched wallet, pool or position in ledger')
    }
    if (!event.walletAddress || !event.positionAddress || !event.poolAddress) {
      complete = false
      continue
    }
    if (event.eventType === 'unknown' || !event.signature || event.instructionIndex === null) complete = false
    const key = JSON.stringify([event.signature, event.instructionIndex, event.eventType,
      event.eventId ?? [event.mintX, event.mintY, event.amountX, event.amountY]])
    if (event.signature && event.instructionIndex !== null && seen.has(key)) continue
    seen.add(key)
    events.push(event)
  }
  events.sort((a, b) => (a.slot !== null && b.slot !== null ? a.slot - b.slot : 0)
    || (a.blockTime ?? 0) - (b.blockTime ?? 0) || (a.instructionIndex ?? 0) - (b.instructionIndex ?? 0))
  if (!events.some(e => e.eventType === 'add')) complete = false
  if (!complete) reasons.add('incomplete_history')

  const mark = (mint: string | null, time: number | null) =>
    mint && time !== null ? amount(input.marks.find(m => m.mint === mint && m.blockTime === time)?.usd) : null
  const priced = (units: Decimal | null, mint: string | null, time: number | null) => {
    if (units?.isZero()) return zero
    if (!units) { reasons.add('missing_amount'); return null }
    const price = mark(mint, time)
    if (!price) { reasons.add('missing_price'); return null }
    return units.mul(price)
  }
  const eventValue = (e: PositionLedgerEvent) => {
    const total = amount(e.totalUsd)
    if (total) return total
    const x = amount(e.amountXUsd) ?? priced(amount(e.amountX), e.mintX, e.blockTime)
    const y = e.eventType === 'reward' ? zero : amount(e.amountYUsd) ?? priced(amount(e.amountY), e.mintY, e.blockTime)
    if (!x || !y) reasons.add('missing_event_value')
    return plus(x, y)
  }
  let deposits: Decimal | null = zero
  let returned: Decimal | null = zero
  let benchmark: Decimal | null = zero
  const held = new Map<string, Decimal>()
  function withdraw(fraction: Decimal, time: number | null) {
    for (const [mint, units] of held) {
      const sold = units.mul(fraction)
      benchmark = plus(benchmark, priced(sold, mint, time))
      held.set(mint, units.minus(sold))
    }
  }

  let closed = false
  for (const e of events) {
    if (e.eventType === 'open' || e.eventType === 'unknown') continue
    if (e.eventType === 'close') {
      // Closure is a status event. The principal is normally a separate removal.
      closed = true
      const removal = events.some(other => other.signature === e.signature && other.eventType === 'remove')
      if (!removal && (e.amountX !== null || e.amountY !== null)) returned = plus(returned, eventValue(e))
      else if (!removal && [...held.values()].some(units => units.gt(0))) {
        returned = null
        reasons.add('missing_event_value')
      }
      withdraw(new Money(1), e.blockTime)
      continue
    }
    if (e.eventType === 'add') {
      deposits = plus(deposits, eventValue(e))
      for (const [mint, raw] of [[e.mintX, e.amountX], [e.mintY, e.amountY]] as const) {
        const units = amount(raw)
        if (units?.isZero()) continue
        if (!mint || !units) { benchmark = null; reasons.add('missing_amount'); continue }
        held.set(mint, (held.get(mint) ?? zero).plus(units))
      }
      continue
    }
    returned = plus(returned, eventValue(e))
    if (e.eventType !== 'remove') continue
    const fraction = amount(e.removalFraction)
    if (!fraction || fraction.gt(1)) {
      reasons.add('missing_removal_fraction')
      benchmark = null
    } else withdraw(fraction, e.blockTime)
  }
  const remaining = closed ? zero : plus(amount(input.remaining?.principalUsd), amount(input.remaining?.unclaimedUsd))
  if (!remaining) reasons.add('missing_valuation')
  if (!closed) withdraw(new Money(1), input.remaining?.blockTime ?? null)
  if (events.some(e => e.blockTime === null && e.slot === null)) {
    benchmark = null
    reasons.add('missing_event_order')
  }

  let network: Decimal | null = zero
  let networkUsd: Decimal | null = zero
  for (const signature of new Set(events.map(e => e.signature))) {
    const evidence = input.feeEvidence.filter(f => f.signature === signature)
    const fee = evidence[0]
    const lamports = amount(fee?.feeLamports)
    if (!fee || !fee.payer || !lamports?.isInteger() || !fee.allocated ||
      evidence.some(f => !f.allocated || f.payer !== fee.payer || f.feeLamports !== fee.feeLamports)) {
      reasons.add(fee && !fee.allocated ? 'unallocated_fee' : 'missing_fee')
      network = networkUsd = null
      continue
    }
    if (fee.payer !== input.wallet) continue
    const sol = lamports.div(1_000_000_000)
    network = plus(network, sol)
    networkUsd = plus(networkUsd, priced(sol, SOL, fee.blockTime))
  }
  if (!complete) deposits = returned = benchmark = network = networkUsd = null
  const lp = deposits && returned && remaining && networkUsd
    ? returned.plus(remaining).minus(deposits).minus(networkUsd) : null
  const holding = deposits && benchmark ? benchmark.minus(deposits) : null
  return {
    events, closed, reasons: [...reasons], depositsUsd: value(deposits), returnedUsd: value(returned),
    remainingUsd: value(remaining), networkSol: value(network), networkUsd: value(networkUsd),
    lpResultUsd: value(lp), holdingResultUsd: value(holding),
    versusHoldingUsd: value(lp && holding ? lp.minus(holding) : null),
  }
}
