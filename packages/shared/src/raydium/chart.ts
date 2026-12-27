import { Decimal } from 'decimal.js'

export type RaydiumCandle = {
  time: number
  open: string | null
  high: string | null
  low: string | null
  close: string | null
}
export type RaydiumTickRange = { lowerTick: number; upperTick: number }
export type RaydiumDepth = RaydiumTickRange & { liquidityRaw: string }

/** Read-only observations. All times are UTC epoch milliseconds. */
export type RaydiumChart = {
  pool: string
  asOf: number
  coverage: 'complete' | 'partial' | 'unavailable'
} & (
  | { unit: 'quote_per_base'; interval: '1h'; points: RaydiumCandle[]; attribution: string }
  | { unit: 'USD'; interval: '1h'; points: { time: number; value: string | null }[]; attribution?: string }
  | { unit: 'liquidity_raw'; interval: 'snapshot'; points: []; bounds: RaydiumTickRange | null; depth: RaydiumDepth[] }
)

// Keep the chart's rounding rules local. A direct observation needs no arithmetic.
const Price = Decimal.clone({ precision: 16, rounding: Decimal.ROUND_HALF_UP })
export function chartDecimal(value: number, invert = false): string {
  return (invert ? new Price(1).div(value) : new Price(value)).toFixed()
}
