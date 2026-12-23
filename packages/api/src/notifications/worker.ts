import { atStage, initialClient } from './diagnostics.js'
import type { Pool, PoolClient } from 'pg'
import type { ActivityEvent, ActivityPage } from '@myboon/shared/activity-engine'
import type { CoingeckoClient } from '../coingecko/client.js'
import { decryptNotificationToken } from './registry.js'
import { claim, clean, current, plan, type Claim } from './queue.js'
import { localTime, minute, reviewedActivity, sampleSpots } from './policy.js'
import type { Outcome, Provider } from './expo.js'

export function activitySource(port: number, request = fetch) {
  async function get<T>(path: string) {
    try {
      const res = await request('http://127.0.0.1:' + port + '/market/activity/' + path, {
        redirect: 'error', signal: AbortSignal.timeout(5000),
      })
      if (res.ok) return await res.json() as T
    } catch { /* Activity downtime never blocks editorial alerts. */ }
  }
  return {
    async latest() {
      const page = await get<ActivityPage>('timeline?kind=trades')
      if (!Array.isArray(page?.items)) return
      for (const event of page.items) {
        const result = event && reviewedActivity(event, Date.now())
        if (result) return result
      }
    },
    async visible(row: Claim) {
      const event = await get<ActivityEvent>('events/' + encodeURIComponent(row.data.activityEventId))
      const checked = event && reviewedActivity(event, Date.now())
      return !!checked && checked.data.activityEventId === row.data.activityEventId &&
        checked.title === row.title && checked.body === row.body
    },
  }
}
export interface Worker {
  pool: Pool
  tokenKey: string
  client: CoingeckoClient
  provider: Provider
  activity?: ReturnType<typeof activitySource>
}

export async function settle(pool: Pool, row: Claim, result: Outcome, now = Date.now()) {
  const backoff = minute * 2 ** (row.attempts - 1)
  const state = result.state === 'retry'
    ? (row.attempts < 3 && now + backoff < +row.expires_at ? 'pending' : 'failed')
    : result.state
  const ticket = result.state === 'ticket' ? result.ticket : null
  // A receipt can arrive after a rotation or logout. Revoke only the rejected binding.
  await pool.query(`with changed as (
    update atlas.notification_deliveries set state=$2,
      ticket=case when $2='pending' then null else coalesce($3,ticket) end,
      accepted_at=case when $2='ticket' then now() when $2='pending' then null else accepted_at end,
      hidden=$2 in ('invalid','failed'), next_attempt=$4
    where id=$1 and state=$5 and attempts=$6 and ticket is not distinct from $7
    returning installation, owner_id, token_hash, consent_at)
    delete from atlas.notification_devices d using changed c
      where $2='invalid' and d.installation=c.installation and d.owner_id=c.owner_id
        and d.token_hash=c.token_hash and d.since=c.consent_at`, [
    row.id, state, ticket, new Date(now + (ticket ? 15 * minute : backoff)),
    result.state !== 'ticket' && row.ticket ? 'ticket' : 'sending', row.attempts, row.ticket,
  ])
}

async function receipts({ pool, provider }: Worker) {
  const rows = await pool.query<Claim & { ticket: string }>(`update atlas.notification_deliveries
    set next_attempt=now()+interval '15 minutes'
    where id in (select id from atlas.notification_deliveries where state='ticket' and next_attempt<=now()
      order by next_attempt limit 500 for update skip locked)
    returning id, ticket, expires_at, attempts`)
  if (!rows.rows.length) return
  const results = await provider.receipts(rows.rows.map(row => row.ticket))
  for (const row of rows.rows) {
    const outcome = results.get(row.ticket)
    if (outcome) await settle(pool, row, outcome)
  }
}

export async function dispatch(worker: Worker, row: Claim) {
  const { pool, activity, tokenKey, provider } = worker
  const visible = row.data.kind !== 'activity' || await activity?.visible(row)
  const device = visible && await current(pool, row.id)
  if (!device || +row.expires_at <= Date.now() ||
      (row.data.kind !== 'price' && localTime(Date.now(), device.timezone ?? undefined).quiet)) {
    await pool.query("update atlas.notification_deliveries set state='skipped', hidden=true where id=$1 and state='sending'", [row.id])
    return
  }
  const token = decryptNotificationToken(device.token, tokenKey)
  const result = await provider.send(token, { title: row.title, body: row.body, data: row.data,
    expiration: Math.floor(+row.expires_at / 1000) })
  await settle(pool, row, result)
}

// A transaction pooler can return a different backend after every commit.
// Check the effective mode inside the transaction that will do the writes.
async function beginWritable(db: PoolClient) {
  await db.query('begin')
  const { rows } = await db.query('show transaction_read_only')
  return rows[0]?.transaction_read_only === 'off'
}

async function discard(db: PoolClient) {
  try { await db.query('rollback') }
  catch { /* The connection is being destroyed. Preserve the original error. */ }
  finally { db.release(true) }
}

export async function runPass(worker: Worker) {
  const first = await initialClient(worker.pool)
  let quarantined: PoolClient | undefined
  try {
    await atStage('cleanup', async () => {
      let db: PoolClient | undefined = first
      try {
        if (!await beginWritable(first)) {
          // Keep this backend checked out so even a LIFO pooler must choose
          // another one. No table locks or changes on the read-only session.
          // pg only installs its idle error listener after release. A pooler
          // can close this held client while the healthy one is processing.
          first.on('error', () => console.warn('[notifications] read-only connection closed'))
          quarantined = first
          db = undefined
          console.warn('[notifications] read-only connection', { stage: 'cleanup', code: '25006', outcome: 'retrying' })
          db = await worker.pool.connect()
          if (!await beginWritable(db)) {
            throw Object.assign(new Error('Read-only transaction'), { code: '25006' })
          }
        }
        await clean(db)
        await db.query('commit')
        db.release()
        db = undefined
      } finally {
        if (db) await discard(db)
      }
    })
    if (quarantined) console.info('[notifications] writable alternative acquired', { stage: 'cleanup', code: '25006', outcome: 'recovered' })
    return await processQueue(worker)
  } finally {
    if (quarantined) await discard(quarantined)
  }
}

async function processQueue(worker: Worker) {
  const { pool, client, activity } = worker
  await atStage('receipts', () => receipts(worker))
  const { rows: [needs] } = await atStage('preferences', () => pool.query(`
    select exists(select 1 from atlas.notification_devices) as any_device,
      exists(select 1 from atlas.notification_devices where preferences->>'activity'='true') as activity,
      exists(select 1 from atlas.notification_devices where preferences->>'prices'='true'
        or preferences @> '{"rules":[{"armed":true}]}') as prices`))
  if (!needs.any_device) return { queued: 0, processed: 0 }
  const [samples, alert] = await atStage('sources', () => Promise.all([
    needs.prices ? sampleSpots(client) : [],
    needs.activity ? activity?.latest() : undefined,
  ]))
  const queued = await atStage('plan', () => plan(pool, samples, alert))
  const until = Date.now() + 40_000
  let processed = 0
  async function drain() {
    while (Date.now() < until) {
      const row = await atStage('claim', () => claim(pool))
      if (!row) break
      await atStage('dispatch', () => dispatch(worker, row))
      processed++
    }
  }
  await Promise.all([drain(), drain(), drain()])
  return { queued, processed }
}
