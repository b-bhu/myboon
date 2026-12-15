import assert from 'node:assert/strict'
import test from 'node:test'
import type { ActivityEvent } from '@myboon/shared/activity-engine'
import { SOL_MINT } from '@myboon/shared/latest-updates'
import { createActivityContext, type ActivityContextOptions } from './context.js'

const path = '/market/activity/events/abc/context'
const other = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
const event: ActivityEvent = {
  id: 'abc', signal: 'abc', kind: 'trades', mint: SOL_MINT, symbol: 'SOL',
  headline: 'Observation', subject: 'Solana', window: '1h', observedAt: '2026-12-15T00:00:00Z',
  metric: { label: 'Volume', value: 100000, unit: 'usd' },
  coverage: '', summary: '', facts: [], attribution: '',
}
const token = (mint: string) => ({ mint, symbol: 'SOL', name: null, decimals: null, iconUrl: null, verified: true })
const options: ActivityContextOptions = {
  supabaseUrl: 'https://project.example.test', serviceRoleKey: 'test',
  lookup: async ([mint]) => [token(mint)], phoenix: async symbol => symbol === 'SOL',
  read: async () => [],
}

test('Only exact public attachments are returned and every tap rechecks ownership and actions', async () => {
  let visible = true
  const tables: string[] = []
  const id = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100'
  const app = createActivityContext(() => event, {
    ...options,
    lookup: async () => [token(visible ? SOL_MINT : other)],
    phoenix: async () => visible,
    async read<T>(table: string, params: URLSearchParams) {
      tables.push(table)
      if (table === 'latest_updates_by_asset') {
        assert.equal(params.get('asset_refs'), 'ov.{solana}')
        assert.equal(params.get('limit'), '2')
      }
      const key = visible ? 'solana' : 'bitcoin'
      const rows: Record<string, unknown[]> = {
        latest_updates_by_asset: [{ id, entity_name: 'Solana', entity_slug: 'solana', entity_type: 'asset',
          approved_assets: [{ asset_key: key, display_symbol: 'SOL' }], published_at: event.observedAt }],
        entities: [{ id: 'active' }], public_story_items: [{ main_entity_id: 'active' }],
        entity_assets: [{ entity_id: 'active', rank: 1, asset_key: key }],
      }
      return rows[table] as T[]
    },
  })
  const first = await app.request(path)
  assert.equal(first.headers.get('Cache-Control'), 'no-store')
  const body = await first.json()
  assert.equal(body.update.id, id)
  assert.deepEqual(body.story, { slug: 'solana', name: 'Solana' })
  assert.deepEqual(body.actions.map((a: { kind: string }) => a.kind), ['swap', 'spot', 'perps'])
  assert.deepEqual(tables, ['latest_updates_by_asset', 'entities', 'public_story_items', 'entity_assets'])
  visible = false
  const changed = await (await app.request(path)).json()
  assert.deepEqual(changed.actions, [])
  assert.equal(changed.update, null)
  assert.equal(changed.story, null)
})

test('A ticker collision cannot inherit editorial links or perps. Exact Jupiter verification is independent.', async () => {
  let calls = 0
  const app = createActivityContext(() => ({ ...event, mint: other }), {
    ...options, read: async () => { calls++; return [] }, phoenix: async () => { calls++; return true },
  })
  const body = await (await app.request(path + '?mint=' + SOL_MINT)).json()
  assert.equal(calls, 0)
  assert.equal(body.update, null)
  assert.equal(body.story, null)
  assert.deepEqual(body.actions.map((a: { mint: string }) => a.mint), [other, other])
})

test('Missing and expired events fail closed, including expiry during a read', async () => {
  let current: ActivityEvent | undefined = { ...event, mint: other }
  let calls = 0
  const app = createActivityContext(() => current, { ...options, lookup: async () => {
    calls++; current = undefined; return [token(other)]
  } })
  assert.equal((await app.request(path)).status, 404)
  assert.equal((await app.request(path)).status, 404)
  current = { ...event, mint: 'bad' }
  assert.equal((await (await app.request(path)).json()).mint, null)
  assert.equal(calls, 1)
})

test('Venue failure keeps independent capabilities and exposes total outage', async () => {
  let mint = SOL_MINT
  const app = createActivityContext(() => ({ ...event, mint }), {
    ...options, lookup: async () => { throw new Error('offline') },
  })
  const first = await (await app.request(path)).json()
  assert.equal(first.partial, true)
  assert.equal(first.actions[0].symbol, 'SOL-PERP')
  mint = other
  assert.equal((await app.request(path)).status, 503)
})
