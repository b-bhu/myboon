import assert from 'node:assert/strict'
import test from 'node:test'
import { buildUrl, parseArgs, runCli } from '../../../../scripts/atlas-browse.ts'

const KEY = 'k'.repeat(48)
const BASE = 'https://api.example.test/'

function io() {
  const out: string[] = []
  const err: string[] = []
  return { out, err, stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) }
}

function fakeFetch(handler: (url: URL, headers: Record<string, string>) => Response) {
  const calls: Array<{ url: URL; headers: Record<string, string> }> = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const headers = (init?.headers ?? {}) as Record<string, string>
    calls.push({ url, headers })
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
