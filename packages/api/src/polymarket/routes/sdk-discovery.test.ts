import assert from 'node:assert/strict'
import test from 'node:test'
import { createPublicClient, ProtocolVersion } from '@polymarket/client'

// Exercise the installed SDK's serializer and response parsers. The older
// client silently stripped version and defaulted child lookups to open only.
test('an open catalog requests both protocols and preserves both outcome identities', async () => {
  const requests: URL[] = []
  const client = createPublicClient({
    fetch: async input => {
      requests.push(new URL(input instanceof Request ? input.url : input))
      return Response.json({ markets: [
        { id: '1', version: 'v1', outcomes: '["Yes","No"]', clobTokenIds: '["101","102"]' },
        { id: '2', version: 'v2', outcomes: '["Over","Under"]', positionIds: ['201', '202'] },
      ] })
    },
  })
  const { items } = await client.listMarkets({
    closed: false, version: [ProtocolVersion.V1, ProtocolVersion.V2],
  }).firstPage()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].pathname, '/markets/keyset')
  assert.equal(requests[0].searchParams.get('closed'), 'false')
  assert.deepEqual(requests[0].searchParams.getAll('version'), ['v1', 'v2'])
  assert.deepEqual(items.map(({ version, outcomes: { yes, no } }) => [
    version, yes.label, no.label, yes.tokenId, no.tokenId, yes.positionId, no.positionId,
  ]), [
    ['v1', 'Yes', 'No', '101', '102', null, null],
    ['v2', 'Over', 'Under', null, null, '201', '202'],
  ])
})

test('a full event family retains open and closed siblings and filters across cursors', async () => {
  const requests: URL[] = []
  const client = createPublicClient({
    fetch: async input => {
      requests.push(new URL(input instanceof Request ? input.url : input))
      return Response.json(requests.length === 1
        ? { events: [{ id: '11', parentEventId: 10, closed: false }], next_cursor: 'next' }
        : { events: [{ id: '12', parentEventId: 10, closed: true }] })
    },
  })
  const pages = client.listEvents({
    parentEventId: 10, closed: 'any', version: [ProtocolVersion.V1, ProtocolVersion.V2], pageSize: 1,
  })
  const events = []
  for await (const page of pages) events.push(...page.items)
  assert.deepEqual(requests.map(url => url.searchParams.get('after_cursor')), [null, 'next'])
  for (const url of requests) {
    assert.equal(url.pathname, '/events/keyset')
    assert.equal(url.searchParams.get('parent_event_id'), '10')
    assert.equal(url.searchParams.get('closed'), 'any')
    assert.deepEqual(url.searchParams.getAll('version'), ['v1', 'v2'])
  }
  assert.deepEqual(events.map(e => [e.id, e.parentEventId, e.state.closed]), [
    ['11', '10', false], ['12', '10', true],
  ])
})
