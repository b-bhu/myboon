import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import type { Pool } from 'pg'
import { claim, current, plan } from './queue.js'
import { dispatch, runPass, type Worker } from './worker.js'
import { encryptNotificationToken } from './registry.js'

test('editorial claims retain microseconds, recheck the exact report and release only skipped quota', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  // Run production SQL with a minimal public Latest source. Match pg's Date
  // decoding and rowCount, including ON CONFLICT DO NOTHING.
  const client = {
    release() {},
    async query(sql: string, args?: unknown[]) {
      const r = await db.query(sql, args)
      return { rows: r.rows, rowCount: r.affectedRows || r.rows.length }
    },
  }
  const pool = { ...client, connect: async () => client } as unknown as Pool
  await db.exec(`
    create schema atlas;
    create role anon; create role authenticated; create role service_role; create role latest_update_worker;
    create table atlas.entities(id int primary key, slug text, name text, type text, status text);
    create table atlas.latest_updates(id uuid primary key, entity_id int, headline text, body text,
      published_at timestamptz, visibility text, what_happened text, how_we_got_here text, what_to_watch text);
    create view atlas.latest_update_timeline as select u.*, e.slug entity_slug from atlas.latest_updates u
      join atlas.entities e on u.entity_id=e.id;
    insert into atlas.entities values (1,'bitcoin','Bitcoin','asset','active');
  `)
  for (const file of ['010000_atlas_notification_batches', '010100_atlas_notification_registry',
    '010200_atlas_notification_delivery', '010300_atlas_notification_candidates_owner_rights']) {
    await db.exec(readFileSync(new URL(`../../../../supabase/migrations/20261216${file}.sql`, import.meta.url), 'utf8'))
  }
  const key = 'ba'.repeat(32)
  // Keep the fixture near local noon regardless of the CI clock.
  const hour = new Date().getUTCHours()
  const timezone = hour >= 9 && hour < 20 ? 'UTC' : 'Pacific/Tarawa'
  await db.query(`insert into atlas.notification_devices values
    ('phone','reader','proof',$1,'token-hash',$2,now()-interval '2 hours')`,
    [encryptNotificationToken('fixture', key), JSON.stringify({ general: true, timezone })])
  async function publish(runPlanner = true) {
    await db.exec(`
      with report as (
        insert into atlas.latest_updates values (gen_random_uuid(),1,'Title','Body',
          date_trunc('second',now()) - interval '2 minutes' + interval '284742 microseconds','live') returning id
      ), batch as (
        insert into atlas.notification_batches(id,recover_after) values(gen_random_uuid(),now()) returning id
      ), completed as (
        insert into atlas.notification_completions(batch_id) select id from batch returning batch_id
      )
      insert into atlas.notification_events select batch_id,id,id::text,80,'general','Title','Body' from completed,report;
    `)
    if (runPlanner) return plan(pool, [], undefined)
  }
  let sent = 0
  const worker = { pool, tokenKey: key, provider: {
    async send() { sent++; return { state: 'ticket', ticket: 'fixture' } },
  } } as unknown as Worker
  await publish(false)
  // Simulate a pooler that keeps handing back the same bad session until
  // the worker holds it in a transaction and requests another backend.
  let pinned = false
  let destroyed = false
  const bad = {
    on() {},
    async query(sql: string) {
      if (sql === 'begin') pinned = true
      else if (sql === 'rollback') pinned = false
      else assert.equal(sql, 'show transaction_read_only')
      return { rows: [{ transaction_read_only: 'on' }] }
    },
    release(destroy: boolean) { destroyed = destroy },
  }
  const contaminated = { ...client, connect: async () => pinned ? client : bad } as unknown as Pool
  assert.deepEqual(await runPass({ ...worker, pool: contaminated }), { queued: 1, processed: 1 })
  assert.equal(pinned, false)
  assert.equal(destroyed, true)
  assert.equal(sent, 1, 'an unchanged public report must reach the provider')
  assert.equal(await plan(pool, [], undefined), 0)
  assert.equal(await publish(), 1)
  const edited = (await claim(pool))!
  await db.query("update atlas.latest_updates set published_at=published_at+interval '1 microsecond' where id=$1",
    [edited.data.updateId])
  assert.equal(await current(pool, edited.id), undefined)
  await dispatch(worker, edited)
  assert.equal(sent, 1)
  assert.equal(await plan(pool, [], undefined), 0, 'skips must not be replayed')
  assert.equal(await publish(), 1)
  await db.exec("update atlas.notification_deliveries set state='unknown' where state='pending'")
  assert.equal(await publish(), 1, 'a skipped claim frees capacity')
  assert.equal(await publish(), 0, 'ticket, unknown and pending all reserve capacity')

  // Losing the response after an external send must never replay that claim.
  worker.provider.send = async () => { sent++; throw Object.assign(Error(), { code: '25006' }) }
  await assert.rejects(runPass(worker), { stage: 'dispatch' })
  assert.equal(sent, 2)
  assert.deepEqual(await runPass(worker), { queued: 0, processed: 0 })
  assert.equal(sent, 2)
})
