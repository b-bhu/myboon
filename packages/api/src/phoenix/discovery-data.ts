import { perpIconPath } from '../tokens/identity-service.js'
import { asNonEmptyString as text, parseFiniteJsonNumber } from './parse.js'

export const minute = 60_000
export const seriesStepMs = 60 * minute
export const maxMarkets = 256
export const key = (s: unknown) =>
  text(s)
    ?.replace(/-PERP$/i, '')
    .replace(/[./_ -]/g, '')
    .toUpperCase() ?? ''
function record(input: unknown): Record<string, unknown> {
  return input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
}
function number(input: unknown) {
  if (typeof input === 'string' && !/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(input)) return null
  return parseFiniteJsonNumber(input)
}
function amount(input: unknown, zero = false) {
  const v = number(input)
  return v !== null && (zero ? v >= 0 : v > 0) ? v : null
}
function classify(meta: Record<string, unknown>) {
  const tags = Array.isArray(meta.classifications) ? meta.classifications : []
  if (tags.some((t) => text(t)?.toLowerCase() === 'fx')) return 'fx'
  switch (text(meta.assetClass)?.toLowerCase()) {
    case 'crypto':
      return 'crypto'
    case 'fx':
      return 'fx'
    case 'equity':
    case 'equities':
    case 'stocks':
      return 'stocks'
    case 'commodity':
    case 'commodities':
      return 'commodities'
    default:
      return 'unknown'
  }
}

function listing(input: unknown) {
  const m = record(input),
    meta = record(m.metadata),
    venueSymbol = text(m.symbol),
    ticker = key(venueSymbol),
    id = text(m.marketPubkey)
  if (
    !venueSymbol ||
    !id ||
    !/^[A-Za-z0-9_-]{1,80}$/.test(id) ||
    !/^[A-Z0-9]{1,32}$/.test(ticker) ||
    venueSymbol.length > 48
  )
    throw Error('Invalid catalog listing')
  const assetClass = classify(meta)
  const displaySymbol =
    assetClass === 'fx' && /^[A-Za-z]{6}$/.test(venueSymbol)
      ? venueSymbol.slice(0, 3) + '/' + venueSymbol.slice(3)
      : venueSymbol
  const name = text(meta.name)
  const logo = text(meta.logoUri)
  const logoUri =
    logo &&
    /^https:\/\/phoenixcdn\.trade\/logos\/[a-zA-Z0-9_-]{1,48}\/[a-f0-9]{64}\.(svg|png|webp)$/.test(logo)
      ? logo
      : null
  const tiers = Array.isArray(m.leverageTiers) ? m.leverageTiers : []
  const maxLeverage =
    tiers.reduce<number>((max, t) => Math.max(max, amount(record(t).maxLeverage) ?? 0), 0) || null
  const details = {
    marketId: 'phoenix:' + id,
    venueSymbol,
    symbol: ticker + '-PERP',
    displaySymbol,
    name: name && name.length <= 160 ? name : displaySymbol,
    assetClass,
    iconPath: perpIconPath(ticker) ?? (logoUri ? '/perps/phoenix/discovery/icons/' + id : null),
    marketStatus: text(m.marketStatus)?.slice(0, 48) ?? 'unknown',
    isolatedOnly: typeof m.isolatedOnly === 'boolean' ? m.isolatedOnly : null,
    maxLeverage,
  }
  return { ticker, id, details, logoUri, since: amount(m.listedAtMs) ?? 0, ambiguous: false }
}
export type Listing = ReturnType<typeof listing>
export function catalog(input: unknown, at: number, previous: Listing[] = []) {
  if (!Array.isArray(input) || !input.length || input.length > maxMarkets) throw Error('Unusable catalog')
  const rows = input.map(listing)
  if (new Set(rows.map((x) => x.id)).size !== rows.length) throw Error('Duplicate market identity')
  for (const row of rows) {
    const prior = previous.find((x) => x.id === row.id)
    row.ambiguous = rows.some((x) => x !== row && x.ticker === row.ticker)
    if (previous.length && (!prior || prior.ticker !== row.ticker || prior.ambiguous))
      row.since = Math.max(row.since, at)
    else if (prior) row.since = Math.max(row.since, prior.since)
  }
  return rows
}

function dailyWindow(row: Record<string, unknown>, mark: number | null) {
  const prev = amount(row.prev_day_mark_price)
  const change = mark !== null && prev !== null && prev > 0 ? ((mark - prev) * 100) / prev : null
  const changePct = Number.isFinite(change) ? change : null
  const volumeUsd = amount(row.day_volume_usd, true)
  return {
    '24h': {
      changePct,
      volumeUsd,
      coverage:
        changePct !== null && volumeUsd !== null
          ? 'complete'
          : changePct === null && volumeUsd === null
            ? 'missing'
            : 'partial',
    },
  }
}
export function stats(input: unknown, at: number) {
  const rows = record(input).markets
  if (!Array.isArray(rows) || !rows.length || rows.length > maxMarkets) throw Error('Unusable stats')
  const byTicker = new Map<
    string,
    {
      windows: { '24h': { changePct: number | null; volumeUsd: number | null; coverage: string } }
      statsAsOfMs: number
      latestMark: number | null
      openInterestUsd: number | null
      funding8hPct: number | null
    }
  >()
  const seen = new Set<string>()
  for (const raw of rows) {
    const r = record(raw),
      ticker = key(r.symbol)
    if (seen.has(ticker)) {
      byTicker.delete(ticker)
      continue
    }
    seen.add(ticker)
    const statsAsOfMs = number(r.timestamp_ms)
    if (!ticker || !statsAsOfMs || !Number.isSafeInteger(statsAsOfMs) || statsAsOfMs > at || statsAsOfMs < 0)
      continue
    const latestMark = amount(r.mark_price),
      base = amount(r.open_interest, true)
    const usd = base !== null && latestMark !== null ? base * latestMark : null
    if (latestMark === null && usd === null && number(r.eight_hour_funding_rate) === null) continue
    byTicker.set(ticker, {
      statsAsOfMs,
      windows: dailyWindow(r, latestMark),
      latestMark,
      openInterestUsd: Number.isFinite(usd) ? usd : null,
      funding8hPct: number(r.eight_hour_funding_rate),
    })
  }
  return byTicker
}
