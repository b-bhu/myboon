import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { atStage, failureDetails, initialClient } from './diagnostics.js'

test('initial pg connection retries a recognized timeout once and reports recovery attempt', async () => {
  let calls = 0
  const client = {}
  const pool = { async connect() {
    if (++calls === 1) throw Error('timeout exceeded when trying to connect')
    return client
  } } as unknown as Pool
  const logs: unknown[] = []
  assert.equal(await initialClient(pool, (...args) => logs.push(args)), client)
  assert.equal(calls, 2)
  assert.equal(logs.length, 1)
  assert.match(JSON.stringify(logs), /ETIMEDOUT/)
})

test('persistent timeouts stop at two attempts, other connection errors fail immediately', async () => {
  for (const code of ['ETIMEDOUT', '28P01']) {
    let calls = 0
    const pool = { async connect() {
      calls++
      throw Object.assign(Error('postgres://secret'), { code })
    } } as unknown as Pool
    const details = await initialClient(pool, () => {}).then(() => assert.fail(), failureDetails)
    assert.equal(details.stage, 'connect')
    assert.equal(details.code, code)
    assert.doesNotMatch(JSON.stringify(details), /secret/)
    assert.equal(calls, code === 'ETIMEDOUT' ? 2 : 1)
  }
})

test('dispatch errors are classified without retry or raw payloads', async () => {
  let sends = 0
  const details = await atStage('dispatch', async () => {
    sends++
    throw Object.assign(Error('ExpoPushToken[private]'), { code: 'ETIMEDOUT' })
  }).catch(failureDetails)
  assert.equal(sends, 1)
  assert.deepEqual(details, { stage: 'dispatch', code: 'ETIMEDOUT', message: 'Connection timed out' })
  assert.equal(failureDetails(Object.assign(Error('private'), { code: 'private' })).code, 'UNKNOWN')
})
