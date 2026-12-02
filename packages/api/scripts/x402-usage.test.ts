import assert from 'node:assert/strict'
import test from 'node:test'
import { formatSummary, parseUsageArgs, summarizeUsage } from './x402-usage-lib.js'

// PM2 log lines (date prefix from log_date_format), plus one undated line, one malformed
// paid line and one unrelated line. The unrelated line must not count.
const FIXTURE = [
  '2026-12-01 09:00:00: [x402] paid resource=entities amount_usd=0.01 network=solana:X payer=PAYER_A tx=sig1 rows=5 ms=40',
  '2026-12-01 09:01:00: [x402] unpaid resource=entities reason=missing',
  '2026-12-01 09:02:00: [x402] unpaid resource=analyst reason=invalid',
  '2026-12-01 09:03:00: [x402] failed resource=entities status=400',
  '2026-12-02 10:00:00: [x402] paid resource=entities amount_usd=0.01 network=solana:X payer=PAYER_B tx=sig2 rows=2 ms=35',
  '2026-12-02 10:05:00: [x402] paid resource=analyst amount_usd=0.02 network=solana:X payer=PAYER_A tx=sig3 rows=1 ms=50',
  '2026-12-02 10:06:00: [x402] unpaid resource=latest-updates reason=missing',
  '2026-12-03 08:00:00: [x402] paid resource=entities amount_usd=0.01 network=solana:X payer=PAYER_C tx=sig4 rows=1 ms=20',
  '[x402] unpaid resource=entities reason=missing',
  '[x402] paid resource=entities amount_usd=0.01 payer=PAYER_D',
  '2026-12-02 10:07:00: GET /internal/atlas/entities 200 4ms',
].join('\n')

test('no date range: totals per resource and across all resources, with distinct payers', () => {
  const summary = summarizeUsage(FIXTURE)
  assert.deepEqual(summary.resources, [
    { resource: 'analyst', paid: 1, usd: '0.02', payers: 1, unpaid: 1, failed: 0 },
    { resource: 'entities', paid: 3, usd: '0.03', payers: 3, unpaid: 2, failed: 1 },
    { resource: 'latest-updates', paid: 0, usd: '0.00', payers: 0, unpaid: 1, failed: 0 },
  ])
  // PAYER_A paid twice (entities and analyst) and counts once in the total.
  assert.deepEqual(summary.total, { resource: 'total', paid: 4, usd: '0.05', payers: 3, unpaid: 4, failed: 1 })
  assert.equal(summary.malformed, 1)
  assert.equal(summary.undated, 0)
})

test('--from and --to are inclusive on the date the log line carries', () => {
  const summary = summarizeUsage(FIXTURE, { from: '2026-12-02', to: '2026-12-02' })
  assert.deepEqual(summary.resources, [
    { resource: 'analyst', paid: 1, usd: '0.02', payers: 1, unpaid: 0, failed: 0 },
    { resource: 'entities', paid: 1, usd: '0.01', payers: 1, unpaid: 0, failed: 0 },
    { resource: 'latest-updates', paid: 0, usd: '0.00', payers: 0, unpaid: 1, failed: 0 },
  ])
  assert.deepEqual(summary.total, { resource: 'total', paid: 2, usd: '0.03', payers: 2, unpaid: 1, failed: 0 })
  // The undated line cannot be placed in a range, so it is left out and reported.
  assert.equal(summary.undated, 1)
})

test('--from alone and --to alone each drop the lines outside it', () => {
  const after = summarizeUsage(FIXTURE, { from: '2026-12-03' })
  assert.deepEqual(after.total, { resource: 'total', paid: 1, usd: '0.01', payers: 1, unpaid: 0, failed: 0 })
  const before = summarizeUsage(FIXTURE, { to: '2026-12-01' })
  assert.deepEqual(before.resources.map((r) => [r.resource, r.paid, r.unpaid, r.failed]), [
    ['analyst', 0, 1, 0],
    ['entities', 1, 1, 1],
  ])
  assert.deepEqual(before.total, { resource: 'total', paid: 1, usd: '0.01', payers: 1, unpaid: 2, failed: 1 })
})

test('a range with no lines gives zero totals and no resource rows', () => {
  const summary = summarizeUsage(FIXTURE, { from: '2027-01-01', to: '2027-01-31' })
  assert.deepEqual(summary.resources, [])
  assert.deepEqual(summary.total, { resource: 'total', paid: 0, usd: '0.00', payers: 0, unpaid: 0, failed: 0 })
})

test('an empty file gives zero totals', () => {
  assert.deepEqual(summarizeUsage('').total, { resource: 'total', paid: 0, usd: '0.00', payers: 0, unpaid: 0, failed: 0 })
})

test('formatSummary prints the table with the total row and the skipped-line notes', () => {
  const text = formatSummary(summarizeUsage(FIXTURE, { from: '2026-12-02', to: '2026-12-02' }), { from: '2026-12-02', to: '2026-12-02' })
  assert.ok(text.startsWith('x402 usage, 2026-12-02 to 2026-12-02\n'), text)
  assert.match(text, /^total\s+2\s+0\.03\s+2\s+1\s+0$/m)
  assert.match(text, /^analyst\s+1\s+0\.02\s+1\s+0\s+0$/m)
  assert.match(text, /1 \[x402\] line\(s\) did not parse/)
  assert.match(text, /1 line\(s\) have no date/)
})

test('parseUsageArgs reads the file and the optional dates, and ignores a pnpm separator', () => {
  assert.deepEqual(parseUsageArgs(['log.txt', '--from', '2026-12-01', '--to', '2026-12-02']), { file: 'log.txt', from: '2026-12-01', to: '2026-12-02' })
  assert.deepEqual(parseUsageArgs(['--', 'log.txt']), { file: 'log.txt', from: undefined, to: undefined })
})

test('parseUsageArgs refuses a missing file, two files, a bad date, a reversed range and an unknown option', () => {
  assert.throws(() => parseUsageArgs([]), /missing log file/)
  assert.throws(() => parseUsageArgs(['a.log', 'b.log']), /one log file/)
  assert.throws(() => parseUsageArgs(['a.log', '--from', '12/01/2026']), /YYYY-MM-DD/)
  assert.throws(() => parseUsageArgs(['a.log', '--from', '2026-12-05', '--to', '2026-12-01']), /is after/)
  assert.throws(() => parseUsageArgs(['a.log', '--verbose']), /unknown option --verbose/)
})
