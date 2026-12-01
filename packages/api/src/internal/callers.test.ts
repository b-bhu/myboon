import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { Hono } from 'hono'
import { buildCallerRegistry, requireCaller, type CallerEnv } from './callers.js'

const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')
const LEGACY = 'l'.repeat(48)
const BIBHU = 'b'.repeat(48)
const BOT = 'o'.repeat(48)

function appWith(registry: ReturnType<typeof buildCallerRegistry>, logs: string[] = []) {
  const app = new Hono<CallerEnv>()
  app.use('/read/*', requireCaller(registry, 'read', { log: (line) => logs.push(line) }))
  app.use('/write/*', requireCaller(registry, 'write', { log: (line) => logs.push(line) }))
  app.get('/read/x', (c) => c.json({ caller: c.get('caller') }))
  app.get('/write/x', (c) => c.json({ caller: c.get('caller') }))
  return app
}

const bearer = (key: string) => ({ headers: { Authorization: `Bearer ${key}` } })

test('no callers configured gives 503', async () => {
  const app = appWith(buildCallerRegistry({ warn: () => {} }))
  const res = await app.request('/read/x', bearer(LEGACY))
  assert.equal(res.status, 503)
  assert.deepEqual(await res.json(), { error: 'Internal API is not configured' })
})

test('a legacy token shorter than 32 bytes is not registered', async () => {
  const registry = buildCallerRegistry({ legacyToken: 'short', warn: () => {} })
  assert.equal(registry.size, 0)
})

test('missing or wrong key gives 401 with exactly the Unauthorized body', async () => {
  const app = appWith(buildCallerRegistry({ legacyToken: LEGACY, warn: () => {} }))
  for (const init of [{}, bearer('nope'), bearer(LEGACY + 'x'), { headers: { Authorization: LEGACY } }]) {
    const res = await app.request('/read/x', init)
    assert.equal(res.status, 401)
    assert.equal(await res.text(), '{"error":"Unauthorized"}')
  }
})

test('the legacy INTERNAL_DASHBOARD_TOKEN is the read-only shared-bots caller', async () => {
  const app = appWith(buildCallerRegistry({ legacyToken: LEGACY, warn: () => {} }))
  const res = await app.request('/read/x', bearer(LEGACY))
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { caller: { name: 'shared-bots', role: 'read' } })
  assert.equal((await app.request('/write/x', bearer(LEGACY))).status, 403)
})

test('INTERNAL_API_KEYS read key reads but gets 403 on write; write key passes both', async () => {
  const registry = buildCallerRegistry({
    apiKeys: `content-producer:read:${sha(BOT)}, bibhu:write:${sha(BIBHU)}`,
    legacyToken: LEGACY,
    warn: () => {},
  })
  const app = appWith(registry)
  assert.equal((await app.request('/read/x', bearer(BOT))).status, 200)
  const forbidden = await app.request('/write/x', bearer(BOT))
  assert.equal(forbidden.status, 403)
  assert.deepEqual(await forbidden.json(), { error: 'Forbidden' })
  const ok = await app.request('/write/x', bearer(BIBHU))
  assert.equal(ok.status, 200)
  assert.deepEqual(await ok.json(), { caller: { name: 'bibhu', role: 'write' } })
  assert.equal((await app.request('/read/x', bearer(BIBHU))).status, 200)
})

test('a malformed entry is skipped with a position-only warning; the rest still work', async () => {
  const warnings: string[] = []
  const registry = buildCallerRegistry({
    apiKeys: `Bad Name:read:${sha(BOT)},bibhu:admin:${sha(BIBHU)},onchain-data:read:${sha(BOT)}`,
    warn: (m) => warnings.push(m),
  })
  const app = appWith(registry)
  assert.equal((await app.request('/read/x', bearer(BOT))).status, 200)
  assert.equal((await app.request('/read/x', bearer(BIBHU))).status, 401)
  assert.equal(warnings.length, 2)
  assert.match(warnings[0], /entry 1/)
  assert.match(warnings[1], /entry 2/)
  for (const w of warnings) {
    assert.ok(!w.includes(sha(BOT)) && !w.includes(sha(BIBHU)) && !w.includes('admin'), 'warning leaks the entry')
  }
})

test('a duplicate name or hash rejects INTERNAL_API_KEYS so only shared-bots remains', async () => {
  for (const apiKeys of [
    `bibhu:write:${sha(BIBHU)},bibhu:read:${sha(BOT)}`,
    `bibhu:write:${sha(BIBHU)},bot:read:${sha(BIBHU)}`,
    `shared-bots:read:${sha(BOT)}`,
  ]) {
    const warnings: string[] = []
    const app = appWith(buildCallerRegistry({ apiKeys, legacyToken: LEGACY, warn: (m) => warnings.push(m) }))
    assert.equal((await app.request('/read/x', bearer(BIBHU))).status, 401)
    assert.equal((await app.request('/read/x', bearer(BOT))).status, 401)
    assert.equal((await app.request('/read/x', bearer(LEGACY))).status, 200)
    assert.equal(warnings.length, 1)
  }
})

test('the request log line names the caller and never the key, its hash, or query values', async () => {
  const logs: string[] = []
  const app = appWith(buildCallerRegistry({ apiKeys: `bibhu:write:${sha(BIBHU)}`, warn: () => {} }), logs)
  await app.request('/read/x?q=secret-search', bearer(BIBHU))
  await app.request('/read/x', bearer('wrong'))
  assert.deepEqual(logs, [
    '[internal] caller=bibhu GET /read/x 200',
    '[internal] caller=- GET /read/x 401',
  ])
  for (const line of logs) {
    assert.ok(!line.includes(BIBHU) && !line.includes(sha(BIBHU)) && !line.includes('secret-search'))
  }
})
