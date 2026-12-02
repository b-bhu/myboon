import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

/**
 * Daily "vibes" report for the content producer. Reads yesterday (IST) from the internal
 * Atlas read API (GET only, a `read` key) and writes <OUT_DIR>/<YYYY-MM-DD>.md and .json.
 * Entry point: scripts/atlas-daily-report.ts. Docs: docs/DEPLOY.md, "Daily vibes report".
 */

export const REPORT_SCHEMA_VERSION = 1

const IST_OFFSET_MS = 330 * 60_000
const DAY_MS = 86_400_000
const PAGE_LIMIT = 200
const MAX_PAGES = 100
const MAX_ATTEMPTS = 4
const REQUEST_TIMEOUT_MS = 30_000
const TOP_ENTITIES = 10
const EXAMPLE_SIGNALS = 8
const MAX_LATEST_UPDATES = 100
const MARKDOWN_LATEST_UPDATES = 20
const MAX_NEW_ENTITIES = 20
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const DEFAULT_BASE_URL = 'http://localhost:3000'

// ---------------------------------------------------------------------------
// Boundary schemas: only the fields the report uses; everything else is dropped.

const signalSchema = z.object({
  signal_id: z.string(),
  source: z.string().nullish(),
  type: z.string().nullish(),
  status: z.string(),
  created_at: z.string(),
  text: z.string().nullish(),
  link: z.string().nullish(),
  unusual_score: z.number().nullish(),
})
const targetSchema = z.object({
  entity: z.string().nullish(),
  note: z.string().nullish(),
  angle: z.string().nullish(),
})
const decisionSchema = z.object({
  id: z.string(),
  signal_id: z.string(),
  decision: z.string(),
  em_status: z.string().nullish(),
  targets: z.array(targetSchema).nullish(),
  created_at: z.string(),
})
const itemSchema = z.object({
  id: z.string(),
  title: z.string().nullish(),
  angle: z.string().nullish(),
  status: z.string().nullish(),
  created_at: z.string(),
  entity_slug: z.string().nullish(),
  entity_name: z.string().nullish(),
})
const entitySchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string().nullish(),
  type: z.string().nullish(),
  status: z.string().nullish(),
  created_at: z.string(),
})
const latestUpdateSchema = z.object({
  id: z.string(),
  headline: z.string().nullish(),
  what_happened: z.string().nullish(),
  visibility: z.string().nullish(),
  published_at: z.string().nullish(),
  created_at: z.string(),
  entity_slug: z.string().nullish(),
  entity_name: z.string().nullish(),
})

type Signal = z.infer<typeof signalSchema>
type Decision = z.infer<typeof decisionSchema>
type Item = z.infer<typeof itemSchema>
type Entity = z.infer<typeof entitySchema>
type LatestUpdate = z.infer<typeof latestUpdateSchema>

// ---------------------------------------------------------------------------
// Time: IST has no daylight saving, so a fixed +05:30 offset is exact.

export interface DayWindow {
  date: string
  startMs: number
  endMs: number
}

export function parseReportDate(value: string): DayWindow | null {
  if (!DATE_RE.test(value)) return null
  const startMs = Date.parse(`${value}T00:00:00+05:30`)
  if (!Number.isFinite(startMs)) return null
  // Rejects 2026-02-31 style dates, which Date.parse can roll over.
  if (istDateOf(startMs) !== value) return null
  return { date: value, startMs, endMs: startMs + DAY_MS }
}

export function istDateOf(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10)
}

/** Yesterday in IST, as YYYY-MM-DD. */
export function defaultReportDate(now: Date): string {
  return istDateOf(now.getTime() - DAY_MS)
}

function formatIst(iso: string | number): string {
  const ms = typeof iso === 'number' ? iso : Date.parse(iso)
  if (!Number.isFinite(ms)) return 'unknown time'
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ')
}

function weekdayIst(startMs: number): string {
  return new Date(startMs + IST_OFFSET_MS).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
}

// ---------------------------------------------------------------------------
// API reader

export class ReportError extends Error {}

export interface ReaderConfig {
  baseUrl: string
  key: string
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  maxPages?: number
  log?: (line: string) => void
}

interface FetchedRows<T> {
  rows: T[]
  truncated: boolean
  requests: number
}

export interface AtlasReader {
  fetchAll<K extends string, S extends z.ZodType>(spec: {
    resource: string
    responseKey: K
    row: S
    params: Record<string, string>
  }): Promise<FetchedRows<z.infer<S>>>
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

export function createAtlasReader(config: ReaderConfig): AtlasReader {
  const fetchImpl = config.fetchImpl ?? globalThis.fetch
  const sleep = config.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const maxPages = config.maxPages ?? MAX_PAGES
  const root = `${config.baseUrl.replace(/\/+$/, '')}/internal/atlas`

  async function getJson(resource: string, query: URLSearchParams): Promise<unknown> {
    const url = `${root}/${resource}?${query.toString()}`
    let lastProblem = 'no attempt made'
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (attempt > 1) await sleep(1000 * 2 ** (attempt - 2))
      try {
        const res = await fetchImpl(url, {
          method: 'GET',
          headers: { Authorization: `Bearer ${config.key}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        const text = await res.text()
        if (res.ok) {
          try {
            return JSON.parse(text)
          } catch {
            throw new ReportError(`GET ${resource}: the API returned a response that is not JSON`)
          }
        }
        const detail = apiErrorText(text)
        if (res.status === 401 || res.status === 403) {
          throw new ReportError(`GET ${resource}: HTTP ${res.status}. The key was rejected; it needs a read (or write) key from INTERNAL_API_KEYS.`)
        }
        if (!isRetryableStatus(res.status)) throw new ReportError(`GET ${resource}: HTTP ${res.status}${detail}`)
        lastProblem = `HTTP ${res.status}${detail}`
      } catch (err) {
        if (err instanceof ReportError) throw err
        lastProblem = `request failed (${err instanceof Error ? err.name : 'unknown error'})`
      }
      config.log?.(`${resource}: attempt ${attempt}/${MAX_ATTEMPTS} failed: ${lastProblem}`)
    }
    throw new ReportError(`GET ${resource}: gave up after ${MAX_ATTEMPTS} attempts (${lastProblem})`)
  }

  return {
    async fetchAll({ resource, responseKey, row, params }) {
      const page = z.object({ nextCursor: z.string().nullish() }).and(z.object({ [responseKey]: z.array(row) }))
      const rows: z.infer<typeof row>[] = []
      let cursor: string | null = null
      let requests = 0
      for (; requests < maxPages; ) {
        const query = new URLSearchParams({ ...params, limit: String(PAGE_LIMIT), order: 'desc' })
        if (cursor) query.set('cursor', cursor)
        const parsed = page.safeParse(await getJson(resource, query))
        requests++
        if (!parsed.success) throw new ReportError(`GET ${resource}: unexpected response shape (${parsed.error.issues[0]?.path.join('.') || 'root'})`)
        const body: Record<string, unknown> = parsed.data
        const batch = body[responseKey]
        if (Array.isArray(batch)) rows.push(...batch)
        cursor = parsed.data.nextCursor ?? null
        if (!cursor) return { rows, truncated: false, requests }
      }
      return { rows, truncated: true, requests }
    },
  }
}

function apiErrorText(text: string): string {
  try {
    const body: unknown = JSON.parse(text)
    if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') return `: ${body.error.slice(0, 200)}`
  } catch {
    // not JSON; no detail
  }
  return ''
}

// ---------------------------------------------------------------------------
// Report model

export interface TopEntity {
  rank: number
  slug: string
  name: string
  signals: number
  items: number
  previous_signals: number
  change: number
  trend: 'new' | 'rising' | 'cooling' | 'steady'
  sample_note: string | null
}

export interface ExampleSignal {
  signal_id: string
  source: string | null
  type: string | null
  headline: string
  link: string | null
  created_at: string
  entities: string[]
}

export interface ReportLatestUpdate {
  id: string
  headline: string
  entity_slug: string | null
  entity_name: string | null
  published_at: string | null
  what_happened: string | null
}

export interface DailyReport {
  schema_version: typeof REPORT_SCHEMA_VERSION
  kind: 'atlas-daily-report'
  date: string
  timezone: 'Asia/Kolkata'
  window: { start: string; end: string }
  generated_at: string
  totals: {
    signals: {
      total: number
      analysed: number
      parked: number
      dead: number
      waiting: number
      deleted: number
      by_status: Record<string, number>
      by_type: Record<string, number>
      top_sources: Array<{ source: string; count: number }>
    }
    decisions: {
      total: number
      keep: number
      ignore: number
      unclear: number
      keep_with_entity: number
      keep_by_em_status: Record<string, number>
    }
    entity_items: { total: number; by_angle: Record<string, number> }
    latest_updates: { total: number; published: number }
    new_entities: { total: number }
  }
  top_entities: TopEntity[]
  latest_updates: ReportLatestUpdate[]
  example_signals: ExampleSignal[]
  new_entities: Array<{ slug: string; name: string; type: string | null; status: string | null }>
  data_gaps: string[]
}

export interface ReportInput {
  window: DayWindow
  now: Date
  signals: Signal[]
  /** Decisions for the report day and the day before. */
  decisions: Decision[]
  items: Item[]
  entities: Entity[]
  latestUpdates: LatestUpdate[]
  /** Resources whose paging stopped at the page cap. */
  truncated: string[]
  requests: number
}

function inRange(iso: string, startMs: number, endMs: number): boolean {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) && ms >= startMs && ms < endMs
}

function bump(map: Map<string, number>, key: string, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by)
}

function toRecord(map: Map<string, number>): Record<string, number> {
  return Object.fromEntries([...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`
}

/** Distinct kept signal ids per entity slug, plus the first note seen for each. */
function keepsByEntity(decisions: Decision[]): Map<string, { signals: Set<string>; note: string | null }> {
  const out = new Map<string, { signals: Set<string>; note: string | null }>()
  for (const d of decisions) {
    if (d.decision !== 'keep') continue
    for (const t of d.targets ?? []) {
      if (!t.entity) continue
      const slot = out.get(t.entity) ?? { signals: new Set<string>(), note: null }
      slot.signals.add(d.signal_id)
      slot.note ??= t.note ? clip(t.note, 280) : null
      out.set(t.entity, slot)
    }
  }
  return out
}

function trendOf(current: number, previous: number): TopEntity['trend'] {
  if (previous === 0) return 'new'
  const delta = current - previous
  if (current >= previous * 1.5 && delta >= 2) return 'rising'
  if (current <= previous * (2 / 3) && delta <= -2) return 'cooling'
  return 'steady'
}

function headlineOf(signal: Signal): string {
  const firstLine = (signal.text ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return clip(firstLine.replace(/https?:\/\/\S+/g, '').trim() || '(no text)', 160)
}

export function buildReport(input: ReportInput): DailyReport {
  const { window } = input
  const prevStart = window.startMs - DAY_MS
  const signals = input.signals.filter((s) => inRange(s.created_at, window.startMs, window.endMs))
  const decisions = input.decisions.filter((d) => inRange(d.created_at, window.startMs, window.endMs))
  const prevDecisions = input.decisions.filter((d) => inRange(d.created_at, prevStart, window.startMs))
  const items = input.items.filter((i) => inRange(i.created_at, window.startMs, window.endMs))
  const updates = input.latestUpdates.filter((u) => inRange(u.created_at, window.startMs, window.endMs))
  const newEntities = input.entities.filter((e) => inRange(e.created_at, window.startMs, window.endMs))

  // Signals
  const byStatus = new Map<string, number>()
  const byType = new Map<string, number>()
  const bySource = new Map<string, number>()
  for (const s of signals) {
    bump(byStatus, s.status)
    bump(byType, s.type ?? 'unknown')
    bump(bySource, s.source ?? 'unknown')
  }
  const status = (name: string) => byStatus.get(name) ?? 0

  // Decisions
  const keeps = decisions.filter((d) => d.decision === 'keep')
  const keepEmStatus = new Map<string, number>()
  for (const d of keeps) bump(keepEmStatus, d.em_status ?? 'unknown')
  const keepWithEntity = keeps.filter((d) => (d.targets ?? []).some((t) => t.entity)).length

  // Entities
  const today = keepsByEntity(decisions)
  const yesterday = keepsByEntity(prevDecisions)
  const names = new Map<string, string>()
  const itemsPerEntity = new Map<string, number>()
  for (const i of items) {
    if (!i.entity_slug) continue
    bump(itemsPerEntity, i.entity_slug)
    if (i.entity_name) names.set(i.entity_slug, i.entity_name)
  }
  for (const u of updates) if (u.entity_slug && u.entity_name) names.set(u.entity_slug, u.entity_name)
  for (const e of input.entities) if (e.name) names.set(e.slug, e.name)

  const topEntities: TopEntity[] = [...today.entries()]
    .map(([slug, v]) => ({ slug, count: v.signals.size, note: v.note }))
    .sort((a, b) => b.count - a.count || (itemsPerEntity.get(b.slug) ?? 0) - (itemsPerEntity.get(a.slug) ?? 0) || a.slug.localeCompare(b.slug))
    .slice(0, TOP_ENTITIES)
    .map(({ slug, count, note }, index) => {
      const previous = yesterday.get(slug)?.signals.size ?? 0
      return {
        rank: index + 1,
        slug,
        name: names.get(slug) ?? slug,
        signals: count,
        items: itemsPerEntity.get(slug) ?? 0,
        previous_signals: previous,
        change: count - previous,
        trend: trendOf(count, previous),
        sample_note: note,
      }
    })

  // Latest updates
  const published = updates.filter((u) => u.visibility === 'live' && u.published_at)
  const reportUpdates: ReportLatestUpdate[] = published
    .sort((a, b) => Date.parse(b.published_at ?? '') - Date.parse(a.published_at ?? ''))
    .slice(0, MAX_LATEST_UPDATES)
    .map((u) => ({
      id: u.id,
      headline: clip(u.headline ?? '(no headline)', 200),
      entity_slug: u.entity_slug ?? null,
      entity_name: u.entity_name ?? (u.entity_slug ? names.get(u.entity_slug) ?? null : null),
      published_at: u.published_at ?? null,
      what_happened: u.what_happened ? clip(u.what_happened, 320) : null,
    }))

  // Example signals: kept by the analyst, most unusual first (then newest). One per entity first, so the
  // examples spread across entities; any remaining slots take the next best signals.
  const entitiesBySignal = new Map<string, string[]>()
  for (const d of keeps) {
    const slugs = (d.targets ?? []).flatMap((t) => (t.entity ? [t.entity] : []))
    if (slugs.length) entitiesBySignal.set(d.signal_id, [...new Set([...(entitiesBySignal.get(d.signal_id) ?? []), ...slugs])])
  }
  const ranked = signals
    .filter((s) => entitiesBySignal.has(s.signal_id))
    .sort((a, b) => (b.unusual_score ?? 0) - (a.unusual_score ?? 0) || Date.parse(b.created_at) - Date.parse(a.created_at) || a.signal_id.localeCompare(b.signal_id))
  const usedEntities = new Set<string>()
  const examples: Signal[] = []
  for (const s of ranked) {
    const primary = entitiesBySignal.get(s.signal_id)?.[0]
    if (examples.length >= EXAMPLE_SIGNALS || !primary || usedEntities.has(primary)) continue
    usedEntities.add(primary)
    examples.push(s)
  }
  for (const s of ranked) {
    if (examples.length >= EXAMPLE_SIGNALS) break
    if (!examples.includes(s)) examples.push(s)
  }

  // Data gaps: what this API cannot tell us, and what looks incomplete today.
  const gaps: string[] = [
    `The API has no totals endpoint, so every count here comes from paging the rows (${input.requests} requests).`,
    'Signals carry no entity field. Entities come from the analyst decisions (keep targets), counted per kept signal.',
    'Signals are counted by arrival time and decisions by when the analyst decided, so a late-evening signal can show up in the next day\'s decisions.',
  ]
  const pending = keepEmStatus.get('pending') ?? 0
  if (pending > 0) gaps.push(`${pending} of ${keeps.length} keep decisions were still waiting for the entity manager when this ran, so entity items and latest updates trail the analyst.`)
  if (keeps.length > keepWithEntity) gaps.push(`${keeps.length - keepWithEntity} keep decisions named no entity, so they are not in the entity ranking.`)
  if (input.truncated.length) gaps.push(`Paging stopped at the page cap for: ${input.truncated.join(', ')}. Counts for those are lower bounds.`)
  if (input.now.getTime() < window.endMs) gaps.push('This day is not over yet, so the numbers are partial.')
  if (signals.length === 0) gaps.push('The API returned no signals for this day.')

  const sources = [...bySource.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10)

  return {
    schema_version: REPORT_SCHEMA_VERSION,
    kind: 'atlas-daily-report',
    date: window.date,
    timezone: 'Asia/Kolkata',
    window: { start: new Date(window.startMs).toISOString(), end: new Date(window.endMs).toISOString() },
    generated_at: input.now.toISOString(),
    totals: {
      signals: {
        total: signals.length,
        analysed: status('analysed') + status('written'),
        parked: status('parked'),
        dead: status('dead'),
        waiting: status('received'),
        deleted: status('deleted'),
        by_status: toRecord(byStatus),
        by_type: toRecord(byType),
        top_sources: sources.map(([source, count]) => ({ source, count })),
      },
      decisions: {
        total: decisions.length,
        keep: keeps.length,
        ignore: decisions.filter((d) => d.decision === 'ignore').length,
        unclear: decisions.filter((d) => d.decision === 'unclear').length,
        keep_with_entity: keepWithEntity,
        keep_by_em_status: toRecord(keepEmStatus),
      },
      entity_items: {
        total: items.length,
        by_angle: toRecord(items.reduce((m, i) => (bump(m, i.angle ?? 'unknown'), m), new Map<string, number>())),
      },
      latest_updates: { total: updates.length, published: published.length },
      new_entities: { total: newEntities.length },
    },
    top_entities: topEntities,
    latest_updates: reportUpdates,
    example_signals: examples.map((s) => ({
      signal_id: s.signal_id,
      source: s.source ?? null,
      type: s.type ?? null,
      headline: headlineOf(s),
      link: s.link ?? null,
      created_at: s.created_at,
      entities: entitiesBySignal.get(s.signal_id) ?? [],
    })),
    new_entities: newEntities
      .sort((a, b) => a.slug.localeCompare(b.slug))
      .slice(0, MAX_NEW_ENTITIES)
      .map((e) => ({ slug: e.slug, name: e.name ?? e.slug, type: e.type ?? null, status: e.status ?? null })),
    data_gaps: gaps,
  }
}

// ---------------------------------------------------------------------------
// Markdown

const n = (value: number): string => value.toLocaleString('en-US')

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

export function renderMarkdown(report: DailyReport): string {
  const t = report.totals
  const startMs = Date.parse(report.window.start)
  const lines: string[] = []
  lines.push(`# MyBoon daily vibes report: ${report.date} (${weekdayIst(startMs)})`)
  lines.push('')
  lines.push(`Window: ${formatIst(startMs)} to ${formatIst(Date.parse(report.window.end))} IST. Generated ${formatIst(report.generated_at)} IST. Report format v${report.schema_version}.`)
  lines.push('')
  lines.push('## Totals')
  lines.push('')
  lines.push(`- Signals in: ${n(t.signals.total)} (analysed ${n(t.signals.analysed)}, parked ${n(t.signals.parked)}, dead ${n(t.signals.dead)}, still waiting ${n(t.signals.waiting)})`)
  lines.push(`- Analyst decisions: ${n(t.decisions.total)} (keep ${n(t.decisions.keep)}, ignore ${n(t.decisions.ignore)}, unclear ${n(t.decisions.unclear)}); ${n(t.decisions.keep_with_entity)} keeps name an entity`)
  const angles = Object.entries(t.entity_items.by_angle).map(([k, v]) => `${k.replace(/_/g, ' ')} ${n(v)}`).join(', ')
  lines.push(`- New entity items: ${n(t.entity_items.total)}${angles ? ` (${angles})` : ''}`)
  lines.push(`- Latest updates published: ${n(t.latest_updates.published)}`)
  lines.push(`- New entities: ${n(t.new_entities.total)}${report.new_entities.length ? ` (${report.new_entities.map((e) => e.name).join(', ')})` : ''}`)
  lines.push('')
  lines.push('## Top entities by new signals')
  lines.push('')
  if (report.top_entities.length === 0) {
    lines.push('No kept signals named an entity on this day.')
  } else {
    lines.push('Counts are kept signals that name the entity. Rising means at least 1.5 times the day before (and 2 or more extra); cooling means at most two thirds (and 2 or more fewer); new means none the day before.')
    lines.push('')
    lines.push('| # | Entity | Signals | Day before | Change | Trend | Items |')
    lines.push('|---|---|---:|---:|---:|---|---:|')
    for (const e of report.top_entities) {
      lines.push(`| ${e.rank} | ${e.name} (${e.slug}) | ${e.signals} | ${e.previous_signals} | ${signed(e.change)} | ${e.trend} | ${e.items} |`)
    }
    const notes = report.top_entities.filter((e) => e.sample_note)
    if (notes.length) {
      lines.push('')
      lines.push('What the analyst said:')
      lines.push('')
      for (const e of notes) lines.push(`- ${e.name}: ${e.sample_note}`)
    }
  }
  lines.push('')
  lines.push('## Latest updates published')
  lines.push('')
  if (report.latest_updates.length === 0) lines.push('None published on this day.')
  for (const u of report.latest_updates.slice(0, MARKDOWN_LATEST_UPDATES)) {
    const who = u.entity_name ?? u.entity_slug ?? 'no entity'
    lines.push(`- **${u.headline}** (${who}${u.published_at ? `, ${formatIst(u.published_at)} IST` : ''})`)
    if (u.what_happened) lines.push(`  ${u.what_happened}`)
  }
  if (t.latest_updates.published > MARKDOWN_LATEST_UPDATES) lines.push(`- …and ${t.latest_updates.published - MARKDOWN_LATEST_UPDATES} more, newest first (all of them are in the .json).`)
  lines.push('')
  lines.push('## Example signal headlines')
  lines.push('')
  if (report.example_signals.length === 0) lines.push('No kept signals to show.')
  report.example_signals.forEach((s, i) => {
    const tag = [s.source, s.type].filter(Boolean).join('/')
    lines.push(`${i + 1}. ${tag ? `[${tag}] ` : ''}${s.headline}${s.entities.length ? ` (${s.entities.join(', ')})` : ''}${s.link ? ` ${s.link}` : ''}`)
  })
  lines.push('')
  lines.push('## Data gaps')
  lines.push('')
  for (const g of report.data_gaps) lines.push(`- ${g}`)
  lines.push('')
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Output

/** Writes to a temp file in the same folder, then renames, so readers never see half a file. */
export async function writeAtomic(path: string, contents: string): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`
  try {
    await writeFile(tmp, contents, { encoding: 'utf8', mode: 0o644 })
    await rename(tmp, path)
  } catch (err) {
    await rm(tmp, { force: true })
    throw err
  }
}

// ---------------------------------------------------------------------------
// CLI

type Env = Record<string, string | undefined>

export interface RunIo {
  stdout: (s: string) => void
  stderr: (s: string) => void
  fetchImpl?: typeof fetch
  now?: () => Date
  sleep?: (ms: number) => Promise<void>
  maxPages?: number
}

const USAGE = `usage: atlas-daily-report [--date YYYY-MM-DD] [--out-dir DIR] [--dry-run]
  Reads one IST day from the internal Atlas read API and writes <out-dir>/<date>.md and .json.
  --date     the IST day to report (default: yesterday)
  --out-dir  output folder (default: $ATLAS_REPORT_OUT_DIR, else ~/shared/atlas-daily)
  --dry-run  print the markdown, write nothing
  env: ATLAS_REPORT_KEY (required, a read key), MYBOON_API_URL (default ${DEFAULT_BASE_URL}), ATLAS_REPORT_OUT_DIR`

type Parsed =
  | { kind: 'ok'; date: string | undefined; outDir: string | undefined; dryRun: boolean }
  | { kind: 'help' }
  | { kind: 'error'; message: string }

export function parseCliArgs(argv: string[]): Parsed {
  let date: string | undefined
  let outDir: string | undefined
  let dryRun = false
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '--help' || flag === '-h') return { kind: 'help' }
    if (flag === '--dry-run') { dryRun = true; continue }
    if (flag === '--date' || flag === '--out-dir') {
      const value = argv[i + 1]
      if (!value || value.startsWith('--')) return { kind: 'error', message: `${flag} needs a value` }
      if (flag === '--date') date = value
      else outDir = value
      i++
      continue
    }
    return { kind: 'error', message: `unknown argument ${flag}` }
  }
  return { kind: 'ok', date, outDir, dryRun }
}

export async function runDailyReport(argv: string[], env: Env, io: RunIo): Promise<number> {
  const parsed = parseCliArgs(argv)
  if (parsed.kind === 'help') {
    io.stdout(`${USAGE}\n`)
    return 0
  }
  if (parsed.kind === 'error') {
    io.stderr(`${parsed.message}\n${USAGE}\n`)
    return 2
  }
  const log = (line: string) => io.stderr(`[atlas-daily-report] ${line}\n`)
  const now = (io.now ?? (() => new Date()))()

  const window = parseReportDate(parsed.date ?? defaultReportDate(now))
  if (!window) {
    io.stderr(`--date must be a real day as YYYY-MM-DD\n`)
    return 2
  }
  if (window.startMs > now.getTime()) {
    io.stderr(`--date ${window.date} is in the future (IST)\n`)
    return 2
  }
  const key = env.ATLAS_REPORT_KEY?.trim()
  if (!key) {
    io.stderr('ATLAS_REPORT_KEY must be set (a read key; see docs/DEPLOY.md)\n')
    return 2
  }
  const baseUrl = env.MYBOON_API_URL?.trim() || DEFAULT_BASE_URL
  if (!/^https?:\/\//.test(baseUrl)) {
    io.stderr('MYBOON_API_URL must start with http:// or https://\n')
    return 2
  }
  const outDir = parsed.outDir ?? (env.ATLAS_REPORT_OUT_DIR?.trim() || join(homedir(), 'shared', 'atlas-daily'))

  const reader = createAtlasReader({ baseUrl, key, fetchImpl: io.fetchImpl, sleep: io.sleep, maxPages: io.maxPages, log })
  const since = new Date(window.startMs).toISOString()
  const until = new Date(window.endMs - 1).toISOString()
  const prevSince = new Date(window.startMs - DAY_MS).toISOString()
  try {
    // One request at a time: the API is shared with the app.
    const signals = await reader.fetchAll({ resource: 'signals', responseKey: 'signals', row: signalSchema, params: { since, until, fields: 'signal_id,source,type,status,created_at,text,link,unusual_score' } })
    const decisions = await reader.fetchAll({ resource: 'analyst', responseKey: 'decisions', row: decisionSchema, params: { since: prevSince, until, fields: 'id,signal_id,decision,em_status,targets,created_at' } })
    const items = await reader.fetchAll({ resource: 'entity-items', responseKey: 'items', row: itemSchema, params: { since, until, fields: 'id,title,angle,status,created_at,entity_slug,entity_name' } })
    // Entities sort on updated_at, and a new entity is updated at least at creation, so since=start finds them.
    const entities = await reader.fetchAll({ resource: 'entities', responseKey: 'entities', row: entitySchema, params: { since, fields: 'id,slug,name,type,status,created_at' } })
    const latestUpdates = await reader.fetchAll({ resource: 'latest-updates', responseKey: 'latestUpdates', row: latestUpdateSchema, params: { since, until, fields: 'id,headline,what_happened,visibility,published_at,created_at,entity_slug,entity_name' } })
    const fetched = { signals, decisions, items, entities, latest_updates: latestUpdates }
    const truncated = Object.entries(fetched).filter(([, f]) => f.truncated).map(([name]) => name)
    const requests = Object.values(fetched).reduce((sum, f) => sum + f.requests, 0)
    log(`fetched ${Object.entries(fetched).map(([name, f]) => `${name} ${f.rows.length}`).join(', ')} in ${requests} requests`)

    const report = buildReport({
      window,
      now,
      signals: signals.rows,
      decisions: decisions.rows,
      items: items.rows,
      entities: entities.rows,
      latestUpdates: latestUpdates.rows,
      truncated,
      requests,
    })
    const markdown = renderMarkdown(report)
    if (parsed.dryRun) {
      io.stdout(markdown)
      return 0
    }
    await mkdir(outDir, { recursive: true })
    const base = join(outDir, window.date)
    // The .md goes last: when it exists, the .json for that day is already complete.
    await writeAtomic(`${base}.json`, `${JSON.stringify(report, null, 2)}\n`)
    await writeAtomic(`${base}.md`, markdown)
    io.stdout(`wrote ${base}.md\nwrote ${base}.json\n`)
    return 0
  } catch (err) {
    io.stderr(`[atlas-daily-report] failed: ${err instanceof ReportError ? err.message : `unexpected error (${err instanceof Error ? err.name : 'unknown'}${err instanceof Error && 'code' in err ? ` ${String(err.code)}` : ''})`}\n`)
    return 1
  }
}
