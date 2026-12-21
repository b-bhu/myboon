import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import {
  crossings, localTime, selectEditorial,
  type Alert, type Candidate, type Device, type Spot,
} from './policy.js'

type Binding = Device & { revision: string }
type Database = Pick<PoolClient, 'query'>

// This runs under the planner advisory lock. The durable unique keys also
// protect against process restarts and multiple installations for a reader.
async function enqueue(db: Database, device: Binding, alert: Alert, now: number, observedAt?: string) {
  const day = alert.data.kind === 'latest' ? localTime(now, device.preferences.timezone).day : null
  const id = randomUUID()
  const result = await db.query(`
    insert into atlas.notification_deliveries
      (id, owner_id, installation, consent_at, token_hash, source_key, development,
       title, body, data, observed_at, expires_at, editorial_day, cooldown)
    select $1, owner_id, installation, since, token_hash, $2, $3, $4, $5, $6, $7, $8, $9, $10
      from atlas.notification_devices d
      where installation=$11 and owner_id=$12 and since=$13 and since < $7
      and ($9::date is null or (select count(*) from atlas.notification_deliveries
        where owner_id=$12 and editorial_day=$9 and state <> 'skipped') < 3)
      and ($10::text is null or not exists (select 1 from atlas.notification_deliveries
        where owner_id=$12 and cooldown=$10 and created_at > now() - interval '6 hours'))
    on conflict do nothing`, [id, alert.key, alert.development, alert.title, alert.body,
    { ...alert.data, deliveryId: id }, observedAt ?? new Date(alert.at), new Date(alert.expires), day,
    alert.cooldown ?? null, device.installation, device.owner_id, device.revision])
  return result.rowCount === 1
}

export async function plan(pool: Pool, spots: Spot[], activity: Alert | undefined, now = Date.now()) {
  const db = await pool.connect()
  try {
    await db.query('begin')
    await db.query("set local lock_timeout='2s'")
    const lock = await db.query('select pg_try_advisory_xact_lock(1339, 1) as acquired')
    if (!lock.rows[0].acquired) {
      await db.query('rollback')
      return 0
    }
    // No historical replay, even on first start after a prolonged outage.
    // Date loses sub-millisecond precision. Carry the original value through
    // selection for the exact publication check immediately before dispatch.
    const candidates = await db.query<Candidate>(`select *, published_at::text as published_exact
      from atlas.notification_candidates
      where published_at > now() - interval '1 hour' and completed_at > now() - interval '1 hour'
      order by completed_at desc, batch_id, update_id`)
    const batches = new Map<string, Candidate[]>()
    for (const c of candidates.rows) {
      if (!batches.has(c.batch_id)) batches.set(c.batch_id, [])
      batches.get(c.batch_id)!.push(c)
    }
    const changes: [Spot, Spot][] = []
    for (const next of spots) {
      if (!Number.isFinite(next.usd) || !(next.usd > 0 && next.at <= now && next.at > now - 120000)) continue
      const previous = await db.query<{ usd: number; observed_at: Date }>(
        'select usd, observed_at from atlas.notification_spots where asset=$1', [next.asset])
      const last = previous.rows[0]
      if (last && +last.observed_at >= next.at) continue
      await db.query(`insert into atlas.notification_spots values ($1, $2, $3)
        on conflict (asset) do update set usd=$2, observed_at=$3`, [next.asset, next.usd, new Date(next.at)])
      if (last && last.usd !== next.usd) changes.push([{ asset: next.asset, usd: last.usd, at: +last.observed_at }, next])
    }

    let count = 0
    if (batches.size || activity || changes.length) {
      const readers = new Map<string, Binding[]>()
      const devices = await db.query<Binding>(`select installation, owner_id, preferences, since, since::text as revision
        from atlas.notification_devices order by owner_id, since desc, installation`)
      for (const device of devices.rows) {
        if (!readers.has(device.owner_id)) readers.set(device.owner_id, [])
        readers.get(device.owner_id)!.push(device)
      }
      for (const devices of readers.values()) {
        for (const batch of batches.values()) {
          const selected = selectEditorial(devices, batch, now)
          if (selected && await enqueue(db, selected.device as Binding, selected.alert, now, selected.observedAt)) count++
        }
        for (const device of devices) {
          const prefs = device.preferences
          if (activity && prefs.activity && activity.at > +device.since && activity.expires > now &&
              !localTime(now, prefs.timezone).quiet && !localTime(activity.at, prefs.timezone).quiet &&
              await enqueue(db, device, activity, now)) count++
          for (const [prev, next] of changes) {
            const { events, consumed } = crossings(device, prev, next, now)
            for (const event of events) if (await enqueue(db, device, event, now)) count++
            if (consumed.length && prefs.rules) {
              prefs.rules = prefs.rules.map(r => consumed.includes(r.id) ? { ...r, armed: false } : r)
              // A user edit always advances since. Never overwrite a newer preference.
              await db.query(`update atlas.notification_devices set preferences=$1
                where installation=$2 and owner_id=$3 and since=$4`,
                [prefs, device.installation, device.owner_id, device.revision])
            }
          }
        }
      }
    }
    await db.query('commit')
    return count
  } catch (error) {
    await db.query('rollback')
    throw error
  } finally { db.release() }
}

export type Claim = {
  id: string; title: string; body: string; data: Record<string, string>
  expires_at: Date; attempts: number; ticket: string | null
}

// Transition before making any external request. A crash after this point
// has ambiguous delivery and the row cannot be picked up for a second send.
export async function claim(db: Database) {
  const result = await db.query<Claim>(`update atlas.notification_deliveries set state='sending',
      attempts=attempts+1, next_attempt=now()+interval '2 minutes'
    where id=(select id from atlas.notification_deliveries
      where state='pending' and next_attempt<=now() and expires_at>now()
      order by next_attempt, id limit 1 for update skip locked)
    returning id, title, body, data, expires_at, attempts, ticket`)
  return result.rows[0]
}

export async function current(db: Database, id: string) {
  const result = await db.query<{ token: string; timezone?: string }>(`
    select device.token, device.preferences->>'timezone' as timezone
    from atlas.notification_deliveries d join atlas.notification_devices device using (installation, owner_id)
    where d.id=$1 and d.state='sending' and d.expires_at>clock_timestamp()
      and d.consent_at=device.since and d.observed_at>device.since and d.token_hash=device.token_hash
      and (d.data->>'kind'<>'latest' or exists (
        select 1 from atlas.notification_candidates c where c.update_id=(d.data->>'updateId')::uuid
          and 'batch:'||c.batch_id::text=d.source_key and c.headline=d.title and c.body=d.body
          and c.published_at=d.observed_at and c.importance>=65
          and ((c.audience='general' and device.preferences->>'general'='true') or
            (device.preferences->>'stories'='true' and (device.preferences->'entities') ? c.slug))))`, [id])
  return result.rows[0]
}

export async function clean(db: Database) {
  await db.query(`update atlas.notification_deliveries set state='skipped', hidden=true
    where state='pending' and expires_at<=now()`)
  await db.query(`update atlas.notification_deliveries set state='unknown'
    where (state='sending' and next_attempt<now()) or (state='ticket' and accepted_at<now()-interval '23 hours')`)
  await db.query("delete from atlas.notification_challenges where issued_at<now()-interval '5 minutes'")
  await db.query("delete from atlas.notification_deliveries where created_at<now()-interval '30 days'")
}
