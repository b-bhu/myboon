import type { TimelinePage, TimelineUpdate } from '@myboon/shared/latest-updates'

type Cursor = Pick<TimelineUpdate, 'id' | 'publishedAt'>
type Attachments = Pick<TimelineUpdate, 'asset' | 'actions' | 'chart'>
type TimelineRow = {
  id: string
  headline: string
  body: string
  published_at: string
  entity_slug: string
  entity_name: string
  entity_type: string
  price_window_hours: unknown
  price_window_ends_at: unknown
  action_kinds: unknown
}

// The cursor is round-tripped as text. Date.toISOString() here would silently drop
// microseconds, skipping posts within the same millisecond on the following page.
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const ISO = /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/

function encodeCursor({ id, publishedAt }: Cursor): string {
  return Buffer.from(publishedAt + '|' + id).toString('base64url')
}

export function parseCursor(raw: string): Cursor | null {
  if (raw.length > 100 || !/^[A-Za-z0-9_-]+$/.test(raw)) return null
  const [publishedAt, id] = Buffer.from(raw, 'base64url').toString().split('|')
  if (!id || !UUID.test(id) || !publishedAt || !ISO.test(publishedAt)) return null
  const date = publishedAt.slice(0, 10)
  if (date.startsWith('0000') || !Number.isFinite(Date.parse(publishedAt))
    || new Date(date).toISOString().slice(0, 10) !== date) return null
  const cursor = { publishedAt, id }
  return encodeCursor(cursor) === raw ? cursor : null
}

// First-party mapping for the SOL/USDC example in the pinned Feed design.
// No symbol lookup or model-provided address. The Orca pool quotes wrapped SOL in USDC.
const SOL = { network: 'solana', mint: 'So11111111111111111111111111111111111111112', symbol: 'SOL' } as const
const SOL_USDC = { venue: 'Orca', pair: 'SOL/USDC', poolAddress: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE' }
const ROUTES = ['swap', 'spot', 'perps'] as const
const HOUR_MS = 3_600_000

function attachments(row: TimelineRow): Attachments {
  if (row.entity_slug !== 'solana' || row.entity_type !== 'asset') {
    return { asset: null, actions: [], chart: null }
  }
  const kinds = row.action_kinds
  const actions = Array.isArray(kinds) ? ROUTES.filter(kind => kinds.includes(kind)) : []
  const hours = row.price_window_hours
  const at = row.price_window_ends_at
  const end = typeof at === 'string' && ISO.test(at) ? Date.parse(at) : NaN
  if (typeof hours !== 'number' || !Number.isInteger(hours) || hours < 1 || hours > 168
    || !Number.isFinite(end) || end % HOUR_MS !== 0 || end > Date.parse(row.published_at)) {
    return { asset: SOL, actions, chart: null }
  }
  return {
    asset: SOL, actions,
    chart: {
      ...SOL_USDC, currency: 'USD', interval: '1h',
      from: new Date(end - hours * HOUR_MS).toISOString(),
      to: new Date(end).toISOString(),
    },
  }
}

export async function loadTimeline(
  readRows: <T>(table: string, params: URLSearchParams) => Promise<T[]>,
  images: (ids: string[]) => Promise<Map<string, { imageUrl: string | null }>>,
  limit: number,
  cursor: Cursor | null,
): Promise<TimelinePage> {
  // The invoker view joins active entities and filters live, readable posts before LIMIT.
  const query = new URLSearchParams({
    select: 'id,headline,body,published_at,entity_slug,entity_name,entity_type,price_window_hours,price_window_ends_at,action_kinds',
    order: 'published_at.desc,id.desc',
    limit: String(limit + 1),
  })
  if (cursor) {
    const { publishedAt, id } = cursor
    query.set('or', `(published_at.lt.${publishedAt},and(published_at.eq.${publishedAt},id.lt.${id}))`)
  }
  const rows = await readRows<TimelineRow>('latest_update_timeline', query)
  const page = rows.slice(0, limit)
  const media = await images(page.map(row => row.id))
  const updates = page.map((row): TimelineUpdate => ({
    id: row.id, headline: row.headline, body: row.body, publishedAt: row.published_at,
    entitySlug: row.entity_slug, entityName: row.entity_name, entityType: row.entity_type,
    imageUrl: media.get(row.id)?.imageUrl ?? null,
    ...attachments(row),
  }))
  return { updates, nextCursor: rows.length > limit ? encodeCursor(updates[limit - 1]!) : null }
}
