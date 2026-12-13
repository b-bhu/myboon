// #1207: small shared CoinGecko helpers the Stage 1 endpoint modules (and later
// Units 2-6) reuse: address-list building, the batch-limit error it enforces,
// the public attribution string, query-param plumbing, and the timestamp,
// list and decimal parsers several modules share.
import type { CoingeckoFailure } from './client.js'

/** Public attribution required wherever CoinGecko data reaches a user-facing response. */
export const COINGECKO_ATTRIBUTION = 'Data by Coingecko API'

/** Default onchain network for MyBoon calls; stays a parameter on every endpoint function. */
export const COINGECKO_DEFAULT_NETWORK = 'solana'

/** GET /onchain/simple/... accepts at most 100 addresses per request (Analyst plan). */
export const COINGECKO_MAX_ADDRESSES = 100

/** Thrown (before any upstream call) when an address list exceeds the batch limit. */
export class CoingeckoAddressLimitError extends Error {
  readonly count: number

  constructor(count: number) {
    super(`CoinGecko accepts at most ${COINGECKO_MAX_ADDRESSES} addresses per request, got ${count}`)
    this.name = 'CoingeckoAddressLimitError'
    this.count = count
  }
}

/**
 * The failure every pre-call rejection maps to (batch limits, caps, bad
 * windows): the caller's input is wrong, no upstream call is made and no
 * `status` is set. Distinct from 'upstream_error', which means CoinGecko failed.
 */
export const COINGECKO_INVALID_INPUT_FAILURE: CoingeckoFailure = 'invalid_input'

/**
 * Comma-joins an address list for a token_price path segment, URL-encoding each
 * address while keeping the comma separators raw. Throws
 * CoingeckoAddressLimitError before any upstream call if the list is too long.
 */
export function coingeckoAddressList(addresses: readonly string[]): string {
  if (addresses.length > COINGECKO_MAX_ADDRESSES) throw new CoingeckoAddressLimitError(addresses.length)
  return addresses.map((address) => encodeURIComponent(address)).join(',')
}

/** Query params with the undefined entries dropped, so callers pass only what was given. */
export function dropUndefined(
  query: Record<string, string | number | boolean | undefined>,
): Record<string, string | number | boolean | undefined> {
  const kept: Record<string, string | number | boolean | undefined> = {}
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) kept[name] = value
  }
  return kept
}

/** Comma-joins a list param, dropping it entirely when empty or undefined. */
export function joinList(values: readonly string[] | undefined): string | undefined {
  return values && values.length > 0 ? values.join(',') : undefined
}

/** ISO-8601 datetime or unix (seconds or milliseconds), or undefined if unreadable. */
export function timestampMs(value: string | number): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? (value > 1e12 ? value : value * 1000) : undefined
  }
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  if (/^\d+$/.test(trimmed)) {
    const secondsOrMs = Number(trimmed)
    return secondsOrMs > 1e12 ? secondsOrMs : secondsOrMs * 1000
  }
  const parsed = Date.parse(trimmed)
  return Number.isNaN(parsed) ? undefined : parsed
}

/**
 * CoinGecko sends prices, volumes, percentages and balances as decimal
 * strings. null/undefined/blank and anything non-numeric or non-finite parse
 * to null, so a missing value never turns into 0.
 */
export function parseDecimal(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null
  const trimmed = value.trim()
  if (trimmed === '') return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}
