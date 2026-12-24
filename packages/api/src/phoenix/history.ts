import { randomBytes } from 'node:crypto'
import { flightCosts, type Debit } from './flight-cost.js'
import {
  abs,
  advance,
  decimal,
  evidence,
  fillId,
  flowId,
  paymentId,
  microUsd,
  sources,
  stream,
  units,
  usd,
  type Fill,
  type Flow,
  type Payment,
  type Stream,
} from './profile-data.js'
import type { PhoenixUpstream } from './upstream.js'
import { IntentError } from './accounts.js'

function direction(n: bigint) {
  return n === 0n ? null : n > 0n ? 'long' : 'short'
}
function execution(f: Fill) {
  // Rise HTTP TradeHistoryItem already formats base lots in human units.
  const before = decimal(f.baseLotsBefore),
    after = decimal(f.baseLotsAfter)
  const delta = after - before,
    price = decimal(f.price),
    fee = decimal(f.fees)
  if (!delta || delta !== decimal(f.baseLotsDelta) || price <= 0n) throw new Error('Inconsistent execution')
  const action = !before
    ? 'open'
    : !after
      ? 'close'
      : before * after < 0n
        ? 'flip'
        : abs(after) > abs(before)
          ? 'increase'
          : 'reduce'
  const id = fillId(f)
  const common = {
    symbol: f.marketSymbol,
    signature: f.signature,
    timestamp: f.timestamp,
    subaccountIndex: f.subaccountIndex,
    traderPdaIndex: 0,
    liquidity: f.liquidity,
  }
  const trade = {
    ...common,
    type: 'fill',
    id,
    side: delta > 0n ? 'buy' : 'sell',
    action,
    from: direction(before),
    to: direction(after),
    quantity: units(abs(delta)),
    priceUsd: units(price),
    grossUsd: units(abs(delta) * price, 36),
    impactUsd: usd(decimal(f.realizedPnl)),
  }
  return fee
    ? [trade, { ...common, type: 'trading_fee', id: id + ':fee', fillId: id, impactUsd: usd(-fee) }]
    : [trade]
}
function funding(f: Payment) {
  return {
    id: paymentId(f),
    timestamp: f.timestamp,
    type: 'funding',
    symbol: f.symbol,
    subaccountIndex: f.subaccountIndex,
    traderPdaIndex: 0,
    impactUsd: usd(decimal(f.fundingPayment)),
  }
}
function cash(f: Flow, decimals: number | undefined) {
  return {
    id: flowId(f),
    timestamp: f.timestamp,
    type: f.category,
    asset: f.symbol,
    assetIndex: f.assetIndex,
    traderPdaIndex: 0,
    subaccountIndex: f.traderSubaccountIndex,
    signature: f.signature ?? null,
    nativeAmount: String(f.amount),
    excessNative: String(f.excess),
    amount: decimals == null ? null : units(BigInt(f.amount), decimals),
    impactUsd: f.valueUsd == null ? null : usd(decimal(f.valueUsd)),
  }
}
function flightRow(d: Debit) {
  return {
    id: d.id,
    groupId: d.id,
    type: 'flight_fee',
    timestamp: d.timestamp,
    traderPdaIndex: 0,
    subaccountIndex: d.subaccountIndex,
    symbol: d.symbols.length === 1 ? d.symbols[0] : null,
    symbols: d.symbols,
    fillIds: d.fillIds,
    signature: d.signature,
    scope: d.symbols.length === 1 ? 'market' : 'shared',
    impactUsd: usd(-microUsd(d.micro)),
  }
}
type Row = ReturnType<typeof execution>[number] | ReturnType<typeof funding | typeof cash | typeof flightRow>
type Deferred = { fills: Fill[]; flows: Flow[]; visible: Set<string> }
function initial(authority: string, symbol?: string) {
  return {
    authority,
    symbol,
    trades: stream<Fill>(),
    funding: stream<Payment>(),
    flows: stream<Flow>(),
    pending: [] as Row[],
    deferred: null as Deferred | null,
    reasons: new Set<string>(),
    feeReasons: new Set<string>(),
  }
}
type State = ReturnType<typeof initial>
const active = (s: State) => [s.trades, s.funding, ...(s.symbol ? [] : [s.flows])]
const frontier = (state: State) => Math.max(...active(state).map((s) => s.frontier))

async function collect(up: PhoenixUpstream, s: State, limit: number) {
  const { authority, symbol } = s
  const read = sources(up, authority, symbol)
  const charges = flightCosts(up, authority, s.feeReasons)
  async function settle({ fills, flows, visible }: Deferred, evidenceFrontier = -Infinity) {
    const { debits, deferred } = await charges(fills, flows, evidenceFrontier)
    for (const debit of debits) {
      if (!symbol || (debit.symbols.includes(symbol) && debit.fillIds.some((id) => visible.has(id))))
        s.pending.push(flightRow(debit))
    }
    s.pending.sort((a, b) => b.timestamp - a.timestamp || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    s.deferred = deferred.length ? { fills: deferred, flows, visible } : null
  }
  // Complete the previous batch before advancing any of the source cursors.
  if (s.deferred) await settle(s.deferred)
  let assets: ReturnType<typeof read.assets> | undefined
  const all = sources(up, authority)
  let unfiltered: Promise<[Stream<Fill>, Stream<Flow>]> | undefined
  for (let pages = 0; !s.deferred && s.pending.length < limit; ) {
    const cutoff = frontier(s)
    const times = active(s)
      .flatMap((source) => source.rows.map((r) => r.timestamp))
      .filter((t) => t > cutoff)
      .sort((a, b) => b - a)
    if (!times.length) {
      if (cutoff === -Infinity) break
      if (++pages > 16) {
        // Preserve progress through excluded portfolios even if no visible
        // row was reached. A cursor that only cycles is rejected in advance.
        s.reasons.add('page_limit')
        break
      }
      await Promise.all([
        s.trades.frontier === cutoff && advance(s.trades, read.trades, fillId),
        s.funding.frontier === cutoff && advance(s.funding, read.funding, paymentId),
        !symbol && s.flows.frontier === cutoff && advance(s.flows, read.flows, flowId),
      ])
      continue
    }
    const since = times[Math.min(limit - s.pending.length, times.length) - 1]
    const take = <T extends { timestamp: number }>(source: { rows: T[] }) => {
      const rows = source.rows.filter((r) => r.timestamp >= since)
      source.rows = source.rows.filter((r) => r.timestamp < since)
      return rows
    }
    const trades = take(s.trades).filter(
      (f) => f.traderPdaIndex === 0 && (!symbol || symbol === f.marketSymbol),
    )
    const payments = take(s.funding).filter((f) => !symbol || symbol === f.symbol)
    const flows = take(s.flows).filter((f) => f.traderPdaIndex === 0)
    const rows: Row[] = [...trades.flatMap(execution), ...payments.map(funding)]
    const external = flows.filter((f) => f.category === 'withdrawal' || f.category === 'deposit')
    if (external.length) {
      assets ??= read.assets()
      const { assets: registry } = await assets
      for (const f of external) {
        const decimals = registry.find(
          (a) => a.assetIndex === f.assetIndex && a.symbol === f.symbol,
        )?.decimals
        if (decimals == null) s.reasons.add('missing_asset_scale')
        if (f.valueUsd == null) s.reasons.add('unpriced_cash_flow')
        rows.push(cash(f, decimals))
      }
    }
    let evidenceFrontier = -Infinity
    let group = trades,
      transfers = flows
    if (symbol && trades.some((f) => f.signature)) {
      // Filtered trades alone cannot establish whether a charge is shared.
      unfiltered ??= Promise.all([
        evidence(all.trades, fillId, 0, s.feeReasons),
        evidence(all.flows, flowId, 0, s.feeReasons),
      ])
      const [fills, cashFlows] = await unfiltered
      const keys = new Set(trades.map((f) => [f.signature, f.instructionIndex, f.subaccountIndex].join(':')))
      group = fills.rows.filter((f) =>
        keys.has([f.signature, f.instructionIndex, f.subaccountIndex].join(':')),
      )
      if (trades.some((f) => !group.some((candidate) => fillId(candidate) === fillId(f))))
        s.feeReasons.add('missing_group')
      transfers = cashFlows.rows
      evidenceFrontier = Math.max(fills.frontier, cashFlows.frontier)
    }
    s.pending.push(...rows)
    await settle(
      {
        fills: group.sort((a, b) => b.timestamp - a.timestamp),
        flows: transfers,
        visible: new Set(trades.map(fillId)),
      },
      evidenceFrontier,
    )
  }
}

// Immutable, bounded process-local snapshots. Replays never consume the
// original token. Only publish the next snapshot after every read succeeds.
export function historyReader(up: PhoenixUpstream) {
  const snapshots = new Map<string, { state: State; expires: number }>()
  return async (authority: string, limit: number, symbol?: string, cursor?: string) => {
    for (const [key, entry] of snapshots) if (entry.expires <= Date.now()) snapshots.delete(key)
    const saved = cursor ? snapshots.get(cursor)?.state : undefined
    if (cursor && (!saved || saved.authority !== authority || saved.symbol !== symbol))
      throw new IntentError('INVALID_INPUT', 400)
    const s = saved ? structuredClone(saved) : initial(authority, symbol)
    s.reasons.delete('page_limit')
    s.feeReasons.delete('rpc_limit')
    await collect(up, s, limit)
    // Outstanding costs can interleave with tied rows. Release only the
    // prefix strictly before the first possible deferred Flight ID.
    const cutoff = s.deferred ? Math.max(...s.deferred.fills.map((f) => f.timestamp)) : -Infinity
    const blocked = s.pending.findIndex(
      (row) => row.timestamp < cutoff || (row.timestamp === cutoff && row.id >= 'flight:'),
    )
    const rows = s.pending.splice(0, blocked < 0 ? limit : Math.min(limit, blocked))
    let nextCursor: string | null = null
    if (
      s.deferred ||
      s.pending.length ||
      active(s).some((source) => source.frontier !== -Infinity || source.rows.length)
    ) {
      nextCursor = randomBytes(24).toString('base64url')
      if (snapshots.size >= 512) snapshots.delete(snapshots.keys().next().value!)
      snapshots.set(nextCursor, { state: s, expires: Date.now() + 900000 })
    }
    return {
      scope: 'portfolio_0',
      timeUnit: 'unix_ms',
      symbol: symbol ?? null,
      rows,
      nextCursor,
      coverage: {
        status: s.reasons.size || s.feeReasons.size ? 'partial' : rows.length ? 'complete' : 'empty',
        reasons: [...s.reasons],
        flight: { scope: 'portfolio_0', reasons: [...s.feeReasons].sort() },
      },
    }
  }
}
