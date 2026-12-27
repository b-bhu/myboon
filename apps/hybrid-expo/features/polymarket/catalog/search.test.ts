import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import { getPolymarketMarketHref } from '../polymarket.navigation';
import { client } from './client';
import { fetchPolymarketSearch } from './search';

test('Discover keeps sport event and prediction market routes, teams, tags and active outcomes', async t => {
  const fixture = {
    id: '11', title: 'Liverpool vs Aston Villa', slug: 'epl-liv-ast-2026-12-26', active: true, closed: false,
    teams: [{ id: 1, name: 'Aston Villa', league: 'epl' }],
    markets: [{
      id: '22', groupItemTitle: 'Liverpool', slug: 'epl-liv-ast-2026-12-26-liv',
      sportsMarketType: 'moneyline', outcomes: '["Yes","No"]', outcomePrices: '["0","1"]',
    }],
  };
  const requests: URL[] = [];
  const sdk = createPublicClient({
    fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      requests.push(url);
      if (url.pathname === '/teams') return Response.json([
        { id: 2, name: 'LIVERPOOL', league: 'epl' },
        { id: 3, name: 'Liverpool', league: 'ucl' },
      ]);
      return Response.json({
        events: [
          fixture, { ...fixture, id: '12', closed: true },
          {
            id: '13', title: 'Election', slug: 'election', active: true, closed: false,
            markets: [
              { id: '33', slug: 'closed-candidate', closed: true },
              { id: '34', slug: 'candidate', outcomes: '["Yes","No"]' },
            ],
          },
        ],
        tags: [{ id: '44', label: 'Premier League', slug: 'premier-league' }],
      });
    },
  });
  t.mock.method(client, 'search', sdk.search);
  t.mock.method(client, 'listTeams', sdk.listTeams);
  const result = await fetchPolymarketSearch(' Liverpool ');
  assert.deepEqual(requests.map(url => url.pathname), ['/public-search', '/teams']);
  assert.equal(requests[1].searchParams.get('name'), 'Liverpool');
  assert.deepEqual(result.events.map(event => event.id), ['11', '13']);
  assert.deepEqual(result.events.map(event => event.kind), ['sports', 'prediction']);
  assert.deepEqual(result.events.map(e => getPolymarketMarketHref(e.kind === 'sports' ? e.slug : e.detailSlug)), [
    { pathname: '/markets/polymarket/sport/[sport]/[slug]', params: { sport: 'epl', slug: fixture.slug } },
    { pathname: '/markets/polymarket/market/[slug]', params: { slug: 'candidate' } },
  ]);
  assert.deepEqual(result.events[0].outcomes, [{ label: 'Yes', price: 0 }, { label: 'No', price: 1 }]);
  assert.deepEqual(result.teams.map(team => team.id), ['2']);
  assert.equal(result.tags[0].slug, 'premier-league');
});

test('a cancelled query never replaces newer Discover results', async t => {
  const controller = new AbortController();
  t.mock.method(client, 'search', () => ({
    firstPage: async () => {
      controller.abort();
      return { items: { events: [], tags: [] } };
    },
  }));
  await assert.rejects(fetchPolymarketSearch('old', controller.signal), { name: 'AbortError' });
});

test('an election turnout search opens the exact subquestion and skips team enrichment', async t => {
  const parent = {
    id: '100', slug: 'election', title: 'Election winner', active: true, closed: false,
    markets: [{ id: '110', slug: 'will-alice-win', outcomes: '["Yes","No"]' }],
  };
  const child = {
    id: '101', parentEventId: 100, slug: 'turnout', title: 'Election turnout', active: true, closed: false,
    markets: [{ id: '111', slug: 'turnout-80', groupItemTitle: 'Turnout 80%', outcomes: '["Yes","No"]' }],
  };
  const requests: string[] = [];
  const sdk = createPublicClient({
    fetch: async input => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      requests.push(pathname);
      return Response.json({ events: [pathname === '/public-search' ? child : parent] });
    },
  });
  t.mock.method(client, 'search', sdk.search);
  t.mock.method(client, 'listEvents', sdk.listEvents);
  t.mock.method(client, 'listTeams', sdk.listTeams);
  const { events } = await fetchPolymarketSearch('turnout');
  assert.deepEqual(events.map(e => [e.kind, e.title, e.detailSlug]), [['prediction', 'Election turnout', 'turnout-80']]);
  assert.deepEqual(requests, ['/public-search']);
});
