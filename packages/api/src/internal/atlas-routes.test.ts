import assert from 'node:assert/strict'
import test from 'node:test'
import { buildCallerRegistry } from './callers.js'
import { createAtlasReadRoutes, createInternalAtlasRoutes, type ResourceSpec } from './atlas-routes.js'

const TOKEN = 't'.repeat(48)
const NOW = new Date('2026-12-01T03:00:00.000Z')
const auth = { headers: { Authorization: `Bearer ${TOKEN}` } }

type Row = Record<string, unknown>
interface Call { table: string; params: URLSearchParams; headers: Record<string, string> }

/** Stub PostgREST: `respond` gets the table and params, returns rows (or a Response). */
function setup(respond: (table: string, params: URLSearchParams) => Row[] | Response = () => []) {
  const calls: Call[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const table = url.pathname.replace('/rest/v1/', '')
    calls.push({ table, params: url.searchParams, headers: (init?.headers ?? {}) as Record<string, string> })
    const out = respond(table, url.searchParams)
    return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200 })
  }) as typeof fetch
  const app = createInternalAtlasRoutes({
    supabaseUrl: 'https://project.supabase.co',
    serviceRoleKey: 'service-role-key',
    callers: buildCallerRegistry({ legacyToken: TOKEN, warn: () => {} }),
    fetchImpl,
    now: () => NOW,
    log: () => {},
  })
  return { app, calls }
}

function signalRows(count: number, startMs = NOW.getTime()): Row[] {
  return Array.from({ length: count }, (_, i) => ({
    signal_id: `sig-${String(1000 - i)}`,
    created_at: new Date(startMs - i * 60_000).toISOString(),
    text: `signal ${i}`,
  }))
}

const RESOURCES = ['signals', 'analyst', 'entities', 'entity-items', 'latest-updates', 'aliases', 'actions']

test('no or wrong key on every route gives 401 Unauthorized and never reads upstream', async () => {
  const { app, calls } = setup()
  for (const path of ['/', ...RESOURCES.map((r) => `/${r}`)]) {
    for (const init of [{}, { headers: { Authorization: 'Bearer wrong' } }]) {
      const res = await app.request(path, init)
      assert.equal(res.status, 401, path)
      assert.equal(await res.text(), '{"error":"Unauthorized"}')
    }
  }
  assert.equal(calls.length, 0)
})

test('signals since=24h: newest first, at most 50, a nextCursor, service-role atlas headers', async () => {
  const { app, calls } = setup(() => signalRows(51))
  const res = await app.request('/signals?since=24h', auth)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'private, no-store, max-age=0')
  const body = await res.json() as { signals: Row[]; nextCursor: string | null }
  assert.equal(body.signals.length, 50)
  assert.equal(typeof body.nextCursor, 'string')
  const call = calls[0]
  assert.equal(call.table, 'signals')
  assert.equal(call.params.get('order'), 'created_at.desc,signal_id.desc')
  assert.equal(call.params.get('limit'), '51')
  assert.equal(call.params.get('created_at'), `gte.${new Date(NOW.getTime() - 86_400_000).toISOString()}`)
  assert.equal(call.headers['Accept-Profile'], 'atlas')
  assert.equal(call.headers.apikey, 'service-role-key')
  assert.ok(!call.params.get('select')!.includes('*'))
})

test('the cursor fetches the next page with a keyset filter, so pages do not overlap', async () => {
  const all = signalRows(8)
  const { app, calls } = setup((_t, params) => {
    const or = params.get('or')
    const start = or ? all.findIndex((r) => or.includes(String(r.signal_id))) + 1 : 0
    return all.slice(start, start + Number(params.get('limit')))
  })
  const first = await (await app.request('/signals?limit=5', auth)).json() as { signals: Row[]; nextCursor: string }
  const second = await (await app.request(`/signals?limit=5&cursor=${first.nextCursor}`, auth)).json() as { signals: Row[]; nextCursor: string | null }
  const last = first.signals[4]
  assert.equal(calls[1].params.get('or'), `(created_at.lt.${last.created_at},and(created_at.eq.${last.created_at},signal_id.lt.${last.signal_id}))`)
  const ids = new Set(first.signals.map((r) => r.signal_id))
  assert.equal(second.signals.length, 3)
  assert.ok(second.signals.every((r) => !ids.has(r.signal_id)))
  assert.equal(second.nextCursor, null)
})

test('limit=10000 is capped at 200', async () => {
  const { app, calls } = setup()
  assert.equal((await app.request('/entities?limit=10000', auth)).status, 200)
  assert.equal(calls[0].params.get('limit'), '201')
})

test('analyst decision=ignore sends only that filter upstream', async () => {
  const { app, calls } = setup(() => [{ id: 'd1', created_at: NOW.toISOString(), decision: 'ignore', reason: 'filler' }])
  const res = await app.request('/analyst?decision=ignore', auth)
  const body = await res.json() as { decisions: Row[] }
  assert.equal(body.decisions[0].reason, 'filler')
  const filters = [...calls[0].params.keys()].filter((k) => !['select', 'order', 'limit'].includes(k))
  assert.deepEqual(filters, ['decision'])
  assert.equal(calls[0].params.get('decision'), 'eq.ignore')
})

const analystSearch = '/analyst?decision=keep&q=No%20entity%20matched&since=7d'
const weekStart = 'gte.2026-11-24T03:00:00.000Z'
const d2 = {
  id: 'd2', signal_id: 's2', decision: 'keep',
  reason: 'No entity matched: "Ledger" (organization/product)',
  created_at: NOW.toISOString(),
}

test('analyst searches reason alongside decision within the allowed week', async () => {
  const { app, calls } = setup(() => [d2])
  const res = await app.request(analystSearch, auth)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'private, no-store, max-age=0')
  assert.deepEqual(await res.json(), { decisions: [d2], nextCursor: null })
  assert.equal(calls.length, 1)
  const { table, params } = calls[0]
  assert.equal(table, 'decisions')
  assert.equal(params.get('decision'), 'eq.keep')
  assert.equal(params.get('reason'), 'ilike.*No entity matched*')
  assert.equal(params.get('or'), null)
  assert.deepEqual(params.getAll('created_at'), [weekStart])
  const over = await app.request(analystSearch.replace('7d', '169h'), auth)
  assert.equal(over.status, 400)
  assert.deepEqual(await over.json(), { error: 'q search needs a since window of 7d or less' })
  assert.equal(calls.length, 1)
})

test('analyst trims authenticated search and defaults to a week with no other filters', async () => {
  const { app, calls } = setup()
  const path = '/analyst?q=%20Ledger%20'
  const denied = await app.request(path)
  assert.equal(denied.status, 401)
  assert.deepEqual(await denied.json(), { error: 'Unauthorized' })
  assert.equal(calls.length, 0)
  assert.equal((await app.request(path, auth)).status, 200)
  assert.equal(calls.length, 1)
  const filters = [...calls[0].params].filter(([key]) => !['select', 'order', 'limit'].includes(key))
  assert.deepEqual(filters, [['reason', 'ilike.*Ledger*'], ['created_at', weekStart]])
})

test('analyst rejects invalid searches before reading', async () => {
  const invalid = 'Invalid q (2-100 characters, no , ( ) { } * " \\ %)'
  for (const [query, error] of [
    ['q=x', invalid], ['q=' + 'a'.repeat(101), invalid], ['q=a%25b', invalid],
    ['q=ab&q=cd', 'Parameter q given more than once'],
    ['q=ab&since=8d', 'q search needs a since window of 7d or less'],
    ['q=ab&since=1d&until=2d', 'since must be before until'],
  ]) {
    const { app, calls } = setup()
    const res = await app.request('/analyst?' + query, auth)
    assert.equal(res.status, 400, query)
    assert.deepEqual(await res.json(), { error }, query)
    assert.equal(calls.length, 0, query)
  }
})

test('analyst accepts inclusive search bounds and leaves blank or omitted searches unrestricted', async () => {
  const monthStart = 'gte.2026-11-01T03:00:00.000Z'
  for (const [query, reason, bounds] of [
    ['q=xy', 'ilike.*xy*', [weekStart]],
    ['q=' + 'a'.repeat(100), 'ilike.*' + 'a'.repeat(100) + '*', [weekStart]],
    ['q=ab&since=8d&until=1d', 'ilike.*ab*', ['gte.2026-11-23T03:00:00.000Z', 'lte.2026-11-30T03:00:00.000Z']],
    ['q=%20&since=30d', null, [monthStart]], ['since=30d', null, [monthStart]],
    ['q=%20', null, []], ['', null, []],
  ] as const) {
    const { app, calls } = setup()
    const res = await app.request('/analyst?' + query, auth)
    assert.equal(res.status, 200, query)
    assert.deepEqual(await res.json(), { decisions: [], nextCursor: null })
    assert.equal(calls.length, 1, query)
    assert.equal(calls[0].params.get('reason'), reason, query)
    assert.deepEqual(calls[0].params.getAll('created_at'), bounds, query)
  }
})

test('analyst cursor preserves filters and separates identical reasons at the same timestamp', async () => {
  const d1 = { ...d2, id: 'd1', signal_id: 's1' }
  const { app, calls } = setup((_table, params) => params.has('or') ? [d1] : [d2, d1])
  const path = analystSearch + '&limit=1'
  const res = await app.request(path, auth)
  assert.equal(res.status, 200)
  const first = await res.json() as { decisions: Row[]; nextCursor: string }
  assert.deepEqual(first.decisions, [d2])
  assert.ok(typeof first.nextCursor === 'string' && first.nextCursor.length > 0)
  for (let attempt = 1; attempt <= 2; attempt++) {
    const next = await app.request(path + '&cursor=' + first.nextCursor, auth)
    assert.equal(next.status, 200)
    assert.deepEqual(await next.json(), { decisions: [d1], nextCursor: null })
    const { params } = calls[attempt]
    assert.equal(params.get('order'), 'created_at.desc,id.desc')
    assert.equal(params.get('decision'), 'eq.keep')
    assert.equal(params.get('reason'), 'ilike.*No entity matched*')
    assert.deepEqual(params.getAll('created_at'), [weekStart])
    assert.equal(params.get('or'), '(created_at.lt.' + d2.created_at + ',and(created_at.eq.' + d2.created_at + ',id.lt.d2))')
  }
  assert.equal(calls.length, 3)
})

test('analyst search sanitizes upstream failures and reads once per explicit attempt', async () => {
  let failed = false
  const { app, calls } = setup(() => {
    if (failed) return []
    failed = true
    return new Response('private detail', { status: 500 })
  })
  const res = await app.request(analystSearch, auth)
  assert.equal(res.status, 502)
  assert.deepEqual(await res.json(), { error: 'Upstream read failed' })
  assert.equal(calls.length, 1)
  const retry = await app.request(analystSearch, auth)
  assert.equal(retry.status, 200)
  assert.deepEqual(await retry.json(), { decisions: [], nextCursor: null })
  assert.equal(calls.length, 2)
})

test('entity-items entity=aave resolves the slug and flattens slug and name', async () => {
  const { app, calls } = setup((table) => table === 'entities'
    ? [{ id: 'aave-id' }]
    : [{ id: 'i1', created_at: NOW.toISOString(), note: 'n', entity: { slug: 'aave', name: 'Aave' } }])
  const body = await (await app.request('/entity-items?entity=aave', auth)).json() as { items: Row[] }
  assert.equal(calls[0].params.get('slug'), 'eq.aave')
  assert.equal(calls[1].params.get('main_entity_id'), 'eq.aave-id')
  assert.deepEqual(body.items[0], { id: 'i1', created_at: NOW.toISOString(), note: 'n', entity_slug: 'aave', entity_name: 'Aave' })
})

test('an unknown entity slug gives an empty list with 200', async () => {
  const { app, calls } = setup(() => [])
  const res = await app.request('/entity-items?entity=nobody', auth)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { items: [], nextCursor: null })
  assert.equal(calls.length, 1)
})

test('entities carousel=true filters show_in_carousel', async () => {
  const { app, calls } = setup()
  await app.request('/entities?carousel=true', auth)
  assert.equal(calls[0].params.get('show_in_carousel'), 'eq.true')
  assert.equal(calls[0].params.get('order'), 'updated_at.desc,id.desc')
})

test('fields returns only the asked keys; an unknown field gives 400', async () => {
  const { app, calls } = setup(() => [{ id: 'e1', updated_at: NOW.toISOString(), slug: 'aave', name: 'Aave' }])
  const body = await (await app.request('/entities?fields=slug,name', auth)).json() as { entities: Row[] }
  assert.deepEqual(body.entities, [{ slug: 'aave', name: 'Aave' }])
  assert.equal(calls[0].params.get('select'), 'slug,name,updated_at,id')
  const bad = await app.request('/entities?fields=embedding', auth)
  assert.equal(bad.status, 400)
  assert.match((await bad.json() as { error: string }).error, /fields/)
})

test('an unknown parameter gives 400 listing the allowed ones', async () => {
  const { app, calls } = setup()
  const res = await app.request('/signals?colour=red', auth)
  assert.equal(res.status, 400)
  const { error } = await res.json() as { error: string }
  assert.match(error, /colour/)
  for (const allowed of ['since', 'until', 'limit', 'cursor', 'order', 'fields', 'source', 'q']) assert.match(error, new RegExp(allowed))
  assert.equal(calls.length, 0)
})

test('bad values give 400 naming the parameter', async () => {
  const { app, calls } = setup()
  const cases: Array<[string, RegExp]> = [
    ['/signals?q=a(b', /q/],
    ['/signals?q=x', /q/],
    ['/signals?q=gov&since=30d', /q/],
    ['/analyst?decision=maybe', /decision/],
    ['/entities?type=planet', /type/],
    ['/signals?since=yesterday', /since/],
    ['/signals?cursor=notacursor', /cursor/],
    ['/signals?order=up', /order/],
    ['/signals?limit=abc', /limit/],
    ['/entity-items?entity=Bad%20Slug', /entity/],
    ['/signals?source=a,b', /source/],
  ]
  for (const [path, pattern] of cases) {
    const res = await app.request(path, auth)
    assert.equal(res.status, 400, path)
    assert.match((await res.json() as { error: string }).error, pattern, path)
  }
  assert.equal(calls.length, 0)
})

test('q on signals defaults to a 7-day window and searches text and excerpt', async () => {
  const { app, calls } = setup()
  assert.equal((await app.request('/signals?q=governance', auth)).status, 200)
  assert.equal(calls[0].params.get('created_at'), `gte.${new Date(NOW.getTime() - 7 * 86_400_000).toISOString()}`)
  assert.equal(calls[0].params.get('or'), '(text.ilike.*governance*,excerpt.ilike.*governance*)')
})

test('order=asc reverses the sort and the cursor direction', async () => {
  const rows = signalRows(3)
  const { app, calls } = setup(() => rows)
  const first = await (await app.request('/signals?order=asc&limit=2', auth)).json() as { nextCursor: string }
  assert.equal(calls[0].params.get('order'), 'created_at.asc,signal_id.asc')
  await app.request(`/signals?order=asc&limit=2&cursor=${first.nextCursor}`, auth)
  assert.match(calls[1].params.get('or')!, /^\(created_at\.gt\./)
})

test('an upstream failure gives 502 with no upstream detail', async () => {
  const { app } = setup(() => new Response('relation "atlas.signals" secret detail', { status: 500 }))
  const res = await app.request('/signals', auth)
  assert.equal(res.status, 502)
  assert.equal(await res.text(), '{"error":"Upstream read failed"}')
})

test('GET / lists all seven resources with their columns and filters', async () => {
  const { app } = setup()
  const body = await (await app.request('/', auth)).json() as { resources: Array<{ name: string; columns: string[]; filters: string[] }> }
  assert.deepEqual(body.resources.map((r) => r.name), RESOURCES)
  assert.ok(body.resources.find((r) => r.name === 'analyst')?.filters.includes('q'))
  const items = body.resources.find((r) => r.name === 'entity-items')!
  assert.ok(items.columns.includes('entity_slug'))
  assert.ok(items.filters.includes('entity') && items.filters.includes('since'))
})

test('an unknown resource gives 404 listing the resources', async () => {
  const { app } = setup()
  const res = await app.request('/stories', auth)
  assert.equal(res.status, 404)
  assert.deepEqual(await res.json(), { error: 'Unknown resource', resources: RESOURCES })
})

test('latest-updates and aliases read their tables with the entity embed', async () => {
  const { app, calls } = setup((table) => table === 'entities' ? [{ id: 'e1' }] : [])
  await app.request('/latest-updates?entity=aave&visibility=live', auth)
  assert.equal(calls[1].table, 'latest_updates')
  assert.ok(calls[1].params.get('select')!.split(',').includes('body'))
  assert.equal(calls[1].params.get('entity_id'), 'eq.e1')
  assert.equal(calls[1].params.get('visibility'), 'eq.live')
  assert.match(calls[1].params.get('select')!, /entities!latest_updates_entity_id_fkey\(slug,name\)/)
  await app.request('/aliases?q=aav', auth)
  assert.equal(calls[2].table, 'entity_aliases')
  assert.equal(calls[2].params.get('alias'), 'ilike.*aav*')
})

/** Read engine only (#993): no key gate, so the stub just records upstream calls. */
function readOnly(resources: readonly ResourceSpec[], respond: (table: string, params: URLSearchParams) => Row[] = () => []) {
  const calls: Call[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const table = url.pathname.replace('/rest/v1/', '')
    calls.push({ table, params: url.searchParams, headers: (init?.headers ?? {}) as Record<string, string> })
    return new Response(JSON.stringify(respond(table, url.searchParams)), { status: 200 })
  }) as typeof fetch
  const app = createAtlasReadRoutes({
    resources,
    supabaseUrl: 'https://project.supabase.co',
    serviceRoleKey: 'service-role-key',
    logLabel: 'paid/atlas',
    fetchImpl,
    now: () => NOW,
  })
  return { app, calls }
}

const SIGNALS_ONLY: ResourceSpec = {
  name: 'signals',
  table: 'signals',
  sortColumn: 'created_at',
  idColumn: 'signal_id',
  columns: ['signal_id', 'created_at', 'text'],
  responseKey: 'signals',
  filters: [],
}

const ACTIVE_ENTITIES: ResourceSpec = {
  name: 'active-entities',
  table: 'entities',
  sortColumn: 'updated_at',
  idColumn: 'id',
  columns: ['id', 'slug', 'status', 'updated_at'],
  responseKey: 'entities',
  filters: [{ name: 'type', kind: 'enum', column: 'type', values: ['organization', 'asset'] }],
  fixed: { status: 'eq.active' },
}

test('the read engine mounted with no auth returns rows without a key', async () => {
  const { app, calls } = readOnly([SIGNALS_ONLY], () => signalRows(2))
  const res = await app.request('/signals')
  assert.equal(res.status, 200)
  assert.equal(((await res.json()) as { signals: Row[] }).signals.length, 2)
  assert.equal(calls.length, 1)
})

test('fixed params reach the upstream read and a query parameter cannot override them', async () => {
  const { app, calls } = readOnly([ACTIVE_ENTITIES], () => [{ id: 'e1', slug: 'aave', status: 'active', updated_at: NOW.toISOString() }])
  const res = await app.request('/active-entities?type=organization')
  assert.equal(res.status, 200)
  assert.equal(calls[0].params.get('status'), 'eq.active')
  assert.equal(calls[0].params.get('type'), 'eq.organization')
  const bad = await app.request('/active-entities?status=retired')
  assert.equal(bad.status, 400)
  assert.match((await bad.json() as { error: string }).error, /status/)
  assert.equal(calls.length, 1)
})

test('the index of the read engine does not list fixed params', async () => {
  const { app } = readOnly([ACTIVE_ENTITIES])
  const body = await (await app.request('/')).json() as { resources: Array<{ name: string; filters: string[] }> }
  assert.deepEqual(body.resources[0].filters, ['since', 'until', 'limit', 'cursor', 'order', 'fields', 'type'])
  assert.ok(!JSON.stringify(body).includes('eq.active'))
})
