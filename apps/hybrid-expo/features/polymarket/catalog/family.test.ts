import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import { matchDetails } from './family';
import { resolveSelection } from './model';

const line = {
  id: '41', version: 'v2', conditionId: '0x' + 'a'.repeat(64), sportsMarketType: 'total_corners',
  outcomes: '["Over","Under"]', positionIds: ['201', '202'], active: true, closed: false, acceptingOrders: true,
};
const root = { id: '10', active: true, closed: false, markets: [] };
const child = { id: '11', parentEventId: 10, active: true, closed: false, markets: [line] };
const closed = { ...child, id: '12', closed: true, markets: [{ ...line, id: '42' }] };

test('a child slug resolves to its parent, retains the hit and reads every mixed-status page', async () => {
  const requests: URL[] = [];
  const sdk = createPublicClient({
    fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      requests.push(url);
      if (url.pathname === '/events/slug/match-corners') return Response.json(child);
      if (url.pathname === '/events/10') return Response.json(root);
      assert.equal(url.pathname, '/events/keyset');
      return Response.json(url.searchParams.get('after_cursor')
        ? { events: [child, closed, { ...child, id: '13', parentEventId: 99 }] }
        : { events: [child], next_cursor: 'next' });
    },
  });
  const family = await matchDetails('match-corners', sdk);
  assert.equal(family.root.id, '10');
  assert.equal(family.requestedEventId, '11');
  assert.deepEqual(family.children.map(e => e.id), ['11', '12']);
  assert.deepEqual(family.groups.get('Corners')?.map(m => m.id), ['41', '42']);
  assert.deepEqual(requests.slice(2).map(url => url.searchParams.get('after_cursor')), [null, 'next']);
  for (const url of requests.slice(2)) {
    assert.equal(url.searchParams.get('parent_event_id'), '10');
    assert.equal(url.searchParams.get('closed'), 'any');
    assert.deepEqual(url.searchParams.getAll('version'), ['v1', 'v2']);
  }
  const over = resolveSelection(family, '41', 'yes');
  assert.equal(over?.eventId, '11');
  assert.equal(over?.available, true);
  const under = resolveSelection(family, '42', 'no');
  assert.equal(under?.eventId, '12');
  assert.equal(under?.assetId, '202');
  assert.equal(under?.available, false);
});

test('a closed root loaded by ID keeps open-looking children browse-only', async () => {
  const sdk = createPublicClient({
    fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname === '/events/10') return Response.json({ ...root, active: false, closed: true });
      assert.equal(url.pathname, '/events/keyset');
      return Response.json({ events: [child] });
    },
  });
  const family = await matchDetails('10', sdk);
  assert.equal(family.requestedEventId, '10');
  assert.equal(resolveSelection(family, '41', 'yes')?.available, false);
});
