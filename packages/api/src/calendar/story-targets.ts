/**
 * Attach verified Story destinations to calendar occurrences at read time.
 * Kept off the Backpack cache: a missing or failed Atlas read omits the field
 * and leaves the calendar payload otherwise unchanged.
 */
import { createSupabaseRest } from '@myboon/shared/supabase-rest'
import type { CalendarStoryTarget } from '@myboon/shared/calendar'
import type { CalendarEvent, CalendarResult } from './types.js'

export type CalendarStoryTargetReader = <T>(table: string, params: URLSearchParams) => Promise<T[]>

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const CHUNK = 50

interface ReleaseRow {
  source_event_id?: unknown
  entity_id?: unknown
  release_date?: unknown
  starts_at?: unknown
  update_id?: unknown
}

interface EntityRow {
  id?: unknown
  slug?: unknown
  status?: unknown
}

interface StoryItemRow {
  id?: unknown
  main_entity_id?: unknown
}

interface DestinationRow {
  latest_id?: unknown
  story_slug?: unknown
  item_id?: unknown
}

export function createCalendarStoryTargetReader(options: {
  supabaseUrl: string
  serviceRoleKey: string
  fetch?: typeof fetch
}): CalendarStoryTargetReader {
  const rest = createSupabaseRest({
    supabaseUrl: options.supabaseUrl,
    serviceRoleKey: options.serviceRoleKey,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    timeoutMs: 10_000,
  })
  return (table, params) => rest.readRows(table, params, 'atlas')
}

export async function attachCalendarStoryTargets(
  result: CalendarResult,
  read?: CalendarStoryTargetReader | null,
): Promise<CalendarResult> {
  if (!read || result.events.length === 0) return result
  try {
    const targets = await resolveTargets(result.events, read)
    if (targets.size === 0) return result
    return {
      ...result,
      events: result.events.map((event) => {
        const storyTarget = targets.get(event.id)
        return storyTarget ? { ...event, storyTarget } : event
      }),
    }
  } catch {
    return result
  }
}

async function resolveTargets(
  events: CalendarEvent[],
  read: CalendarStoryTargetReader,
): Promise<Map<string, CalendarStoryTarget>> {
  const ids = [...new Set(events.map((event) => event.id).filter(Boolean))]
  const releases = ids.length
    ? await readIn<ReleaseRow>(read, 'event_releases', 'source_event_id', ids, {
      select: 'source_event_id,entity_id,release_date,starts_at,update_id',
    })
    : []
  const bySource = groupBy(releases, (row) => text(row.source_event_id))

  const releaseEntityIds = new Set<string>()
  const fallbackSlugs = new Set<string>()
  const releaseFor = new Map<string, ReleaseRow>()
  const skipFallback = new Set<string>()

  for (const event of events) {
    const rows = bySource.get(event.id) ?? []
    if (rows.length > 1) {
      skipFallback.add(event.id)
      continue
    }
    if (rows.length === 1 && !releaseMatches(event, rows[0]!)) {
      skipFallback.add(event.id)
      continue
    }
    const matched = rows.length === 1 ? rows[0]! : null
    if (matched) {
      const entityId = text(matched.entity_id)
      if (entityId && UUID_RE.test(entityId)) {
        releaseFor.set(event.id, matched)
        releaseEntityIds.add(entityId)
      } else skipFallback.add(event.id)
      continue
    }
    const slug = typeof event.entitySlug === 'string' ? event.entitySlug.trim() : ''
    if (slug) fallbackSlugs.add(slug)
  }

  const [entitiesById, entitiesBySlug] = await Promise.all([
    releaseEntityIds.size
      ? readIn<EntityRow>(read, 'entities', 'id', [...releaseEntityIds], {
        select: 'id,slug,status', status: 'eq.active',
      })
      : Promise.resolve([]),
    fallbackSlugs.size
      ? readIn<EntityRow>(read, 'entities', 'slug', [...fallbackSlugs], {
        select: 'id,slug,status', status: 'eq.active',
      })
      : Promise.resolve([]),
  ])

  const entityById = new Map<string, { id: string, slug: string }>()
  const entityBySlug = new Map<string, { id: string, slug: string }>()
  for (const row of [...entitiesById, ...entitiesBySlug]) {
    const id = text(row.id)
    const slug = text(row.slug)
    if (!id || !slug || row.status !== 'active') continue
    entityById.set(id, { id, slug })
    entityBySlug.set(slug, { id, slug })
  }

  const entityIds = [...new Set([...entityById.keys()])]
  const publicEntities = new Set<string>()
  if (entityIds.length) {
    const items = await readIn<StoryItemRow>(read, 'public_story_items', 'main_entity_id', entityIds, {
      select: 'main_entity_id',
    })
    for (const row of items) {
      const entityId = text(row.main_entity_id)
      if (entityId) publicEntities.add(entityId)
    }
  }

  const updateIds = [...releaseFor.values()]
    .map((row) => text(row.update_id))
    .filter((id): id is string => !!id && UUID_RE.test(id))
  const destinations = updateIds.length
    ? await readIn<DestinationRow>(read, 'story_latest_destinations', 'latest_id', updateIds, {
      select: 'latest_id,story_slug,item_id',
    })
    : []
  const destinationByUpdate = new Map<string, DestinationRow>()
  const destinationCount = new Map<string, number>()
  for (const row of destinations) {
    const latestId = text(row.latest_id)
    if (!latestId) continue
    destinationCount.set(latestId, (destinationCount.get(latestId) ?? 0) + 1)
    if (!destinationByUpdate.has(latestId)) destinationByUpdate.set(latestId, row)
  }
  for (const [latestId, count] of destinationCount) {
    if (count !== 1) destinationByUpdate.delete(latestId)
  }

  const itemIds = [...destinationByUpdate.values()]
    .map((row) => text(row.item_id))
    .filter((id): id is string => !!id && UUID_RE.test(id))
  const publicItems = new Map<string, string>()
  if (itemIds.length) {
    const items = await readIn<StoryItemRow>(read, 'public_story_items', 'id', itemIds, {
      select: 'id,main_entity_id',
    })
    for (const row of items) {
      const id = text(row.id)
      const entityId = text(row.main_entity_id)
      if (id && entityId) publicItems.set(id, entityId)
    }
  }

  const targets = new Map<string, CalendarStoryTarget>()
  for (const event of events) {
    const release = releaseFor.get(event.id)
    if (release) {
      const entity = entityById.get(text(release.entity_id) ?? '')
      if (!entity || !publicEntities.has(entity.id)) continue
      const target: CalendarStoryTarget = { entityId: entity.id, storySlug: entity.slug }
      const updateId = text(release.update_id)
      const destination = updateId ? destinationByUpdate.get(updateId) : undefined
      const itemId = destination ? text(destination.item_id) : null
      if (
        itemId && destination && text(destination.story_slug) === entity.slug
        && publicItems.get(itemId) === entity.id
      ) target.itemId = itemId
      targets.set(event.id, target)
      continue
    }
    if (skipFallback.has(event.id) || releaseFor.has(event.id)) continue
    const slug = typeof event.entitySlug === 'string' ? event.entitySlug.trim() : ''
    const entity = slug ? entityBySlug.get(slug) : undefined
    if (!entity || !publicEntities.has(entity.id)) continue
    targets.set(event.id, { entityId: entity.id, storySlug: entity.slug })
  }
  return targets
}

function releaseMatches(event: CalendarEvent, row: ReleaseRow): boolean {
  if (text(row.release_date) !== event.date) return false
  return sameInstant(event.startsAt, row.starts_at)
}

function sameInstant(eventStartsAt: string | null, releaseStartsAt: unknown): boolean {
  if (eventStartsAt === null) return releaseStartsAt === null || releaseStartsAt === undefined
  if (typeof releaseStartsAt !== 'string') return false
  const left = Date.parse(eventStartsAt)
  const right = Date.parse(releaseStartsAt)
  return Number.isFinite(left) && left === right
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function groupBy<T>(rows: T[], key: (row: T) => string | null): Map<string, T[]> {
  const grouped = new Map<string, T[]>()
  for (const row of rows) {
    const id = key(row)
    if (!id) continue
    const list = grouped.get(id)
    if (list) list.push(row)
    else grouped.set(id, [row])
  }
  return grouped
}

async function readIn<T>(
  read: CalendarStoryTargetReader,
  table: string,
  column: string,
  values: string[],
  extra: Record<string, string>,
): Promise<T[]> {
  const rows: T[] = []
  for (let index = 0; index < values.length; index += CHUNK) {
    const group = values.slice(index, index + CHUNK)
    const params = new URLSearchParams({
      ...extra,
      [column]: `in.(${group.map((value) => `"${value.replaceAll('"', '')}"`).join(',')})`,
    })
    rows.push(...await read<T>(table, params))
  }
  return rows
}
