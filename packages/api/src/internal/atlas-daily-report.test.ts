import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  buildReport,
  createAtlasReader,
  defaultReportDate,
  parseCliArgs,
  parseReportDate,
  renderMarkdown,
  runDailyReport,
  type DailyReport,
} from './atlas-daily-report.js'

const KEY = 'secret-report-key-'.padEnd(48, 'x')
const BASE = 'http://localhost:3000'
// 2026-12-01 in IST is 2026-11-30T18:30Z to 2026-12-01T18:30Z. The run is 7 AM IST on Dec 2.
const NOW = new Date('2026-12-02T01:30:00.000Z')
const DAY = '2026-12-01'

const at = (hhmmUtc: string, day = '2026-12-01') => `${day}T${hhmmUtc}:00.000Z`

const SIGNALS = [
  { signal_id: 's1', source: 'x', type: 'post', status: 'analysed', created_at: at('03:00'), text: 'Aave governance vote passes\nmore text', link: 'https://x.test/1', unusual_score: 0.9 },
  { signal_id: 's2', source: 'x', type: 'post', status: 'written', created_at: at('04:00'), text: 'Aave v4 launch date https://x.test/2', link: null, unusual_score: 0.8 },
  { signal_id: 's3', source: 'x', type: 'post', status: 'analysed', created_at: at('05:00'), text: 'Aave treasury move', link: null, unusual_score: 0.7 },
  { signal_id: 's4', source: 'rss', type: 'news', status: 'parked', created_at: at('06:00'), text: 'Fed holds rates', link: null, unusual_score: 0.5 },
  { signal_id: 's5', source: 'rss', type: 'news', status: 'dead', created_at: at('07:00'), text: 'Old story', link: null, unusual_score: null },
  { signal_id: 's6', source: 'chain', type: 'onchain_event', status: 'received', created_at: at('08:00'), text: 'Whale transfer', link: null, unusual_score: 0.1 },
  // Outside the day: must not be counted.
  { signal_id: 'old', source: 'x', type: 'post', status: 'analysed', created_at: at('18:29', '2026-11-30'), text: 'yesterday late', link: null, unusual_score: 1 },
  { signal_id: 'next', source: 'x', type: 'post', status: 'analysed', created_at: at('18:30', '2026-12-01'), text: 'tomorrow IST', link: null, unusual_score: 1 },
]
const target = (entity: string, note = `note about ${entity}`) => ({ entity, note, angle: 'new_story' })
const DECISIONS = [
  { id: 'd1', signal_id: 's1', decision: 'keep', em_status: 'story', targets: [target('aave')], created_at: at('03:10') },
  { id: 'd2', signal_id: 's2', decision: 'keep', em_status: 'pending', targets: [target('aave')], created_at: at('04:10') },
  { id: 'd3', signal_id: 's3', decision: 'keep', em_status: 'pending', targets: [target('aave'), target('lido')], created_at: at('05:10') },
  { id: 'd4', signal_id: 's4', decision: 'keep', em_status: 'parked', targets: [], created_at: at('06:10') },
  { id: 'd5', signal_id: 's5', decision: 'ignore', em_status: 'none', targets: null, created_at: at('07:10') },
  // Previous day: aave 1 signal, lido 4 signals, ethereum 1.
  { id: 'p1', signal_id: 'q1', decision: 'keep', em_status: 'story', targets: [target('aave')], created_at: at('03:00', '2026-11-30') },
  ...['q2', 'q3', 'q4', 'q5'].map((id, i) => ({ id: `p${i + 2}`, signal_id: id, decision: 'keep', em_status: 'story', targets: [target('lido')], created_at: at('04:00', '2026-11-30') })),
]
const ITEMS = [
  { id: 'i1', title: 'Aave vote', angle: 'new_story', status: 'active', created_at: at('03:30'), entity_slug: 'aave', entity_name: 'Aave' },
  { id: 'i2', title: 'Aave v4', angle: 'existing_story', status: 'active', created_at: at('04:30'), entity_slug: 'aave', entity_name: 'Aave' },
]
const ENTITIES = [
  { id: 'e1', slug: 'aave', name: 'Aave', type: 'protocol', status: 'active', created_at: '2026-01-01T00:00:00.000Z' },
  { id: 'e2', slug: 'new-thing', name: 'New Thing', type: 'topic', status: 'proposed', created_at: at('09:00') },
]
const UPDATES = [
  { id: 'u1', headline: 'Aave ships v4', what_happened: 'Aave shipped v4.', visibility: 'live', published_at: at('10:00'), created_at: at('10:00'), entity_slug: 'aave', entity_name: 'Aave' },
  { id: 'u2', headline: 'Hidden one', what_happened: null, visibility: 'hidden', published_at: null, created_at: at('11:00'), entity_slug: 'lido', entity_name: 'Lido' },
]

interface Call { url: URL; method: string; auth: string | undefined }

/** An in-memory API: filters by since/until on created_at-like columns and pages with cursors. */
function fakeApi(opts: { fail?: (resource: string, n: number) => Response | undefined; pageSize?: number } = {}) {
  const calls: Call[] = []
  const seen = new Map<string, number>()
  const data: Record<string, { key: string; rows: Array<Record<string, unknown>> }> = {
    signals: { key: 'signals', rows: SIGNALS },
    analyst: { key: 'decisions', rows: DECISIONS },
    'entity-items': { key: 'items', rows: ITEMS },
    entities: { key: 'entities', rows: ENTITIES },
    'latest-updates': { key: 'latestUpdates', rows: UPDATES },
  }
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const headers = (init?.headers ?? {}) as Record<string, string>
    calls.push({ url, method: init?.method ?? 'GET', auth: headers.Authorization })
    const resource = url.pathname.replace('/internal/atlas/', '')
    const count = (seen.get(resource) ?? 0) + 1
    seen.set(resource, count)
    const failure = opts.fail?.(resource, count)
    if (failure) return failure
    const spec = data[resource]
    if (!spec) return new Response(JSON.stringify({ error: 'Unknown resource' }), { status: 404 })
    const since = url.searchParams.get('since')
    const until = url.searchParams.get('until')
    const limit = Math.min(Number(url.searchParams.get('limit')), opts.pageSize ?? 200)
    const stamp = (r: Record<string, unknown>) => Date.parse(String(r.created_at))
    const rows = spec.rows
      .filter((r) => (since === null || stamp(r) >= Date.parse(since)) && (until === null || stamp(r) <= Date.parse(until)))
      .sort((a, b) => stamp(b) - stamp(a) || String(b.id ?? b.signal_id).localeCompare(String(a.id ?? a.signal_id)))
    const offset = Number(url.searchParams.get('cursor') ?? 0)
    const page = rows.slice(offset, offset + limit)
    const nextCursor = offset + limit < rows.length ? String(offset + limit) : null
    return new Response(JSON.stringify({ [spec.key]: page, nextCursor }), { status: 200 })
  }) as typeof fetch
  return { calls, fetchImpl }
}

function ioFor(api: ReturnType<typeof fakeApi>, extra: { maxPages?: number } = {}) {
  const out: string[] = []
  const err: string[] = []
  const sleeps: number[] = []
  return {
    out, err, sleeps,
    io: {
      stdout: (s: string) => out.push(s),
      stderr: (s: string) => err.push(s),
      fetchImpl: api.fetchImpl,
      now: () => NOW,
      sleep: async (ms: number) => { sleeps.push(ms) },
      ...extra,
    },
  }
}

async function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'atlas-report-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

test('dates: IST day window, default is yesterday in IST, bad dates are rejected', () => {
  const w = parseReportDate(DAY)
  assert.ok(w)
  assert.equal(new Date(w.startMs).toISOString(), '2026-11-30T18:30:00.000Z')
  assert.equal(new Date(w.endMs).toISOString(), '2026-12-01T18:30:00.000Z')
  assert.equal(defaultReportDate(NOW), '2026-12-01')
  // 00:30 IST on Dec 2 is still "yesterday = Dec 1".
  assert.equal(defaultReportDate(new Date('2026-12-01T19:00:00.000Z')), '2026-12-01')
  assert.equal(parseReportDate('2026-02-31'), null)
  assert.equal(parseReportDate('2026-1-1'), null)
  assert.equal(parseReportDate('nope'), null)
})

test('parseCliArgs', () => {
  assert.deepEqual(parseCliArgs(['--date', DAY, '--dry-run']), { kind: 'ok', date: DAY, outDir: undefined, dryRun: true })
  assert.equal(parseCliArgs(['--date']).kind, 'error')
  assert.equal(parseCliArgs(['--wat']).kind, 'error')
  assert.equal(parseCliArgs(['--help']).kind, 'help')
})

test('reader pages with limit 200 and a cursor until done, GET only, key as bearer', async () => {
  const api = fakeApi({ pageSize: 2 })
  const reader = createAtlasReader({ baseUrl: BASE, key: KEY, fetchImpl: api.fetchImpl })
  const { z } = await import('zod')
  const result = await reader.fetchAll({ resource: 'signals', responseKey: 'signals', row: z.object({ signal_id: z.string() }), params: { since: '2026-11-30T18:30:00.000Z', until: '2026-12-01T18:29:59.999Z' } })
  assert.equal(result.rows.length, 6)
  assert.equal(result.requests, 3)
  assert.equal(result.truncated, false)
  for (const c of api.calls) {
    assert.equal(c.method, 'GET')
    assert.equal(c.auth, `Bearer ${KEY}`)
    assert.equal(c.url.searchParams.get('limit'), '200')
  }
})

test('reader stops at the page cap and says so', async () => {
  const api = fakeApi({ pageSize: 2 })
  const reader = createAtlasReader({ baseUrl: BASE, key: KEY, fetchImpl: api.fetchImpl, maxPages: 2 })
  const { z } = await import('zod')
  const result = await reader.fetchAll({ resource: 'signals', responseKey: 'signals', row: z.object({ signal_id: z.string() }), params: {} })
  assert.equal(result.truncated, true)
  assert.equal(result.rows.length, 4)
})

test('buildReport: totals, ranking, trend and examples', () => {
  const report = buildReport({
    window: parseReportDate(DAY)!, now: NOW,
    signals: SIGNALS, decisions: DECISIONS, items: ITEMS, entities: ENTITIES, latestUpdates: UPDATES,
    truncated: [], requests: 5,
  })
  assert.equal(report.schema_version, 1)
  assert.deepEqual(
    { total: report.totals.signals.total, analysed: report.totals.signals.analysed, parked: report.totals.signals.parked, dead: report.totals.signals.dead, waiting: report.totals.signals.waiting },
    { total: 6, analysed: 3, parked: 1, dead: 1, waiting: 1 },
  )
  assert.deepEqual(
    { total: report.totals.decisions.total, keep: report.totals.decisions.keep, ignore: report.totals.decisions.ignore, withEntity: report.totals.decisions.keep_with_entity },
    { total: 5, keep: 4, ignore: 1, withEntity: 3 },
  )
  assert.deepEqual(report.totals.entity_items, { total: 2, by_angle: { existing_story: 1, new_story: 1 } })
  assert.deepEqual(report.totals.latest_updates, { total: 2, published: 1 })
  assert.equal(report.totals.new_entities.total, 1)

  const [aave, lido] = report.top_entities
  assert.equal(aave.slug, 'aave')
  assert.equal(aave.name, 'Aave')
  assert.deepEqual({ signals: aave.signals, prev: aave.previous_signals, change: aave.change, trend: aave.trend, items: aave.items }, { signals: 3, prev: 1, change: 2, trend: 'rising', items: 2 })
  assert.deepEqual({ signals: lido.signals, prev: lido.previous_signals, trend: lido.trend, name: lido.name }, { signals: 1, prev: 4, trend: 'cooling', name: 'Lido' })

  assert.deepEqual(report.latest_updates.map((u) => u.headline), ['Aave ships v4'])
  // Examples are kept signals with an entity, most unusual first; s1/s2/s3 all start with aave, so none is skipped but all fit.
  assert.deepEqual(report.example_signals.map((s) => s.signal_id), ['s1', 's2', 's3'])
  assert.equal(report.example_signals[1].headline, 'Aave v4 launch date')
  assert.ok(report.data_gaps.some((g) => g.includes('2 of 4 keep decisions were still waiting')))
  assert.ok(report.data_gaps.some((g) => g.includes('1 keep decisions named no entity')))
})

test('buildReport: examples spread across entities first, then fill, capped at 8', () => {
  const signals = Array.from({ length: 12 }, (_, i) => ({ signal_id: `x${i}`, source: 'x', type: 'post', status: 'analysed', created_at: at('03:00'), text: `headline ${i}`, link: null, unusual_score: 12 - i }))
  const decisions = signals.map((s, i) => ({ id: `d${i}`, signal_id: s.signal_id, decision: 'keep', targets: [{ entity: i < 3 ? 'aave' : `e${i}` }], created_at: at('03:10') }))
  const report = buildReport({ window: parseReportDate(DAY)!, now: NOW, signals, decisions, items: [], entities: [], latestUpdates: [], truncated: [], requests: 1 })
  // x0 (aave), then x3..x9 (one per other entity), x1 and x2 (aave again) would be next but the cap is 8.
  assert.deepEqual(report.example_signals.map((s) => s.signal_id), ['x0', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9'])
})

test('buildReport: trend rules', () => {
  const base = (cur: number, prev: number) => buildReport({
    window: parseReportDate(DAY)!, now: NOW, signals: [], items: [], entities: [], latestUpdates: [], truncated: [], requests: 1,
    decisions: [
      ...Array.from({ length: cur }, (_, i) => ({ id: `c${i}`, signal_id: `c${i}`, decision: 'keep', targets: [{ entity: 'x' }], created_at: at('03:00') })),
      ...Array.from({ length: prev }, (_, i) => ({ id: `p${i}`, signal_id: `p${i}`, decision: 'keep', targets: [{ entity: 'x' }], created_at: at('03:00', '2026-11-30') })),
    ],
  }).top_entities[0]?.trend
  assert.equal(base(5, 0), 'new')
  assert.equal(base(6, 4), 'rising')
  assert.equal(base(3, 2), 'steady') // 1.5x but only +1
  assert.equal(base(4, 4), 'steady')
  assert.equal(base(2, 4), 'cooling')
})

test('renderMarkdown has every section a content bot reads', () => {
  const report = buildReport({ window: parseReportDate(DAY)!, now: NOW, signals: SIGNALS, decisions: DECISIONS, items: ITEMS, entities: ENTITIES, latestUpdates: UPDATES, truncated: [], requests: 5 })
  const md = renderMarkdown(report)
  for (const heading of ['# MyBoon daily vibes report: 2026-12-01 (Tue)', '## Totals', '## Top entities by new signals', '## Latest updates published', '## Example signal headlines', '## Data gaps']) {
    assert.ok(md.includes(heading), heading)
  }
  assert.ok(md.includes('Window: 2026-12-01 00:00 to 2026-12-02 00:00 IST'))
  assert.ok(md.includes('| 1 | Aave (aave) | 3 | 1 | +2 | rising | 2 |'))
  assert.ok(md.includes('- Signals in: 6 (analysed 3, parked 1, dead 1, still waiting 1)'))
})

test('run: writes .md and .json, rerun overwrites, leaves no temp files, never logs the key', async () => {
  await withTmp(async (dir) => {
    const api = fakeApi()
    const first = ioFor(api)
    assert.equal(await runDailyReport(['--out-dir', dir], { ATLAS_REPORT_KEY: KEY, MYBOON_API_URL: BASE }, first.io), 0)
    assert.deepEqual((await readdir(dir)).sort(), [`${DAY}.json`, `${DAY}.md`])
    const json: DailyReport = JSON.parse(await readFile(join(dir, `${DAY}.json`), 'utf8'))
    assert.equal(json.schema_version, 1)
    assert.equal(json.date, DAY)
    assert.equal(json.totals.signals.total, 6)

    const second = ioFor(api)
    assert.equal(await runDailyReport(['--date', DAY, '--out-dir', dir], { ATLAS_REPORT_KEY: KEY, MYBOON_API_URL: BASE }, second.io), 0)
    assert.deepEqual((await readdir(dir)).sort(), [`${DAY}.json`, `${DAY}.md`])

    assert.ok(api.calls.length > 0 && api.calls.every((c) => c.method === 'GET'))
    for (const text of [...first.out, ...first.err, ...second.out, ...second.err, await readFile(join(dir, `${DAY}.md`), 'utf8'), JSON.stringify(json)]) {
      assert.ok(!text.includes(KEY))
    }
  })
})

test('run: defaults to localhost:3000 and reads the five resources', async () => {
  const api = fakeApi()
  const r = ioFor(api)
  assert.equal(await runDailyReport(['--dry-run'], { ATLAS_REPORT_KEY: KEY }, r.io), 0)
  assert.ok(api.calls.every((c) => c.url.origin === BASE))
  assert.deepEqual([...new Set(api.calls.map((c) => c.url.pathname))].sort(), ['/internal/atlas/analyst', '/internal/atlas/entities', '/internal/atlas/entity-items', '/internal/atlas/latest-updates', '/internal/atlas/signals'])
  assert.ok(r.out.join('').startsWith('# MyBoon daily vibes report: 2026-12-01'))
})

test('run: --dry-run writes nothing', async () => {
  await withTmp(async (dir) => {
    const r = ioFor(fakeApi())
    assert.equal(await runDailyReport(['--dry-run', '--out-dir', join(dir, 'out')], { ATLAS_REPORT_KEY: KEY }, r.io), 0)
    assert.deepEqual(await readdir(dir), [])
  })
})

test('run: a transient 503 is retried with backoff, then succeeds', async () => {
  const api = fakeApi({ fail: (resource, n) => (resource === 'signals' && n <= 2 ? new Response('{"error":"Upstream read failed"}', { status: 503 }) : undefined) })
  const r = ioFor(api)
  assert.equal(await runDailyReport(['--dry-run'], { ATLAS_REPORT_KEY: KEY }, r.io), 0)
  assert.deepEqual(r.sleeps, [1000, 2000])
})

test('run: API failure exits 1 and writes no files', async () => {
  await withTmp(async (dir) => {
    const api = fakeApi({ fail: (resource) => (resource === 'entities' ? new Response('{"error":"Upstream read failed"}', { status: 502 }) : undefined) })
    const r = ioFor(api)
    assert.equal(await runDailyReport(['--out-dir', dir], { ATLAS_REPORT_KEY: KEY }, r.io), 1)
    assert.deepEqual(await readdir(dir), [])
    assert.ok(r.err.join('').includes('gave up after 4 attempts'))
    assert.ok(!r.err.join('').includes(KEY))
  })
})

test('run: a rejected key fails at once with a plain message', async () => {
  const api = fakeApi({ fail: () => new Response('{"error":"Unauthorized"}', { status: 401 }) })
  const r = ioFor(api)
  assert.equal(await runDailyReport(['--dry-run'], { ATLAS_REPORT_KEY: KEY }, r.io), 1)
  assert.equal(api.calls.length, 1)
  assert.ok(r.err.join('').includes('key was rejected'))
  assert.ok(!r.err.join('').includes(KEY))
})

test('run: a network error is retried and then reported without leaking the key or url', async () => {
  const r = ioFor(fakeApi())
  r.io.fetchImpl = (async () => { throw new TypeError(`fetch failed ${KEY}`) }) as typeof fetch
  assert.equal(await runDailyReport(['--dry-run'], { ATLAS_REPORT_KEY: KEY }, r.io), 1)
  assert.ok(!r.err.join('').includes(KEY))
})

test('run: usage errors exit 2', async () => {
  const r = ioFor(fakeApi())
  assert.equal(await runDailyReport([], {}, r.io), 2) // no key
  assert.equal(await runDailyReport(['--date', '2026-13-01'], { ATLAS_REPORT_KEY: KEY }, r.io), 2)
  assert.equal(await runDailyReport(['--date', '2026-12-09'], { ATLAS_REPORT_KEY: KEY }, r.io), 2) // future
  assert.equal(await runDailyReport([], { ATLAS_REPORT_KEY: KEY, MYBOON_API_URL: 'ftp://x' }, r.io), 2)
  assert.equal(await runDailyReport(['--bogus'], { ATLAS_REPORT_KEY: KEY }, r.io), 2)
})

test('run: reporting today is allowed and flagged as partial', async () => {
  const r = ioFor(fakeApi())
  assert.equal(await runDailyReport(['--date', '2026-12-02', '--dry-run'], { ATLAS_REPORT_KEY: KEY }, r.io), 0)
  assert.ok(r.out.join('').includes('This day is not over yet'))
})
