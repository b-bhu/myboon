import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import { client } from './client';
import { discoveryFilters } from './config';
import { fetchFeaturedMarkets, moneylineOutcomes } from './feed';

const tags = ['premier-league', 'nba', 'international-cricket', 'crypto', 'politics', 'geopolitics'];
const contract = (id: number, slug: string) => ({
  id: String(id), slug, question: slug, active: true, closed: false, acceptingOrders: true,
  version: 'v2', conditionId: '0x' + id.toString(16).padStart(64, '0'),
  outcomes: '["Yes","No"]', outcomePrices: '["0.6","0.4"]', volume24hr: 5,
  positionIds: JSON.stringify([String(id * 10), String(id * 10 + 1)]),
  clobTokenIds: '["901","902"]', events: [{ id: String(id) }],
});

function fixture() {
  return ['Aston Villa', 'Draw (Aston Villa vs. Liverpool)', 'Liverpool'].map((name, i) => ({
    ...contract(i + 1, 'line-' + i), sportsMarketType: 'moneyline', groupItemTitle: name,
    gameStartTime: new Date(Date.now() + 3_600_000).toISOString(),
    events: [{ id: '55', title: 'Aston Villa vs. Liverpool', slug: 'epl-ast-liv-2026-12-30' }],
  }));
}

test('Discover uses only bounded public SDK reads, caches tag IDs and tolerates partial outages', async t => {
  const requests: URL[] = [];
  const sdk = createPublicClient({
    fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      requests.push(url);
      if (url.pathname.startsWith('/tags/')) return Response.json({ id: String(tags.indexOf(url.pathname.split('/').pop()!) + 1) });
      if (url.pathname === '/teams') return Response.json([{ id: 1, name: 'Liverpool', league: 'epl' }]);
      const tag = tags[Number(url.searchParams.get('tag_id')) - 1];
      if (tag === 'nba') return Response.json({}, { status: 400 });
      if (tag === 'premier-league') return Response.json({ markets: fixture(), next_cursor: 'ignore' });
      if (url.searchParams.has('slug')) return Response.json({ markets: [contract(10, 'pin')] });
      return Response.json({ markets: tag === 'crypto' ? [
        contract(10, 'pin'), contract(11, 'crypto-main'),
        { ...contract(12, 'same-event'), events: [{ id: '11' }] },
        { ...contract(13, 'closed'), closed: true }, { ...contract(14, 'paused'), acceptingOrders: false },
        { ...contract(15, 'expired'), endDate: '2020-01-01T00:00:00Z' },
        { ...contract(16, 'v1'), version: 'v1', outcomePrices: '["0","1"]' },
      ] : [] });
    },
  });
  t.mock.method(client, 'fetchTag', sdk.fetchTag);
  t.mock.method(client, 'listMarkets', sdk.listMarkets);
  t.mock.method(client, 'listTeams', sdk.listTeams);
  discoveryFilters.pins.push({ slug: 'pin', category: 'Politics' });
  t.after(() => { discoveryFilters.pins.pop(); });
  const { items, categories } = await fetchFeaturedMarkets();
  assert.deepEqual(categories, ['Politics', 'Sports', 'Crypto']);
  assert.deepEqual(items.map(i => i.slug), ['pin', 'epl-ast-liv-2026-12-30', 'crypto-main', 'v1']);
  const match = items[1];
  assert(match.type === 'match');
  assert.deepEqual(match.teams, []);
  assert.deepEqual(match.outcomes.map(o => [o.label, o.clobTokenIds?.[0]]),
    [['Aston Villa', '10'], ['Draw', '20'], ['Liverpool', '30']]);
  assert.equal(items[3].outcomes[0].price, 0);
  assert.equal(items[3].outcomes[0].clobTokenIds?.[0], '901');
  await fetchFeaturedMarkets();
  assert.equal(requests.filter(u => u.pathname.startsWith('/tags/')).length, tags.length);
  assert(requests.every(u => u.hostname === 'gamma-api.polymarket.com'));
  const pages = requests.filter(u => u.pathname === '/markets/keyset');
  assert.equal(pages.length, 2 * (tags.length + 1));
  assert(pages.every(u => u.searchParams.get('closed') === 'false' && !u.searchParams.has('after_cursor')));
});

test('incomplete, reversed or repeated winner markets never substitute a different asset', async () => {
  const sdk = createPublicClient({ fetch: async () => Response.json({ markets: fixture() }) });
  const { items: lines } = await sdk.listMarkets().firstPage();
  const [a, draw, b] = lines;
  assert.deepEqual(moneylineOutcomes([a, b]), []);
  assert.deepEqual(moneylineOutcomes([a, draw, { ...b, conditionId: a.conditionId }]), []);
  assert.deepEqual(moneylineOutcomes([a, draw, {
    ...b, outcomes: { yes: b.outcomes.no, no: b.outcomes.yes },
  }]), []);
  const two = { ...a, outcomes: {
    yes: { ...a.outcomes.yes, label: 'Nets' }, no: { ...a.outcomes.no, label: 'Rockets' },
  } };
  assert.deepEqual(moneylineOutcomes([two]).map(o => o.clobTokenIds?.[0]), ['10', '11']);
});

test('a total outage remains retryable instead of reporting no markets', async t => {
  t.mock.method(client, 'fetchTag', async () => { throw Error('offline'); });
  t.mock.method(client, 'listMarkets', () => { throw Error('offline'); });
  await assert.rejects(fetchFeaturedMarkets(), /Discovery unavailable/);
});
