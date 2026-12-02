import assert from 'node:assert/strict'
import test from 'node:test'
import { format } from 'node:util'
import { Hono } from 'hono'
import type { FacilitatorClient } from '@x402/core/server'
import { loadApiConfig } from '../bootstrap/config.js'
import { parseX402Config } from './config.js'
import { createX402Routes } from './routes.js'
import { PRICING, type PriceTable } from './pricing.js'
import { PUBLIC_ATLAS_RESOURCES } from './public-resources.js'

// Fixed fake values. PAY_TO is a valid base58 address; nothing here touches the network.
const NETWORK = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'
const USDC_DEVNET = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'
const PAY_TO = 'EJsTg56WsE9rtx1chzduaZvhRdKLZz7u92UztXjUg1hf'
const FEE_PAYER = 'CKPKJWNdJEqa81x7CkZ14BVPiY6y16Sxs7owznqtWYp5'
const PAYER = 'FakePayer11111111111111111111111111111111'
const RESOURCES = ['entities', 'entity-items', 'latest-updates', 'analyst']
const ROW = { id: 'row-1', slug: 'aave', name: 'Aave', type: 'protocol', summary: 'Lending', updated_at: '2026-12-01T00:00:00.000Z' }

interface FakeFacilitator extends FacilitatorClient {
  verifies: number
  settles: number
  isValid: boolean
}

/** A facilitator that answers from memory and counts calls. */
function fakeFacilitator(): FakeFacilitator {
  const fake: FakeFacilitator = {
    verifies: 0,
    settles: 0,
    isValid: true,
    async verify() {
      fake.verifies++
      return fake.isValid
        ? { isValid: true, payer: PAYER }
        : { isValid: false, invalidReason: 'fake_invalid', payer: PAYER }
    },
    async settle() {
      fake.settles++
      return { success: true, transaction: `fake-sig-${fake.settles}`, network: NETWORK, payer: PAYER }
    },
    async getSupported() {
      return { kinds: [{ x402Version: 2, scheme: 'exact', network: NETWORK, extra: { feePayer: FEE_PAYER } }], extensions: [], signers: {} }
    },
  }
  return fake
}

interface Upstream { url: URL; table: string }

/** Every x402 log line the app writes (#991) goes to `lines`; `rows` sets how many rows the upstream returns. */
function buildApp(options: { facilitator?: FakeFacilitator; upstreamStatus?: number; rows?: number; pricing?: PriceTable; priceUsd?: string; bazaarEnabled?: boolean } = {}) {
  const facilitator = options.facilitator ?? fakeFacilitator()
  const upstream: Upstream[] = []
  const lines: string[] = []
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = new URL(String(input))
    upstream.push({ url, table: url.pathname.replace('/rest/v1/', '') })
    if (options.upstreamStatus) return new Response('boom', { status: options.upstreamStatus })
    return Response.json(Array.from({ length: options.rows ?? 1 }, (_, i) => ({ ...ROW, id: `row-${i + 1}` })))
  }) as typeof fetch
  const root = new Hono()
  root.route('/x402/v1', createX402Routes({
    network: NETWORK,
    payTo: PAY_TO,
    facilitatorUrl: 'https://facilitator.invalid',
    priceUsd: options.priceUsd ?? '0.01',
    bazaarEnabled: options.bazaarEnabled ?? false,
    supabaseUrl: 'https://project.supabase.co',
    serviceRoleKey: 'service-role-key',
    facilitator,
    fetchImpl,
    log: (line) => { lines.push(line) },
    pricing: options.pricing,
  }))
  return { app: root, facilitator, upstream, lines }
}

function decodeHeader(value: string | null): Record<string, any> {
  assert.ok(value, 'expected a payment header')
  return JSON.parse(Buffer.from(value, 'base64').toString('utf8'))
}

/** The 402 for a path: the accepted requirement and resource to build a payment from. */
async function challenge(app: Hono, path: string) {
  const res = await app.request(path)
  assert.equal(res.status, 402)
  const required = decodeHeader(res.headers.get('PAYMENT-REQUIRED'))
  return { resource: required.resource, accepted: required.accepts[0] }
}

/** A payment payload with a unique message, so each call is a new payment unless the nonce repeats. */
function paymentHeader(c: { resource: unknown; accepted: unknown }, nonce: string): string {
  const message = Buffer.concat([Buffer.from(nonce), Buffer.alloc(200, 1)])
  const transaction = Buffer.concat([Buffer.from([1]), Buffer.alloc(64), message]).toString('base64')
  return Buffer.from(JSON.stringify({ x402Version: 2, resource: c.resource, accepted: c.accepted, payload: { transaction } })).toString('base64')
}

function paid(app: Hono, path: string, header: string, init: RequestInit = {}) {
  return app.request(path, { ...init, headers: { ...(init.headers ?? {}), 'PAYMENT-SIGNATURE': header } })
}

/** Collects everything written to the console while `run` executes. */
async function captureLogs(run: () => Promise<void>): Promise<string[]> {
  const lines: string[] = []
  const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error }
  const sink = (...args: unknown[]) => { lines.push(format(...args)) }
  console.log = sink
  console.info = sink
  console.warn = sink
  console.error = sink
  try {
    await run()
  } finally {
    Object.assign(console, saved)
  }
  return lines
}

test('parseX402Config: off unless enabled, names a bad pay-to or price, applies the defaults', () => {
  assert.deepEqual(parseX402Config({ x402Enabled: false, x402PayTo: PAY_TO }), { disabled: true })
  assert.deepEqual(parseX402Config({}), { disabled: true })
  assert.match((parseX402Config({ x402Enabled: true }) as { invalid: string }).invalid, /X402_PAY_TO/)
  // "0", "O", "I" and "l" are not base58 characters.
  assert.match((parseX402Config({ x402Enabled: true, x402PayTo: '0OIl0OIl0OIl0OIl0OIl0OIl0OIl0OIl' }) as { invalid: string }).invalid, /X402_PAY_TO/)
  assert.match((parseX402Config({ x402Enabled: true, x402PayTo: PAY_TO, x402PriceUsd: '0' }) as { invalid: string }).invalid, /X402_PRICE_USD/)
  assert.deepEqual(parseX402Config({ x402Enabled: true, x402PayTo: PAY_TO }), {
    network: NETWORK,
    payTo: PAY_TO,
    facilitatorUrl: 'https://x402.org/facilitator',
    priceUsd: '0.01',
    bazaarEnabled: false,
  })
  assert.equal((parseX402Config({ x402Enabled: true, x402PayTo: PAY_TO, x402BazaarEnabled: true }) as { bazaarEnabled: boolean }).bazaarEnabled, true)
})

test('loadApiConfig reads the X402_* values only when X402_ENABLED is exactly true', () => {
  const base = { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', JUP_API_KEY: 'j' }
  const off = loadApiConfig({ ...base, X402_ENABLED: '1', X402_PAY_TO: PAY_TO })
  assert.equal(off.x402Enabled, false)
  assert.equal(off.x402PayTo, undefined)
  const on = loadApiConfig({ ...base, X402_ENABLED: 'true', X402_PAY_TO: ` ${PAY_TO} ` })
  assert.equal(on.x402Enabled, true)
  assert.equal(on.x402PayTo, PAY_TO)
  // X402_BAZAAR_ENABLED (#990) is read only when X402_ENABLED is on, and only the exact value `true` counts.
  assert.equal(on.x402BazaarEnabled, false)
  assert.equal(loadApiConfig({ ...base, X402_ENABLED: 'true', X402_PAY_TO: PAY_TO, X402_BAZAAR_ENABLED: 'true' }).x402BazaarEnabled, true)
  assert.equal(loadApiConfig({ ...base, X402_ENABLED: 'true', X402_PAY_TO: PAY_TO, X402_BAZAAR_ENABLED: '1' }).x402BazaarEnabled, false)
  assert.equal(loadApiConfig({ ...base, X402_BAZAAR_ENABLED: 'true' }).x402BazaarEnabled, undefined)
})

test('GET /x402/v1 is free and lists exactly the four public resources with public columns and buyer filters', async () => {
  const { app, facilitator, upstream } = buildApp()
  const res = await app.request('/x402/v1')
  assert.equal(res.status, 200)
  const body = await res.json() as { resources: Array<{ name: string; columns: string[]; filters: string[] }> }
  assert.deepEqual(body.resources.map((r) => r.name), RESOURCES)
  const entities = body.resources[0]
  assert.deepEqual(entities.columns, ['id', 'slug', 'name', 'type', 'aliases', 'summary', 'updated_at'])
  assert.deepEqual(entities.filters, ['since', 'until', 'limit', 'cursor', 'order', 'fields', 'type', 'q'])
  const analyst = body.resources[3]
  assert.ok(analyst.filters.includes('entity'))
  assert.ok(!analyst.filters.includes('decision'), 'buyers cannot filter on the fixed decision')
  assert.equal(upstream.length, 0)
  assert.equal(facilitator.verifies, 0)
})

test('each public resource without a payment returns 402 with a decodable PAYMENT-REQUIRED for devnet USDC', async () => {
  const { app, facilitator, upstream } = buildApp()
  for (const name of RESOURCES) {
    const res = await app.request(`/x402/v1/${name}`)
    assert.equal(res.status, 402, name)
    assert.equal(res.headers.get('cache-control'), 'no-store', name)
    const required = decodeHeader(res.headers.get('PAYMENT-REQUIRED'))
    assert.equal(required.x402Version, 2)
    const accepted = required.accepts[0]
    assert.equal(accepted.scheme, 'exact', name)
    assert.equal(accepted.network, NETWORK, name)
    assert.equal(accepted.asset, USDC_DEVNET, name)
    assert.equal(accepted.amount, '10000', name)
    assert.equal(accepted.payTo, PAY_TO, name)
  }
  assert.equal(upstream.length, 0)
  assert.equal(facilitator.settles, 0)
})

test('an unknown resource is 404 without a payment and is never charged', async () => {
  const { app, facilitator, upstream } = buildApp()
  const res = await app.request('/x402/v1/signals')
  assert.equal(res.status, 404)
  assert.equal(upstream.length, 0)
  assert.equal(facilitator.verifies, 0)
})

test('a valid payment returns the engine body with PAYMENT-RESPONSE and settles exactly once', async () => {
  const { app, facilitator } = buildApp()
  const c = await challenge(app, '/x402/v1/entities')
  const res = await paid(app, '/x402/v1/entities', paymentHeader(c, 'once'))
  assert.equal(res.status, 200)
  const body = await res.json() as { entities: Array<Record<string, unknown>> }
  assert.equal(body.entities[0].slug, 'aave')
  assert.equal(decodeHeader(res.headers.get('PAYMENT-RESPONSE')).success, true)
  assert.equal(facilitator.settles, 1)
  assert.equal(res.headers.get('cache-control'), 'no-store')
})

test('each public resource sends its fixed param upstream and only the public select columns', async () => {
  const { app, upstream } = buildApp()
  const fixed: Record<string, [string, string]> = {
    entities: ['entities', 'status=eq.active'],
    'entity-items': ['entity_items', 'status=eq.active'],
    'latest-updates': ['latest_updates', 'visibility=eq.live'],
    analyst: ['decisions', 'decision=eq.keep'],
  }
  for (const name of RESOURCES) {
    const c = await challenge(app, `/x402/v1/${name}`)
    const res = await paid(app, `/x402/v1/${name}`, paymentHeader(c, `fixed-${name}`))
    assert.equal(res.status, 200, name)
    const call = upstream[upstream.length - 1]
    const [table, param] = fixed[name]
    assert.equal(call.table, table, name)
    assert.ok(call.url.searchParams.toString().includes(param), `${name} upstream has ${param}`)
    assert.ok(!call.url.searchParams.get('select')?.includes('status'), `${name} select omits internal status`)
  }
  const entities = upstream.find((u) => u.table === 'entities')!
  assert.equal(entities.url.searchParams.get('select'), 'id,slug,name,type,aliases,summary,updated_at')
  const decisions = upstream.find((u) => u.table === 'decisions')!
  assert.equal(decisions.url.searchParams.get('targets'), 'neq.[]', 'analyst only sells decisions that name an entity')
  const items = upstream.find((u) => u.table === 'entity_items')!
  assert.ok(items.url.searchParams.get('select')?.includes('entity:entities!entity_items_main_entity_id_fkey(slug,name)'))
})

test('a paid call with a bad query returns 400, is not settled, and the same payment works after a fix', async () => {
  const { app, facilitator, upstream } = buildApp()
  const c = await challenge(app, '/x402/v1/entities')
  const header = paymentHeader(c, 'retry')
  const bad = await paid(app, '/x402/v1/entities?status=retired', header)
  assert.equal(bad.status, 400)
  const badFields = await paid(app, '/x402/v1/entities?fields=last_error', header)
  assert.equal(badFields.status, 400)
  assert.equal(facilitator.settles, 0)
  assert.equal(upstream.length, 0)
  // The reservation was released on the 400, so the corrected call with the same payment settles.
  const fixed = await paid(app, '/x402/v1/entities?limit=5', header)
  assert.equal(fixed.status, 200)
  assert.equal(facilitator.settles, 1)
})

test('an invalid payment returns 402, never 500, and a payment the facilitator rejects is not settled', async () => {
  const facilitator = fakeFacilitator()
  const { app } = buildApp({ facilitator })
  const garbage = await paid(app, '/x402/v1/entities', 'not-a-real-payment!!')
  assert.equal(garbage.status, 402)
  const notJson = await paid(app, '/x402/v1/entities', Buffer.from('not json at all').toString('base64'))
  assert.equal(notJson.status, 402)
  assert.ok(notJson.headers.get('PAYMENT-REQUIRED'))

  const c = await challenge(app, '/x402/v1/entities')
  const header = paymentHeader(c, 'rejected')
  facilitator.isValid = false
  const rejected = await paid(app, '/x402/v1/entities', header)
  assert.equal(rejected.status, 402)
  assert.equal(facilitator.settles, 0)
  // The rejected verify released its reservation, so the same payment works once the facilitator accepts it.
  facilitator.isValid = true
  const accepted = await paid(app, '/x402/v1/entities', header)
  assert.equal(accepted.status, 200)
  assert.equal(facilitator.settles, 1)
})

test('the same payment sent twice is settled at most once; the replay gets a 402 and no data', async () => {
  const { app, facilitator } = buildApp()
  const c = await challenge(app, '/x402/v1/entities')
  const header = paymentHeader(c, 'twice')
  const first = await paid(app, '/x402/v1/entities', header)
  assert.equal(first.status, 200)
  const replay = await paid(app, '/x402/v1/entities', header)
  assert.equal(replay.status, 402)
  assert.ok(replay.headers.get('PAYMENT-REQUIRED'))
  assert.equal(facilitator.settles, 1)
})

test('two identical payments in flight at once: one is served, the other is refused', async () => {
  const { app, facilitator } = buildApp()
  const c = await challenge(app, '/x402/v1/entities')
  const header = paymentHeader(c, 'concurrent')
  const [a, b] = await Promise.all([
    paid(app, '/x402/v1/entities', header),
    paid(app, '/x402/v1/entities', header),
  ])
  assert.deepEqual([a.status, b.status].sort(), [200, 402])
  assert.equal(facilitator.settles, 1)
})

test('a paid call whose upstream read fails returns 502 and is not settled', async () => {
  const { app, facilitator } = buildApp({ upstreamStatus: 500 })
  const c = await challenge(app, '/x402/v1/entities')
  const res = await paid(app, '/x402/v1/entities', paymentHeader(c, 'down'))
  assert.equal(res.status, 502)
  assert.deepEqual(await res.json(), { error: 'Upstream read failed' })
  assert.equal(facilitator.settles, 0)
})

test('the prefix sends access-control-expose-headers for PAYMENT-REQUIRED and PAYMENT-RESPONSE', async () => {
  const { app } = buildApp()
  const origin = { Origin: 'https://buyer.example' }
  const unpaid = await app.request('/x402/v1/entities', { headers: origin })
  assert.equal(unpaid.status, 402)
  const c = await challenge(app, '/x402/v1/entities')
  const ok = await paid(app, '/x402/v1/entities', paymentHeader(c, 'cors'), { headers: origin })
  assert.equal(ok.status, 200)
  for (const res of [unpaid, ok]) {
    const exposed = (res.headers.get('access-control-expose-headers') ?? '').toLowerCase().split(',').map((h) => h.trim())
    assert.ok(exposed.includes('payment-required'))
    assert.ok(exposed.includes('payment-response'))
  }
})

test('no log line carries a buyer query value, a payment header value or a key', async () => {
  const { app, lines: x402Lines } = buildApp({ upstreamStatus: 500 })
  const c = await challenge(app, '/x402/v1/entities')
  const lines = await captureLogs(async () => {
    await paid(app, '/x402/v1/entities?q=BUYERQUERYMARK', paymentHeader(c, 'logs'))
    await paid(app, '/x402/v1/entities', Buffer.from('PAYHDRMARK not json').toString('base64'))
  })
  // Six-character prefixes: a leaked fragment of either value (V8 quotes about ten characters
  // of a JSON parse error) would show up as one of these.
  const joined = [...lines, ...x402Lines].join('\n')
  assert.ok(x402Lines.length > 0, 'the #991 log lines were written')
  assert.ok(!joined.includes('BUYERQ'))
  assert.ok(!joined.includes('PAYHDR'))
  assert.ok(!joined.includes('service-role-key'), 'the service role key is never logged')
})

test('a settled call writes exactly one paid line with resource, amount, network, payer, tx, rows and ms', async () => {
  const { app, lines } = buildApp({ rows: 2 })
  const c = await challenge(app, '/x402/v1/entities')
  lines.splice(0)
  const res = await paid(app, '/x402/v1/entities', paymentHeader(c, 'paid-line'))
  assert.equal(res.status, 200)
  assert.equal(lines.length, 1, lines.join('\n'))
  assert.match(
    lines[0],
    new RegExp(`^\\[x402\\] paid resource=entities amount_usd=0\\.01 network=${NETWORK} payer=${PAYER} tx=fake-sig-1 rows=2 ms=\\d+$`),
  )
})

test('a 402 without a payment writes one unpaid line with reason missing', async () => {
  const { app, lines } = buildApp()
  const res = await app.request('/x402/v1/analyst')
  assert.equal(res.status, 402)
  assert.deepEqual(lines, ['[x402] unpaid resource=analyst reason=missing'])
})

test('a malformed PAYMENT-SIGNATURE writes one unpaid line with reason invalid', async () => {
  const { app, lines } = buildApp()
  const res = await paid(app, '/x402/v1/entities', 'not-a-real-payment!!')
  assert.equal(res.status, 402)
  assert.deepEqual(lines, ['[x402] unpaid resource=entities reason=invalid'])
})

test('a payment the facilitator rejects writes one unpaid line with reason invalid and no paid line', async () => {
  const facilitator = fakeFacilitator()
  const { app, lines } = buildApp({ facilitator })
  const c = await challenge(app, '/x402/v1/entities')
  lines.splice(0)
  facilitator.isValid = false
  const res = await paid(app, '/x402/v1/entities', paymentHeader(c, 'rejected-line'))
  assert.equal(res.status, 402)
  assert.deepEqual(lines, ['[x402] unpaid resource=entities reason=invalid'])
})

test('a paid call with a bad query writes one failed line with the status and no paid line', async () => {
  const { app, lines } = buildApp()
  const c = await challenge(app, '/x402/v1/entities')
  lines.splice(0)
  const header = paymentHeader(c, 'bad-query-line')
  const bad = await paid(app, '/x402/v1/entities?status=retired', header)
  assert.equal(bad.status, 400)
  assert.deepEqual(lines, ['[x402] failed resource=entities status=400'])
  // The same payment then settles and writes its own paid line; nothing was logged twice.
  lines.splice(0)
  assert.equal((await paid(app, '/x402/v1/entities?limit=5', header)).status, 200)
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^\[x402\] paid resource=entities .* tx=fake-sig-1 /)
})

test('a paid call whose upstream read fails writes one failed line with status 502 and no paid line', async () => {
  const { app, lines } = buildApp({ upstreamStatus: 500 })
  const c = await challenge(app, '/x402/v1/entities')
  lines.splice(0)
  const res = await paid(app, '/x402/v1/entities', paymentHeader(c, 'upstream-line'))
  assert.equal(res.status, 502)
  assert.deepEqual(lines, ['[x402] failed resource=entities status=502'])
})

test('the resource name comes from the path and the buyer query never reaches the line', async () => {
  const { app, lines } = buildApp()
  const c = await challenge(app, '/x402/v1/entities')
  lines.splice(0)
  const res = await paid(app, '/x402/v1/entities?q=SECRETQUERY', paymentHeader(c, 'query-line'))
  assert.equal(res.status, 200)
  assert.equal(lines.length, 1)
  assert.ok(lines[0].includes(' resource=entities '))
  assert.ok(!lines.join('\n').includes('SECRETQUERY'))
})

test('the free index and an unknown resource write no line', async () => {
  const { app, lines } = buildApp()
  assert.equal((await app.request('/x402/v1')).status, 200)
  assert.equal((await app.request('/x402/v1/signals')).status, 404)
  assert.deepEqual(lines, [])
})

test('two identical payments in flight: one paid line and one unpaid invalid line', async () => {
  const { app, lines } = buildApp()
  const c = await challenge(app, '/x402/v1/entities')
  lines.splice(0)
  const header = paymentHeader(c, 'concurrent-line')
  await Promise.all([paid(app, '/x402/v1/entities', header), paid(app, '/x402/v1/entities', header)])
  assert.equal(lines.filter((l) => l.includes(' paid ')).length, 1, lines.join('\n'))
  assert.equal(lines.filter((l) => l === '[x402] unpaid resource=entities reason=invalid').length, 1, lines.join('\n'))
  assert.equal(lines.length, 2)
})

test('concurrent paid calls to two resources each log their own resource name', async () => {
  const { app, lines } = buildApp({ rows: 3 })
  const entities = await challenge(app, '/x402/v1/entities')
  const analyst = await challenge(app, '/x402/v1/analyst')
  lines.splice(0)
  await Promise.all([
    paid(app, '/x402/v1/entities', paymentHeader(entities, 'multi-a')),
    paid(app, '/x402/v1/analyst', paymentHeader(analyst, 'multi-b')),
  ])
  assert.equal(lines.length, 2, lines.join('\n'))
  assert.ok(lines.some((l) => /^\[x402\] paid resource=entities .* rows=3 ms=\d+$/.test(l)), lines.join('\n'))
  assert.ok(lines.some((l) => /^\[x402\] paid resource=analyst .* rows=3 ms=\d+$/.test(l)), lines.join('\n'))
})

test('with no log option the lines go to console.log', async () => {
  const root = new Hono()
  root.route('/x402/v1', createX402Routes({
    network: NETWORK,
    payTo: PAY_TO,
    facilitatorUrl: 'https://facilitator.invalid',
    priceUsd: '0.01',
    bazaarEnabled: false,
    supabaseUrl: 'https://project.supabase.co',
    serviceRoleKey: 'service-role-key',
    facilitator: fakeFacilitator(),
    fetchImpl: (async () => Response.json([ROW])) as typeof fetch,
  }))
  const lines = await captureLogs(async () => {
    await root.request('/x402/v1/entities')
  })
  assert.deepEqual(lines, ['[x402] unpaid resource=entities reason=missing'])
})

test('the public resource list is the four resources from the #988 table', () => {
  assert.deepEqual(PUBLIC_ATLAS_RESOURCES.map((r) => r.name), RESOURCES)
  assert.deepEqual(PUBLIC_ATLAS_RESOURCES.map((r) => r.fixed), [
    { status: 'eq.active' },
    { status: 'eq.active' },
    { visibility: 'eq.live' },
    { decision: 'eq.keep', targets: 'neq.[]' },
  ])
})

test('behind the TLS proxy the 402 resource url uses the forwarded https scheme and host, and keeps the query', async () => {
  const { app } = buildApp()
  const res = await app.request('http://127.0.0.1:3000/x402/v1/entities?limit=2', { headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'api.myboon.tech' } })
  assert.equal(res.status, 402)
  const required = decodeHeader(res.headers.get('PAYMENT-REQUIRED')) as { resource: { url: string } }
  assert.equal(required.resource.url, 'https://api.myboon.tech/x402/v1/entities?limit=2')
})

test('behind the TLS proxy the menu links use the forwarded https scheme and host', async () => {
  const { app } = buildApp()
  const res = await app.request('http://127.0.0.1:3000/x402/v1', { headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'api.myboon.tech' } })
  const body = await res.json() as { guide: string }
  assert.equal(body.guide, 'https://api.myboon.tech/x402/v1/guide.md')
})

test('GET /x402/v1 is free and returns the #990 menu with payment details and each resource price, description and example', async () => {
  const { app, facilitator, upstream } = buildApp()
  const res = await app.request('https://api.test/x402/v1')
  assert.equal(res.status, 200)
  const body = await res.json() as { name: string; guide: string; payment: Record<string, unknown>; resources: Array<Record<string, unknown>> }
  assert.equal(body.name, 'MyBoon')
  assert.equal(body.guide, 'https://api.test/x402/v1/guide.md')
  assert.deepEqual(body.payment, { x402Version: 2, scheme: 'exact', network: NETWORK, asset: USDC_DEVNET, payTo: PAY_TO })
  assert.deepEqual(body.resources.map((r) => r.name), RESOURCES)
  const entities = body.resources[0]
  assert.deepEqual(Object.keys(entities), ['name', 'description', 'priceUsd', 'sort', 'columns', 'filters', 'example'])
  assert.equal(entities.description, PRICING.entities.description)
  assert.equal(entities.priceUsd, 0.01)
  assert.equal(entities.sort, 'updated_at')
  assert.equal(entities.example, 'https://api.test/x402/v1/entities?since=24h&limit=10')
  assert.equal(upstream.length, 0)
  assert.equal(facilitator.verifies, 0)
})

test('GET /x402/v1/guide.md is free, text/markdown, with the origin, network and prices filled in, sections in order', async () => {
  const { app, facilitator, upstream, lines } = buildApp()
  const res = await app.request('https://api.test/x402/v1/guide.md')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('content-type'), 'text/markdown; charset=utf-8')
  const text = await res.text()
  assert.doesNotMatch(text, /\{\{/, 'no placeholder is left')
  assert.ok(text.includes('https://api.test/x402/v1'))
  assert.ok(text.includes(NETWORK))
  assert.ok(text.includes('`entities` ($0.01 per call)'))
  assert.ok(text.includes('- `entities`: `type`, `q`'), 'each resource lists its filters')
  const headings = ['## What MyBoon sells', '## How to pay', '## Query parameters', '## Client example', '## Failed reads', '## The command-line client']
  const positions = headings.map((h) => text.indexOf(h))
  assert.ok(positions.every((p) => p >= 0), 'every section is present')
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), 'sections are in order')
  const code = text.split('```ts')[1].split('```')[0].trim().split('\n')
  assert.ok(code.length <= 15, `client example is ${code.length} lines`)
  assert.match(text, /x402:pay/)
  assert.equal(upstream.length, 0)
  assert.equal(facilitator.verifies, 0)
  assert.deepEqual(lines, [])
})

test('GET /x402/v1/openapi.json is free, OpenAPI 3.1, for the request origin, one operation per resource', async () => {
  const { app, facilitator, lines } = buildApp()
  const res = await app.request('https://api.test/x402/v1/openapi.json')
  assert.equal(res.status, 200)
  const doc = await res.json() as { openapi: string; servers: unknown; paths: Record<string, { get: { responses: Record<string, unknown> } }> }
  assert.equal(doc.openapi, '3.1.0')
  assert.deepEqual(doc.servers, [{ url: 'https://api.test' }])
  assert.deepEqual(Object.keys(doc.paths), RESOURCES.map((n) => `/x402/v1/${n}`))
  for (const path of Object.keys(doc.paths)) assert.ok(doc.paths[path].get.responses['402'], path)
  assert.equal(facilitator.verifies, 0)
  assert.deepEqual(lines, [])
})

test('the menu, guide and OpenAPI file write no log line and are never checked for payment', async () => {
  const { app, facilitator, lines } = buildApp()
  for (const path of ['/x402/v1', '/x402/v1/guide.md', '/x402/v1/openapi.json']) {
    assert.equal((await app.request(path)).status, 200, path)
  }
  assert.equal(facilitator.verifies, 0)
  assert.deepEqual(lines, [])
})

test('each paid 402 carries its own description and mimeType application/json', async () => {
  const { app } = buildApp()
  for (const name of RESOURCES) {
    const res = await app.request(`/x402/v1/${name}`)
    const required = decodeHeader(res.headers.get('PAYMENT-REQUIRED'))
    assert.equal(required.resource.description, PRICING[name].description, name)
    assert.equal(required.resource.mimeType, 'application/json', name)
  }
})

test('a table price wins; a table entry without a price, or a missing entry, uses X402_PRICE_USD', async () => {
  const { app } = buildApp({
    priceUsd: '0.02',
    pricing: {
      entities: { priceUsd: '0.05', description: PRICING.entities.description },
      'entity-items': PRICING['entity-items'],
      'latest-updates': PRICING['latest-updates'],
    },
  })
  assert.equal((await challenge(app, '/x402/v1/entities')).accepted.amount, '50000')
  assert.equal((await challenge(app, '/x402/v1/entity-items')).accepted.amount, '20000')
  const analyst = await challenge(app, '/x402/v1/analyst')
  assert.equal(analyst.accepted.amount, '20000')
  assert.equal(analyst.resource.description, 'Atlas analyst')
})

test('a zero table price writes one warning, that resource is 404 and never served, and the others still answer 402', async () => {
  let built!: ReturnType<typeof buildApp>
  const warnings = await captureLogs(async () => {
    built = buildApp({ pricing: { ...PRICING, entities: { priceUsd: '0', description: 'x' } } })
  })
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /^\[x402\] price for entities/)
  const { app, upstream } = built
  assert.equal((await app.request('/x402/v1/entities')).status, 404)
  assert.equal(upstream.length, 0)
  for (const name of ['entity-items', 'latest-updates', 'analyst']) {
    assert.equal((await app.request(`/x402/v1/${name}`)).status, 402, name)
  }
  const menu = await (await app.request('/x402/v1')).json() as { resources: Array<{ name: string }> }
  assert.deepEqual(menu.resources.map((r) => r.name), ['entity-items', 'latest-updates', 'analyst'])
  const openapi = await (await app.request('/x402/v1/openapi.json')).json() as { paths: Record<string, unknown> }
  assert.ok(!('/x402/v1/entities' in openapi.paths))
})

test('the Bazaar discovery extension is declared on the 402 only when X402_BAZAAR_ENABLED is on', async () => {
  const off = buildApp()
  const offRequired = decodeHeader((await off.app.request('/x402/v1/entities')).headers.get('PAYMENT-REQUIRED'))
  assert.equal(offRequired.extensions, undefined)
  const on = buildApp({ bazaarEnabled: true })
  const onRequired = decodeHeader((await on.app.request('/x402/v1/entities')).headers.get('PAYMENT-REQUIRED'))
  assert.ok(onRequired.extensions?.bazaar, 'bazaar extension present')
  assert.equal(onRequired.extensions.bazaar.info.input.type, 'http')
})
