/**
 * Public Data API v2 read for a resolved trading wallet. OPEN includes
 * unclaimed winners, so its rows cannot be added to REDEEMABLE directly.
 * The signed SDK and its legacy mobile portfolio helpers stay independent.
 */
import { z } from 'zod'
import { HELD_POSITIONS_PAGE_CEILING, walkAllPages } from '@myboon/shared/wallet-summary'

export const DATA_API_V2_HOST = 'https://data-api.polymarket.com'
const PAGE_SIZE = 500
const COLLECTIBLE_MIN_USD = 0.01

// Validate before converting. Number('') and Number(null) are both zero.
// Underflow must not turn a nonzero decimal into a measured zero either.
const decimal = z.union([
  z.number(),
  z.string().regex(/^-?(?:\d+(?:\.\d*)?|\.\d+)$/)
    .refine((s) => Number(s) !== 0 || !/[1-9]/.test(s)).transform(Number),
]).pipe(z.number().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER))
const nonnegative = decimal.pipe(z.number().nonnegative())
// Token IDs can exceed Number precision. Only decimal IDs have padding
// aliases. In particular, never trim bytes from a hex condition ID.
const tokenId = z.string().regex(/^\S+$/).transform((id) =>
  /^\d+$/.test(id) ? id.replace(/^0+(?=\d)/, '') : id,
)
const conditionId = z.string().regex(/^\S+$/).transform((id) =>
  /^0x[0-9a-f]+$/i.test(id) ? id.toLowerCase() : id,
)

// Public PositionSchema (@polymarket/bindings 0.22.0). Pre-module rows
// can omit this block. A directional position may omit its instrument.
const modules = ['v1_ctf', 'binary', 'neg_risk', 'combo', 'directional'] as const
const instrument = z.object({
  kind: z.enum(['threshold', 'bucket', 'void']),
  index: z.int().min(0).max(65535),
  bucket_count: z.int().min(0).max(65535),
})
const metadata = z.object({
  module: z.enum(modules),
  module_id: z.int(),
  instrument: instrument.optional(),
}).refine((m) => modules[m.module_id] === m.module && (!m.instrument || m.module === 'directional'))

const position = z.object({
  proxy_wallet: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  token_id: tokenId,
  condition_id: conditionId,
  opposite_token_id: z.preprocess((id) => id === '' ? undefined : id, tokenId.nullish()),
  metadata: metadata.nullish(),
  negative_risk: z.boolean().optional(),
  current_size: decimal.pipe(z.number().positive()),
  current_value: nonnegative,
  current_price: nonnegative,
  unrealized_pnl: decimal.nullish().catch(null),
  outcome_index: z.preprocess((n) => n === 999 ? undefined : n, z.int().nonnegative().nullish()),
  status: z.string().toUpperCase().pipe(z.enum(['OPEN', 'REDEEMABLE'])).optional(),
  redeemable: z.boolean().optional(),
})
type Position = z.infer<typeof position>
const pageSchema = z.object({
  data: z.array(position),
  pagination: z.object({ has_more: z.boolean(), next_cursor: z.string().nullable() }),
})

export interface DataApiV2Deps {
  fetch?: typeof fetch
  host?: string
  pageSize?: number
  signal?: AbortSignal
}

async function* dataApiV2Pages(
  user: string,
  status: 'open' | 'redeemable',
  deps: DataApiV2Deps,
) {
  const doFetch = deps.fetch ?? globalThis.fetch
  const seen = new Set<string>()
  const url = new URL('/v2/positions', deps.host ?? DATA_API_V2_HOST)
  url.searchParams.set('user', user)
  url.searchParams.set('status', status)
  url.searchParams.set('limit', String(deps.pageSize ?? PAGE_SIZE))
  while (true) {
    deps.signal?.throwIfAborted()
    const response = await doFetch(new URL(url), { signal: deps.signal })
    if (!response.ok) throw new Error('data-api HTTP ' + response.status)
    const { data, pagination } = pageSchema.parse(await response.json())
    const { has_more: hasMore, next_cursor: next } = pagination
    if (!hasMore && next !== null) throw new Error('Inconsistent positions cursor')
    yield { items: data, hasMore }
    if (!hasMore) return
    if (!next?.trim() || seen.has(next)) throw new Error('Incomplete positions')
    seen.add(next)
    url.searchParams.set('cursor', next)
  }
}

export interface DataApiV2Sums {
  openPositionsValueUsd: number
  readyToCollectUsd: number
  totalPnlUsd: number | null
  openPositionCount: number
}

// Membership in the narrow walk proves settlement. On the broad walk,
// older rows with neither flag remain undecided until both walks finish.
function classify(row: Position, fromRedeemable: boolean): boolean | undefined {
  const status = row.status === undefined ? undefined : row.status === 'REDEEMABLE'
  if (status !== undefined && row.redeemable !== undefined && status !== row.redeemable) {
    throw new Error('Conflicting lifecycle')
  }
  const ready = status ?? row.redeemable
  if (fromRedeemable && ready === false) throw new Error('Open row in redeemable positions')
  return fromRedeemable ? true : ready
}

// Carry known evidence forward even if an intervening copy omits it.
function agree<T>(a: T | null | undefined, b: T | null | undefined): T | undefined {
  if (a != null && b != null && a !== b) throw new Error('Conflicting position')
  return a ?? b ?? undefined
}

function addPosition(held: Map<string, Position>, row: Position, fromRedeemable: boolean, owner: string) {
  if (row.proxy_wallet.toLowerCase() !== owner) throw new Error('Unexpected position owner')
  if (row.opposite_token_id === row.token_id) throw new Error('Conflicting opposite token')
  const ready = classify(row, fromRedeemable)
  const previous = held.get(row.token_id)
  if (!previous) {
    held.set(row.token_id, { ...row, redeemable: ready })
    return
  }

  if (
    previous.condition_id !== row.condition_id ||
    previous.current_size !== row.current_size ||
    previous.current_value !== row.current_value ||
    previous.current_price !== row.current_price
  ) {
    throw new Error('Conflicting position')
  }
  previous.redeemable = agree(previous.redeemable, ready)
  previous.outcome_index = agree(previous.outcome_index, row.outcome_index)
  previous.opposite_token_id = agree(previous.opposite_token_id, row.opposite_token_id)
  previous.negative_risk = agree(previous.negative_risk, row.negative_risk)
  const meta = previous.metadata ??= row.metadata
  if (meta && row.metadata) {
    agree(meta.module, row.metadata.module)
    const prior = meta.instrument ??= row.metadata.instrument
    if (prior && row.metadata.instrument) {
      agree(prior.kind, row.metadata.instrument.kind)
      agree(prior.index, row.metadata.instrument.index)
      agree(prior.bucket_count, row.metadata.instrument.bucket_count)
    }
  }
  // A missing or inconsistent P&L never changes the verified mark.
  if (previous.unrealized_pnl !== row.unrealized_pnl) previous.unrealized_pnl = null
}

export async function dataApiV2List(
  user: string,
  deps: DataApiV2Deps = {},
): Promise<DataApiV2Sums> {
  const [open, redeemable] = await Promise.all([
    walkAllPages(dataApiV2Pages(user, 'open', deps), HELD_POSITIONS_PAGE_CEILING),
    walkAllPages(dataApiV2Pages(user, 'redeemable', deps), HELD_POSITIONS_PAGE_CEILING),
  ])
  if (open.partial || redeemable.partial) throw new Error('Incomplete positions')
  const owner = user.toLowerCase()
  const held = new Map<string, Position>()
  for (const row of open.items) addPosition(held, row, false, owner)
  for (const row of redeemable.items) addPosition(held, row, true, owner)

  let openPositionsValueUsd = 0
  let openPositionCount = 0
  let readyToCollectUsd = 0
  let totalPnlUsd: number | null = 0
  // Stable order also keeps floating point sums consistent across page orders.
  for (const token of [...held.keys()].sort()) {
    const row = held.get(token)!
    if (row.redeemable) {
      if (row.current_value >= COLLECTIBLE_MIN_USD) readyToCollectUsd += row.current_value
    } else {
      openPositionCount++
      openPositionsValueUsd += row.current_value
    }
    if (row.unrealized_pnl == null) totalPnlUsd = null
    else if (totalPnlUsd !== null) totalPnlUsd += row.unrealized_pnl
  }
  if (openPositionsValueUsd + readyToCollectUsd > Number.MAX_SAFE_INTEGER) {
    throw new Error('Positions value overflow')
  }
  if (totalPnlUsd !== null && Math.abs(totalPnlUsd) > Number.MAX_SAFE_INTEGER) totalPnlUsd = null
  return { openPositionsValueUsd, readyToCollectUsd, totalPnlUsd, openPositionCount }
}
