import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import { listCatalogEvents, relatedTags, schedule, searchCatalog, searchMatches, tags } from './catalog';
import { client } from './client';

const root = { id: '11', active: true, closed: false };
const child = { ...root, id: '12', parentEventId: 11, tags: [{ id: '1', slug: 'sports' }] };
const historical = { id: '13', active: false, closed: true, archived: true };

test('search normalizes child hits, batch-fetches only missing roots and resumes the SDK cursor', async t => {
  const requests: URL[] = [];
  const sdk = createPublicClient({
    fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      requests.push(url);
      if (url.pathname === '/events/keyset') return Response.json({ events: [root, { ...root, id: '15' }] });
      const first = url.searchParams.get('page') === '1';
      return Response.json({
        events: first
          ? [child, { ...root, id: '14' }, historical, child, { ...child, id: '16', parentEventId: 15 }]
          : [child, { ...root, id: '17' }, historical],
        tags: [{ id: '82', slug: 'premier-league' }],
        pagination: { hasMore: first, totalResults: 8 },
      });
    },
  });
  t.mock.method(client, 'search', sdk.search);
  t.mock.method(client, 'listEvents', sdk.listEvents);
  const page = await searchCatalog(' Liverpool ', { pageSize: 5 });
  assert.deepEqual(page.events.map(e => e.id), ['11', '14', '15']);
  assert.equal(page.tags[0]?.slug, 'premier-league');
  assert.ok(page.hasMore && page.nextCursor);
  assert.equal(requests[0].searchParams.get('q'), 'Liverpool');
  assert.equal(requests[0].searchParams.get('events_status'), 'active');
  assert.equal(requests[0].searchParams.get('keep_closed_markets'), '0');
  assert.deepEqual(requests[1].searchParams.getAll('id'), ['11', '15']);
  assert.deepEqual(requests[1].searchParams.getAll('version'), ['v1', 'v2']);
  const next = await searchCatalog('Liverpool', {
    pageSize: 5, cursor: page.nextCursor, seen: new Set(page.events.map(e => e.id)),
  });
  assert.equal(requests.length, 3);
  assert.equal(requests[2].searchParams.get('page'), '2');
  assert.deepEqual(next.events.map(e => e.id), ['17']);
  assert.equal(next.hasMore, false);
  assert.equal(next.nextCursor, undefined);
});

test('football preview does not scan every result page for an unrelated query', async t => {
  const sdk = createPublicClient({
    fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      assert.equal(url.searchParams.get('events_tag'), 'Soccer');
      assert.equal(url.searchParams.get('page'), '1');
      return Response.json({ events: [root], pagination: { hasMore: true, totalResults: 800 } });
    },
  });
  t.mock.method(client, 'search', sdk.search);
  assert.deepEqual(await searchMatches('Bitcoin'), []);
});

test('closed-only and mixed search retain finished events without promoting archived open hits', async t => {
  const requests: URL[] = [];
  const sdk = createPublicClient({
    fetch: async input => {
      requests.push(new URL(input instanceof Request ? input.url : input));
      return Response.json({ events: [historical, root, child, { ...root, id: '14', archived: true }] });
    },
  });
  t.mock.method(client, 'search', sdk.search);
  assert.deepEqual((await searchCatalog(' x ')).events, []);
  assert.deepEqual((await searchCatalog('Hull', { closed: true })).events.map(e => e.id), ['13']);
  assert.deepEqual((await searchCatalog('Hull', { closed: 'any' })).events.map(e => e.id), ['13', '11']);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].searchParams.get('events_status'), 'closed');
  assert.equal(requests[1].searchParams.has('events_status'), false);
  assert.ok(requests.every(url => url.searchParams.get('keep_closed_markets') === '1'));
});

test('an election question retains its own destination and a settled prop survives its open fixture', async t => {
  const turnout = { ...root, id: '81', slug: 'turnout-80', parentEventId: 80 };
  const settled = { ...child, closed: true };
  const sdk = createPublicClient({
    fetch: async () => Response.json({ events: [turnout, settled, root] }),
  });
  t.mock.method(client, 'search', sdk.search);
  t.mock.method(client, 'listEvents', () => assert.fail('No missing fixture to load'));
  const mixed = await searchCatalog('turnout', { closed: 'any' });
  assert.equal(mixed.events[0].slug, 'turnout-80');
  assert.equal(mixed.events[0].parentEventId, '80');
  assert.deepEqual(mixed.events.map(e => e.id), ['81', '12', '11']);
  const closed = await searchCatalog('result', { closed: true });
  assert.deepEqual(closed.events.map(e => e.id), ['12']);
});

test('tag and category browsing is lazy, retains SDK filters, and never hydrates every event', async t => {
  const requests: URL[] = [];
  const sdk = createPublicClient({
    fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      requests.push(url);
      return Response.json(url.pathname === '/events/keyset'
        ? { events: [root], next_cursor: 'more' }
        : [{ id: '5', slug: 'politics' }]);
    },
  });
  t.mock.method(client, 'listEvents', sdk.listEvents);
  t.mock.method(client, 'listTags', sdk.listTags);
  t.mock.method(client, 'fetchRelatedTagResources', sdk.fetchRelatedTagResources);
  const events = listCatalogEvents({ tagIds: [5, 6], tagMatch: 'any', closed: 'any' });
  assert.equal(requests.length, 0);
  assert.ok((await events.firstPage()).hasMore);
  assert.deepEqual(requests[0].searchParams.getAll('tag_id'), ['5', '6']);
  assert.equal(requests[0].searchParams.get('tag_match'), 'any');
  assert.equal(requests[0].searchParams.get('closed'), 'any');
  assert.equal((await tags({ pageSize: 1 }).firstPage()).items[0].slug, 'politics');
  assert.equal((await relatedTags('elections', 'closed'))[0].slug, 'politics');
  assert.equal(requests[2].searchParams.get('status'), 'closed');
  assert.equal(requests.length, 3);
});

test('a closed cricket schedule joins SDK teams and moneylines without loading event details', async t => {
  const requests: URL[] = [];
  const sdk = createPublicClient({
    fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      requests.push(url);
      if (url.pathname.startsWith('/tags/')) return Response.json({ id: '102803' });
      if (url.pathname === '/teams') return Response.json([{ id: 9, name: 'Australia' }]);
      return Response.json({ markets: [{
        id: '31', sportsMarketType: 'moneyline', closed: true, events: [historical],
        version: 'v2', conditionId: '0x' + 'a'.repeat(64),
        positionIds: '["201","202"]', outcomes: '["Yes","No"]',
        gameStartTime: '2026-12-25 23:30:00+00', endDate: '2027-01-01T23:30:00Z',
      }] });
    },
  });
  t.mock.method(client, 'fetchTag', sdk.fetchTag);
  t.mock.method(client, 'listMarkets', sdk.listMarkets);
  t.mock.method(client, 'listTeams', sdk.listTeams);
  const rows = await schedule('crint', true);
  assert.equal(rows[0].id, '13');
  assert.equal(rows[0].teams[0]?.name, 'Australia');
  assert.equal(rows[0].start, Date.parse('2026-12-25T23:30:00Z'));
  assert.equal(requests[0].pathname, '/tags/slug/international-cricket');
  const filters = requests.find(url => url.pathname === '/markets/keyset')!.searchParams;
  assert.equal(filters.get('closed'), 'true');
  assert.equal(filters.get('sports_market_types'), 'moneyline');
  assert.equal(filters.get('tag_id'), '102803');
  assert.deepEqual(filters.getAll('version'), ['v1', 'v2']);
  assert.equal(requests.length, 3);
});
