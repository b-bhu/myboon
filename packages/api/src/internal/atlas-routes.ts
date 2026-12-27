import { Hono } from 'hono'
import type { Context, Env } from 'hono'
import { requireCaller, type CallerEnv, type CallerRegistry } from './callers.js'
import { createInternalAtlasActionRoutes } from './atlas-actions.js'
import type { EditorialShortlist } from '@myboon/shared/market-data'

/**
 * Internal Atlas API (#958, D60): the pipeline's useful tables for Bibhu and the
 * internal bots, behind per-caller keys. Rebuild of #552's reads. Writes (#959) are
 * named actions in atlas-actions.ts, mounted at /actions behind `write` keys.
 * Plain fetch over PostgREST with the service role and the atlas profile, like
 * stories/; every resource has an explicit column allowlist (never select *).
 *
 * The read engine (createAtlasReadRoutes, #993) has no auth; createInternalAtlasRoutes
 * wraps it with the key gate. Other mounts (the paid layer, #988) wrap it their own way.
 */

type Row = Record<string, unknown>

export interface FilterSpec {
  name: string
  /** eq: free value; enum: one of `values`; bool: true/false; present: true/false on `column` being set; entity: slug → id on `column`; targets: slug inside decisions.targets; q: contains search. */
  kind: 'eq' | 'enum' | 'bool' | 'present' | 'entity' | 'targets' | 'q'
  column?: string
  values?: readonly string[]
  /** q only: columns searched (OR). */
  searchColumns?: readonly string[]
  /** q only: the search needs a sort-column window of at most this many ms. */
  maxWindowMs?: number
}

export interface ResourceSpec {
  name: string
  table: string
  sortColumn: string
  idColumn: string
  columns: readonly string[]
  responseKey: string
  filters: readonly FilterSpec[]
  /** PostgREST embed of the entity, flattened to entity_<field>. */
  embed?: { fk: string; fields: readonly string[] }
  /** PostgREST params always added to this resource's upstream read (e.g. `{ status: 'eq.active' }`). Not in the index; no query parameter can set or remove them. */
  fixed?: Readonly<Record<string, string>>
}

const ENTITY_TYPES = ['organization', 'asset', 'protocol', 'person', 'topic', 'place', 'event', 'product', 'regulation'] as const
const WEEK_MS = 7 * 86_400_000

export const ATLAS_RESOURCES: readonly ResourceSpec[] = [
  {
    name: 'signals',
    table: 'signals',
    sortColumn: 'created_at',
    idColumn: 'signal_id',
    columns: ['signal_id', 'source', 'source_id', 'type', 'status', 'priority', 'occurred_at', 'fetched_at', 'created_at', 'text', 'excerpt', 'link', 'unusual_score', 'parked_reason', 'attempts', 'last_error'],
    responseKey: 'signals',
    filters: [
      { name: 'source', kind: 'eq', column: 'source' },
      { name: 'type', kind: 'enum', column: 'type', values: ['post', 'price_move', 'onchain_event', 'news'] },
      { name: 'status', kind: 'enum', column: 'status', values: ['received', 'analysed', 'written', 'parked', 'dead', 'deleted'] },
      { name: 'q', kind: 'q', searchColumns: ['text', 'excerpt'], maxWindowMs: WEEK_MS },
    ],
  },
  {
    name: 'analyst',
    table: 'decisions',
    sortColumn: 'created_at',
    idColumn: 'id',
    columns: ['id', 'signal_id', 'decision', 'reason', 'targets', 'confidence', 'model_name', 'analyst_version', 'em_status', 'entity_outcome', 'created_at', 'em_done_at'],
    responseKey: 'decisions',
    filters: [
      { name: 'decision', kind: 'enum', column: 'decision', values: ['keep', 'ignore', 'unclear'] },
      { name: 'em_status', kind: 'enum', column: 'em_status', values: ['pending', 'claimed', 'story', 'parked', 'duplicate', 'new_entity', 'none', 'failed'] },
      { name: 'entity', kind: 'targets' },
      { name: 'signal_id', kind: 'eq', column: 'signal_id' },
      { name: 'q', kind: 'q', searchColumns: ['reason'], maxWindowMs: WEEK_MS },
    ],
  },
  {
    name: 'entities',
    table: 'entities',
    sortColumn: 'updated_at',
    idColumn: 'id',
    columns: ['id', 'slug', 'name', 'type', 'aliases', 'summary', 'status', 'show_in_carousel', 'created_at', 'updated_at', 'entity_reviewed_at'],
    responseKey: 'entities',
    filters: [
      { name: 'type', kind: 'enum', column: 'type', values: ENTITY_TYPES },
      { name: 'status', kind: 'enum', column: 'status', values: ['active', 'proposed', 'retired'] },
      { name: 'carousel', kind: 'bool', column: 'show_in_carousel' },
      { name: 'q', kind: 'q', searchColumns: ['name', 'slug'] },
    ],
  },
  {
    name: 'entity-items',
    table: 'entity_items',
    sortColumn: 'created_at',
    idColumn: 'id',
    columns: ['id', 'title', 'summary', 'note', 'angle', 'signal_id', 'occurred_at', 'created_at', 'status', 'main_entity_id', 'merged_into_id', 'image_url'],
    responseKey: 'items',
    embed: { fk: 'entity_items_main_entity_id_fkey', fields: ['slug', 'name'] },
    filters: [
      { name: 'entity', kind: 'entity', column: 'main_entity_id' },
      { name: 'signal_id', kind: 'eq', column: 'signal_id' },
      { name: 'angle', kind: 'enum', column: 'angle', values: ['new_story', 'existing_story', 'plain_update'] },
      { name: 'status', kind: 'enum', column: 'status', values: ['active', 'merged'] },
    ],
  },
  {
    name: 'latest-updates',
    table: 'latest_updates',
    sortColumn: 'created_at',
    idColumn: 'id',
    columns: ['id', 'entity_id', 'headline', 'body', 'what_happened', 'how_we_got_here', 'what_to_watch', 'visibility', 'published_at', 'created_at'],
    responseKey: 'latestUpdates',
    embed: { fk: 'latest_updates_entity_id_fkey', fields: ['slug', 'name'] },
    filters: [
      { name: 'entity', kind: 'entity', column: 'entity_id' },
      { name: 'visibility', kind: 'eq', column: 'visibility' },
    ],
  },
  {
    name: 'aliases',
    table: 'entity_aliases',
    sortColumn: 'created_at',
    idColumn: 'id',
    columns: ['id', 'entity_id', 'type', 'alias', 'norm_alias', 'created_at'],
    responseKey: 'aliases',
    embed: { fk: 'entity_aliases_entity_fkey', fields: ['slug'] },
    filters: [
      { name: 'entity', kind: 'entity', column: 'entity_id' },
      { name: 'type', kind: 'enum', column: 'type', values: ENTITY_TYPES },
      { name: 'q', kind: 'q', searchColumns: ['alias'] },
    ],
  },
  {
    // #959: the append-only admin action log, through the view that adds undone_by.
    name: 'actions',
    table: 'admin_actions_log',
    sortColumn: 'created_at',
    idColumn: 'id',
    columns: ['id', 'caller', 'action', 'target', 'params', 'reason', 'before', 'after', 'undo_of', 'undone_by', 'created_at'],
    responseKey: 'actions',
    filters: [
      { name: 'caller', kind: 'eq', column: 'caller' },
      { name: 'action', kind: 'enum', column: 'action', values: ['edit_entity', 'merge_entities', 'move_item', 'review_entity', 'rerun_signal', 'undo'] },
      { name: 'undone', kind: 'present', column: 'undone_by' },
    ],
  },
]

const COMMON_PARAMS = ['since', 'until', 'limit', 'cursor', 'order', 'fields'] as const
const REQUEST_TIMEOUT_MS = 10_000
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200
const SHORTCUT_RE = /^(\d{1,4})(m|h|d|w)$/
const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 } as const
const ISO_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const CURSOR_ID_RE = /^[A-Za-z0-9:_.-]{1,200}$/
// PostgREST reserved characters (and `%`) are rejected at the boundary, not escaped.
const FILTER_VALUE_RE = /^[^,(){}*"\\%]{1,200}$/

interface ListQuery {
  params: URLSearchParams
  orGroups: string[]
  limit: number
  ascending: boolean
  fields?: string[]
  entity?: { column: string; slug: string }
}

class BadRequest extends Error {}

export interface AtlasReadRoutesConfig {
  resources: readonly ResourceSpec[]
  supabaseUrl: string
  serviceRoleKey: string
  /** Upstream-failure log prefix: `[<logLabel>] GET /<logLabel>/<resource> failed`. */
  logLabel: string
  fetchImpl?: typeof fetch
  now?: () => Date
}

/**
 * The Atlas read engine: GET / (index) and GET /:resource for the given resources.
 * No auth, no headers, no actions. The caller wraps it with whatever gate it needs.
 */
export function createAtlasReadRoutes<E extends Env = Env>(config: AtlasReadRoutesConfig): Hono<E> {
  const app = new Hono<E>()
  const fetchImpl = config.fetchImpl ?? globalThis.fetch
  const now = config.now ?? (() => new Date())
  const restBase = `${config.supabaseUrl.replace(/\/$/, '')}/rest/v1`

  async function readRows(table: string, params: URLSearchParams): Promise<Row[]> {
    const url = `${restBase}/${table}?${params.toString()}`
    const response = await fetchImpl(url, {
      headers: {
        apikey: config.serviceRoleKey,
        Authorization: `Bearer ${config.serviceRoleKey}`,
        'Accept-Profile': 'atlas',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`Supabase read failed for ${table}: ${response.status}`)
    const body: unknown = await response.json()
    if (!Array.isArray(body)) throw new Error(`Supabase returned an invalid ${table} response`)
    return body as Row[]
  }

  async function entityIdForSlug(slug: string): Promise<string | undefined> {
    const params = new URLSearchParams({ select: 'id', slug: `eq.${slug}`, limit: '1' })
    const id = (await readRows('entities', params))[0]?.id
    return typeof id === 'string' && id ? id : undefined
  }

  app.get('/', (c) => c.json({
    resources: config.resources.map((spec) => ({
      name: spec.name,
      sort: spec.sortColumn,
      columns: allowedFields(spec),
      filters: [...COMMON_PARAMS, ...spec.filters.map((f) => f.name)],
    })),
  }))

  app.get('/:resource', async (c) => {
    const spec = config.resources.find((r) => r.name === c.req.param('resource'))
    if (!spec) return c.json({ error: 'Unknown resource', resources: config.resources.map((r) => r.name) }, 404)
    let query: ListQuery
    try {
      query = parseListQuery(spec, new URL(c.req.url).searchParams, now().getTime())
    } catch (err) {
      if (err instanceof BadRequest) return c.json({ error: err.message }, 400)
      throw err
    }
    try {
      if (query.entity) {
        const id = await entityIdForSlug(query.entity.slug)
        if (!id) return c.json({ [spec.responseKey]: [], nextCursor: null })
        query.params.append(query.entity.column, `eq.${id}`)
      }
      return await respondPage(c, spec, query)
    } catch (err) {
      console.error(`[${config.logLabel}] GET /${config.logLabel}/${spec.name} failed`, err instanceof Error ? err.message : 'unknown error')
      return c.json({ error: 'Upstream read failed' }, 502)
    }
  })

  async function respondPage(c: Context<E>, spec: ResourceSpec, query: ListQuery): Promise<Response> {
    const params = query.params
    const dir = query.ascending ? 'asc' : 'desc'
    params.set('select', selectFor(spec, query.fields))
    params.set('order', `${spec.sortColumn}.${dir},${spec.idColumn}.${dir}`)
    // One extra row decides whether a next page exists.
    params.set('limit', String(query.limit + 1))
    if (query.orGroups.length === 1) params.set('or', query.orGroups[0])
    if (query.orGroups.length > 1) params.set('and', `(${query.orGroups.map((g) => `or${g}`).join(',')})`)
    // Fixed params go last and are never read from the query string (see ResourceSpec.fixed).
    for (const [key, value] of Object.entries(spec.fixed ?? {})) params.append(key, value)
    const rows = await readRows(spec.table, params)
    const page = rows.slice(0, query.limit)
    const nextCursor = rows.length > query.limit ? cursorFor(page[page.length - 1], spec) : null
    return c.json({ [spec.responseKey]: page.map((row) => shapeRow(spec, row, query.fields)), nextCursor })
  }

  return app
}

export interface InternalAtlasRoutesConfig {
  editorialAssets?: () => Promise<EditorialShortlist | null>
  supabaseUrl: string
  serviceRoleKey: string
  callers: CallerRegistry
  fetchImpl?: typeof fetch
  now?: () => Date
  log?: (line: string) => void
}

export function createInternalAtlasRoutes(config: InternalAtlasRoutesConfig): Hono<CallerEnv> {
  const app = new Hono<CallerEnv>()
  const fetchImpl = config.fetchImpl ?? globalThis.fetch
  app.use('*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'private, no-store, max-age=0')
    c.header('Pragma', 'no-cache')
    c.header('X-Robots-Tag', 'noindex, nofollow, noarchive')
    c.header('X-Content-Type-Options', 'nosniff')
    c.header('Referrer-Policy', 'no-referrer')
    c.header('Vary', 'Authorization')
  })
  // GET reads need any key; every other method is a write (#959) and needs a `write` key,
  // checked here before a body is read or anything upstream is called.
  const readAuth = requireCaller(config.callers, 'read', { log: config.log })
  const writeAuth = requireCaller(config.callers, 'write', { log: config.log })
  app.use('*', (c, next) => (c.req.method === 'GET' || c.req.method === 'HEAD' ? readAuth : writeAuth)(c, next))
  // Keep this out of the shared Atlas read engine, which is also mounted on x402.
  app.get('/editorial-assets', async (c) => {
    const list = await config.editorialAssets?.()
    return list ? c.json(list) : c.json({ error: 'shortlist_unavailable' }, 503)
  })
  app.route('/actions', createInternalAtlasActionRoutes({
    supabaseUrl: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    fetchImpl,
  }))
  app.route('/', createAtlasReadRoutes<CallerEnv>({
    resources: ATLAS_RESOURCES,
    supabaseUrl: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    logLabel: 'internal/atlas',
    fetchImpl,
    now: config.now,
  }))
  return app
}

/** The columns a caller may name: the resource's columns plus its flattened entity fields (#990 reuses this for the menu and OpenAPI). */
export function allowedFields(spec: ResourceSpec): string[] {
  return [...spec.columns, ...(spec.embed?.fields.map((f) => `entity_${f}`) ?? [])]
}

function selectFor(spec: ResourceSpec, fields: string[] | undefined): string {
  const wanted = fields ?? allowedFields(spec)
  const columns = wanted.filter((f) => spec.columns.includes(f))
  // The sort and id columns always ride along for the cursor; shapeRow drops them if not asked.
  for (const required of [spec.sortColumn, spec.idColumn]) if (!columns.includes(required)) columns.push(required)
  const embedFields = spec.embed ? spec.embed.fields.filter((f) => wanted.includes(`entity_${f}`)) : []
  if (spec.embed && embedFields.length) columns.push(`entity:entities!${spec.embed.fk}(${embedFields.join(',')})`)
  return columns.join(',')
}

function shapeRow(spec: ResourceSpec, row: Row, fields: string[] | undefined): Row {
  const { entity, ...rest } = row
  const out: Row = { ...rest }
  if (spec.embed && 'entity' in row) {
    const embedded = entity && typeof entity === 'object' && !Array.isArray(entity) ? entity as Row : {}
    for (const f of spec.embed.fields) out[`entity_${f}`] = typeof embedded[f] === 'string' ? embedded[f] : null
  }
  if (!fields) return out
  return Object.fromEntries(fields.filter((f) => f in out).map((f) => [f, out[f]]))
}

function parseListQuery(spec: ResourceSpec, search: URLSearchParams, nowMs: number): ListQuery {
  const allowed = [...COMMON_PARAMS, ...spec.filters.map((f) => f.name)]
  for (const key of new Set(search.keys())) {
    if (!allowed.includes(key)) throw new BadRequest(`Unknown parameter ${key}; allowed: ${allowed.join(', ')}`)
    if (search.getAll(key).length > 1) throw new BadRequest(`Parameter ${key} given more than once`)
  }
  const get = (key: string) => (search.get(key) ?? '').trim()
  const query: ListQuery = { params: new URLSearchParams(), orGroups: [], limit: DEFAULT_LIMIT, ascending: false }

  const since = get('since') ? parseTime(get('since'), nowMs, 'since') : undefined
  const until = get('until') ? parseTime(get('until'), nowMs, 'until') : undefined
  if (since !== undefined && until !== undefined && since > until) throw new BadRequest('since must be before until')

  const limit = get('limit')
  if (limit) {
    if (!/^\d{1,9}$/.test(limit) || Number(limit) < 1) throw new BadRequest('Invalid limit')
    query.limit = Math.min(MAX_LIMIT, Number(limit))
  }
  const order = get('order')
  if (order && order !== 'asc' && order !== 'desc') throw new BadRequest('Invalid order (asc or desc)')
  query.ascending = order === 'asc'

  const fields = get('fields')
  if (fields) {
    const list = fields.split(',').map((f) => f.trim()).filter(Boolean)
    const unknown = list.filter((f) => !allowedFields(spec).includes(f))
    if (!list.length || unknown.length) throw new BadRequest(`Invalid fields: ${unknown.join(', ') || '(empty)'}`)
    query.fields = [...new Set(list)]
  }

  let sinceMs = since
  for (const filter of spec.filters) {
    const value = get(filter.name)
    if (!value) continue
    switch (filter.kind) {
      case 'eq':
        if (!FILTER_VALUE_RE.test(value)) throw new BadRequest(`Invalid ${filter.name}`)
        query.params.append(filter.column!, `eq.${value}`)
        break
      case 'enum':
        if (!filter.values!.includes(value)) throw new BadRequest(`Invalid ${filter.name}; allowed: ${filter.values!.join(', ')}`)
        query.params.append(filter.column!, `eq.${value}`)
        break
      case 'bool':
        if (value !== 'true' && value !== 'false') throw new BadRequest(`Invalid ${filter.name} (true or false)`)
        query.params.append(filter.column!, `eq.${value}`)
        break
      case 'present':
        if (value !== 'true' && value !== 'false') throw new BadRequest(`Invalid ${filter.name} (true or false)`)
        query.params.append(filter.column!, value === 'true' ? 'not.is.null' : 'is.null')
        break
      case 'entity':
        if (!SLUG_RE.test(value)) throw new BadRequest(`Invalid ${filter.name}`)
        query.entity = { column: filter.column!, slug: value }
        break
      case 'targets':
        if (!SLUG_RE.test(value)) throw new BadRequest(`Invalid ${filter.name}`)
        query.params.append('targets', `cs.[{"entity":"${value}"}]`)
        break
      case 'q': {
        if (value.length < 2 || value.length > 100 || !FILTER_VALUE_RE.test(value)) throw new BadRequest('Invalid q (2-100 characters, no , ( ) { } * " \\ %)')
        if (filter.maxWindowMs) {
          const from = sinceMs ?? nowMs - filter.maxWindowMs
          const to = until ?? nowMs
          if (to - from > filter.maxWindowMs) throw new BadRequest('q search needs a since window of 7d or less')
          sinceMs = from
        }
        const cols = filter.searchColumns!
        if (cols.length === 1) query.params.append(cols[0], `ilike.*${value}*`)
        else query.orGroups.push(`(${cols.map((col) => `${col}.ilike.*${value}*`).join(',')})`)
        break
      }
    }
  }

  if (sinceMs !== undefined) query.params.append(spec.sortColumn, `gte.${new Date(sinceMs).toISOString()}`)
  if (until !== undefined) query.params.append(spec.sortColumn, `lte.${new Date(until).toISOString()}`)

  const cursor = get('cursor')
  if (cursor) {
    const key = decodeCursor(cursor)
    if (!key) throw new BadRequest('Invalid cursor')
    const op = query.ascending ? 'gt' : 'lt'
    query.orGroups.push(`(${spec.sortColumn}.${op}.${key.t},and(${spec.sortColumn}.eq.${key.t},${spec.idColumn}.${op}.${key.id}))`)
  }
  return query
}

/** `30m`, `24h`, `7d`, `2w` resolve relative to now; otherwise an ISO date or time. */
function parseTime(value: string, nowMs: number, name: string): number {
  const shortcut = SHORTCUT_RE.exec(value)
  if (shortcut) return nowMs - Number(shortcut[1]) * UNIT_MS[shortcut[2] as keyof typeof UNIT_MS]
  const ms = ISO_PREFIX_RE.test(value) ? Date.parse(value) : Number.NaN
  if (!Number.isFinite(ms)) throw new BadRequest(`Invalid ${name} (use 30m, 24h, 7d, 2w or an ISO date)`)
  return ms
}

function decodeCursor(input: string): { t: string; id: string } | null {
  let decoded: unknown
  try {
    decoded = JSON.parse(Buffer.from(input, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return null
  const { t, id } = decoded as { t?: unknown; id?: unknown }
  if (typeof t !== 'string' || !isTimestamp(t) || !FILTER_VALUE_RE.test(t)) return null
  if (typeof id !== 'string' || !CURSOR_ID_RE.test(id)) return null
  return { t, id }
}

function cursorFor(row: Row | undefined, spec: ResourceSpec): string | null {
  const t = row?.[spec.sortColumn]
  const raw = row?.[spec.idColumn]
  // bigint ids (actions) arrive as JSON numbers.
  const id = typeof raw === 'number' && Number.isSafeInteger(raw) ? String(raw) : raw
  if (typeof t !== 'string' || !isTimestamp(t)) return null
  if (typeof id !== 'string' || !CURSOR_ID_RE.test(id)) return null
  return Buffer.from(JSON.stringify({ t, id }), 'utf8').toString('base64url')
}

function isTimestamp(value: string): boolean {
  return ISO_PREFIX_RE.test(value) && Number.isFinite(Date.parse(value))
}
