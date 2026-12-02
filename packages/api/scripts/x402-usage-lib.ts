import { formatUsd, parseUsageLine, type UsageEvent } from '../src/x402/usage-log.js'

/**
 * Pure parsing and counting for `x402:usage` (#991). No file access here: the CLI reads the
 * file and passes its text in, so the tests can use a fixture string.
 */

export interface UsageRange {
  /** Inclusive, `YYYY-MM-DD`, compared with the date PM2 wrote on each line. */
  from?: string
  /** Inclusive, `YYYY-MM-DD`. */
  to?: string
}

export interface UsageRow {
  /** A resource name, or `total`. */
  resource: string
  paid: number
  /** Decimal USD sum of the paid calls, e.g. `0.03`. */
  usd: string
  /** Distinct payer addresses. The total row counts each payer once across resources. */
  payers: number
  unpaid: number
  failed: number
}

export interface UsageSummary {
  /** One row per resource that appears in the log, sorted by name. */
  resources: UsageRow[]
  total: UsageRow
  /** `[x402]` lines that did not parse. Left out of the counts. */
  malformed: number
  /** Lines with no date, left out because a date range was given. */
  undated: number
}

interface Counts {
  paid: number
  usdAtomic: bigint
  payers: Set<string>
  unpaid: number
  failed: number
}

function emptyCounts(): Counts {
  return { paid: 0, usdAtomic: 0n, payers: new Set(), unpaid: 0, failed: 0 }
}

function add(counts: Counts, event: UsageEvent): void {
  if (event.kind === 'paid') {
    counts.paid++
    counts.usdAtomic += event.amountAtomic
    counts.payers.add(event.payer)
  } else if (event.kind === 'unpaid') {
    counts.unpaid++
  } else {
    counts.failed++
  }
}

function toRow(resource: string, counts: Counts): UsageRow {
  return {
    resource,
    paid: counts.paid,
    usd: formatUsd(counts.usdAtomic.toString()),
    payers: counts.payers.size,
    unpaid: counts.unpaid,
    failed: counts.failed,
  }
}

export function summarizeUsage(text: string, range: UsageRange = {}): UsageSummary {
  const byResource = new Map<string, Counts>()
  const everything = emptyCounts()
  const filtered = range.from !== undefined || range.to !== undefined
  let malformed = 0
  let undated = 0

  for (const line of text.split(/\r?\n/)) {
    if (!line.includes('[x402]')) continue
    const parsed = parseUsageLine(line)
    if (!parsed) {
      malformed++
      continue
    }
    if (filtered) {
      if (parsed.date === undefined) {
        undated++
        continue
      }
      if (range.from !== undefined && parsed.date < range.from) continue
      if (range.to !== undefined && parsed.date > range.to) continue
    }
    const resource = parsed.event.resource
    const counts = byResource.get(resource) ?? emptyCounts()
    byResource.set(resource, counts)
    add(counts, parsed.event)
    add(everything, parsed.event)
  }

  const resources = [...byResource.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([resource, counts]) => toRow(resource, counts))
  return { resources, total: toRow('total', everything), malformed, undated }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const USAGE = 'usage: x402:usage -- <log file> [--from YYYY-MM-DD] [--to YYYY-MM-DD]'

/** Reads the CLI arguments. Throws with a message for anything it cannot use. */
export function parseUsageArgs(argv: readonly string[]): UsageRange & { file: string } {
  let file: string | undefined
  let from: string | undefined
  let to: string | undefined
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    // pnpm may pass the `--` separator through; it carries no meaning here.
    if (arg === '--') continue
    if (arg === '--from' || arg === '--to') {
      const value = argv[++i]
      if (value === undefined || !DATE_RE.test(value)) throw new Error(`${arg} needs a date as YYYY-MM-DD\n${USAGE}`)
      if (arg === '--from') from = value
      else to = value
      continue
    }
    if (arg.startsWith('--')) throw new Error(`unknown option ${arg}\n${USAGE}`)
    if (file !== undefined) throw new Error(`give one log file, not two\n${USAGE}`)
    file = arg
  }
  if (file === undefined) throw new Error(`missing log file\n${USAGE}`)
  if (from !== undefined && to !== undefined && from > to) throw new Error(`--from ${from} is after --to ${to}\n${USAGE}`)
  return { file, from, to }
}

/** A plain-text table for the terminal. */
export function formatSummary(summary: UsageSummary, range: UsageRange = {}): string {
  const period = range.from || range.to ? `${range.from ?? 'start'} to ${range.to ?? 'end'}` : 'all dates'
  const header = ['resource', 'paid', 'usd', 'payers', 'unpaid', 'failed']
  const rows = [...summary.resources, summary.total].map((r) => [r.resource, String(r.paid), r.usd, String(r.payers), String(r.unpaid), String(r.failed)])
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i].length)))
  const line = (cells: string[]) => cells.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join('  ')
  const out = [`x402 usage, ${period}`, line(header), ...rows.map(line)]
  if (summary.malformed > 0) out.push(`${summary.malformed} [x402] line(s) did not parse and were left out.`)
  if (summary.undated > 0) out.push(`${summary.undated} line(s) have no date and were left out by the date range.`)
  return out.join('\n')
}
