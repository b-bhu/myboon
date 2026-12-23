import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { monitor } from './monitor.js'

const failed = { stage: 'cleanup', code: '25006', message: 'private' }
const url = 'https://example.invalid/private'

test('scheduled processes retain failures, queue alerts offline and deduplicate on recovery', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'notification-monitor-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const env = { NOTIFICATIONS_MONITOR_DIR: dir, NOTIFICATIONS_ALERT_WEBHOOK_URL: url }
  const calls: { key: string; body: string }[] = []
  let online = false
  const request: typeof fetch = async (_, init) => {
    calls.push({ key: new Headers(init?.headers).get('idempotency-key')!, body: String(init?.body) })
    return new Response(null, { status: online ? 204 : 503 })
  }
  await monitor(env, failed, request)
  await monitor(env, undefined, request) // an interrupted streak must not count
  for (let i = 0; i < 4; i++) await monitor(env, failed, request)
  assert.equal(calls.length, 0)

  // Real fresh process, no webhook configured. The threshold notice must
  // survive its exit without needing the database or an outbound request.
  const child = spawnSync(process.execPath, ['--import', 'tsx', 'run.ts'], {
    cwd: new URL('.', import.meta.url), encoding: 'utf8',
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      DOTENV_CONFIG_PATH: join(dir, 'no-env'), NOTIFICATIONS_MONITOR_DIR: dir,
      NOTIFICATIONS_ENABLED: 'true', NOTIFICATIONS_WORKER_ENABLED: 'true',
    },
  })
  assert.equal(child.status, 1)
  assert.match(child.stderr, /operator alert pending/)
  await monitor(env, failed, request)
  assert.equal(calls.length, 1)
  online = true
  await monitor(env, undefined, request)
  assert.deepEqual(calls[0], calls[1])
  assert.doesNotMatch(JSON.stringify(calls), /private/)
  const notices = calls.slice(1).map(call => JSON.parse(call.body))
  assert.deepEqual(notices.map(n => [n.event, n.failures]), [['outage', 5], ['recovery', 6]])
  assert.equal(notices[0].id, notices[1].id)
  assert.notEqual(calls[1]?.key, calls[2]?.key)
  assert.equal(notices[0].latest.code, 'CONFIG')
  assert.equal(notices[1].latest.code, failed.code)
  assert.equal(notices[0].worker, 'myboon-notifications')
  assert.ok(notices[0].startedAt)
  await monitor(env, undefined, request)
  assert.equal(calls.length, 3)

  for (let i = 0; i < 8; i++) await monitor(env, failed, request)
  assert.equal(calls.length, 4)
  assert.notEqual(calls[3]?.key, calls[0]?.key)
})
