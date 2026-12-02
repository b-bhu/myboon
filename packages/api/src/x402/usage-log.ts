/**
 * One log line per x402 event (#991). The formatters take only the fields listed here, so a
 * payment payload, a header value, a key or a query value has no slot to land in. The
 * parser reads the same lines back for scripts/x402-usage.ts.
 *
 *   [x402] paid resource=<name> amount_usd=<n> network=<caip2> payer=<address> tx=<signature> rows=<count> ms=<handler time>
 *   [x402] unpaid resource=<name> reason=<missing|invalid>
 *   [x402] failed resource=<name> status=<code>
 */

export const X402_LOG_PREFIX = '[x402]'

/** USDC has six decimals; amounts are atomic units (1 USDC = 1_000_000). */
const ATOMIC_PER_USD = 1_000_000n

export interface PaidLine {
  resource: string
  /** Decimal USD, e.g. `0.01`. */
  amountUsd: string
  network: string
  payer: string
  tx: string
  rows: number
  ms: number
}

export interface UnpaidLine {
  resource: string
  reason: 'missing' | 'invalid'
}

export interface FailedLine {
  resource: string
  status: number
}

export function formatPaid(line: PaidLine): string {
  return `${X402_LOG_PREFIX} paid resource=${line.resource} amount_usd=${line.amountUsd} network=${line.network} payer=${line.payer} tx=${line.tx} rows=${line.rows} ms=${line.ms}`
}

export function formatUnpaid(line: UnpaidLine): string {
  return `${X402_LOG_PREFIX} unpaid resource=${line.resource} reason=${line.reason}`
}

export function formatFailed(line: FailedLine): string {
  return `${X402_LOG_PREFIX} failed resource=${line.resource} status=${line.status}`
}

/** Atomic USDC units (a string, as the x402 requirements carry them) to a decimal USD string with at least two decimals. */
export function formatUsd(atomic: string): string {
  const units = BigInt(atomic)
  const whole = units / ATOMIC_PER_USD
  const fraction = (units % ATOMIC_PER_USD).toString().padStart(6, '0').replace(/0+$/, '')
  return `${whole}.${fraction.padEnd(2, '0')}`
}

/** Decimal USD string (as written in a paid line) to atomic USDC units, exactly. */
export function usdToAtomic(usd: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(usd)
  if (!match) throw new Error(`not a USD amount: ${usd}`)
  return BigInt(match[1]) * ATOMIC_PER_USD + BigInt((match[2] ?? '').padEnd(6, '0'))
}

export type UsageEvent =
  | { kind: 'paid'; resource: string; amountAtomic: bigint; payer: string; tx: string; rows: number; ms: number }
  | { kind: 'unpaid'; resource: string; reason: string }
  | { kind: 'failed'; resource: string; status: number }

export interface ParsedUsageLine {
  /** `YYYY-MM-DD` from a leading PM2 timestamp (`2026-12-02 10:00:00: ...`), when the line has one. */
  date?: string
  event: UsageEvent
}

/**
 * Reads one log line. Returns undefined for anything that is not a well-formed x402 line,
 * so an unrelated line or a truncated one is skipped instead of counted.
 */
export function parseUsageLine(line: string): ParsedUsageLine | undefined {
  const at = line.indexOf(X402_LOG_PREFIX)
  if (at < 0) return undefined
  const date = /^\s*(\d{4}-\d{2}-\d{2})\b/.exec(line.slice(0, at))?.[1]
  const [kind, ...pairs] = line.slice(at + X402_LOG_PREFIX.length).trim().split(/\s+/)
  const fields = new Map<string, string>()
  for (const pair of pairs) {
    const eq = pair.indexOf('=')
    if (eq <= 0) return undefined
    fields.set(pair.slice(0, eq), pair.slice(eq + 1))
  }
  const resource = fields.get('resource')
  if (!resource) return undefined

  if (kind === 'paid') {
    const amount = fields.get('amount_usd')
    const payer = fields.get('payer')
    const tx = fields.get('tx')
    const rows = Number(fields.get('rows'))
    const ms = Number(fields.get('ms'))
    if (amount === undefined || !payer || !tx || !Number.isInteger(rows) || !Number.isInteger(ms)) return undefined
    let amountAtomic: bigint
    try {
      amountAtomic = usdToAtomic(amount)
    } catch {
      return undefined
    }
    return { date, event: { kind: 'paid', resource, amountAtomic, payer, tx, rows, ms } }
  }
  if (kind === 'unpaid') {
    const reason = fields.get('reason')
    return reason ? { date, event: { kind: 'unpaid', resource, reason } } : undefined
  }
  if (kind === 'failed') {
    const status = Number(fields.get('status'))
    return Number.isInteger(status) ? { date, event: { kind: 'failed', resource, status } } : undefined
  }
  return undefined
}
