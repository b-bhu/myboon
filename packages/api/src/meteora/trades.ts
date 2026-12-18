// #1186: one pool's recent trades from the CoinGecko on-chain endpoint of the
// pool. Anomalous or incomplete trades are dropped, CoinGecko's order (newest
// first) is kept, and the route applies the `limit` slice. The read is fresh
// for 15 seconds and answers as a stale fallback for 2 minutes.

import type { MeteoraPoolTrade } from '@myboon/shared/meteora/discovery'
import { assertSolanaAddress } from '@myboon/shared/meteora/data-validation'
import type { CoingeckoClient } from '../coingecko/client.js'

const TRADES_PATH = '/onchain/networks/solana/pools/'
const TRADES_POLICY = { freshMs: 15_000, staleMs: 120_000 } as const

export type MeteoraPoolTradesFailureReason =
  | 'not_found'
  | 'not_configured'
  | 'rate_limited'
  | 'plan_required'
  | 'upstream_error'
  | 'timeout'

export type MeteoraPoolTradesResult =
  | { ok: true; fetchedAt: number; stale: boolean; trades: MeteoraPoolTrade[] }
  | { ok: false; reason: MeteoraPoolTradesFailureReason }

export interface MeteoraTradesOptions {
  coingecko: CoingeckoClient
}

export interface MeteoraTradesService {
  /** The pool's mapped trades in upstream order; the route applies the limit. */
  trades(address: string): Promise<MeteoraPoolTradesResult>
}

export function createMeteoraTrades(options: MeteoraTradesOptions): MeteoraTradesService {
  const coingecko = options.coingecko

  async function trades(address: string): Promise<MeteoraPoolTradesResult> {
    const result = await coingecko.get<unknown>(`${TRADES_PATH}${address}/trades`, {}, TRADES_POLICY)
    // client.get never answers invalid_input (only the endpoint helpers' pre-call guards do).
    if (!result.ok) return { ok: false, reason: result.reason === 'invalid_input' ? 'upstream_error' : result.reason }
    return {
      ok: true,
      fetchedAt: result.fetchedAt,
      stale: result.stale,
      trades: mapPoolTrades(result.data),
    }
  }

  return { trades }
}

/**
 * The trades body → mapped trades, in CoinGecko's order (newest first):
 * `is_anomalous` trades and trades missing `tx_hash`, `block_timestamp` or
 * `tx_from_address` are dropped, a `kind` other than `buy`/`sell` cannot
 * produce the contract's `side` and is dropped too, numbers come from the
 * strings and a missing or non-finite number stays `null`.
 */
export function mapPoolTrades(body: unknown): MeteoraPoolTrade[] {
  if (!isRecord(body)) return []
  const data = body['data']
  if (!Array.isArray(data)) return []
  const trades: MeteoraPoolTrade[] = []
  for (const entry of data) {
    const attributes = isRecord(entry) && isRecord(entry['attributes']) ? entry['attributes'] : null
    if (attributes === null) continue
    if (attributes['is_anomalous'] === true) continue
    const txHash = attributes['tx_hash']
    const at = attributes['block_timestamp']
    const trader = attributes['tx_from_address']
    if (!isNonEmptyString(txHash) || !isNonEmptyString(at) || !isNonEmptyString(trader)) continue
    const side: 'buy' | 'sell' | null = attributes['kind'] === 'buy' ? 'buy' : attributes['kind'] === 'sell' ? 'sell' : null
    if (side === null) continue
    // For a buy, the base token is what was received; for a sell it is what
    // was sent. The USD price follows the base token's side of the trade.
    const paid = leg(attributes.from_token_address, attributes.from_token_amount)
    const received = leg(attributes.to_token_address, attributes.to_token_amount)
    const paired = paid && received && paid.mint !== received.mint
    trades.push({
      paid: paired ? paid : null,
      received: paired ? received : null,
      txHash,
      at,
      trader,
      side,
      baseAmount: numeric(side === 'buy' ? attributes['to_token_amount'] : attributes['from_token_amount']),
      quoteAmount: numeric(side === 'buy' ? attributes['from_token_amount'] : attributes['to_token_amount']),
      priceUsd: numeric(side === 'buy' ? attributes['price_to_in_usd'] : attributes['price_from_in_usd']),
      valueUsd: numeric(attributes['volume_in_usd']),
    })
  }
  return trades
}

function leg(mint: unknown, amount: unknown) {
  if (typeof mint !== 'string' || mint.length > 44 || typeof amount !== 'string'
    || !/^\d+(?:\.\d+)?$/.test(amount) || !Number.isFinite(Number(amount)) || Number(amount) <= 0) return null
  try {
    assertSolanaAddress(mint, 'mint')
    return { mint, amount }
  } catch {
    return null
  }
}

/** CoinGecko sends numbers as strings; missing or non-finite stays `null`. */
function numeric(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}
