import assert from 'node:assert/strict'
import test from 'node:test'
import { buildUrl, parseArgs, runCli } from './atlas-cli.js'

const KEY = 'k'.repeat(48)
const BASE = 'https://api.example.test/'

function io() {
  const out: string[] = []
  const err: string[] = []
  return { out, err, stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) }
}

function fakeFetch(handler: (url: URL, headers: Record<string, string>) => Response) {
  const calls: Array<{ url: URL; headers: Record<string, string>; method: string; body?: unknown }> = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const headers = (init?.headers ?? {}) as Record<string, string>
    calls.push({ url, headers, method: init?.method ?? 'GET', body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined })
    return handler(url, headers)
  }) as typeof fetch
  return { calls, fetchImpl }
}

test('parseArgs + buildUrl: entity-items --entity aave --limit 5', () => {
  const parsed = parseArgs(['entity-items', '--entity', 'aave', '--limit', '5'])
  assert.ok(parsed.ok)
  if (!parsed.ok) return
  assert.equal(parsed.resource, 'entity-items')
  assert.equal(buildUrl(BASE, parsed.resource, parsed.params), 'https://api.example.test/internal/atlas/entity-items?entity=aave&limit=5')
  const dashed = parseArgs(['analyst', '--signal-id', 'abc'])
  assert.ok(dashed.ok && dashed.params.get('signal_id') === 'abc')
  const resources = parseArgs(['resources'])
  assert.ok(resources.ok && buildUrl(BASE, resources.resource, resources.params) === 'https://api.example.test/internal/atlas')
})

test('no arguments prints usage and exits 0; a flag without a value exits 2', async () => {
  const a = io()
  assert.equal(await runCli([], { MYBOON_API_URL: BASE, INTERNAL_DASHBOARD_TOKEN: KEY }, a), 0)
  assert.match(a.err.join(''), /usage: atlas/)
  const b = io()
  assert.equal(await runCli(['signals', '--bad'], { MYBOON_API_URL: BASE, INTERNAL_DASHBOARD_TOKEN: KEY }, b), 2)
  const c = io()
  assert.equal(await runCli(['signals', 'stray'], { MYBOON_API_URL: BASE, INTERNAL_DASHBOARD_TOKEN: KEY }, c), 2)
})

test('missing env prints only variable names and exits 2', async () => {
  const a = io()
  assert.equal(await runCli(['signals'], { INTERNAL_DASHBOARD_TOKEN: KEY }, a), 2)
  assert.match(a.err.join(''), /MYBOON_API_URL/)
  assert.ok(!a.err.join('').includes(KEY))
})

test('entity-items --limit 1 with the wrapper env prints JSON and exits 0, never the key', async () => {
  const { calls, fetchImpl } = fakeFetch(() => new Response(JSON.stringify({ items: [{ id: 'i1' }], nextCursor: null }), { status: 200 }))
  const a = io()
  const code = await runCli(['entity-items', '--limit', '1'], { MYBOON_API_URL: BASE, INTERNAL_DASHBOARD_TOKEN: KEY }, { ...a, fetchImpl })
  assert.equal(code, 0)
  assert.equal(calls[0].url.toString(), 'https://api.example.test/internal/atlas/entity-items?limit=1')
  assert.equal(calls[0].headers.Authorization, `Bearer ${KEY}`)
  assert.deepEqual(JSON.parse(a.out.join('')), { items: [{ id: 'i1' }], nextCursor: null })
  assert.ok(!a.out.join('').includes(KEY) && !a.err.join('').includes(KEY))
})

test('INTERNAL_API_KEY wins over INTERNAL_DASHBOARD_TOKEN', async () => {
  const own = 'o'.repeat(48)
  const { calls, fetchImpl } = fakeFetch(() => new Response('{"signals":[],"nextCursor":null}', { status: 200 }))
  await runCli(['signals'], { MYBOON_API_URL: BASE, INTERNAL_DASHBOARD_TOKEN: KEY, INTERNAL_API_KEY: own }, { ...io(), fetchImpl })
  assert.equal(calls[0].headers.Authorization, `Bearer ${own}`)
})

test('HTTP 401 prints status to stderr, nothing on stdout, exit 1', async () => {
  const { fetchImpl } = fakeFetch(() => new Response('{"error":"Unauthorized"}', { status: 401 }))
  const a = io()
  assert.equal(await runCli(['signals'], { MYBOON_API_URL: BASE, INTERNAL_DASHBOARD_TOKEN: KEY }, { ...a, fetchImpl }), 1)
  assert.equal(a.out.length, 0)
  assert.match(a.err.join(''), /HTTP 401: \{"error":"Unauthorized"\}/)
})

test('--all follows nextCursor and stops at the last page', async () => {
  let n = 0
  const { calls, fetchImpl } = fakeFetch(() => {
    n++
    return new Response(JSON.stringify({ signals: [{ n }], nextCursor: n < 3 ? `c${n}` : null }), { status: 200 })
  })
  const a = io()
  assert.equal(await runCli(['signals', '--all'], { MYBOON_API_URL: BASE, INTERNAL_DASHBOARD_TOKEN: KEY }, { ...a, fetchImpl }), 0)
  assert.equal(calls.length, 3)
  assert.equal(calls[2].url.searchParams.get('cursor'), 'c2')
  assert.equal(JSON.parse(a.out.join('')).length, 3)
})

test('a resource outside the built-in list is checked against the index; unknown exits 2', async () => {
  const { calls, fetchImpl } = fakeFetch((url) => url.pathname === '/internal/atlas'
    ? new Response(JSON.stringify({ resources: [{ name: 'signals' }, { name: 'actions' }] }), { status: 200 })
    : new Response('{"actions":[],"nextCursor":null}', { status: 200 }))
  const env = { MYBOON_API_URL: BASE, INTERNAL_DASHBOARD_TOKEN: KEY }
  const a = io()
  assert.equal(await runCli(['nonsense'], env, { ...a, fetchImpl }), 2)
  assert.match(a.err.join(''), /usage: atlas/)
  assert.equal(await runCli(['actions'], env, { ...io(), fetchImpl }), 0)
  assert.equal(calls.at(-1)!.url.pathname, '/internal/atlas/actions')
})

// #959 Part 1 writes
const OWN = { MYBOON_API_URL: BASE, INTERNAL_API_KEY: 'o'.repeat(48) }
const ITEM_ID = '0197a4f2-8c3d-7e5f-9a1b-2c3d4e5f6a7b'
const logRow = () => new Response(JSON.stringify({ id: 7, action: 'edit_entity' }), { status: 200 })

test('action edit-entity POSTs the flags as a JSON body; --patch is parsed as JSON', async () => {
  const { calls, fetchImpl } = fakeFetch(logRow)
  const a = io()
  const code = await runCli(['action', 'edit-entity', '--slug', 'aave', '--patch', '{"name":"Aave","show_in_carousel":true}', '--reason', 'typo'], OWN, { ...a, fetchImpl })
  assert.equal(code, 0)
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].url.toString(), 'https://api.example.test/internal/atlas/actions/edit-entity')
  assert.equal(calls[0].headers['Content-Type'], 'application/json')
  assert.deepEqual(calls[0].body, { slug: 'aave', patch: { name: 'Aave', show_in_carousel: true }, reason: 'typo' })
  assert.deepEqual(JSON.parse(a.out.join('')), { id: 7, action: 'edit_entity' })
})

test('action review-entity and action undo --id N', async () => {
  const { calls, fetchImpl } = fakeFetch(logRow)
  assert.equal(await runCli(['action', 'review-entity', '--slug', 'new-thing', '--verdict', 'approve'], OWN, { ...io(), fetchImpl }), 0)
  assert.equal(await runCli(['action', 'undo', '--id', '7', '--reason', 'wrong'], OWN, { ...io(), fetchImpl }), 0)
  assert.equal(calls[0].url.pathname, '/internal/atlas/actions/review-entity')
  assert.deepEqual(calls[0].body, { slug: 'new-thing', verdict: 'approve' })
  assert.equal(calls[1].url.pathname, '/internal/atlas/actions/7/undo')
  assert.deepEqual(calls[1].body, { reason: 'wrong' })
})

test('#977 action move-item POSTs the underscored body: --item-id becomes item_id; --reason is optional', async () => {
  const { calls, fetchImpl } = fakeFetch(logRow)
  assert.equal(await runCli(['action', 'move-item', '--item-id', ITEM_ID, '--to', 'governance', '--reason', 'wrong entity'], OWN, { ...io(), fetchImpl }), 0)
  assert.equal(calls[0].url.pathname, '/internal/atlas/actions/move-item')
  assert.equal(calls[0].method, 'POST')
  assert.deepEqual(calls[0].body, { item_id: ITEM_ID, to: 'governance', reason: 'wrong entity' })
  assert.equal(await runCli(['action', 'move-item', '--item-id', ITEM_ID, '--to', 'governance'], OWN, { ...io(), fetchImpl }), 0)
  assert.deepEqual(calls[1].body, { item_id: ITEM_ID, to: 'governance' })
})

test('action usage errors exit 2 with no request: bad --patch JSON, undo without a numeric --id, no name', async () => {
  const { calls, fetchImpl } = fakeFetch(logRow)
  for (const argv of [
    ['action', 'edit-entity', '--slug', 'aave', '--patch', '{name:'],
    ['action', 'undo'],
    ['action', 'undo', '--id', 'abc'],
    ['action'],
    ['action', 'Bad Name'],
  ]) {
    const a = io()
    assert.equal(await runCli(argv, OWN, { ...a, fetchImpl }), 2, argv.join(' '))
    assert.match(a.err.join(''), /usage: atlas action/)
  }
  assert.equal(calls.length, 0)
})

test('a write through the shared read key gets 403: printed to stderr, exit 1, key never printed', async () => {
  const { fetchImpl } = fakeFetch(() => new Response('{"error":"Forbidden"}', { status: 403 }))
  const a = io()
  assert.equal(await runCli(['action', 'review-entity', '--slug', 'x', '--verdict', 'reject'], { MYBOON_API_URL: BASE, INTERNAL_DASHBOARD_TOKEN: KEY }, { ...a, fetchImpl }), 1)
  assert.equal(a.out.length, 0)
  assert.match(a.err.join(''), /HTTP 403/)
  assert.ok(!a.err.join('').includes(KEY))
})

test('actions lists the log with filters, without an index lookup', async () => {
  const { calls, fetchImpl } = fakeFetch(() => new Response('{"actions":[],"nextCursor":null}', { status: 200 }))
  assert.equal(await runCli(['actions', '--undone', 'false', '--caller', 'bibhu'], OWN, { ...io(), fetchImpl }), 0)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url.toString(), 'https://api.example.test/internal/atlas/actions?undone=false&caller=bibhu')
})

test('#978 action rerun-signal POSTs --signal-id as signal_id; --reason is optional', async () => {
  const { calls, fetchImpl } = fakeFetch(logRow)
  assert.equal(await runCli(['action', 'rerun-signal', '--signal-id', 'sig-abc', '--reason', 'analyst missed it'], OWN, { ...io(), fetchImpl }), 0)
  assert.equal(calls[0].url.pathname, '/internal/atlas/actions/rerun-signal')
  assert.equal(calls[0].method, 'POST')
  assert.deepEqual(calls[0].body, { signal_id: 'sig-abc', reason: 'analyst missed it' })
  assert.equal(await runCli(['action', 'rerun-signal', '--signal-id', 'sig-abc'], OWN, { ...io(), fetchImpl }), 0)
  assert.deepEqual(calls[1].body, { signal_id: 'sig-abc' })
})

test('#978 action usage names rerun-signal and --signal-id', async () => {
  const usage = io()
  assert.equal(await runCli(['action'], OWN, { ...usage, fetchImpl: fakeFetch(logRow).fetchImpl }), 2)
  assert.match(usage.err.join(''), /rerun-signal/)
  assert.match(usage.err.join(''), /--signal-id/)
})

test('#979 action merge-entities POSTs --winner and --loser as winner and loser; --reason is optional', async () => {
  const { calls, fetchImpl } = fakeFetch(logRow)
  assert.equal(await runCli(['action', 'merge-entities', '--winner', 'aave', '--loser', 'aave-old', '--reason', 'duplicate'], OWN, { ...io(), fetchImpl }), 0)
  assert.equal(calls[0].url.pathname, '/internal/atlas/actions/merge-entities')
  assert.equal(calls[0].method, 'POST')
  assert.deepEqual(calls[0].body, { winner: 'aave', loser: 'aave-old', reason: 'duplicate' })
  assert.equal(await runCli(['action', 'merge-entities', '--winner', 'aave', '--loser', 'aave-old'], OWN, { ...io(), fetchImpl }), 0)
  assert.deepEqual(calls[1].body, { winner: 'aave', loser: 'aave-old' })
})

test('#979 action usage names merge-entities, --winner and --loser', async () => {
  const usage = io()
  assert.equal(await runCli(['action'], OWN, { ...usage, fetchImpl: fakeFetch(logRow).fetchImpl }), 2)
  assert.match(usage.err.join(''), /merge-entities/)
  assert.match(usage.err.join(''), /--winner/)
  assert.match(usage.err.join(''), /--loser/)
})

test('#1198 action create-entity POSTs the flags as a body; --aliases splits on commas; optional flags only appear when given', async () => {
  const { calls, fetchImpl } = fakeFetch(logRow)
  const a = io()
  const code = await runCli(['action', 'create-entity', '--slug', 'acme-labs', '--name', 'Acme Labs', '--type', 'organization', '--aliases', 'Acme,Acme Inc', '--summary', 'A lab', '--reason', 'new entity'], OWN, { ...a, fetchImpl })
  assert.equal(code, 0)
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].url.pathname, '/internal/atlas/actions/create-entity')
  assert.equal(calls[0].headers['Content-Type'], 'application/json')
  assert.deepEqual(calls[0].body, { slug: 'acme-labs', name: 'Acme Labs', type: 'organization', aliases: ['Acme', 'Acme Inc'], summary: 'A lab', reason: 'new entity' })
  assert.deepEqual(JSON.parse(a.out.join('')), { id: 7, action: 'edit_entity' })
  assert.equal(await runCli(['action', 'create-entity', '--slug', 'acme-labs', '--name', 'Acme Labs', '--type', 'organization'], OWN, { ...io(), fetchImpl }), 0)
  assert.deepEqual(calls[1].body, { slug: 'acme-labs', name: 'Acme Labs', type: 'organization' })
})

test('#1198 action usage names create-entity, --slug, --name, --type and --aliases', async () => {
  const usage = io()
  assert.equal(await runCli(['action'], OWN, { ...usage, fetchImpl: fakeFetch(logRow).fetchImpl }), 2)
  assert.match(usage.err.join(''), /create-entity/)
  assert.match(usage.err.join(''), /--name/)
  assert.match(usage.err.join(''), /--type/)
  assert.match(usage.err.join(''), /--aliases/)
})
