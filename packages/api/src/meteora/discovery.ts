// #1184: Meteora pool discovery lists built from CoinGecko's megafilter.
// One upstream read per list (trending sorts by `h6_trending`, new takes
// `pool_created_at_desc` over the last 72 hours); the response pools are
// filtered, mapped to the shared discovery types and enriched with the
// Meteora Data API for the DLMM pool kinds. The finished list is cached
// for 60 s per list, so `limit` only slices a ready-made list and the
// enrichment does not rerun on every request.

import { MeteoraDataApiClient } from '@myboon/shared/meteora/data-api'
import type {
  MeteoraDiscoveryDex,
  MeteoraDiscoveryPool,
  MeteoraDiscoveryToken,
} from '@myboon/shared/meteora/discovery'
import type { CoingeckoClient } from '../coingecko/client.js'

const MEGAFILTER_PATH = '/onchain/pools/megafilter'
// The issue's source call: shared query plus the list's sort (and the 72 h
// age window for the new list). The CoinGecko client's cache policy gets
// the same numbers (60 s fresh, 10 minutes stale fallback).
const MEGAFILTER_POLICY = { freshMs: 60_000, staleMs: 600_000 } as const

const LISTED_DEXES: readonly MeteoraDiscoveryDex[] = [
  'meteora',
  'meteora-dlmm-pro',
  'meteora-damm-v2',
  'meteora-dbc',
]
/** Only DLMM pools are openable in the app, so only they enrich. */
const ENRICHABLE_DEXES: ReadonlySet<string> = new Set(['meteora', 'meteora-dlmm-pro'])

/** The finished, enriched list is never longer than the first megafilter page. */
const LIST_SIZE = 20
/** Per-issue service cache: 60 seconds per list, after the enrichment finished. */
const SERVICE_FRESH_MS = 60_000
/** DLMM getPool enrichment: at most 5 lookups in flight, 2 seconds for all of them. */
const ENRICH_CONCURRENCY = 5
const ENRICH_BUDGET_MS = 2_000

export type MeteoraDiscoveryList = 'trending' | 'new'

export type MeteoraDiscoveryUnavailableReason =
  | 'not_configured'
  | 'rate_limited'
  | 'plan_required'
  | 'upstream_error'
  | 'timeout'

export type MeteoraDiscoveryListResult =
  | { ok: true; pools: MeteoraDiscoveryPool[]; fetchedAt: number; stale: boolean }
  | { ok: false; reason: MeteoraDiscoveryUnavailableReason }

/**
 * What enrichment needs from `MeteoraDataApiClient.getPool`. The lookups
 * throw (`POOL_NOT_APPROVED`, timeout, upstream errors) when Meteora does
 * not give the app a usable answer; the pool then stays `inApp: false`.
 */
export type MeteoraPoolLookup = (
  address: string,
) => Promise<{ data: { baseFeePct: string | null; binStep: number } }>

export interface MeteoraDiscoveryOptions {
  coingecko: CoingeckoClient
  /** Tests inject; production reads the shared Meteora Data API client. */
  getPool?: MeteoraPoolLookup
}

export interface MeteoraDiscoveryService {
  /** The finished, enriched list (CoinGecko's order, up to 20 pools). */
  pools(list: MeteoraDiscoveryList): Promise<MeteoraDiscoveryListResult>
}

// Shared per-process Meteora Data API reader, same import the wallet
// summary's venue uses (`@myboon/shared/meteora/data-api` only).
const dataApiClient = new MeteoraDataApiClient()

export function createMeteoraDiscovery(options: MeteoraDiscoveryOptions): MeteoraDiscoveryService {
  const coingecko = options.coingecko
  const getPool: MeteoraPoolLookup =
    options.getPool ?? ((address: string) => dataApiClient.getPool(address))

  // Service cache: success entries only, keyed per list, each holding its
  // own settle time. In-flight reads join the same promise, so concurrent
  // callers never repeat the upstream read or the enrichment.
  const cache = new Map<MeteoraDiscoveryList, { at: number; result: MeteoraDiscoveryListResult }>()
  const inFlight = new Map<MeteoraDiscoveryList, Promise<MeteoraDiscoveryListResult>>()

  async function pools(list: MeteoraDiscoveryList): Promise<MeteoraDiscoveryListResult> {
    const cached = cache.get(list)
    if (cached && Date.now() - cached.at < SERVICE_FRESH_MS) return cached.result

    const running = inFlight.get(list)
    if (running) return running

    const run: Promise<MeteoraDiscoveryListResult> = loadList(list).then((result) => {
      // A finished, enriched list is cached; a failure is answered but not
      // remembered, so the next request retries through the CoinGecko
      // client's own policy.
      if (result.ok) cache.set(list, { at: Date.now(), result })
      if (inFlight.get(list) === run) inFlight.delete(list)
      return result
    })
    inFlight.set(list, run)
    return run
  }

  async function loadList(list: MeteoraDiscoveryList): Promise<MeteoraDiscoveryListResult> {
    const result = await coingecko.get<MegafilterResponse>(MEGAFILTER_PATH, megafilterQuery(list), MEGAFILTER_POLICY)
    if (!result.ok) {
      // `not_found` cannot answer a list; upstream_error is the route's word for it.
      return result.reason === 'not_found'
        ? { ok: false, reason: 'upstream_error' }
        : { ok: false, reason: result.reason as MeteoraDiscoveryUnavailableReason }
    }

    const tokensById = tokensByIdIndex(result.data.included)
    const pools = result.data.data
      .filter(isListablePool)
      .map((item) => mapPool(item, tokensById))
      .slice(0, LIST_SIZE)
    await enrich(pools, getPool)

    return { ok: true, pools, fetchedAt: result.fetchedAt, stale: result.stale }
  }

  return { pools }
}

/** The issue's one megafilter read: the shared query plus the list's sort. */
function megafilterQuery(list: MeteoraDiscoveryList): Record<string, string> {
  return {
    networks: 'solana',
    dexes: LISTED_DEXES.join(','),
    include: 'base_token,quote_token',
    reserve_in_usd_min: '1000',
    ...(list === 'trending' ? { sort: 'h6_trending' } : { sort: 'pool_created_at_desc', pool_created_hour_max: '72' }),
  }
}

function isListablePool(item: unknown): item is MegafilterPoolItem {
  if (!isRecord(item) || !isRecord(item.attributes) || !isRecord(item.relationships)) return false
  const attributes = item.attributes as unknown as MegafilterPoolAttributes
  const relationships = item.relationships as unknown as MegafilterPoolRelationships
  const dexId = relationships.dex?.data?.id
  if (typeof dexId !== 'string' || !LISTED_DEXES.includes(dexId as MeteoraDiscoveryDex)) return false
  return (
    isNonEmptyString(attributes.address)
    && isNonEmptyString(attributes.name)
    && isNonEmptyString(attributes.pool_created_at)
  )
}

function mapPool(item: MegafilterPoolItem, tokensById: Map<string, MegafilterTokenItem>): MeteoraDiscoveryPool {
  const attributes = item.attributes as MegafilterPoolAttributes
  const relationships = item.relationships as MegafilterPoolRelationships
  const dexId = relationships.dex?.data?.id
  return {
    address: attributes.address as string,
    name: attributes.name as string,
    dex: dexId as MeteoraDiscoveryDex,
    createdAt: attributes.pool_created_at as string,
    baseToken: mapToken(relationships.base_token, tokensById),
    quoteToken: mapToken(relationships.quote_token, tokensById),
    priceUsd: numeric(attributes.base_token_price_usd),
    reserveUsd: numeric(attributes.reserve_in_usd),
    volume24hUsd: numeric(attributes.volume_usd?.h24),
    priceChange1hPct: numeric(attributes.price_change_percentage?.h1),
    priceChange24hPct: numeric(attributes.price_change_percentage?.h24),
    buys24h: numeric(attributes.transactions?.h24?.buys),
    sells24h: numeric(attributes.transactions?.h24?.sells),
    fdvUsd: numeric(attributes.fdv_usd),
    inApp: false,
    feeTierPct: null,
    binStep: null,
  }
}

function mapToken(
  relationship: MegafilterTokenRelationship | undefined,
  tokensById: Map<string, MegafilterTokenItem>,
): MeteoraDiscoveryToken {
  const tokenId = relationship?.data?.id
  const token = typeof tokenId === 'string' ? tokensById.get(tokenId) : undefined
  const attributes = token?.attributes
  return {
    address: isNonEmptyString(attributes?.address) ? (attributes.address as string) : '',
    symbol: isNonEmptyString(attributes?.symbol) ? (attributes.symbol as string) : null,
    name: isNonEmptyString(attributes?.name) ? (attributes.name as string) : null,
    imageUrl: isNonEmptyString(attributes?.image_url) ? (attributes.image_url as string) : null,
  }
}

function tokensByIdIndex(included: MegafilterTokenItem[] | undefined): Map<string, MegafilterTokenItem> {
  const index = new Map<string, MegafilterTokenItem>()
  for (const token of included ?? []) {
    if (isRecord(token) && isNonEmptyString(token.id)) index.set(token.id, token)
  }
  return index
}

/**
 * Enrichment for the DLMM kinds: at most 5 `getPool` lookups in flight and,
 * taken together, a 2 second budget — a pool Meteora does not answer inside
 * that budget stays `inApp: false`. A resolved lookup sets the fee tier and
 * bin step; every failure (throw, timeout, never resolving) is the pool's
 * `inApp: false` and never fails the list.
 */
async function enrich(pools: MeteoraDiscoveryPool[], getPool: MeteoraPoolLookup): Promise<void> {
  const targets = pools.filter((pool) => ENRICHABLE_DEXES.has(pool.dex))
  if (targets.length === 0) return

  let next = 0
  /** Set once the 2 s budget is over (or all lookups settled): later answers are ignored. */
  const closed = { value: false }
  const worker = async (): Promise<void> => {
    while (next < targets.length) {
      const pool = targets[next]!
      next += 1
      try {
        const result = await getPool(pool.address)
        if (closed.value) continue
        pool.inApp = true
        pool.feeTierPct = numeric(result.data?.baseFeePct)
        const binStep = result.data?.binStep
        pool.binStep = typeof binStep === 'number' && Number.isFinite(binStep) ? binStep : null
      } catch {
        pool.inApp = false
      }
    }
  }

  const workers = Array.from({ length: Math.min(ENRICH_CONCURRENCY, targets.length) }, () => worker())
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      // Budget over: stop applying late answers and answer without them.
      closed.value = true
      resolve()
    }, ENRICH_BUDGET_MS)
    Promise.allSettled(workers).then(() => {
      if (!closed.value) clearTimeout(timer)
      closed.value = true
      resolve()
    })
  })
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

// --- CoinGecko megafilter item shape (same JSON body as GeckoTerminal) ---

interface MegafilterResponse {
  data: MegafilterPoolItem[]
  included?: MegafilterTokenItem[]
}

interface MegafilterPoolItem {
  attributes: unknown
  relationships: unknown
}

interface MegafilterPoolAttributes {
  address: unknown
  name: unknown
  pool_created_at: unknown
  base_token_price_usd?: unknown
  reserve_in_usd?: unknown
  fdv_usd?: unknown
  volume_usd?: { h24?: unknown } | undefined
  price_change_percentage?: { h1?: unknown; h24?: unknown } | undefined
  transactions?: { h24?: { buys?: unknown; sells?: unknown } | undefined } | undefined
}

interface MegafilterPoolRelationships {
  dex?: { data?: { id?: unknown; type?: unknown } | undefined } | undefined
  base_token?: MegafilterTokenRelationship
  quote_token?: MegafilterTokenRelationship
}

interface MegafilterTokenRelationship {
  data?: { id?: unknown; type?: unknown } | undefined
}

interface MegafilterTokenItem {
  id?: unknown
  attributes?: { address?: unknown; name?: unknown; symbol?: unknown; image_url?: unknown } | undefined
}
