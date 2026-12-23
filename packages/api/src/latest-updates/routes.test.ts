import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Hono } from 'hono'
import type { LatestUpdatesResponse, TimelinePage } from '@myboon/shared/latest-updates'
import { createLatestUpdateRoutes, pickImageUrl, safeImageUrl } from './routes.js'
import { createStoryRoutes } from '../stories/routes.js'

type Row = Record<string, unknown>
interface Db {
  latest_update_timeline: Row[]
  latest_updates_by_asset?: Row[]
  latest_updates: Row[]
  latest_update_items: Row[]
  entities: Row[]
  public_story_items: Row[]
  item_signals: Row[]
  signals: Row[]
}
interface Seen { method: string, table: string, params: URLSearchParams, headers: Headers, hasBody: boolean }

const ENTITY_A = '01a17278-8e25-7492-bfb0-d207605a92a1'
const ENTITY_B = '01a17278-8e25-7492-bfb0-d207605a92a2'
const ENTITY_C = '01a17278-8e25-7492-bfb0-d207605a92a3'
const SERVICE_KEY = 'service-role-test-key'
const SIGNAL_1 = 'a'.repeat(64)
const SIGNAL_2 = 'b'.repeat(64)
const SIGNAL_3 = 'c'.repeat(64)

let counter = 0
function uuid(): string {
  counter += 1
  return `01a1d000-0000-7000-8000-${String(counter).padStart(12, '0')}`
}

function emptyDb(): Db {
  return { latest_update_timeline: [], latest_updates: [], latest_update_items: [], entities: [], public_story_items: [], item_signals: [], signals: [] }
}

function addEntity(db: Db, id: string, slug: string, name: string, type = 'asset', status = 'active'): void {
  db.entities.push({ id, slug, name, type, status })
}

function addItem(db: Db, id: string, title: string, occurredAt: string, signalId: string | null, imageUrl: string | null = null): void {
  db.public_story_items.push({ id, title, occurred_at: occurredAt, signal_id: signalId, image_url: imageUrl })
}

function addUpdate(
  db: Db,
  entityId: string,
  visibility: 'live' | 'dark',
  publishedAt: string,
  itemIds: string[] = [],
  overrides: Row = {},
): string {
  const id = uuid()
  db.latest_updates.push({
    id,
    entity_id: entityId,
    headline: `Headline ${id.slice(-4)}`,
    what_happened: 'What happened.',
    how_we_got_here: 'How we got here.',
    what_to_watch: 'Watch the Dec 10 decision.',
    // Internal columns a leaky route could return.
    claims: [{ text: 'secret claim' }],
    model: 'glm-5.3-flash',
    run_id: uuid(),
    editor_version: 'v1',
    newest_entity_item_id: itemIds[0] ?? uuid(),
    visibility,
    published_at: publishedAt,
    created_at: publishedAt,
    ...overrides,
  })
  for (const itemId of itemIds) db.latest_update_items.push({ latest_update_id: id, entity_item_id: itemId })
  return id
}

/** A small in-memory PostgREST: eq / in / not-null filters, order, limit and offset on the six tables. */
function fakeRest(db: Db, options: { failTable?: string } = {}) {
  const seen: Seen[] = []
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input))
    const table = url.pathname.split('/').pop() as keyof Db
    seen.push({
      method: init?.method ?? 'GET',
      table,
      params: url.searchParams,
      headers: new Headers(init?.headers),
      hasBody: init?.body !== undefined && init?.body !== null,
    })
    if (options.failTable === table) return new Response('boom', { status: 503 })
    let rows = [...(db[table] ?? [])]
    for (const [key, value] of url.searchParams) {
      if (key === 'select' || key === 'order' || key === 'limit' || key === 'offset') continue
      if (key === 'or' && (table === 'latest_update_timeline' || table === 'latest_updates_by_asset')) {
        const match = /^\(published_at\.lt\.([^,]+),and\(published_at\.eq\.\1,id\.lt\.([\da-f-]+)\)\)$/.exec(value)
        assert.ok(match, 'unexpected keyset expression')
        const [, time, id] = match
        rows = rows.filter(row => String(row.published_at) < time!
          || (row.published_at === time && String(row.id) < id!))
        continue
      }
      if (key === 'published_at' && value.startsWith('gte.')) rows = rows.filter(row => String(row[key]) >= value.slice(4))
      else if (key === 'published_at' && value.startsWith('lt.')) rows = rows.filter(row => String(row[key]) < value.slice(3))
      else if (key === 'asset_refs' && value === 'ov.{bitcoin}') rows = rows.filter(row => Array.isArray(row[key]) && row[key].includes('bitcoin'))
      else if (value.startsWith('eq.')) rows = rows.filter((row) => String(row[key]) === value.slice(3))
      else if (value === 'not.is.null') rows = rows.filter((row) => row[key] != null)
      else if (value.startsWith('in.(')) {
        const wanted = new Set(value.slice(4, -1).split(','))
        rows = rows.filter((row) => wanted.has(String(row[key])))
      } else throw new Error(`unsupported filter ${key}=${value}`)
    }
    const order = url.searchParams.get('order')
    if (order) {
      const keys = order.split(',').map((part) => part.split('.') as [string, string])
      rows.sort((a, b) => {
        for (const [column, direction] of keys) {
          const x = String(a[column])
          const y = String(b[column])
          if (x !== y) return (x < y ? -1 : 1) * (direction === 'desc' ? -1 : 1)
        }
        return 0
      })
    }
    const offset = Number(url.searchParams.get('offset') ?? 0)
    const limit = url.searchParams.get('limit')
    rows = rows.slice(offset, limit ? offset + Number(limit) : undefined)
    const select = (url.searchParams.get('select') ?? '').split(',').filter(Boolean)
    const projected = rows.map((row) => select.length ? Object.fromEntries(select.map((column) => [column, row[column]])) : row)
    return new Response(JSON.stringify(projected), { headers: { 'Content-Type': 'application/json' } })
  }
  return { fetchImpl: fetchImpl as typeof fetch, seen }
}

function routes(fetchImpl: typeof fetch): Hono {
  return createLatestUpdateRoutes({ supabaseUrl: 'https://project.supabase.co/', serviceRoleKey: SERVICE_KEY, fetch: fetchImpl })
}

async function get(app: Hono, path = '/'): Promise<{ status: number, body: LatestUpdatesResponse & { error?: string } }> {
  const response = await app.request(path)
  return { status: response.status, body: await response.json() as LatestUpdatesResponse & { error?: string } }
}

function seedBasics(db: Db): void {
  addEntity(db, ENTITY_A, 'bitcoin', 'Bitcoin')
  addEntity(db, ENTITY_B, 'ethereum', 'Ethereum')
  addEntity(db, ENTITY_C, 'solana', 'Solana')
  db.signals.push(
    { signal_id: SIGNAL_1, link: 'https://example.com/a' },
    { signal_id: SIGNAL_2, link: 'https://example.com/b' },
    { signal_id: SIGNAL_3, link: 'https://example.com/c' },
  )
}

test('only dark rows: returns an empty list with HTTP 200 and reads nothing beyond the update list', async () => {
  const db = emptyDb()
  seedBasics(db)
  addUpdate(db, ENTITY_A, 'dark', '2026-11-14T01:00:00+00:00')
  addUpdate(db, ENTITY_B, 'dark', '2026-11-14T02:00:00+00:00')
  const { fetchImpl, seen } = fakeRest(db)

  const { status, body } = await get(routes(fetchImpl))

  assert.equal(status, 200)
  assert.deepEqual(body, { updates: [] })
  assert.deepEqual(seen.map((read) => read.table), ['latest_updates'])
  assert.equal(seen[0]!.params.get('visibility'), 'eq.live')
})

test('empty database: returns an empty list with HTTP 200', async () => {
  const { fetchImpl } = fakeRest(emptyDb())
  const { status, body } = await get(routes(fetchImpl))
  assert.equal(status, 200)
  assert.deepEqual(body, { updates: [] })
})

test('newest live row per entity with sources joined, ordered by publishedAt across entities, exact public shape', async () => {
  const db = emptyDb()
  seedBasics(db)
  const itemOld = uuid()
  const itemNew = uuid()
  const itemOther = uuid()
  addItem(db, itemOld, 'Older source', '2026-11-10T10:00:00+00:00', SIGNAL_1)
  addItem(db, itemNew, 'Newer source', '2026-11-10T14:26:06+00:00', SIGNAL_2)
  addItem(db, itemOther, 'Ethereum source', '2026-11-10T12:00:00+00:00', null)
  // Origin link comes from item_signals (role origin) and wins over the item's own signal_id.
  db.item_signals.push(
    { item_id: itemNew, signal_id: SIGNAL_3, role: 'origin' },
    { item_id: itemOther, signal_id: SIGNAL_2, role: 'origin' },
  )
  const staleBitcoin = addUpdate(db, ENTITY_A, 'live', '2026-11-13T00:00:00+00:00', [itemOld])
  const newestBitcoin = addUpdate(db, ENTITY_A, 'live', '2026-11-14T01:00:00+00:00', [itemOld, itemNew])
  const ethereum = addUpdate(db, ENTITY_B, 'live', '2026-11-14T03:00:00+00:00', [itemOther])
  const { fetchImpl } = fakeRest(db)

  const { status, body } = await get(routes(fetchImpl))

  assert.equal(status, 200)
  assert.deepEqual(body.updates.map((update) => update.id), [ethereum, newestBitcoin])
  assert.ok(!body.updates.some((update) => update.id === staleBitcoin))
  assert.deepEqual(body.updates[1], {
    id: newestBitcoin,
    entitySlug: 'bitcoin',
    entityName: 'Bitcoin',
    entityType: 'asset',
    headline: `Headline ${newestBitcoin.slice(-4)}`,
    whatHappened: 'What happened.',
    howWeGotHere: 'How we got here.',
    whatToWatch: 'Watch the Dec 10 decision.',
    sources: [
      { itemId: itemNew, title: 'Newer source', link: 'https://example.com/c', occurredAt: '2026-11-10T14:26:06+00:00' },
      { itemId: itemOld, title: 'Older source', link: 'https://example.com/a', occurredAt: '2026-11-10T10:00:00+00:00' },
    ],
    imageUrl: null,
    publishedAt: '2026-11-14T01:00:00+00:00',
  })
  assert.deepEqual(body.updates[0]!.sources, [
    { itemId: itemOther, title: 'Ethereum source', link: 'https://example.com/b', occurredAt: '2026-11-10T12:00:00+00:00' },
  ])
  for (const update of body.updates) {
    assert.deepEqual(Object.keys(update).sort(), [
      'entityName', 'entitySlug', 'entityType', 'headline', 'howWeGotHere', 'id',
      'imageUrl', 'publishedAt', 'sources', 'whatHappened', 'whatToWatch',
    ])
  }
  const text = JSON.stringify(body)
  for (const forbidden of ['claims', 'secret claim', 'model', 'glm-5.3', 'run_id', 'visibility', 'editor_version']) {
    assert.ok(!text.includes(forbidden), `${forbidden} must not be returned`)
  }
})

test('an earlier dark row and a newer live row: the live row is returned; a newer dark row never hides or replaces the live one', async () => {
  const db = emptyDb()
  seedBasics(db)
  const liveNewer = addUpdate(db, ENTITY_A, 'live', '2026-11-14T02:00:00+00:00')
  addUpdate(db, ENTITY_A, 'dark', '2026-11-14T01:00:00+00:00')
  addUpdate(db, ENTITY_B, 'dark', '2026-11-14T05:00:00+00:00')
  const liveOlder = addUpdate(db, ENTITY_B, 'live', '2026-11-13T05:00:00+00:00')
  addUpdate(db, ENTITY_C, 'dark', '2026-11-14T06:00:00+00:00')
  const { fetchImpl } = fakeRest(db)

  const { body } = await get(routes(fetchImpl))

  assert.deepEqual(body.updates.map((update) => update.id), [liveNewer, liveOlder])
  assert.deepEqual(body.updates.map((update) => update.entitySlug), ['bitcoin', 'ethereum'])
})

test('a live row whose source has no usable link keeps the update and drops only that source', async () => {
  const db = emptyDb()
  seedBasics(db)
  const good = uuid()
  const noSignal = uuid()
  const badLink = uuid()
  addItem(db, good, 'Good', '2026-11-10T10:00:00+00:00', SIGNAL_1)
  addItem(db, noSignal, 'No signal', '2026-11-10T09:00:00+00:00', null)
  addItem(db, badLink, 'Bad link', '2026-11-10T08:00:00+00:00', 'd'.repeat(64))
  db.signals.push({ signal_id: 'd'.repeat(64), link: 'javascript:alert(1)' })
  addUpdate(db, ENTITY_A, 'live', '2026-11-14T01:00:00+00:00', [good, noSignal, badLink])
  const { fetchImpl } = fakeRest(db)

  const { body } = await get(routes(fetchImpl))

  assert.equal(body.updates.length, 1)
  assert.deepEqual(body.updates[0]!.sources.map((source) => source.itemId), [good])
})

test('malformed live rows and rows whose entity is missing are skipped; the rest are returned', async () => {
  const db = emptyDb()
  seedBasics(db)
  const ghostEntity = '01a17278-8e25-7492-bfb0-d207605a9999'
  addUpdate(db, ghostEntity, 'live', '2026-11-14T09:00:00+00:00')
  addUpdate(db, ENTITY_C, 'live', '2026-11-14T08:00:00+00:00', [], { headline: '   ' })
  addUpdate(db, ENTITY_C, 'live', 'not-a-date')
  const ok = addUpdate(db, ENTITY_A, 'live', '2026-11-14T01:00:00+00:00')
  const { fetchImpl } = fakeRest(db)

  const { status, body } = await get(routes(fetchImpl))

  assert.equal(status, 200)
  assert.deepEqual(body.updates.map((update) => update.id), [ok])
})

test('limit: default 12, missing or non-numeric uses 12, 0 becomes 1, over 30 becomes 30', async () => {
  const db = emptyDb()
  for (let i = 0; i < 40; i += 1) {
    const entityId = `01a17278-8e25-7492-bfb0-d207605b${String(i).padStart(4, '0')}`
    addEntity(db, entityId, `entity-${i}`, `Entity ${i}`)
    addUpdate(db, entityId, 'live', new Date(Date.parse('2026-11-14T00:00:00Z') + i * 60_000).toISOString())
  }
  const { fetchImpl } = fakeRest(db)
  const app = routes(fetchImpl)
  const count = async (query: string) => (await get(app, `/${query}`)).body.updates.length

  assert.equal(await count(''), 12)
  assert.equal(await count('?limit=abc'), 12)
  assert.equal(await count('?limit=-5'), 12)
  assert.equal(await count('?limit=1.5'), 12)
  assert.equal(await count('?limit='), 12)
  assert.equal(await count('?limit=0'), 1)
  assert.equal(await count('?limit=1'), 1)
  assert.equal(await count('?limit=7'), 7)
  assert.equal(await count('?limit=30'), 30)
  assert.equal(await count('?limit=31'), 30)
  assert.equal(await count('?limit=100000'), 30)
  assert.equal(await count('?limit=99999999999999999999'), 12)
  const newest = (await get(app, '/?limit=3')).body.updates.map((update) => update.entitySlug)
  assert.deepEqual(newest, ['entity-39', 'entity-38', 'entity-37'])
})

test('one entity with more live rows than a page does not crowd out other entities', async () => {
  const db = emptyDb()
  seedBasics(db)
  for (let i = 0; i < 130; i += 1) {
    addUpdate(db, ENTITY_A, 'live', new Date(Date.parse('2026-11-14T12:00:00Z') - i * 60_000).toISOString())
  }
  const other = addUpdate(db, ENTITY_B, 'live', '2026-11-14T08:00:00+00:00')
  const { fetchImpl, seen } = fakeRest(db)

  const { body } = await get(routes(fetchImpl))

  assert.deepEqual(body.updates.map((update) => update.entitySlug), ['bitcoin', 'ethereum'])
  assert.equal(body.updates[1]!.id, other)
  assert.equal(seen.filter((read) => read.table === 'latest_updates').length, 2)
})

test('inactive entity: its live update is hidden, active entities still show, and the guard is sent to PostgREST', async () => {
  const db = emptyDb()
  seedBasics(db)
  db.entities.find((row) => row.id === ENTITY_B)!.status = 'inactive'
  addUpdate(db, ENTITY_A, 'live', '2026-11-14T01:00:00+00:00')
  const hidden = addUpdate(db, ENTITY_B, 'live', '2026-11-14T03:00:00+00:00')
  addUpdate(db, ENTITY_B, 'live', '2026-11-13T03:00:00+00:00')
  const { fetchImpl, seen } = fakeRest(db)

  const { status, body } = await get(routes(fetchImpl))

  assert.equal(status, 200)
  assert.deepEqual(body.updates.map((update) => update.entitySlug), ['bitcoin'])
  assert.ok(!body.updates.some((update) => update.id === hidden))
  const entityReads = seen.filter((read) => read.table === 'entities')
  assert.ok(entityReads.length > 0)
  for (const read of entityReads) assert.equal(read.params.get('status'), 'eq.active')
})

test('inactive entity does not use up a limit slot', async () => {
  const db = emptyDb()
  seedBasics(db)
  db.entities.find((row) => row.id === ENTITY_B)!.status = 'inactive'
  const active = addUpdate(db, ENTITY_A, 'live', '2026-11-13T01:00:00+00:00')
  addUpdate(db, ENTITY_B, 'live', '2026-11-14T03:00:00+00:00')
  const { fetchImpl } = fakeRest(db)

  const { body } = await get(routes(fetchImpl), '/?limit=1')

  assert.deepEqual(body.updates.map((update) => update.id), [active])
})

test('only inactive entities: empty list with HTTP 200', async () => {
  const db = emptyDb()
  seedBasics(db)
  for (const row of db.entities) row.status = 'inactive'
  addUpdate(db, ENTITY_A, 'live', '2026-11-14T01:00:00+00:00')
  addUpdate(db, ENTITY_B, 'live', '2026-11-14T02:00:00+00:00')
  const { fetchImpl } = fakeRest(db)

  const { status, body } = await get(routes(fetchImpl))

  assert.equal(status, 200)
  assert.deepEqual(body, { updates: [] })
})

test('read-only: GET only, no body, allowed tables only, service-role headers on the atlas schema', async () => {
  const db = emptyDb()
  seedBasics(db)
  const item = uuid()
  addItem(db, item, 'Source', '2026-11-10T10:00:00+00:00', SIGNAL_1)
  db.item_signals.push({ item_id: item, signal_id: SIGNAL_1, role: 'origin' })
  addUpdate(db, ENTITY_A, 'live', '2026-11-14T01:00:00+00:00', [item])
  const { fetchImpl, seen } = fakeRest(db)

  const { status } = await get(routes(fetchImpl))

  assert.equal(status, 200)
  assert.deepEqual([...new Set(seen.map((read) => read.table))].sort(), [
    'entities', 'item_signals', 'latest_update_items', 'latest_updates', 'public_story_items', 'signals',
  ])
  for (const read of seen) {
    assert.equal(read.method, 'GET')
    assert.equal(read.hasBody, false)
    assert.equal(read.headers.get('Accept-Profile'), 'atlas')
    assert.equal(read.headers.get('apikey'), SERVICE_KEY)
    assert.equal(read.headers.get('Prefer'), null)
  }
})

test('non-GET methods are not served by the route', async () => {
  const { fetchImpl, seen } = fakeRest(emptyDb())
  const app = routes(fetchImpl)
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const response = await app.request('/', { method })
    assert.equal(response.status, 404, method)
  }
  assert.equal(seen.length, 0)
})

test('database unavailable: generic 500, no partial data, no secrets in the body', async () => {
  const db = emptyDb()
  seedBasics(db)
  const item = uuid()
  addItem(db, item, 'Source', '2026-11-10T10:00:00+00:00', SIGNAL_1)
  addUpdate(db, ENTITY_A, 'live', '2026-11-14T01:00:00+00:00', [item])
  const originalError = console.error
  console.error = () => {}
  try {
    for (const failTable of ['latest_updates', 'entities', 'latest_update_items', 'public_story_items', 'item_signals', 'signals']) {
      const { fetchImpl } = fakeRest(db, { failTable })
      const response = await routes(fetchImpl).request('/')
      const text = await response.text()
      assert.equal(response.status, 500, failTable)
      assert.deepEqual(JSON.parse(text), { error: 'Unable to load latest updates' }, failTable)
      assert.ok(!text.includes(SERVICE_KEY))
    }
    const throwing = (async () => { throw new Error('network down') }) as typeof fetch
    assert.equal((await routes(throwing).request('/')).status, 500)
    const notAnArray = (async () => new Response(JSON.stringify({ message: 'x' }))) as typeof fetch
    assert.equal((await routes(notAnArray).request('/')).status, 500)
  } finally {
    console.error = originalError
  }
})

test('/stories and /stories/:slug are unchanged and never touch the latest-updates tables (and the reverse)', async () => {
  const seen: string[] = []
  const stub = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    seen.push(url.pathname.split('/').pop() as string)
    if (url.pathname.endsWith('/story_switch')) return Response.json([{ reviewed: false }])
    if (url.pathname.endsWith('/entities') && url.searchParams.get('slug')) return Response.json([])
    return Response.json([])
  }) as typeof fetch
  const app = new Hono()
  // Same mounting order as bootstrap/create-app.ts.
  app.route('/stories', createStoryRoutes({
    supabaseUrl: 'https://project.supabase.co', serviceRoleKey: SERVICE_KEY, fetch: stub, legacyDiscovery: false,
  }))
  app.route('/latest-updates', routes(stub))

  const stories = await app.request('/stories')
  assert.equal(stories.status, 200)
  assert.deepEqual(await stories.json(), { stories: [], nextCursor: null })
  const missing = await app.request('/stories/bitcoin')
  assert.equal(missing.status, 404)
  assert.deepEqual(await missing.json(), { error: 'Story not found' })
  assert.ok(seen.length > 0)
  assert.ok(!seen.some((table) => table.startsWith('latest_update')), `stories read ${seen.join(',')}`)
  assert.ok(seen.includes('story_recent_discovery'))

  seen.length = 0
  const latest = await app.request('/latest-updates')
  assert.equal(latest.status, 200)
  assert.deepEqual(await latest.json(), { updates: [] })
  assert.deepEqual(seen, ['latest_updates'])
})

test('create-app mounts /latest-updates and leaves the /stories mount as it was', () => {
  const source = readFileSync(new URL('../bootstrap/create-app.ts', import.meta.url), 'utf8')
  assert.match(source, /app\.route\('\/latest-updates', createLatestUpdateRoutes\(\{\s*supabaseUrl: config\.supabaseUrl,\s*serviceRoleKey: config\.supabaseServiceRoleKey,\s*\}\)\)/)
  assert.match(source, /app\.route\('\/stories', createStoryRoutes\(\{\s*supabaseUrl: config\.supabaseUrl,\s*serviceRoleKey: config\.supabaseServiceRoleKey,\s*coingecko,\s*prices: hyperliquidPrices,\s*\}\)\)/)
  // #691: /market/hyperliquid serves the same shared price instance /stories receives.
  assert.match(source, /app\.route\('\/market\/hyperliquid', createHyperliquidRoutes\(\{ prices: hyperliquidPrices \}\)\)/)
})

// #670: card image from the newest linked entity item.
const IMG_NEW = 'https://pbs.twimg.com/media/new.jpg'
const IMG_OLD = 'https://assets.coingecko.com/coins/images/1/large/bitcoin.png'

test('imageUrl: the newest linked item with an https image wins, in the same single public_story_items read', async () => {
  const db = emptyDb()
  seedBasics(db)
  const itemOld = uuid()
  const itemNew = uuid()
  addItem(db, itemOld, 'Older', '2026-11-10T10:00:00+00:00', SIGNAL_1, IMG_OLD)
  addItem(db, itemNew, 'Newer', '2026-11-10T14:00:00+00:00', SIGNAL_2, IMG_NEW)
  const id = addUpdate(db, ENTITY_A, 'live', '2026-11-14T01:00:00+00:00', [itemOld, itemNew])
  const { fetchImpl, seen } = fakeRest(db)

  const { status, body } = await get(routes(fetchImpl))

  assert.equal(status, 200)
  assert.equal(body.updates[0]!.id, id)
  assert.equal(body.updates[0]!.imageUrl, IMG_NEW)
  const itemReads = seen.filter((read) => read.table === 'public_story_items')
  assert.equal(itemReads.length, 1)
  assert.equal(itemReads[0]!.params.get('select'), 'id,title,occurred_at,signal_id,image_url')
  // Same reads as before #670: one per table, no extra query for images.
  assert.deepEqual(seen.map((read) => read.table).sort(), [
    'entities', 'item_signals', 'latest_update_items', 'latest_updates', 'public_story_items', 'signals',
  ])
})

test('imageUrl: newest item has no image or an invalid one, an older valid image is used', async () => {
  for (const badNewest of [null, '', 'http://example.com/a.png', `https://example.com/${'x'.repeat(2048)}`]) {
    const db = emptyDb()
    seedBasics(db)
    const itemOld = uuid()
    const itemNew = uuid()
    addItem(db, itemOld, 'Older', '2026-11-10T10:00:00+00:00', SIGNAL_1, IMG_OLD)
    addItem(db, itemNew, 'Newer', '2026-11-10T14:00:00+00:00', SIGNAL_2, badNewest)
    addUpdate(db, ENTITY_A, 'live', '2026-11-14T01:00:00+00:00', [itemNew, itemOld])
    const { body } = await get(routes(fakeRest(db).fetchImpl))
    assert.equal(body.updates[0]!.imageUrl, IMG_OLD, `newest image ${String(badNewest).slice(0, 30)}`)
  }
  // #678: the newest image is valid but its source link is a blocked Lookonchain domain; the older
  // non-blocked image is used, and sources stay as they were.
  for (const link of ['https://lookonchain.com/t/en/1', 'https://www.lookonchain.com/t/en/1']) {
    const db = emptyDb()
    seedBasics(db)
    const itemOld = uuid()
    const itemNew = uuid()
    addItem(db, itemOld, 'Older', '2026-11-10T10:00:00+00:00', SIGNAL_1, IMG_OLD)
    addItem(db, itemNew, 'Newer', '2026-11-10T14:00:00+00:00', SIGNAL_2, IMG_NEW)
    db.signals.find((row) => row.signal_id === SIGNAL_2)!.link = link
    addUpdate(db, ENTITY_A, 'live', '2026-11-14T01:00:00+00:00', [itemNew, itemOld])
    const { body } = await get(routes(fakeRest(db).fetchImpl))
    assert.equal(body.updates[0]!.imageUrl, IMG_OLD, `blocked source ${link}`)
    assert.deepEqual(body.updates[0]!.sources.map((source) => source.itemId), [itemNew, itemOld])
  }
})

test('imageUrl: no linked image, or only invalid ones, gives null and leaves every other field unchanged', async () => {
  const build = (images: Array<string | null>, link?: string) => {
    counter = 1000
    const db = emptyDb()
    seedBasics(db)
    if (link) db.signals.find((row) => row.signal_id === SIGNAL_1)!.link = link
    const ids = images.map(() => uuid())
    images.forEach((image, i) => addItem(db, ids[i]!, `Item ${i}`, `2026-11-10T1${i}:00:00+00:00`, SIGNAL_1, image))
    addUpdate(db, ENTITY_A, 'live', '2026-11-14T01:00:00+00:00', ids)
    return db
  }
  const withNone = (await get(routes(fakeRest(build([null, null])).fetchImpl))).body.updates[0]!
  const withBad = (await get(routes(fakeRest(build(['http://example.com/a.png', `https://e.com/${'y'.repeat(2050)}`])).fetchImpl))).body.updates[0]!
  const withGood = (await get(routes(fakeRest(build([null, IMG_NEW])).fetchImpl))).body.updates[0]!
  // #678: only blocked images exist; the card gets no image, and only the image changes — sources
  // keep pointing at the same items, even ones whose link is a blocked domain.
  const withBlocked = (await get(routes(fakeRest(build([IMG_OLD, IMG_NEW], 'https://lookonchain.com/t/en/1')).fetchImpl))).body.updates[0]!
  const withUnblocked = (await get(routes(fakeRest(build([IMG_OLD, IMG_NEW])).fetchImpl))).body.updates[0]!
  assert.equal(withNone.imageUrl, null)
  assert.equal(withBad.imageUrl, null)
  assert.equal(withGood.imageUrl, IMG_NEW)
  assert.equal(withBlocked.imageUrl, null)
  assert.equal(withUnblocked.imageUrl, IMG_NEW)
  const { imageUrl: _a, ...restNone } = withNone
  const { imageUrl: _b, ...restGood } = withGood
  const { imageUrl: _c, sources: blockedSources, ...restBlocked } = withBlocked
  const { imageUrl: _d, sources: unblockedSources, ...restUnblocked } = withUnblocked
  assert.deepEqual(restNone, restGood)
  assert.deepEqual(restBlocked, restUnblocked)
  assert.deepEqual(blockedSources.map((source) => source.itemId), unblockedSources.map((source) => source.itemId))
  assert.deepEqual(blockedSources.map((source) => source.link), ['https://lookonchain.com/t/en/1', 'https://lookonchain.com/t/en/1'])
})

test('imageUrl: an update with no linked items gives null', async () => {
  const db = emptyDb()
  seedBasics(db)
  addUpdate(db, ENTITY_A, 'live', '2026-11-14T01:00:00+00:00', [])
  const { body } = await get(routes(fakeRest(db).fetchImpl))
  assert.equal(body.updates[0]!.imageUrl, null)
  assert.deepEqual(body.updates[0]!.sources, [])
})

test('pickImageUrl: newest by occurred_at, ties go to the higher id; safeImageUrl: https only, at most 2048 chars', () => {
  const a = '01a1d000-0000-7000-8000-00000000000a'
  const b = '01a1d000-0000-7000-8000-00000000000b'
  const t = '2026-11-10T10:00:00+00:00'
  assert.equal(pickImageUrl([]), null)
  assert.equal(pickImageUrl([
    { itemId: a, occurredAt: t, imageUrl: IMG_OLD, sourceLink: null },
    { itemId: b, occurredAt: t, imageUrl: IMG_NEW, sourceLink: null },
  ]), IMG_NEW)
  assert.equal(pickImageUrl([
    { itemId: b, occurredAt: t, imageUrl: IMG_NEW, sourceLink: null },
    { itemId: a, occurredAt: '2026-11-10T11:00:00+00:00', imageUrl: IMG_OLD, sourceLink: null },
  ]), IMG_OLD)
  // #678: the source link is what is matched, never the image URL (Lookonchain logos are hosted on
  // CoinGecko alongside real images), so the CoinGecko image from a non-Lookonchain item is kept.
  assert.equal(pickImageUrl([
    { itemId: a, occurredAt: t, imageUrl: IMG_NEW, sourceLink: 'https://lookonchain.com/t/en/1' },
    { itemId: b, occurredAt: t, imageUrl: IMG_OLD, sourceLink: 'https://example.com/old' },
  ]), IMG_OLD)
  assert.equal(pickImageUrl([
    { itemId: a, occurredAt: t, imageUrl: IMG_NEW, sourceLink: 'https://www.lookonchain.com/t/en/1' },
  ]), null)
  for (const kept of [null, 'not a url', 'https://notlookonchain.com/t/en/1', 'https://lookonchain.com.evil.example/t/en/1']) {
    assert.equal(pickImageUrl([{ itemId: a, occurredAt: t, imageUrl: IMG_NEW, sourceLink: kept }]), IMG_NEW, `source ${String(kept)}`)
  }
  const exact = `https://e.com/${'z'.repeat(2048 - 'https://e.com/'.length)}`
  assert.equal(exact.length, 2048)
  assert.equal(safeImageUrl(exact), exact)
  assert.equal(safeImageUrl(`${exact}z`), null)
  for (const bad of [null, undefined, '', '   ', 'http://e.com/a.png', 'ftp://e.com/a.png', 'javascript:alert(1)', 42]) {
    assert.equal(safeImageUrl(bad), null)
  }
  assert.equal(safeImageUrl(`  ${IMG_NEW}  `), IMG_NEW)
})

function timelineRow(fields: Row = {}): Row {
  return {
    id: uuid(), headline: 'SOL below $60', body: 'SOL fell below $60 over the past 48 hours.',
    published_at: '2026-12-08T13:22:15.123456+00:00',
    entity_slug: 'solana', entity_name: 'Solana', entity_type: 'asset',
    price_window_hours: 48, price_window_ends_at: '2026-12-08T13:00:00+00:00', action_kinds: ['swap', 'spot', 'perps'],
    ...fields,
  }
}

async function timeline(app: Hono, query = ''): Promise<TimelinePage> {
  const response = await app.request('/timeline' + query)
  assert.equal(response.status, 200)
  return await response.json() as TimelinePage
}

test('timeline pages the same entity across the cap and preserves the exact cursor under head inserts', async () => {
  const db = emptyDb()
  const dbRows = db.latest_update_timeline
  for (let i = 0; i < 31; i++) dbRows.push(timelineRow())
  dbRows.unshift(timelineRow({ published_at: '2026-12-08T13:22:15.123455+00:00' }))
  const expected = dbRows.map(row => row.id).reverse()
  const { seen, fetchImpl } = fakeRest(db)
  const app = routes(fetchImpl)
  const first = await timeline(app, '?limit=99')
  assert.equal(first.updates.length, 30)
  assert.ok(first.nextCursor)
  dbRows.push(timelineRow({ published_at: '2026-12-08T13:22:15.123457+00:00' }))
  const last = await timeline(app, '?cursor=' + first.nextCursor)
  assert.deepEqual([...first.updates, ...last.updates].map(u => u.id), expected)
  assert.equal(last.nextCursor, null)
  const pages = seen.filter(r => r.table === 'latest_update_timeline')
  assert.equal(pages.length, 2)
  assert.equal(pages[0]!.params.get('limit'), '31')
  assert.equal(pages[1]!.params.get('limit'), '13')
  assert.match(pages[1]!.params.get('or')!, /\.123456\+00:00/)
  assert.ok(seen.every(r => r.method === 'GET' && r.headers.get('accept-profile') === 'atlas' && !r.params.has('offset')))
  assert.ok(seen.every(r => ['latest_update_timeline', 'latest_update_items'].includes(r.table)))
})

test('timeline validates opaque cursors before querying and handles empty and failed reads', async () => {
  const db = emptyDb()
  const { seen, fetchImpl } = fakeRest(db)
  const app = routes(fetchImpl)
  const encode = (value: string) => Buffer.from(value).toString('base64url')
  for (const raw of ['', 'garbage', 'x'.repeat(200), 'abc&cursor=def',
    encode('2026-02-30T01:01:01Z|' + uuid()), encode('2026-11-01T00:00:00Z|bad'),
    encode('2026-11-01T00:00:00Z|' + uuid() + ',id.gt.1')]) {
    const res = await app.request('/timeline?cursor=' + raw)
    assert.equal(res.status, 400)
    assert.deepEqual(await res.json(), { error: 'Invalid cursor' })
  }
  assert.equal(seen.length, 0)
  assert.deepEqual(await timeline(app), { updates: [], nextCursor: null })
  db.latest_update_timeline.push(timelineRow())
  for (const failTable of ['latest_update_timeline', 'latest_update_items']) {
    const response = await routes(fakeRest(db, { failTable }).fetchImpl).request('/timeline')
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { error: 'Unable to load latest updates' })
  }
})

test('timeline returns a safe image and verified SOL intent without leaking evidence or provider data', async () => {
  const db = emptyDb()
  const row = timelineRow({ headline: 'Liquidity drops in the SOL/USDC pool on Orca', published_at: '2026-12-09T20:16:00Z' })
  db.latest_update_timeline.push(row)
  for (const [signal, host, day] of [[SIGNAL_1, 'example.org', '01'], [SIGNAL_2, 'lookonchain.com', '02']] as const) {
    const item = uuid()
    addItem(db, item, 'Private source', '2026-12-' + day + 'T10:00:00Z', signal, 'https://cdn.example/' + day)
    db.signals.push({ signal_id: signal, link: 'https://' + host + '/private' })
    db.latest_update_items.push({ latest_update_id: row.id, entity_item_id: item })
  }
  const result = await timeline(routes(fakeRest(db).fetchImpl))
  assert.deepEqual(result.updates, [{
    assets: [{ assetKey:'solana', name:'Solana', symbol:'SOL', mint:'So11111111111111111111111111111111111111112',
      instrumentId:'solana:pool:Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE', actions:['swap','spot','perps'],
      chart:{currency:'USD',interval:'1h',from:'2026-12-06T13:00:00.000Z',to:'2026-12-08T13:00:00.000Z'} }],
    id: row.id, entitySlug: 'solana', entityName: 'Solana', entityType: 'asset', headline: row.headline,
    body: row.body, publishedAt: row.published_at, imageUrl: 'https://cdn.example/01',
    asset: { network: 'solana', mint: 'So11111111111111111111111111111111111111112', symbol: 'SOL' },
    actions: ['swap', 'spot', 'perps'],
    chart: { venue: 'Orca', pair: 'SOL/USDC', poolAddress: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE',
      currency: 'USD', interval: '1h', from: '2026-12-06T13:00:00.000Z', to: '2026-12-08T13:00:00.000Z' },
  }])
})

test('old Orca defaults become SOL spot unless the update identifies the reviewed pool', async () => {
  const db = emptyDb()
  const orca = 'solana:pool:Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE'
  for (const [headline, expected] of [
    ['SOL ETF inflows rise', 'coin:solana'],
    ['SOL falls 10% over 48 hours', 'coin:solana'],
    ['Orca reports a new integration with Solana', 'coin:solana'],
    ['Liquidity leaves Orca’s SOL/USDC pool', orca],
    ['SOL/USDC pool on Raydium sees inflows', null],
  ] as const) {
    const row = timelineRow({ headline, approved_assets: [{
      asset_key: 'solana', instrument_id: orca, context_kind: 'market', price_window_hours: 24,
      price_window_ends_at: '2026-12-08T13:00:00Z', action_kinds: ['swap'],
    }] })
    db.latest_update_timeline.push(row)
    const post = (await timeline(routes(fakeRest(db).fetchImpl), '?ids=' + row.id)).updates[0]!
    assert.equal(post.assets?.[0]?.instrumentId, expected)
    assert.equal(!!post.assets?.[0]?.chart, !!expected)
    assert.equal(!!post.chart, expected === orca)
    assert.deepEqual(post.actions, ['swap'])
  }
})

test('timeline keeps the body when optional metadata is invalid and routes only independently verified actions', async () => {
  const db = emptyDb()
  for (const price_window_hours of [null, 0, -1, 169, 1.2, '48']) {
    db.latest_update_timeline.push(timelineRow({ price_window_hours, action_kinds: ['swap', 'swap', 'made-up'] }))
  }
  db.latest_update_timeline.push(timelineRow({ entity_slug: 'other-sol', entity_name: 'SOL' }),
    timelineRow({ entity_type: 'protocol' }), timelineRow({ action_kinds: null }),
    timelineRow({ body: 'Solana security news', price_window_hours: null, action_kinds: [] }))
  const { updates } = await timeline(routes(fakeRest(db).fetchImpl))
  assert.equal(updates.length, 10)
  const [security, chartOnly, ...rest] = updates
  assert.equal(security!.chart, null)
  assert.deepEqual(security!.actions, [])
  assert.equal(chartOnly!.chart, null)
  assert.equal(chartOnly!.assets?.[0]?.instrumentId, 'coin:solana')
  assert.ok(chartOnly!.assets?.[0]?.chart)
  assert.deepEqual(chartOnly!.actions, [])
  for (const u of rest) {
    assert.equal(u.chart, null)
    assert.deepEqual(u.actions, u.asset ? ['swap'] : [])
  }
  assert.equal(rest.filter(u => u.asset).length, 6)
})

test('legacy list filters new rows before its scan cap so the previous compatible post stays visible', async () => {
  const db = emptyDb()
  seedBasics(db)
  const id = addUpdate(db, ENTITY_C, 'live', '2026-12-01T00:00:00Z')
  for (let i = 0; i < 501; i++) addUpdate(db, ENTITY_C, 'live', '2026-12-02T00:00:00Z', [], {
    body: 'Body only', what_happened: null, how_we_got_here: null, what_to_watch: null,
  })
  const { body } = await get(routes(fakeRest(db).fetchImpl))
  assert.deepEqual(body.updates.map(row => row.id), [id])
})

test('missing, misaligned or post-publication evidence never falls back to the publish time', async () => {
  const db = emptyDb()
  for (const price_window_ends_at of [null, 'unknown', '2026-12-08T13:15:00Z', '2026-12-08T14:00:00Z']) {
    db.latest_update_timeline.push(timelineRow({ price_window_ends_at }))
  }
  const { updates } = await timeline(routes(fakeRest(db).fetchImpl))
  assert.equal(updates.length, 4)
  assert.ok(updates.every(u => !u.chart && u.actions.length > 0))
})
test('timeline reads approved assets in order, with independent charts and no SOL fallback on reviewed rows',async()=>{
  const db=emptyDb()
  const row=timelineRow({approved_assets:[
    {asset_key:'hyperliquid',instrument_id:'coin:hyperliquid',price_window_hours:24,price_window_ends_at:'2026-12-08T13:00:00Z'},
    {asset_key:'solana',instrument_id:'made-up',action_kinds:['swap']},
  ]})
  db.latest_update_timeline.push(row)
  const app=routes(fakeRest(db).fetchImpl)
  const post=(await timeline(app,'?ids='+row.id)).updates[0]!
  assert.deepEqual(post.assets?.map(a=>[a.assetKey,!!a.chart]),[['hyperliquid',true],['solana',false]])
  assert.equal(post.asset,null)
  row.approved_assets=[]
  assert.deepEqual((await timeline(app)).updates[0]?.assets,[])
  assert.equal((await app.request('/timeline?ids=bad')).status,400)
})
test('timeline freezes market context and separates display metadata from route identity', async () => {
  const db = emptyDb()
  const market = {
    asset_key: 'shiba-inu', instrument_id: 'coin:shiba-inu', display_name: 'Shiba Inu', display_symbol: 'SHIB',
    context_kind: 'market', price_window_hours: 24, price_window_ends_at: '2026-12-08T13:00:00+00:00', action_kinds: [],
  }
  const row = timelineRow({ entity_slug: 'exchange', entity_type: 'organization', approved_assets: [
    market,
    { ...market, asset_key: 'ethereum', instrument_id: 'coin:ethereum', display_name: 'Ethereum', display_symbol: 'ETH',
      context_kind: 'evidence', price_window_hours: 6, price_window_ends_at: '2026-12-08T11:00:00Z' },
  ] })
  db.latest_update_timeline.push(row)
  const app = routes(fakeRest(db).fetchImpl)
  const read = async () => (await timeline(app, '?ids=' + row.id)).updates[0]!
  const post = await read()
  const [shib, eth] = post.assets!
  assert.equal(shib!.displaySymbol, 'SHIB')
  assert.equal(shib!.name, 'Shiba Inu')
  assert.equal(shib!.assetKey, 'shiba-inu')
  assert.deepEqual(shib!.chart, {
    from: '2026-12-07T13:00:00.000Z', to: '2026-12-08T13:00:00.000Z',
    currency: 'USD', interval: '1h', kind: 'market',
  })
  assert.equal(eth!.chart!.kind, 'evidence')
  assert.equal(eth!.chart!.from, '2026-12-08T05:00:00.000Z')
  assert.equal(post.chart, null)
  for (const malformed of [
    { price_window_hours: 23 }, { price_window_ends_at: '2026-12-08T12:00:00Z' },
    { context_kind: 'other' }, { instrument_id: 'coin:bitcoin' },
  ]) {
    row.approved_assets = [{ ...market, ...malformed }]
    const result = await read()
    assert.equal(result.assets![0]!.chart, null)
    assert.equal(result.body, row.body)
  }
})

test('by-assets filters approved references before paging, binding cursors to the asset set',async()=>{
  const rows=Array.from({length:13},()=>timelineRow())
  const app=routes(async input=>{
    const url=new URL(String(input))
    if(url.pathname.endsWith('/latest_update_items'))return Response.json([])
    assert.ok(url.pathname.endsWith('/latest_updates_by_asset'))
    assert.equal(url.searchParams.get('asset_refs'),'ov.{bitcoin,solana}')
    return Response.json(url.searchParams.has('or')?rows.slice(12):rows)
  })
  const path='/by-assets?asset=solana&asset=bitcoin'
  const first=await (await app.request(path)).json() as {items:unknown[],nextCursor:string}
  assert.equal(first.items.length,12)
  assert.equal((await app.request(path+'&cursor='+first.nextCursor)).status,200)
  assert.equal((await app.request('/by-assets?asset=solana&cursor='+first.nextCursor)).status,400)
  assert.equal((await app.request(path+'&wallet=private')).status,400)
})

// #1498. Public-view fixture, UTC with six digits for exact lexical ordering.
// Visibility and the database clock belong to the migrated view, outside fakeRest.
const updateId = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const at = (time: string) => '2026-12-17T' + time + 'Z'
const F = at('10:00:00')
const U = at('11:00:00')
const A = at('10:00:00.123455')
const B = at('10:00:00.123456')
const C = at('10:00:00.123457')
const windowQuery = 'from=' + F + '&to=' + U
const bitcoin = 'entitySlug=bitcoin'
const scoped = bitcoin + '&' + windowQuery
const fractional = bitcoin + '&from=' + A + '&to=' + C

function filterFixture(mode: 'base' | 'bulk' | 'noise' = 'base') {
  const db = emptyDb()
  const rows = db.latest_update_timeline
  function add(n: number, published_at: string, entity_slug = 'bitcoin') {
    rows.push(timelineRow({
      id: updateId(n), published_at, entity_slug, entity_name: entity_slug,
      entity_type: n === 8 ? 'organization' : 'asset',
      headline: n === 9 ? 'Bitcoin and NVIDIA' : n === 11 ? 'SOL/USDC on Orca' : 'Report ' + n,
      price_window_ends_at: at('11:00:00'), price_window_hours: 24,
      approved_assets: n === 11 ? null : n === 9 ? [{ asset_key: 'bitcoin' }] : [],
      asset_refs: n === 9 || (mode === 'bulk' && n >= 20) ? ['bitcoin'] : [],
    }))
  }
  add(1, '2026-12-10T09:00:00.000000Z')
  add(2, at('09:59:59.999999'))
  add(3, at('10:00:00.000000'))
  add(4, A)
  add(5, B)
  add(6, B)
  add(7, C)
  add(8, at('10:15:00.000000'), 'nvidia')
  add(9, at('10:30:00.000000'), 'bitcoin-mining')
  add(10, at('11:00:00.000000'))
  add(11, at('11:00:00.000001'), 'solana')
  if (mode === 'bulk') for (let i = 20; i <= 51; i++) add(i, at('10:40:00.000000'))
  if (mode === 'noise') for (let i = 20; i <= 51; i++) {
    add(i, at('10:40:00.000000'), 'nvidia')
    add(i + 32, at('12:00:00.000000'))
  }
  db.latest_updates_by_asset = rows
  addEntity(db, ENTITY_A, 'bitcoin', 'Bitcoin')
  addUpdate(db, ENTITY_A, 'live', A)
  addUpdate(db, ENTITY_A, 'live', B)
  for (const [n, signal, host, path] of [[6, SIGNAL_1, 'example.org', 'eligible'], [7, SIGNAL_2, 'lookonchain.com', 'blocked']] as const) {
    addItem(db, updateId(n), 'Source', n === 6 ? A : B, signal, 'https://cdn.example/' + path)
    db.signals.push({ signal_id: signal, link: 'https://' + host + '/1' })
    db.latest_update_items.push({ latest_update_id: updateId(7), entity_item_id: updateId(n) })
  }
  const failures: { failTable?: string } = {}
  const { seen, fetchImpl } = fakeRest(db, failures)
  const app = routes(fetchImpl)
  async function page(query: string, expected: number[], more = false) {
    const result = await timeline(app, '?' + query)
    assert.deepEqual(result.updates.map(u => u.id), expected.map(updateId), query)
    if (more) assert.ok(result.nextCursor)
    else assert.equal(result.nextCursor, null)
    return result
  }
  async function invalid(query: string) {
    const before = seen.length
    const res = await app.request('/timeline?' + query)
    assert.equal(res.status, 400, query)
    assert.match((await res.json() as { error: string }).error, /^Invalid /)
    assert.equal(seen.length, before, query)
  }
  return { page, invalid, app, seen, failures }
}

test('LU01–04: exact subject and independent half-open bounds at microsecond precision', async () => {
  const { page } = filterFixture()
  await page('', [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1])
  await page(bitcoin, [10, 7, 6, 5, 4, 3, 2, 1])
  await page('entitySlug=nvidia', [8])
  await page('entitySlug=bitcoin-mining', [9])
  for (const slug of ['btc', 'nvda', 'unknown']) await page('entitySlug=' + slug, [])
  await page('from=' + F, [11, 10, 9, 8, 7, 6, 5, 4, 3])
  await page('to=' + U, [9, 8, 7, 6, 5, 4, 3, 2, 1])
  await page(windowQuery, [9, 8, 7, 6, 5, 4, 3])
  await page(scoped, [7, 6, 5, 4, 3])
  await page(bitcoin + '&from=' + B, [10, 7, 6, 5])
  await page(bitcoin + '&to=' + B, [4, 3, 2, 1])
  await page('entitySlug=nvidia&from=' + F + '&to=' + C, [])
  const range = (from: string, to: string, ids: number[]) => page(bitcoin + '&from=' + from + '&to=' + to, ids)
  await range(A, B, [4])
  const ties = await range(B, C, [6, 5])
  assert.deepEqual(ties.updates.map(u => u.publishedAt), [B, B])
  await range(C, at('10:00:00.123458'), [7])
  await range(A, C, [6, 5, 4])
  await range(at('09:59:59.999999'), F, [2])
})

test('LU05, LU15, LU18: scoped seek preserves both predicates, ties, media and attachments', async () => {
  const { page, seen } = filterFixture()
  const first = await page(scoped + '&limit=2', [7, 6], true)
  const second = await page('cursor=' + first.nextCursor + '&limit=3&to=2026-12-17T11:00:00.000000%2B00:00&' + bitcoin + '&from=2026-12-17T10:00:00.0Z', [5, 4, 3])
  const reads = seen.filter(r => r.table === 'latest_update_timeline')
  assert.equal(reads.length, 2)
  for (const [i, { headers, params }] of reads.entries()) {
    assert.equal(headers.get('accept-profile'), 'atlas')
    assert.equal(params.get('entity_slug'), 'eq.bitcoin')
    assert.deepEqual(params.getAll('published_at'), ['gte.' + at('10:00:00.000000'), 'lt.' + at('11:00:00.000000')])
    assert.equal(params.get('order'), 'published_at.desc,id.desc')
    assert.equal(params.get('limit'), String(i + 3))
    assert.equal(params.has('asset_refs'), false)
    assert.equal(params.get('or'), i === 0 ? null : '(published_at.lt.' + B + ',and(published_at.eq.' + B + ',id.lt.' + updateId(6) + '))')
  }
  assert.equal(seen.find(r => r.table === 'latest_update_items')!.params.get('latest_update_id'), 'in.(' + [7, 6].map(updateId).join(',') + ')')
  assert.deepEqual(first.updates.map(u => u.imageUrl), ['https://cdn.example/eligible', null])
  const all = await page('', [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1])
  assert.deepEqual([...first.updates, ...second.updates], all.updates.slice(4, 9))
  const sol = await page('entitySlug=solana', [11])
  assert.deepEqual(sol.updates[0], all.updates[0])
  assert.ok(sol.updates[0]!.chart)
  assert.deepEqual(sol.updates[0]!.actions, ['swap', 'spot', 'perps'])
  const before = seen.length
  await page('entitySlug=none', [])
  assert.deepEqual(seen.slice(before).map(r => r.table), ['latest_update_timeline'])
  let suffix = ''
  for (const id of [7, 6, 5, 4, 3]) {
    const next = await page(scoped + '&limit=1' + suffix, [id], id !== 3)
    suffix = '&cursor=' + next.nextCursor
  }
})

test('LU06–08, LU16: scope includes missing filters and binds fractional windows without breaking legacy pages', async () => {
  const { page, invalid, seen } = filterFixture()
  const first = await page(fractional + '&limit=1', [6], true)
  const cursor = '&cursor=' + first.nextCursor
  const second = await page(fractional.replaceAll('Z', '%2B00:00') + '&limit=1' + cursor, [5], true)
  await page(fractional + '&cursor=' + second.nextCursor, [4])
  for (const read of seen.filter(r => r.table === 'latest_update_timeline')) {
    assert.deepEqual(read.params.getAll('published_at'), ['gte.' + A, 'lt.' + C])
  }
  for (const changed of [fractional.replace(A, B), fractional.replace('123457', '123458'), fractional.replace('bitcoin', 'nvidia'),
    fractional.slice(bitcoin.length + 1), bitcoin + '&from=' + A, bitcoin + '&to=' + C, '']) await invalid(changed + cursor)
  for (const [query, head, next, added] of [
    [bitcoin, 10, 7, 'from=0001-01-01T00:00:00Z'], ['from=' + F, 11, 10, bitcoin],
    ['to=' + U, 9, 8, 'from=' + F], [windowQuery, 9, 8, bitcoin],
  ] as const) {
    const start = await page(query + '&limit=1', [head], true)
    const after = '&cursor=' + start.nextCursor
    await page(query + '&limit=1' + after, [next], true)
    const params = seen.filter(r => r.table === 'latest_update_timeline').at(-1)!.params
    assert.equal(params.has('entity_slug'), query === bitcoin)
    assert.equal(params.getAll('published_at').length, Number(query.includes('from=')) + Number(query.includes('to=')))
    await invalid(query + '&' + added + after)
  }
  const old = Buffer.from(at('11:00:00.000000') + '|' + updateId(10)).toString('base64url')
  await page('limit=3&cursor=' + old, [9, 8, 7], true)
  await invalid(scoped + '&cursor=' + old)
  for (const token of ['', 'bad!', first.nextCursor!.split('.')[0] + '.', first.nextCursor!.slice(0, -1), first.nextCursor + cursor]) {
    await invalid(fractional + '&cursor=' + token)
  }
  const noisy = filterFixture('noise')
  const p1 = await noisy.page(scoped + '&limit=2', [7, 6], true)
  const p2 = await noisy.page(scoped + '&limit=2&cursor=' + p1.nextCursor, [5, 4], true)
  await noisy.page(scoped + '&limit=2&cursor=' + p2.nextCursor, [3])
})

test('LU09–12: reject invalid syntax, duplicate filters, invalid ranges and IDs before any reads', async () => {
  const { page, invalid } = filterFixture()
  for (const slug of ['a', '7', 'a--b', 'token-42', 'a'.repeat(128)]) await page('entitySlug=' + slug, [])
  for (const slug of ['', 'a'.repeat(129), 'BTC', '-a', 'a-', 'a_b', 'a.b', 'a%20b', 'a%2Fb', 'é']) await invalid('entitySlug=' + slug)
  for (const key of ['from', 'to']) {
    for (const zone of ['Z', '%2B00:00']) {
      for (const fraction of ['', '.1', '.10', '.100', '.1000', '.10000', '.100000']) {
        const value = key + '=2026-12-17T10:00:00' + fraction + zone
        const ids = key === 'from' ? [11, 10, 9, 8, 7, 6, 5, 4, ...(fraction ? [] : [3])] : [...(fraction ? [3] : []), 2, 1]
        await page(value, ids)
      }
    }
    for (const date of ['0000-01-01','2026-02-29','2026-04-31','2026-00-10','2026-13-10','2026-12-00']) {
      await invalid(key + '=' + date + 'T00:00:00Z')
    }
    for (const time of ['', 'T24:00:00Z','T10:60:00Z','T10:00:60Z','T10:00Z','T10:00:00','T10:00:00.Z',
      'T10:00:00.1234567Z','T10:00:00%2B01:00','T10:00:00-05:00','T10:00:00-00:00','T10:00:00+00:00']) {
      await invalid(key + '=2026-12-17' + time)
    }
  }
  for (const date of ['2024-02-29T23:59:59.999999Z','0001-01-01T00:00:00Z','0099-12-31T00:00:00Z']) {
    await page('from=' + date, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1])
  }
  const short = await page('from=2026-12-17T10:00:00.1Z&limit=1', [11], true)
  await page('from=2026-12-17T10:00:00.100000Z&limit=1&cursor=' + short.nextCursor, [10], true)
  await invalid('from=' + F + '&to=2026-12-17T10:00:00.000%2B00:00')
  await invalid('from=' + B + '&to=' + A)
  for (const [key, value, other] of [['entitySlug', 'bitcoin', 'nvidia'], ['from', A, B], ['to', B, C]] as const) {
    for (const suffix of ['', '=', '=%20', '=' + value + '&' + key + '=' + value, '=' + value + '&' + key + '=' + other, '=' + value + '&' + key + '=']) {
      await invalid(key + suffix)
    }
  }
  for (let mask = 1; mask < 8; mask++) {
    await invalid('ids=' + updateId(7) + '&' + scoped.split('&').filter((_, i) => mask & (1 << i)).join('&'))
  }
  await invalid('ids=&' + scoped)
})

test('LU13–14: legacy limits, ties and standalone ID lookup', async () => {
  const { page } = filterFixture('bulk')
  const bulk = Array.from({ length: 32 }, (_, i) => 51 - i)
  for (const [limit, count] of [['', 12], ['0', 1], ['1', 1], ['30', 30], ['31', 30], ['99', 30], ['-1', 12], ['1.5', 12], ['text', 12], ['9007199254740992', 12]] as const) {
    const param = limit ? 'limit=' + limit : ''
    const result = await page(scoped + '&' + param, bulk.slice(0, count), true)
    if (limit === '30') await page(scoped + '&limit=30&cursor=' + result.nextCursor, [21, 20, 7, 6, 5, 4, 3])
    await page(param, [11, 10, ...bulk].slice(0, count), true)
  }
  const base = filterFixture()
  await base.page('ids=' + [3, 7].map(updateId).join(',') + '&limit=1', [7, 3])
  await base.page('ids=' + updateId(99), [])
  await base.invalid('ids=bad')
  await base.invalid('ids=' + bulk.slice(0, 31).map(updateId).join(','))
  const start = await base.page('limit=2', [11, 10], true)
  await base.invalid('ids=' + updateId(7) + '&cursor=' + start.nextCursor)
})

test('LU19–20: read failures, recovery, legacy reduction and by-assets remain independent', async () => {
  const { app, failures, page, invalid } = filterFixture()
  const first = await page(scoped + '&limit=2', [7, 6], true)
  for (const failTable of ['latest_update_timeline', 'latest_update_items', 'public_story_items']) {
    failures.failTable = failTable
    const res = await app.request('/timeline?' + scoped + '&limit=2')
    assert.equal(res.status, 500)
    assert.deepEqual(await res.json(), { error: 'Unable to load latest updates' })
    await invalid('entitySlug=BTC')
    delete failures.failTable
    assert.deepEqual(await page(scoped + '&limit=2', [7, 6], true), first)
  }
  const legacy = await get(app)
  assert.equal(legacy.status, 200)
  assert.deepEqual(legacy.body.updates.map(u => u.publishedAt), [B])
  const path = '/by-assets?asset=bitcoin'
  async function assetPage(server: Hono, suffix = '') {
    const res = await server.request(path + suffix)
    assert.equal(res.status, 200)
    return await res.json() as { items: TimelinePage['updates'], nextCursor: string | null }
  }
  assert.deepEqual(await assetPage(app), { items: (await page('entitySlug=bitcoin-mining', [9])).updates, nextCursor: null })
  const bulk = filterFixture('bulk')
  const tagged = await assetPage(bulk.app)
  assert.ok(tagged.nextCursor)
  const next = await assetPage(bulk.app, '&cursor=' + tagged.nextCursor)
  assert.equal(next.items[0]!.id, updateId(39))
  assert.equal((await bulk.app.request('/by-assets?asset=solana&cursor=' + tagged.nextCursor)).status, 400)
  failures.failTable = 'latest_updates_by_asset'
  for (const [query, status, code] of [['/by-assets?asset=BTC', 400, 'INVALID_QUERY'], [path, 503, 'UNAVAILABLE']] as const) {
    const res = await app.request(query)
    assert.equal(res.status, status)
    assert.equal((await res.json() as { code: string }).code, code)
  }
})
