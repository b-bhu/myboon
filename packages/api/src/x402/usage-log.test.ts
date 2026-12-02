import assert from 'node:assert/strict'
import test from 'node:test'
import { formatFailed, formatPaid, formatUnpaid, formatUsd, parseUsageLine, usdToAtomic } from './usage-log.js'

const NETWORK = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'
const PAID = { resource: 'entities', amountUsd: '0.01', network: NETWORK, payer: 'FakePayer11111111111111111111111111111111', tx: 'fake-sig-1', rows: 3, ms: 42 }

// The only keys a line may carry. A query value, a header or a key would need one of these names.
const ALLOWED_KEYS = new Set(['resource', 'amount_usd', 'network', 'payer', 'tx', 'rows', 'ms', 'reason', 'status'])

test('formatPaid writes the #991 paid line in field order', () => {
  assert.equal(
    formatPaid(PAID),
    `[x402] paid resource=entities amount_usd=0.01 network=${NETWORK} payer=FakePayer11111111111111111111111111111111 tx=fake-sig-1 rows=3 ms=42`,
  )
})

test('formatUnpaid and formatFailed write the #991 unpaid and failed lines', () => {
  assert.equal(formatUnpaid({ resource: 'analyst', reason: 'missing' }), '[x402] unpaid resource=analyst reason=missing')
  assert.equal(formatUnpaid({ resource: 'entity-items', reason: 'invalid' }), '[x402] unpaid resource=entity-items reason=invalid')
  assert.equal(formatFailed({ resource: 'latest-updates', status: 502 }), '[x402] failed resource=latest-updates status=502')
})

test('every line carries only the allowed keys, so no query value, header or key has a slot', () => {
  const lines = [
    formatPaid(PAID),
    formatUnpaid({ resource: 'entities', reason: 'invalid' }),
    formatFailed({ resource: 'entities', status: 400 }),
  ]
  for (const line of lines) {
    const keys = [...line.matchAll(/ (\w+)=/g)].map((m) => m[1])
    assert.ok(keys.length > 0, line)
    for (const key of keys) assert.ok(ALLOWED_KEYS.has(key), `unexpected key ${key} in ${line}`)
    assert.ok(!/[?&]/.test(line), `no query string in ${line}`)
  }
})

test('formatUsd prints atomic USDC as decimal USD with at least two decimals', () => {
  assert.equal(formatUsd('10000'), '0.01')
  assert.equal(formatUsd('1'), '0.000001')
  assert.equal(formatUsd('1500000'), '1.50')
  assert.equal(formatUsd('10000000'), '10.00')
  assert.equal(formatUsd('0'), '0.00')
})

test('usdToAtomic is the exact inverse for the amounts a paid line can carry', () => {
  assert.equal(usdToAtomic('0.01'), 10000n)
  assert.equal(usdToAtomic('10'), 10000000n)
  assert.equal(usdToAtomic('0.000001'), 1n)
  assert.throws(() => usdToAtomic('0.0000001'), /not a USD amount/)
  assert.throws(() => usdToAtomic('one cent'), /not a USD amount/)
})

test('parseUsageLine reads back what the formatters write', () => {
  const paid = parseUsageLine(formatPaid(PAID))
  assert.deepEqual(paid, {
    date: undefined,
    event: { kind: 'paid', resource: 'entities', amountAtomic: 10000n, payer: PAID.payer, tx: 'fake-sig-1', rows: 3, ms: 42 },
  })
  assert.deepEqual(parseUsageLine(formatUnpaid({ resource: 'analyst', reason: 'missing' }))?.event, { kind: 'unpaid', resource: 'analyst', reason: 'missing' })
  assert.deepEqual(parseUsageLine(formatFailed({ resource: 'entities', status: 400 }))?.event, { kind: 'failed', resource: 'entities', status: 400 })
})

test('parseUsageLine takes the date from a PM2 timestamp prefix and ignores other lines', () => {
  const line = `2026-12-02 10:15:03: ${formatUnpaid({ resource: 'entities', reason: 'missing' })}`
  assert.equal(parseUsageLine(line)?.date, '2026-12-02')
  assert.equal(parseUsageLine('2026-12-02 10:15:03: GET /health 200 3ms'), undefined)
  assert.equal(parseUsageLine(''), undefined)
  // A truncated paid line (no tx) is skipped, not counted as a paid call.
  assert.equal(parseUsageLine('[x402] paid resource=entities amount_usd=0.01 payer=X rows=1 ms=2'), undefined)
  assert.equal(parseUsageLine('[x402] paid resource=entities amount_usd=bad payer=X tx=Y rows=1 ms=2'), undefined)
})
