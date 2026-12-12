// #1207: small shared CoinGecko helpers the Stage 1 endpoint modules (and later
// Units 2-6) reuse: address-list building, the batch-limit error it enforces,
// the public attribution string and query-param plumbing.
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

/** The failure an oversized batch maps to: CoinGecko answers HTTP 400 for it, which client.get reports this way. */
export const COINGECKO_BATCH_LIMIT_FAILURE: CoingeckoFailure = 'upstream_error'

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
