import {
  decimal,
  evidence,
  fillId,
  flowId,
  paymentId,
  microUsd,
  sources,
  timestamp,
  usd,
  type Bucket,
} from './profile-data.js'
import { flightCosts } from './flight-cost.js'
import type { PhoenixUpstream } from './upstream.js'

const day = 86400000
const days = { '1D': 1, '1W': 7, '1M': 30, '3M': 90 }
export type Period = keyof typeof days | 'All'
const start = (b: Bucket) => timestamp(b.startTime * 1000)
// Phoenix includes the last whole second. Use an exclusive boundary for
// adjacency, completed intervals and fills with millisecond timestamps.
const end = (b: Bucket) => timestamp((b.endTime + 1) * 1000)

function components(b: Bucket) {
  return {
    realized: decimal(b.cumulativePnl),
    unrealized: decimal(b.unrealizedPnl),
    funding: decimal(b.cumulativeFundingPayment),
    maker: decimal(b.cumulativeMakerFee),
    taker: decimal(b.cumulativeTakerFee),
  }
}

async function observations(
  read: ReturnType<typeof sources>['pnl'],
  from: number | null,
  now: number,
  inception: number | null,
  reasons: Set<string>,
) {
  const buckets = new Map<number, Bucket>()
  const conflicts = new Set<number>()
  let hasOpenBucket = false
  let upper = now,
    calls = 0
  // Walk years newest first. Within each window a capped explicit-start
  // response can be oldest first, so drain its tail before stepping back.
  while (upper > 0) {
    let lower =
      from === null
        ? Math.max(0, upper - 365 * day)
        : inception !== null && inception >= from
          ? from
          : from - Math.max(2 * 3600000, Math.ceil((now - from) / 30))
    const previous = lower
    for (;;) {
      if (calls++ >= 12) {
        reasons.add('window_limit')
        break
      }
      const page = await read(lower, upper, from === null ? 1440 : 300)
      let latest = lower
      for (const b of page) {
        const t = end(b)
        if (start(b) >= t) throw new Error('Invalid bucket')
        if (t > now) {
          if (start(b) <= now) hasOpenBucket = true
          continue
        }
        if (t <= lower && !buckets.has(t)) continue
        latest = Math.max(latest, t)
        const old = buckets.get(t)
        if (
          old &&
          (start(old) !== start(b) ||
            old.cumulativePnl !== b.cumulativePnl ||
            old.unrealizedPnl !== b.unrealizedPnl ||
            old.cumulativeFundingPayment !== b.cumulativeFundingPayment ||
            old.cumulativeMakerFee !== b.cumulativeMakerFee ||
            old.cumulativeTakerFee !== b.cumulativeTakerFee)
        ) {
          conflicts.add(t)
          reasons.add('conflicting_bucket')
        }
        buckets.set(t, b)
      }
      if (page.length < 1440 || latest >= upper) break
      if (latest <= lower) {
        reasons.add('stalled_window')
        break
      }
      lower = latest
    }
    if (from !== null || calls > 12 || (inception !== null && previous <= inception)) break
    upper = previous
  }
  for (const t of conflicts) buckets.delete(t)
  if (!buckets.size && hasOpenBucket) reasons.add('no_closed_observations')
  return [...buckets.values()].sort((a, b) => end(a) - end(b))
}

export async function performance(up: PhoenixUpstream, authority: string, period: Period) {
  const now = Date.now()
  const from = period === 'All' ? null : now - days[period] * day
  const read = sources(up, authority)
  const reasons = new Set<string>()
  const fees = new Set<string>()
  const [flows, trades] = await Promise.all([
    evidence(read.flows, flowId, 0, fees),
    evidence(read.trades, fillId, 0, fees),
  ])
  const first = flows.rows
    .slice()
    .sort(
      (a, b) =>
        a.timestamp - b.timestamp ||
        a.slot - b.slot ||
        a.slotIndex - b.slotIndex ||
        a.eventIndex - b.eventIndex,
    )[0]
  // A complete authority collateral ledger starting with a deposit from a
  // zero balance establishes the earliest possible funded trading activity.
  const inception =
    flows.frontier === -Infinity &&
    trades.frontier === -Infinity &&
    first?.category === 'deposit' &&
    first.amount > 0 &&
    first.balanceAfter === first.amount &&
    !trades.rows.some((f) => f.timestamp < first.timestamp)
      ? first.timestamp
      : null
  const all = await observations(read.pnl, from, now, inception, reasons)
  const preceding = from === null ? undefined : all.filter((b) => end(b) <= from).at(-1)
  const selected = all.filter((b) => from === null || end(b) > from)
  if (preceding) selected.unshift(preceding)
  const opening = selected[0]
  const atInception =
    opening &&
    !preceding &&
    inception !== null &&
    inception >= (from ?? 0) &&
    inception < end(opening) &&
    !trades.rows.some((f) => f.timestamp < start(opening)) &&
    !flows.rows.some((f) => f.traderPdaIndex !== 0 && f.timestamp < start(opening))
  const baseline = atInception ? 'inception' : preceding ? 'preceding' : opening ? 'first_available' : 'none'
  const effectiveStart = opening ? (atInception ? start(opening) : end(opening)) : null
  const asOf = selected.length ? end(selected.at(-1)!) : null
  let empty = false
  if (!opening) {
    if (
      !reasons.size &&
      !flows.rows.length &&
      !trades.rows.length &&
      flows.frontier === -Infinity &&
      trades.frontier === -Infinity
    ) {
      const funding = await evidence(read.funding, paymentId, 0, fees)
      empty = !funding.rows.length && funding.frontier === -Infinity && !reasons.has('conflicting_bucket')
    }
    if (!empty && !reasons.has('no_closed_observations')) reasons.add('no_observations')
  } else {
    if (!preceding && !atInception) reasons.add('incomplete_baseline')
    if (selected.length === 1 && !atInception) reasons.add('insufficient_observations')
    // A rolling window normally starts inside a bucket. Its last closed
    // predecessor anchors the first interval, unless that interval is missing.
    if (
      from !== null &&
      !atInception &&
      (!preceding || from - end(preceding) >= end(preceding) - start(preceding))
    )
      reasons.add('shifted_start')
    const last = selected.at(-1)!
    if (now - end(last) >= end(last) - start(last)) reasons.add('stale_end')
    for (let i = 1; i < selected.length; i++) {
      if (start(selected[i]) !== end(selected[i - 1])) reasons.add('bucket_gap_or_overlap')
    }
  }
  const interval = trades.rows.filter(
    (f) => effectiveStart !== null && asOf !== null && f.timestamp >= effectiveStart && f.timestamp < asOf,
  )
  const { debits: extra, unknownFrom } = await flightCosts(up, authority, fees)(
    interval,
    flows.rows,
    Math.max(trades.frontier, flows.frontier),
  )
  // The collateral ledger covers the authority. Only claim full fee coverage
  // when the exhausted ledger establishes that all activity is in portfolio 0.
  if (
    !empty &&
    (flows.frontier !== -Infinity || !flows.rows.length || flows.rows.some((f) => f.traderPdaIndex !== 0))
  )
    fees.add('portfolio_0_only')
  const base =
    atInception || !opening
      ? { realized: 0n, unrealized: 0n, funding: 0n, maker: 0n, taker: 0n }
      : components(opening)
  function point(time: number, values: typeof base) {
    const realized = values.realized - base.realized,
      unrealized = values.unrealized - base.unrealized
    const funding = values.funding - base.funding,
      maker = values.maker - base.maker,
      taker = values.taker - base.taker
    const verifiedZero =
      time === effectiveStart ||
      (time <= unknownFrom && interval.some((f) => f.traderPdaIndex === 0 && f.timestamp < time))
    const cost = extra.filter((d) => d.timestamp < time).reduce((sum, d) => sum + microUsd(d.micro), 0n)
    const known = realized + unrealized + funding - maker - taker - cost
    return {
      timestamp: time,
      realizedChangeUsd: usd(realized),
      unrealizedChangeUsd: usd(unrealized),
      fundingUsd: usd(funding),
      makerCostUsd: usd(maker),
      takerCostUsd: usd(taker),
      verifiedAdditionalFlightCostUsd: cost || verifiedZero ? usd(cost) : null,
      pnlUsd: usd(known),
    }
  }
  const points =
    selected.length === 1 && !atInception ? [] : selected.map((b) => point(end(b), components(b)))
  if (atInception) points.unshift(point(start(opening), base))
  return {
    scope: 'authority',
    period,
    timeUnit: 'unix_ms',
    requested: { start: from, end: now },
    effective: { start: effectiveStart, end: asOf },
    asOf,
    baseline,
    coverage: {
      status: empty ? 'empty' : reasons.size || fees.size ? 'partial' : 'complete',
      reasons: [...reasons],
      flight: { scope: 'portfolio_0', reasons: [...fees].sort() },
    },
    points,
    summary: points.length > 1 ? points.at(-1) : null,
  }
}
