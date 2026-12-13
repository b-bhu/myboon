// #1219: shared helper behaviour: parseDecimal (CoinGecko's decimal strings),
// and the timestampMs / joinList helpers deduplicated from charts, wallets,
// pools and feeds. Pure functions, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { joinList, parseDecimal, timestampMs } from './helpers.js'

test('parseDecimal reads CoinGecko decimal strings and maps missing or junk values to null', () => {
  assert.equal(parseDecimal('134.2745123'), 134.2745123)
  assert.equal(parseDecimal('-1.87'), -1.87)
  assert.equal(parseDecimal(' 42 '), 42)
  assert.equal(parseDecimal('1e-7'), 1e-7)
  assert.equal(parseDecimal('0'), 0)
  assert.equal(parseDecimal(null), null)
  assert.equal(parseDecimal(undefined), null)
  assert.equal(parseDecimal(''), null)
  assert.equal(parseDecimal('   '), null)
  assert.equal(parseDecimal('n/a'), null)
  assert.equal(parseDecimal('12abc'), null)
  assert.equal(parseDecimal('Infinity'), null)
  assert.equal(parseDecimal('NaN'), null)
})

test('timestampMs reads ISO, unix seconds and unix milliseconds, undefined when unreadable', () => {
  assert.equal(timestampMs('2026-12-13T00:00:00Z'), Date.parse('2026-12-13T00:00:00Z'))
  assert.equal(timestampMs(1_765_584_000), 1_765_584_000_000)
  assert.equal(timestampMs('1765584000'), 1_765_584_000_000)
  assert.equal(timestampMs(1_765_584_000_000), 1_765_584_000_000)
  assert.equal(timestampMs(''), undefined)
  assert.equal(timestampMs('yesterday'), undefined)
  assert.equal(timestampMs(Number.NaN), undefined)
})

test('joinList comma-joins and drops empty or missing lists', () => {
  assert.equal(joinList(['solana', 'eth']), 'solana,eth')
  assert.equal(joinList([]), undefined)
  assert.equal(joinList(undefined), undefined)
})
