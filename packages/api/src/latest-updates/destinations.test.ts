import assert from 'node:assert/strict'
import test from 'node:test'
import { SOL_MINT } from '@myboon/shared/latest-updates'
import { createDestinations } from './destinations.js'
import { reviewedLinks, resolveReviewedLinks } from './reviewed-links.js'

const subject = { subjectType: 'update' as const, subjectId: 'b62a4dd9-7934-42d6-bd2c-1ff614a54100' }
const sol = { assetKey: 'solana', mint: SOL_MINT }
const pool = { ...subject, ...sol, kind: 'pool', pairMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  poolAddress: '11111111111111111111111111111111' }
const question = { ...subject, kind: 'prediction', slug: 'test-question', conditionId: '0x' + 'a'.repeat(64) }
const links = reviewedLinks(JSON.stringify([pool,question]))
const market = { slug: question.slug, conditionId: question.conditionId, active: true, closed: false,
  acceptingOrders: true, enableOrderBook: true, question: 'An open public question?', endDate: '2099-12-12T00:00:00Z',
  clobTokenIds: ['123','456'] }
const data = { address: pool.poolAddress, approvedByMeteora: true, tokenX: { address: sol.mint },
  tokenY: { address: pool.pairMint }, pair: 'SOL/USDC' }
const readers = {
  async prediction(slug: string) { assert.equal(slug, question.slug); return [market] },
  async pool(address: string) { assert.equal(address, pool.poolAddress); return { data, freshness: { state: 'live' } } },
}

test('subject links fail closed on ambiguity, mismatch, stale pools and expired questions', async () => {
  assert.deepEqual(reviewedLinks('{invalid'), [])
  assert.deepEqual(reviewedLinks(), [])
  const match = await resolveReviewedLinks(links, subject, sol, readers)
  assert.deepEqual(match.actions.map(action => action.kind), ['prediction','pool'])
  assert.equal(match.actions[0]?.conditionId, question.conditionId)
  assert.equal(match.actions[0]?.endDate, market.endDate)
  assert.equal(match.actions[1]?.pairMint, pool.pairMint)
  assert.deepEqual((await resolveReviewedLinks(links, { ...subject, subjectId: 'other' }, sol, readers)).actions, [])
  assert.deepEqual((await resolveReviewedLinks([...links,...links], subject, sol, readers)).actions, [])
  for (const patch of [{ closed: true }, { endDate: '1999-01-02' }, { conditionId: 'another' }, { acceptingOrders: false }]) {
    const result = await resolveReviewedLinks(links, subject, sol, {
      prediction: async () => [{ ...market, ...patch }], pool: async () => ({ data, freshness: { state: 'stale' } }),
    })
    assert.deepEqual(result.actions, [])
  }
  const partial = await resolveReviewedLinks(links, subject, sol, {
    prediction: async () => { throw new Error('offline') },
    pool: async () => ({ data: { ...data, tokenY: data.tokenX }, freshness: { state: 'live' } }),
  })
  assert.equal(partial.partial, true)
  assert.deepEqual(partial.actions, [])
})

test('public visibility gates independent venue reads and a transient venue outage leaves other choices intact', async () => {
  let visible = true, reads = 0
  const app = createDestinations({
    supabaseUrl: 'https://project.example.test', serviceRoleKey: 'test',
    reviewed: JSON.stringify(links), venueReaders: readers,
    jupiter: async mint => { reads++; return mint === SOL_MINT },
    phoenix: async () => { throw new Error('offline') }, active: async () => true,
    async read<T>(table: string) {
      const result: Record<string, unknown[]> = {
        latest_update_timeline: visible ? [{ id: subject.subjectId, entity_slug: 'solana', entity_type: 'asset', entity_name: 'Solana',
          published_at: '2026-01-01T00:00:00Z', action_kinds: ['swap','perps'] }] : [],
        entities: [{ id: 'public-record' }], public_story_items: [{ main_entity_id: 'public-record' }], event_releases: [],
      }
      return result[table] as T[]
    },
  })
  const path = '/feed/destinations?subjectType=update&subjectId=' + subject.subjectId + '&assetId=solana'
  const body = await (await app.request(path)).json() as { partial: boolean; actions: { kind: string }[] }
  assert.deepEqual(body.actions.map(item => item.kind), ['swap','prediction','pool'])
  assert.equal(body.partial, true)
  visible = false
  assert.equal((await app.request(path)).status, 404)
  assert.equal(reads, 1)
})
