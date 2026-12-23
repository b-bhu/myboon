import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { failureDetails } from './diagnostics.js'

type Failure = Pick<ReturnType<typeof failureDetails>, 'stage' | 'code'>
type Incident = {
  id: string
  startedAt: string
  failures: number
  latest: Failure & { at: string }
}
type Notice = Incident & {
  worker: 'myboon-notifications'
  event: 'outage' | 'recovery'
  at: string
}
type State = { incident?: Incident; pending: Notice[] }
const threshold = 5

function record(state: State, failure: Failure | undefined, at: string) {
  if (failure) {
    const latest = { stage: failure.stage, code: failure.code, at }
    const incident = state.incident ??= { id: randomUUID(), startedAt: at, failures: 0, latest }
    incident.latest = latest
    if (++incident.failures === threshold) {
      state.pending.push({ ...incident, worker: 'myboon-notifications', event: 'outage', at })
    }
  } else if (state.incident) {
    if (state.incident.failures >= threshold) {
      state.pending.push({ ...state.incident, worker: 'myboon-notifications', event: 'recovery', at })
    }
    delete state.incident
  }
}

// PM2 runs a single scheduled process. Persist the outcome before attempting
// delivery so the next process can retry even when PostgreSQL is unavailable.
export async function monitor(env: NodeJS.ProcessEnv, failure?: Failure, request = fetch) {
  const dir = env.NOTIFICATIONS_MONITOR_DIR || join(homedir(), '.myboon', 'notifications')
  const path = join(dir, 'status.json')
  async function save(state: State) {
    await writeFile(path + '.tmp', JSON.stringify(state), { mode: 0o600 })
    await rename(path + '.tmp', path)
  }
  await mkdir(dir, { recursive: true, mode: 0o700 })
  let state: State
  try { state = JSON.parse(await readFile(path, 'utf8')) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    state = { pending: [] }
  }
  if (!failure && !state.incident && !state.pending.length) return
  record(state, failure, new Date().toISOString())
  await save(state)

  // Bound the total time after queue processing, even with a backlog.
  const signal = AbortSignal.timeout(2000)
  for (const notice of state.pending.slice(0, 2)) {
    try {
      const url = new URL(env.NOTIFICATIONS_ALERT_WEBHOOK_URL || '')
      if (url.protocol !== 'https:') throw new Error()
      const result = await request(url, {
        method: 'POST', redirect: 'error', signal,
        headers: { 'content-type': 'application/json', 'idempotency-key': notice.id + ':' + notice.event },
        body: JSON.stringify(notice),
      })
      await result.body?.cancel()
      if (!result.ok) throw new Error()
    } catch {
      console.error('[notifications] operator alert pending', { event: notice.event })
      return
    }
    state.pending.shift()
    await save(state)
  }
}
