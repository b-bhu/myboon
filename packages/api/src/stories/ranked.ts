import type { RankedStoriesMetadata, RankedStoryFields } from '@myboon/shared/stories'
import type { createSupabaseRest } from '@myboon/shared/supabase-rest'
import { utc } from './markers.js'

const PAGE_SIZE = 30
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
type Continuation = { editionId: string, reviewed: boolean, after: number }

function encode({editionId, reviewed, after}: Continuation) {
  return Buffer.from(JSON.stringify(['ranked-v1', editionId, reviewed, after])).toString('base64url')
}

export function readRankedCursor(raw: string): Continuation | null {
  if (raw.length > 256) return null
  try {
    const [, editionId, reviewed, after] = JSON.parse(Buffer.from(raw, 'base64url').toString())
    if (typeof editionId !== 'string' || !uuid.test(editionId) || typeof reviewed !== 'boolean' ||
      !Number.isSafeInteger(after) || after < PAGE_SIZE || after >= 2_147_483_647) return null
    const cursor = { editionId, reviewed, after }
    return encode(cursor) === raw ? cursor : null
  } catch { return null }
}

interface Tile {
  id: string
  slug: string
  name: string
  type: string | null
  image: string | null
  selected_item_id: string
  latest_at: string
  development: string
  reason: string
  rank: number
  score: number
  event_count: number
}

interface Header {
  edition_id: string
  reviewed: boolean
  as_of: string
  age_ms: number
  total: number
  items: Tile[]
}

export async function readRankedPage(rest: ReturnType<typeof createSupabaseRest>, reviewed: boolean,
  cursor: Continuation | null, maxAgeMinutes: number) {
  const after = cursor?.after ?? 0
  const params = new URLSearchParams({ p_reviewed: String(reviewed), p_after: String(after) })
  if (cursor) params.set('p_edition', cursor.editionId)
  const rows = await rest.readRows<Header>('rpc/story_ranked_page', params, 'atlas')
  const head = rows[0]
  if (rows.length !== 1 || !head || typeof head.edition_id !== 'string' || !uuid.test(head.edition_id) ||
      head.reviewed !== reviewed || !utc(head.as_of) || !Number.isFinite(head.age_ms) || head.age_ms < 0 ||
      head.age_ms > maxAgeMinutes * 60_000 || !Number.isSafeInteger(head.total) || head.total < 0 ||
      (cursor && (cursor.editionId !== head.edition_id || after >= head.total)) ||
      !Array.isArray(head.items) || head.items.length > PAGE_SIZE + 1) return null

  const entities = new Set<string>()
  let previous = after
  for (const tile of head.items) {
    if (!tile || !uuid.test(tile.id) || entities.has(tile.id) || !uuid.test(tile.selected_item_id) ||
        !utc(tile.latest_at) || Date.parse(tile.latest_at) > Date.parse(head.as_of) ||
        !Number.isSafeInteger(tile.rank) || tile.rank <= previous || tile.rank > head.total ||
        !Number.isFinite(tile.score) || tile.score < 0 || tile.score > 1 ||
        typeof tile.reason !== 'string' || !tile.reason.trim() || typeof tile.development !== 'string' ||
        !tile.development.trim() || !Number.isSafeInteger(tile.event_count) || tile.event_count < 1) return null
    entities.add(tile.id)
    previous = tile.rank
  }
  const page = head.items.slice(0, PAGE_SIZE)
  const metadata: RankedStoriesMetadata = {
    editionId: head.edition_id, asOf: head.as_of,
    nextCursor: head.items.length > PAGE_SIZE
      ? encode({ editionId: head.edition_id, reviewed, after: page.at(-1)!.rank }) : null,
  }
  return { metadata, page }
}

export function rankedFields(tile: Tile): RankedStoryFields {
  return { rank: tile.rank, score: tile.score, selectedItemId: tile.selected_item_id, reason: tile.reason }
}
