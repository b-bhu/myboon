/**
 * Meteora venue (#726): the wallet summary's Meteora LP slot. It reads the
 * same portfolio the phone reads (apps/hybrid-expo wallet.sources.ts,
 * fetchMeteoraValueUsd) through the shared MeteoraDataApiClient — imported
 * from the data-api subpath only, never `@myboon/shared/meteora`, which
 * also loads the transaction SDK. The request asks for the upstream's
 * maximum portfolio page (50 pools); `totalPools` and `hasMore` say how
 * much sits beyond the returned page.
 *
 * The totals mirror the phone exactly (Done means): a wallet with no open
 * pools is a legitimate, successfully-fetched $0, and an unparseable total
 * in a non-empty portfolio throws — which the summary service maps to this
 * app's `unavailable` while every other app still returns (#725). A
 * request without a `solana` address has no Meteora account at all:
 * `not_connected`, the same no-account state Polymarket serves for a
 * missing `evm` address (#725).
 */
import type {
  AppSummary,
  MeteoraPositionsResponse,
  MeteoraSummary,
  WalletMeteoraPool,
  WalletMeteoraPosition,
} from '@myboon/shared/wallet-summary'
import { MeteoraDataApiClient } from '@myboon/shared/meteora/data-api'
import { notConnectedApp, type WalletFetchContext, type WalletVenue } from '../service.js'

// One shared client: its per-URL cache (5s fresh, from shared/meteora
// config) also deduplicates repeat summary requests inside the summary's
// own 15s cache window. Plain fetch, no key (#726).
const client = new MeteoraDataApiClient()

/**
 * The upstream sends USD amounts as strings, some of them nullable
 * (`totalPnlUsd`): `null` (absent) and non-finite values both stay null —
 * the same safe conversion the phone does in fetchMeteoraValueUsd and
 * buildMeteoraRowDetail.
 */
function parseUsd(value: string | null): number | null {
  if (value === null) return null
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : null
}

export const meteoraVenue = {
  id: 'meteora',
  /** @throws when the upstream portfolio call fails (the service maps it to `unavailable`). */
  async fetch({ solana }: WalletFetchContext): Promise<AppSummary<MeteoraSummary>> {
    if (!solana) return notConnectedApp()

    // The upstream caps portfolio page_size at 50 (#726): ask for all of it.
    const portfolio = (await client.getOpenPortfolio(solana, { pageSize: 50 })).data

    // A wallet with zero open pools is a legitimate, successfully-fetched
    // $0 — not a failure. The totals are absent in that answer, so the
    // nullable conversions stay null.
    if (portfolio.pools.length === 0) {
      return {
        status: 'ok',
        valueUsd: 0,
        summary: {
          poolCount: 0,
          totalPools: portfolio.totalPools,
          hasMore: portfolio.hasNext,
          unclaimedFeesUsd: null,
          totalPnlUsd: null,
          pools: [],
        },
      }
    }

    // Same total the phone serves: an unparseable total is an error, not 0.
    const valueUsd = parseUsd(portfolio.totalBalanceUsd)
    if (valueUsd === null) throw new Error('Meteora value unavailable')

    const pools: WalletMeteoraPool[] = portfolio.pools.map((pool) => ({
      poolAddress: pool.poolAddress,
      name: pool.pair,
      valueUsd: parseUsd(pool.balanceUsd),
      unclaimedFeesUsd: parseUsd(pool.unclaimedFeesUsd),
      outOfRange: pool.outOfRange,
    }))

    return {
      status: 'ok',
      valueUsd,
      summary: {
        poolCount: pools.length,
        totalPools: portfolio.totalPools,
        hasMore: portfolio.hasNext,
        unclaimedFeesUsd: parseUsd(portfolio.totalUnclaimedFeesUsd),
        totalPnlUsd: parseUsd(portfolio.totalPnlUsd),
        pools,
      },
    }
  },
} satisfies WalletVenue

/** Never publish partial wallet totals when a page fails or repeats. */
export async function fetchMeteoraPositions(solana: string | null, caller?: AbortSignal): Promise<MeteoraPositionsResponse> {
  if (!solana) return { status: 'not_connected', positions: [], totalPools: 0, hasMore: false }
  // One deadline for the entire read, below the mobile 15s timeout. Cancel
  // sibling requests too when one pool fails validation or a page is lost.
  const controller = new AbortController()
  const { signal } = controller
  const cancel = () => controller.abort()
  if (caller?.aborted) cancel()
  else caller?.addEventListener('abort', cancel, { once: true })
  const deadline = setTimeout(cancel, 12_000)
  try {
    const positions: WalletMeteoraPosition[] = []
    const seenPools = new Set<string>()
    const seenPositions = new Set<string>()
    let totalPools: number | undefined
    let totalPositions: number | undefined
    for (let page = 1; ; page++) {
      const portfolio = await client.getOpenPortfolio(solana, { page, pageSize: 50, signal })
      const { pools, hasNext } = portfolio.data
      totalPools ??= portfolio.data.totalPools
      totalPositions ??= portfolio.data.totalPositions
      if (!Number.isSafeInteger(totalPools) || !Number.isSafeInteger(totalPositions) ||
          totalPools !== portfolio.data.totalPools || totalPositions !== portfolio.data.totalPositions ||
          totalPools < seenPools.size + pools.length || hasNext !== (seenPools.size + pools.length < totalPools)) {
        throw new Error('Inconsistent portfolio totals')
      }
      if (portfolio.freshness.state === 'stale' || portfolio.data.page !== page || (hasNext && !pools.length)) {
        throw new Error('Incomplete portfolio')
      }
      for (const pool of pools) {
        if (!pool.poolAddress || seenPools.has(pool.poolAddress)) throw new Error('Repeated or missing pool')
        seenPools.add(pool.poolAddress)
      }
      // Keep upstream concurrency bounded even for large wallets.
      for (let start = 0; start < pools.length; start += 6) {
        const batch = await Promise.all(pools.slice(start, start + 6).map(async pool => {
          const rows: WalletMeteoraPosition[] = []
          let expected: number | undefined
          for (let index = 1; ; index++) {
            const result = await client.getPositions(pool.poolAddress, solana, { status: 'open', page: index, pageSize: 100, signal })
            const data = result.data
            expected ??= data.total
            const count = rows.length + data.items.length
            if (!Number.isSafeInteger(expected) || expected !== data.total || count > expected ||
                data.hasNext !== (count < expected)) throw new Error('Inconsistent pool position totals')
            if (result.freshness.state === 'stale' || data.page !== index || (data.hasNext && !data.items.length)) {
              throw new Error('Incomplete positions')
            }
            for (const position of data.items) {
              if (!position.address || seenPositions.has(position.address)) throw new Error('Repeated or missing position')
              seenPositions.add(position.address)
              if (position.isClosed) throw new Error('Closed position in open portfolio')
              rows.push({
                address: position.address,
                balances: position.balances,
                unclaimedFees: position.unclaimedFees,
                activePrice: parseUsd(position.activePrice),
                activeBinId: position.activeBinId,
                poolAddress: pool.poolAddress,
                poolName: pool.pair,
                minPrice: parseUsd(position.minPrice),
                maxPrice: parseUsd(position.maxPrice),
                lowerBinId: position.lowerBinId,
                upperBinId: position.upperBinId,
                outOfRange: position.isOutOfRange,
                pnlUsd: parseUsd(position.pnlUsd),
                pnlPct: parseUsd(position.pnlPct),
                feeTvl24hPct: parseUsd(position.feeTvl24hPct),
                poolUnclaimedFeesUsd: parseUsd(pool.unclaimedFeesUsd),
              })
            }
            if (!data.hasNext) break
          }
          return rows
        }))
        positions.push(...batch.flat())
      }
      if (!hasNext) break
    }
    if (positions.length !== totalPositions || signal.aborted) throw new Error('Incomplete open position set')
    return { status: 'ok', positions, totalPools: seenPools.size, hasMore: false }
  } catch (error) {
    if (!caller?.aborted) console.error('[api] wallet-meteora-positions failed:', error)
    return { status: 'unavailable', positions: [], totalPools: 0, hasMore: false, error: 'meteora_positions_failed' }
  } finally {
    clearTimeout(deadline)
    caller?.removeEventListener('abort', cancel)
    cancel()
  }
}
