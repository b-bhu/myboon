import type {
  FillRecord as Fill,
  CollateralEventV2 as Flow,
  TraderFundingHistoryEvent as Payment,
} from '@ellipsis-labs/rise'
import type { PhoenixUpstream } from './upstream.js'

export type { Fill, Flow, Payment }
export type { PnlDataPoint as Bucket } from '@ellipsis-labs/rise'

// Keep decimal inputs exact through subtraction. SDK number fields arrive as
// doubles, so use their shortest round-trippable decimal representation.
export const microUsd = (amount: bigint) => amount * 1_000_000_000_000n
export function decimal(value: number | string) {
  const match = /^(-?)(\d{1,40})(?:\.(\d{1,40}))?(?:[eE]([+-]?\d{1,2}))?$/.exec(String(value))
  if (!match) throw new Error('Invalid decimal')
  const [, sign, whole, fraction = '', exponent = '0'] = match
  const n = BigInt(sign + whole + fraction)
  const power = 18 + Number(exponent) - fraction.length
  if (power >= 0) return n * 10n ** BigInt(power)
  const factor = 10n ** BigInt(-power)
  if (n % factor) throw new Error('Unsupported precision')
  return n / factor
}
export const abs = (n: bigint) => (n < 0n ? -n : n)
export function units(n: bigint, places = 18) {
  if (places < 0 || places > 36) throw new Error('Unsupported scale')
  const digits = abs(n)
    .toString()
    .padStart(places + 1, '0')
  const value = places
    ? (digits.slice(0, -places) + '.' + digits.slice(-places)).replace(/\.?0+$/, '')
    : digits
  return (n < 0n ? '-' : '') + value
}
export function usd(n: bigint) {
  const micro = (abs(n) + 500_000_000_000n) / 1_000_000_000_000n
  return (micro && n < 0n ? '-' : '') + micro / 1000000n + '.' + String(micro % 1000000n).padStart(6, '0')
}

export function timestamp(n: number) {
  if (!Number.isSafeInteger(n) || n < 0 || n > 8640000000000000) throw new Error('Invalid timestamp')
  return n
}
export function fillId(f: Fill) {
  const coordinates = [
    f.traderPdaIndex,
    f.subaccountIndex,
    f.traderId,
    f.slot,
    f.slotIndex,
    f.instructionIndex,
    f.eventIndex,
  ]
  if (!coordinates.every(Number.isSafeInteger)) throw new Error('Invalid fill coordinates')
  return f.fillId ? 'fill:' + f.fillId : 'execution:' + coordinates.join(':')
}
export function flowId(f: Flow) {
  return [
    'flow',
    f.traderPdaIndex,
    f.traderSubaccountIndex,
    f.slot,
    f.slotIndex,
    f.eventIndex,
    f.assetIndex,
  ].join(':')
}
export function paymentId(f: Payment) {
  return [
    'funding',
    0,
    f.subaccountIndex,
    f.timestamp,
    f.symbol,
    f.positionSide,
    f.positionSize,
    f.fundingPayment,
    f.fundingRatePercentage,
  ].join(':')
}

export function sources(up: PhoenixUpstream, authority: string, symbol?: string) {
  const api = up.getRawSdkClient().api
  const options = () => ({ signal: AbortSignal.timeout(up.config.requestTimeoutMs) })
  return {
    trades: (cursor?: string) =>
      api
        .trades()
        .getTraderTradesHistory(
          authority,
          { limit: 100, pdaIndex: 0, marketSymbol: symbol, cursor },
          options(),
        ),
    flows: (nextCursor?: string) =>
      api.collateral().getUserCollateralHistoryV2(authority, { limit: 100, nextCursor }, options()),
    funding: async (cursor?: string) => {
      const { events, ...page } = await api
        .funding()
        .getTraderFundingHistory(authority, { limit: 100, pdaIndex: 0, symbol, cursor }, options())
      return { ...page, data: events }
    },
    assets: () => api.collateral().getAssets(options()),
    pnl: (startTime: number, endTime: number, limit: number) =>
      api.traders().getTraderPnl(authority, { startTime, endTime, limit }, options()),
  }
}

type Page<T> = { data: T[]; hasMore: boolean; nextCursor: string | null }
export type Stream<T> = { rows: T[]; cursor?: string; seen: Set<string>; frontier: number }
export function stream<T>(): Stream<T> {
  return { rows: [], seen: new Set(), frontier: Infinity }
}

// A page can end partway through a timestamp. Only release rows strictly
// newer than its oldest timestamp until the next page resolves that tie.
export async function advance<T extends { timestamp: number }>(
  s: Stream<T>,
  read: (cursor?: string) => Promise<Page<T>>,
  key: (item: T) => string,
) {
  const page = await read(s.cursor)
  const { nextCursor, hasMore } = page
  if (hasMore && (!nextCursor || s.seen.has(nextCursor))) throw new Error('Stalled history')
  if (nextCursor) s.seen.add(nextCursor)
  const rows = new Map(s.rows.map((r) => [key(r), r]))
  for (const r of page.data) {
    if (timestamp(r.timestamp) <= s.frontier) rows.set(key(r), r)
  }
  s.rows = [...rows.values()]
  s.cursor = nextCursor ?? undefined
  s.frontier = hasMore ? Math.min(s.frontier, ...page.data.map((r) => r.timestamp)) : -Infinity
}

// Ancillary evidence may be incomplete without invalidating the main series.
export async function evidence<T extends { timestamp: number }>(
  read: (cursor?: string) => Promise<Page<T>>,
  key: (item: T) => string,
  since: number,
  reasons: Set<string>,
) {
  const s = stream<T>()
  try {
    for (let i = 0; i < 4 && s.frontier >= since; i++) await advance(s, read, key)
    if (s.frontier >= since) reasons.add('evidence_limit')
  } catch {
    reasons.add('evidence_unavailable')
  }
  return s
}
