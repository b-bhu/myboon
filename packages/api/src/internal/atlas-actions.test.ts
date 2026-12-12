import assert from 'node:assert/strict'
import test from 'node:test'
import { buildCallerRegistry, sha256 } from './callers.js'
import { createInternalAtlasRoutes } from './atlas-routes.js'

/**
 * Write side (#959 Part 1, #977 move-item, #978 rerun-signal, #979 merge-entities, #1198
 * create-entity): POST /internal/atlas/actions/* behind write keys, and the
 * GET /internal/atlas/actions log. PostgREST is a stubbed fetch.
 */
const SHARED = 's'.repeat(48)
const BOT = 'b'.repeat(48)
const BIBHU = 'w'.repeat(48)
const header = (key: string) => ({ Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' })

type Row = Record<string, unknown>
interface Call { path: string; method: string; params: URLSearchParams; headers: Record<string, string>; body: Row | undefined }

const LOG_ROW = { id: 7, caller: 'bibhu', action: 'edit_entity', target: { slug: 'aave' }, before: {}, after: {}, undo_of: null }
const ITEM_ID = '0197a4f2-8c3d-7e5f-9a1b-2c3d4e5f6a7b'

function setup(respond: (path: string, body: Row | undefined) => Response = () => new Response(JSON.stringify(LOG_ROW), { status: 200 })) {
  const calls: Call[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Row : undefined
    const path = url.pathname.replace('/rest/v1/', '')
    calls.push({ path, method: init?.method ?? 'GET', params: url.searchParams, headers: (init?.headers ?? {}) as Record<string, string>, body })
    return respond(path, body)
  }) as typeof fetch
  const app = createInternalAtlasRoutes({
    supabaseUrl: 'https://project.supabase.co',
    serviceRoleKey: 'service-role-key',
    callers: buildCallerRegistry({
      legacyToken: SHARED,
      apiKeys: `bot-x:read:${sha256(BOT).toString('hex')},bibhu:write:${sha256(BIBHU).toString('hex')}`,
      warn: () => {},
    }),
    fetchImpl,
    now: () => new Date('2026-12-01T06:00:00.000Z'),
    log: () => {},
  })
  const post = (path: string, body: unknown, key?: string) => app.request(path, {
    method: 'POST',
    headers: key ? header(key) : { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  return { app, calls, post }
}

const WRITES: Array<[string, Row]> = [
  ['/actions/edit-entity', { slug: 'aave', patch: { name: 'Aave' } }],
  ['/actions/review-entity', { slug: 'aave', verdict: 'approve' }],
  ['/actions/move-item', { item_id: ITEM_ID, to: 'aave' }],
  ['/actions/rerun-signal', { signal_id: 'sig-1' }],
  ['/actions/merge-entities', { winner: 'aave', loser: 'aave-old' }],
  ['/actions/create-entity', { slug: 'acme-labs', name: 'Acme Labs', type: 'organization', aliases: ['Acme'] }],
  ['/actions/7/undo', {}],
]

test('no key or a wrong key on any POST action gives 401 and makes no upstream call', async () => {
  const { post, calls } = setup()
  for (const [path, body] of WRITES) {
    assert.equal((await post(path, body)).status, 401, path)
    assert.equal((await post(path, body, 'wrong')).status, 401, path)
  }
  assert.equal(calls.length, 0)
})

test('a read key (shared-bots or a read entry) gets 403 on every write before the body is parsed, with no upstream call', async () => {
  const { post, calls } = setup()
  for (const key of [SHARED, BOT]) {
    for (const [path, body] of WRITES) {
      const res = await post(path, body, key)
      assert.equal(res.status, 403, path)
      assert.deepEqual(await res.json(), { error: 'Forbidden' })
    }
    assert.equal((await post('/actions/edit-entity', '{not json', key)).status, 403)
    assert.equal((await post('/actions/edit-entity', 'x'.repeat(20_000), key)).status, 403)
  }
  assert.equal(calls.length, 0)
})

test('edit-entity with the write key calls the RPC with p_caller from the key, ignoring a caller in the body', async () => {
  const { post, calls } = setup()
  const res = await post('/actions/edit-entity', { slug: 'aave', patch: { name: 'Aave' }, reason: 'typo', caller: 'someone-else' }, BIBHU)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), LOG_ROW)
  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.equal(call.path, 'rpc/admin_edit_entity')
  assert.equal(call.method, 'POST')
  assert.equal(call.headers['Content-Profile'], 'atlas')
  assert.equal(call.headers.apikey, 'service-role-key')
  assert.deepEqual(call.body, { p_caller: 'bibhu', p_slug: 'aave', p_patch: { name: 'Aave' }, p_reason: 'typo' })
})

test('review-entity and undo call their RPCs; reason defaults to null', async () => {
  const { post, calls } = setup()
  assert.equal((await post('/actions/review-entity', { slug: 'new-thing', verdict: 'reject' }, BIBHU)).status, 200)
  assert.equal((await post('/actions/42/undo', { reason: 'wrong call' }, BIBHU)).status, 200)
  assert.equal((await post('/actions/43/undo', {}, BIBHU)).status, 200)
  assert.deepEqual(calls.map((c) => [c.path, c.body]), [
    ['rpc/admin_review_entity', { p_caller: 'bibhu', p_slug: 'new-thing', p_verdict: 'reject', p_reason: null }],
    ['rpc/admin_undo', { p_caller: 'bibhu', p_action_id: 42, p_reason: 'wrong call' }],
    ['rpc/admin_undo', { p_caller: 'bibhu', p_action_id: 43, p_reason: null }],
  ])
})

test('move-item calls the RPC with p_caller from the key, ignoring a caller in the body', async () => {
  const { post, calls } = setup()
  const res = await post('/actions/move-item', { item_id: ITEM_ID, to: 'governance', reason: 'wrong entity', caller: 'someone-else' }, BIBHU)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), LOG_ROW)
  assert.equal(calls.length, 1)
  const call = calls[0]
  assert.equal(call.path, 'rpc/admin_move_item')
  assert.equal(call.method, 'POST')
  assert.equal(call.headers['Content-Profile'], 'atlas')
  assert.deepEqual(call.body, { p_caller: 'bibhu', p_item_id: ITEM_ID, p_to_slug: 'governance', p_reason: 'wrong entity' })
})

test('#978 rerun-signal calls the RPC with p_caller from the key, ignoring a caller in the body; reason defaults to null', async () => {
  const { post, calls } = setup()
  const res = await post('/actions/rerun-signal', { signal_id: 'sig-1', reason: 'analyst missed it', caller: 'someone-else' }, BIBHU)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), LOG_ROW)
  assert.equal((await post('/actions/rerun-signal', { signal_id: 'sig-2' }, BIBHU)).status, 200)
  assert.deepEqual(calls.map((c) => [c.path, c.method, c.headers['Content-Profile'], c.body]), [
    ['rpc/admin_rerun_signal', 'POST', 'atlas', { p_caller: 'bibhu', p_signal_id: 'sig-1', p_reason: 'analyst missed it' }],
    ['rpc/admin_rerun_signal', 'POST', 'atlas', { p_caller: 'bibhu', p_signal_id: 'sig-2', p_reason: null }],
  ])
})

test('#979 merge-entities calls the RPC with p_caller from the key, ignoring a caller in the body; reason defaults to null', async () => {
  const { post, calls } = setup()
  const res = await post('/actions/merge-entities', { winner: 'aave', loser: 'aave-old', reason: 'duplicate', caller: 'someone-else' }, BIBHU)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), LOG_ROW)
  assert.equal((await post('/actions/merge-entities', { winner: 'aave', loser: 'aave-old' }, BIBHU)).status, 200)
  assert.deepEqual(calls.map((c) => [c.path, c.method, c.headers['Content-Profile'], c.body]), [
    ['rpc/admin_merge_entities', 'POST', 'atlas', { p_caller: 'bibhu', p_winner_slug: 'aave', p_loser_slug: 'aave-old', p_reason: 'duplicate' }],
    ['rpc/admin_merge_entities', 'POST', 'atlas', { p_caller: 'bibhu', p_winner_slug: 'aave', p_loser_slug: 'aave-old', p_reason: null }],
  ])
})

test('#1198 create-entity calls the RPC with p_caller from the key, ignoring a caller in the body; summary, aliases and reason as given or null', async () => {
  const { post, calls } = setup()
  const res = await post('/actions/create-entity', { slug: 'acme-labs', name: 'Acme Labs', type: 'organization', summary: 'A lab', aliases: ['Acme'], reason: 'new entity', caller: 'someone-else' }, BIBHU)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), LOG_ROW)
  assert.equal((await post('/actions/create-entity', { slug: 'acme-labs', name: 'Acme Labs', type: 'organization' }, BIBHU)).status, 200)
  assert.deepEqual(calls.map((c) => [c.path, c.method, c.headers['Content-Profile'], c.body]), [
    ['rpc/admin_create_entity', 'POST', 'atlas', { p_caller: 'bibhu', p_slug: 'acme-labs', p_name: 'Acme Labs', p_type: 'organization', p_summary: 'A lab', p_aliases: ['Acme'], p_reason: 'new entity' }],
    ['rpc/admin_create_entity', 'POST', 'atlas', { p_caller: 'bibhu', p_slug: 'acme-labs', p_name: 'Acme Labs', p_type: 'organization', p_summary: null, p_aliases: [], p_reason: null }],
  ])
})

test('a body over 16 KB gives 413 with no upstream call', async () => {
  const { post, calls } = setup()
  const res = await post('/actions/edit-entity', { slug: 'aave', patch: { summary: 'x'.repeat(17_000) } }, BIBHU)
  assert.equal(res.status, 413)
  assert.equal(calls.length, 0)
})

test('bad input gives 400 with no upstream call', async () => {
  const { post, calls } = setup()
  const cases: Array<[string, unknown]> = [
    ['/actions/edit-entity', '{not json'],
    ['/actions/edit-entity', []],
    ['/actions/edit-entity', { patch: { name: 'x' } }],
    ['/actions/edit-entity', { slug: 'Bad Slug', patch: { name: 'x' } }],
    ['/actions/edit-entity', { slug: 'aave' }],
    ['/actions/edit-entity', { slug: 'aave', patch: 'name=x' }],
    ['/actions/edit-entity', { slug: 'aave', patch: { name: 'x' }, reason: 'r'.repeat(501) }],
    ['/actions/edit-entity', { slug: 'aave', patch: { name: 'x' }, reason: 5 }],
    ['/actions/review-entity', { slug: 'aave', verdict: 'maybe' }],
    ['/actions/move-item', { to: 'aave' }],
    ['/actions/move-item', { item_id: 'nope', to: 'aave' }],
    ['/actions/move-item', { item_id: 123, to: 'aave' }],
    ['/actions/move-item', { item_id: ITEM_ID }],
    ['/actions/move-item', { item_id: ITEM_ID, to: 'Aave' }],
    ['/actions/move-item', { item_id: ITEM_ID, to: 'aave-' }],
    ['/actions/move-item', { item_id: ITEM_ID, to: `${'a'.repeat(201)}` }],
    ['/actions/move-item', { item_id: ITEM_ID, to: 'aave', reason: 'r'.repeat(501) }],
    ['/actions/move-item', { item_id: ITEM_ID, to: 'aave', reason: 7 }],
    ['/actions/rerun-signal', {}],
    ['/actions/rerun-signal', { signal_id: '' }],
    ['/actions/rerun-signal', { signal_id: '   ' }],
    ['/actions/rerun-signal', { signal_id: 7 }],
    ['/actions/rerun-signal', { signal_id: 'x'.repeat(201) }],
    ['/actions/rerun-signal', { signal_id: 'sig-1', reason: 'r'.repeat(501) }],
    ['/actions/rerun-signal', { signal_id: 'sig-1', reason: 7 }],
    ['/actions/merge-entities', { loser: 'aave-old' }],
    ['/actions/merge-entities', { winner: 'aave' }],
    ['/actions/merge-entities', { winner: 'aave', loser: '' }],
    ['/actions/merge-entities', { winner: 'Aave', loser: 'aave-old' }],
    ['/actions/merge-entities', { winner: 'aave', loser: 'aave-old-' }],
    ['/actions/merge-entities', { winner: 'aave', loser: 'x'.repeat(201) }],
    ['/actions/merge-entities', { winner: 7, loser: 'aave-old' }],
    ['/actions/merge-entities', { winner: 'aave', loser: 'aave-old', reason: 'r'.repeat(501) }],
    ['/actions/merge-entities', { winner: 'aave', loser: 'aave-old', reason: 7 }],
    ['/actions/create-entity', {}],
    ['/actions/create-entity', { name: 'Acme Labs', type: 'organization' }],
    ['/actions/create-entity', { slug: 'Bad Slug', name: 'Acme Labs', type: 'organization' }],
    ['/actions/create-entity', { slug: 'aave' }],
    ['/actions/create-entity', { slug: 'aave-' }],
    ['/actions/create-entity', { slug: 'aave', type: 'organization' }],
    ['/actions/create-entity', { slug: 'aave', name: '', type: 'organization' }],
    ['/actions/create-entity', { slug: 'aave', name: '   ', type: 'organization' }],
    ['/actions/create-entity', { slug: 'aave', name: 7, type: 'organization' }],
    ['/actions/create-entity', { slug: 'aave', name: 'Acme Labs', type: 'company' }],
    ['/actions/create-entity', { slug: 'aave', name: 'Acme Labs' }],
    ['/actions/create-entity', { slug: 'aave', name: 'Acme Labs', type: 7 }],
    ['/actions/create-entity', { slug: 'aave', name: 'Acme Labs', type: 'organization', summary: 7 }],
    ['/actions/create-entity', { slug: 'aave', name: 'Acme Labs', type: 'organization', aliases: 'Acme' }],
    ['/actions/create-entity', { slug: 'aave', name: 'Acme Labs', type: 'organization', aliases: 7 }],
    ['/actions/create-entity', { slug: 'aave', name: 'Acme Labs', type: 'organization', aliases: ['Acme', 5] }],
    ['/actions/create-entity', { slug: 'aave', name: 'Acme Labs', type: 'organization', aliases: Array.from({ length: 11 }, (_, i) => `Alias ${i}`) }],
    ['/actions/abc/undo', {}],
    ['/actions/0/undo', {}],
  ]
  for (const [path, body] of cases) assert.equal((await post(path, body, BIBHU)).status, 400, `${path} ${JSON.stringify(body)}`)
  assert.equal(calls.length, 0)
})

test('each mapped SQLSTATE gives its status with the function message; anything else gives 502 with no upstream text', async () => {
  const cases: Array<[string, number]> = [['MBA00', 400], ['MBA04', 404], ['MBA09', 409]]
  const writeBodies: Array<[string, Row]> = [
    ['/actions/7/undo', {}],
    ['/actions/move-item', { item_id: ITEM_ID, to: 'aave' }],
    ['/actions/rerun-signal', { signal_id: 'sig-1' }],
    ['/actions/merge-entities', { winner: 'aave', loser: 'aave-old' }],
    ['/actions/create-entity', { slug: 'acme-labs', name: 'Acme Labs', type: 'organization', aliases: ['Acme'] }],
  ]
  for (const [code, status] of cases) {
    const { post } = setup(() => new Response(JSON.stringify({ code, message: `msg ${code}`, details: null, hint: null }), { status: 400 }))
    for (const [path, body] of writeBodies) {
      const res = await post(path, body, BIBHU)
      assert.equal(res.status, status, `${path} ${code}`)
      assert.deepEqual(await res.json(), { error: `msg ${code}` })
    }
  }
  for (const upstream of [
    new Response(JSON.stringify({ code: '42501', message: 'permission denied for secret_table' }), { status: 403 }),
    new Response(JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' }), { status: 404 }),
    new Response('<html>bad gateway</html>', { status: 502 }),
  ]) {
    const { post } = setup(() => upstream)
    const res = await post('/actions/edit-entity', { slug: 'aave', patch: { name: 'x' } }, BIBHU)
    assert.equal(res.status, 502)
    assert.equal(await res.text(), '{"error":"Upstream write failed"}')
  }
  const { post } = setup(() => { throw new Error('ECONNRESET secret host') })
  const res = await post('/actions/edit-entity', { slug: 'aave', patch: { name: 'x' } }, BIBHU)
  assert.equal(res.status, 502)
  assert.equal(await res.text(), '{"error":"Upstream write failed"}')
})

test('unknown action names (including merge_entities with an underscore) give 404 with no upstream call', async () => {
  const { post, calls } = setup()
  for (const name of ['delete-entity', 'edit_entity', 'merge_entities', 'create_entity']) {
    assert.equal((await post(`/actions/${name}`, { slug: 'aave' }, BIBHU)).status, 404, name)
  }
  assert.equal(calls.length, 0)
})

test('GET /actions lists the log with a read key, filtered by caller, action and undone', async () => {
  const rows = Array.from({ length: 3 }, (_, i) => ({ id: 30 - i, created_at: `2026-12-01T05:0${i}:00.000Z`, caller: 'bibhu', action: 'edit_entity', undone_by: null }))
  const { app, calls } = setup(() => new Response(JSON.stringify(rows), { status: 200 }))
  const res = await app.request('/actions?caller=bibhu&action=edit_entity&undone=true&limit=2', { headers: header(SHARED) })
  assert.equal(res.status, 200)
  const body = await res.json() as { actions: Row[]; nextCursor: string | null }
  assert.equal(body.actions.length, 2)
  assert.equal(typeof body.nextCursor, 'string')
  const call = calls[0]
  assert.equal(call.path, 'admin_actions_log')
  assert.equal(call.params.get('caller'), 'eq.bibhu')
  assert.equal(call.params.get('action'), 'eq.edit_entity')
  assert.equal(call.params.get('undone_by'), 'not.is.null')
  assert.equal(call.params.get('order'), 'created_at.desc,id.desc')

  await app.request(`/actions?undone=false&cursor=${body.nextCursor}`, { headers: header(BOT) })
  assert.equal(calls[1].params.get('undone_by'), 'is.null')
  assert.match(calls[1].params.get('or')!, /id\.lt\.29\)\)$/)

  assert.equal((await app.request('/actions?action=drop_table', { headers: header(BOT) })).status, 400)
  assert.equal((await app.request('/actions?undone=maybe', { headers: header(BOT) })).status, 400)
})

test('GET / lists actions among the resources', async () => {
  const { app } = setup()
  const body = await (await app.request('/', { headers: header(SHARED) })).json() as { resources: Array<{ name: string; filters: string[] }> }
  const actions = body.resources.find((r) => r.name === 'actions')
  assert.ok(actions)
  for (const f of ['caller', 'action', 'undone', 'since']) assert.ok(actions.filters.includes(f), f)
})
