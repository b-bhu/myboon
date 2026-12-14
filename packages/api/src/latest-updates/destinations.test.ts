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

const updatePath = '/feed/destinations?subjectType=update&subjectId=' + subject.subjectId
const occurrence = { source_event_id: 'backpack:economic:' + 'a'.repeat(24), release_date: '2026-02-28' }

function fixture() {
  const seen: string[] = []
  const state = {
    active: true, public: true, calendarFails: false, storyFails: false, activityFails: false,
    releases: [occurrence],
    assets: [
      {asset_key:'bitcoin', instrument_id:'coin:bitcoin', action_kinds:['swap','perps']},
      {asset_key:'wrapped-bitcoin', instrument_id:'coin:wrapped-bitcoin', action_kinds:['perps'], display_symbol:'BTC'},
      {asset_key:'solana', instrument_id:null, action_kinds:['swap','perps']},
    ],
  }
  const app = createDestinations({
    supabaseUrl:'https://example.invalid',serviceRoleKey:'test',reviewed:'[]',
    phoenix: async symbol => { seen.push(symbol); return state.active },
    jupiter: async mint => { seen.push('jupiter'); return mint === SOL_MINT },
    active: async mint => {
      seen.push('activity')
      if (state.activityFails) throw new Error('offline')
      return mint === SOL_MINT
    },
    async read<T>(table: string, params: URLSearchParams) {
      seen.push(table)
      if (table === 'public_story_items' && state.storyFails) throw new Error('offline')
      if (table === 'event_releases') {
        if (state.calendarFails) throw new Error('offline')
        assert.equal(params.get('update_id'), 'eq.' + subject.subjectId)
        assert.equal(params.get('entity_id'), 'eq.entity')
      }
      const rows: Record<string, unknown[]> = {
        latest_update_timeline: [{id:subject.subjectId,entity_slug:'report',entity_type:'organization',
          entity_name:'Report',published_at:'2026-03-01T00:00:00Z',approved_assets:state.assets}],
        entities: [{ id:'entity' }], public_story_items: state.public ? [{main_entity_id:'entity'}] : [],
        event_releases: state.releases, entity_assets: state.assets,
      }
      return rows[table] as T[]
    },
  })
  return { app, seen, state }
}

test('Phoenix rechecks the selected approved ID, with no trade side, lookalike or fallback', async () => {
  const {app,seen,state} = fixture()
  const bitcoin = updatePath + '&assetId=bitcoin'
  const body = await (await app.request(bitcoin)).json()
  assert.deepEqual(body.actions, [{kind:'perps',label:'BTC perpetual on Phoenix',symbol:'BTC-PERP'}])
  assert.deepEqual(body.related, [{kind:'story',id:'report'}, {kind:'calendar',id:occurrence.source_event_id,date:occurrence.release_date}])
  state.active = false
  assert.deepEqual((await (await app.request(bitcoin)).json()).actions, [])
  state.active = true
  state.assets[0]!.action_kinds = []
  for (const path of [bitcoin, updatePath + '&assetId=wrapped-bitcoin', updatePath]) {
    assert.deepEqual((await (await app.request(path)).json()).actions, [])
  }
  assert.equal(seen.filter(key => key === 'BTC').length, 2)
  assert.equal((await app.request(updatePath + '&assetId=ethereum')).status, 404)
})

test('Story, Activity and Calendar resolve independently and retry only the requested reads', async () => {
  const {app,seen,state} = fixture()
  const path = updatePath + '&assetId=solana'
  state.calendarFails = state.storyFails = true
  const first = await (await app.request(path)).json()
  assert.deepEqual(first.failed, ['story','calendar'])
  assert.deepEqual(first.related, [{kind:'activity',id:SOL_MINT}])
  assert.equal(first.partial, true)
  assert.equal(first.entitySlug,null)
  const retry = path + '&retry=story,calendar'
  assert.equal((await app.request(retry)).status,503)
  state.calendarFails = state.storyFails = state.public = false
  seen.length = 0
  const recovered = await (await app.request(retry)).json()
  assert.deepEqual(recovered.related,[{kind:'calendar',id:occurrence.source_event_id,date:occurrence.release_date}])
  assert.equal(recovered.partial,false)
  assert.deepEqual(seen,['latest_update_timeline','entities','public_story_items','event_releases'])
  state.activityFails = state.public = true
  state.releases = [{...occurrence,release_date:'2026-02-31'}]
  const partial = await (await app.request(path)).json()
  assert.deepEqual(partial.failed,['activity'])
  assert.deepEqual(partial.related,[{kind:'story',id:'report'}])
  assert.equal((await app.request(path + '&retry=all')).status,400)
  state.assets = []
  assert.equal((await app.request(retry)).status,404)
})

test('a Story retry still requires a public item and a linked asset', async () => {
  const {app,state} = fixture()
  const path = '/feed/destinations?subjectType=story&subjectId=report&assetId=bitcoin&retry=phoenix'
  assert.equal((await (await app.request(path)).json()).actions[0].symbol,'BTC-PERP')
  const subjectOnly = await app.request('/feed/destinations?subjectType=story&subjectId=report')
  assert.deepEqual((await subjectOnly.json()).actions, [])
  state.public = false
  assert.equal((await app.request(path)).status,404)
  state.public = true
  state.assets = []
  assert.equal((await app.request(path)).status,404)
})

test('a public Bitcoin Story keeps its reviewed question without inventing an unattached Bitcoin market', async () => {
  const path = '/feed/destinations?subjectType=story&subjectId=bitcoin'
  const checked: string[] = []
  const attached = ['wrapped-bitcoin']
  let available = false
  const app = createDestinations({
    supabaseUrl: 'https://example.invalid', serviceRoleKey: 'test',
    reviewed: JSON.stringify([{ ...question, subjectType: 'story', subjectId: 'bitcoin' }]),
    venueReaders: readers,
    phoenix: async symbol => { checked.push(symbol); return available },
    active: async () => false,
    async read<T>(table: string, params: URLSearchParams) {
      if (table === 'entities') {
        assert.equal(params.get('slug'), 'eq.bitcoin')
        assert.equal(params.get('status'), 'eq.active')
        return [{ id: 'bitcoin-entity' }] as T[]
      }
      if (table === 'public_story_items') {
        assert.equal(params.get('main_entity_id'), 'eq.bitcoin-entity')
        return [{ main_entity_id: 'bitcoin-entity' }] as T[]
      }
      assert.equal(table, 'entity_assets')
      assert.equal(params.get('entity_id'), 'eq.bitcoin-entity')
      return attached.map(asset_key => ({ asset_key })) as T[]
    },
  })
  const bitcoin = path + '&assetId=bitcoin'
  assert.equal((await app.request(bitcoin)).status, 404)
  assert.equal((await app.request(path + '&assetId=BTC')).status, 400)
  async function expectQuestionOnly(url: string) {
    const response = await app.request(url)
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.entitySlug, 'bitcoin')
    assert.deepEqual(body.actions, [{
      kind: 'prediction', id: question.slug, conditionId: question.conditionId,
      label: market.question, endDate: market.endDate,
    }])
  }
  await expectQuestionOnly(path)
  await expectQuestionOnly(path + '&assetId=wrapped-bitcoin')
  assert.deepEqual(checked, [])
  attached.push('bitcoin')
  await expectQuestionOnly(bitcoin)
  available = true
  const enabled = await (await app.request(bitcoin + '&retry=phoenix')).json()
  assert.deepEqual(enabled.actions, [{ kind: 'perps', label: 'BTC perpetual on Phoenix', symbol: 'BTC-PERP' }])
  assert.deepEqual(checked, ['BTC', 'BTC'])
})
