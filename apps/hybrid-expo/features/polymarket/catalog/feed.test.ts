import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import { client } from './client';
import { discoveryFilters } from './config';
import { inspectPreview, parsePreviewLink } from './previewInspection';
import { rankPreviews } from './discoverHome';
import { fetchFeaturedMarkets, moneylineOutcomes, fetchPreviewSource, fetchTrendingPage, previewSources, previewFor } from './feed';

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

const event = (id: number) => ({
  id: String(id), slug: 'event-' + id, active: true, closed: false,
  title: 'Event ' + id, markets: [contract(id, 'question-' + id)],
  tags: [{ id: '1', slug: 'geopolitics' }, { id: '2', slug: 'politics' }],
});

test('preview fetches one page per source, maps complete events, and uses verified play outside the shortlist', async t => {
  const requests: URL[] = [];
  const parent = {
    ...event(55), slug: 'nhl-ast-liv-2027-12-05', title: 'Aston Villa vs. Liverpool',
    live: true, score: '2-1', period: '2H', volume24hr: 300,
    teams: [{ id: 1, name: 'Liverpool', logo: 'https://example.org/away' }],
    markets: fixture().map((m, index) => ({ ...m,
      gameStartTime: '2020-01-01T10:00:00Z', outcomePrices: index === 2 ? undefined : '["1","0"]' })),
  };
  const child = { ...parent, id: '56', parentEventId: 55 };
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push(url);
    const sports = url.searchParams.get('tag_slug') === 'sports';
    if (sports) return Response.json({ events: [child, parent, { ...child, id: '57' }], next_cursor: 'ignored' });
    throw Error('unexpected tag');
  } });
  t.mock.method(client, 'listEvents', sdk.listEvents);
  const page = await fetchPreviewSource(previewSources.find(s => s.tag === 'sports')!);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].searchParams.get('after_cursor'), null);
  assert.deepEqual(page.map(x => x.id), ['55']);
  const match = page[0];
  assert(match.type === 'match');
  assert.equal(match.sport, 'nhl');
  assert.equal(match.status, 'live');
  assert.equal(match.score, '2-1');
  assert.equal(match.period, '2H');
  assert.equal(match.volume, 300);
  assert.equal(match.inspectFixture, true);
  const link = parsePreviewLink({ previewEventId: '55', fixtureSlug: match.slug });
  assert.ok(link);
  const exact = createPublicClient({ fetch: async () => Response.json(parent) });
  assert.equal((await inspectPreview(link, exact))?.outcome, 'Aston Villa / Draw / Liverpool');
  assert.equal(await inspectPreview({ ...link, previewEventId: '56' }, exact), null);
  assert.equal(parsePreviewLink({ ...link, side: 'yes' }), null);
  assert.deepEqual(match.outcomes.map(o => [o.label, o.price, o.logo]), [
    ['Aston Villa', 1, undefined], ['Draw', 1, undefined], ['Liverpool', null, 'https://example.org/away'],
  ]);
});

test('Trending fetches only the requested cursor, preserving earlier picks and ranking a winner after the cap', async t => {
  const requests: URL[] = [];
  const one = contract(1, 'first');
  const primary = { ...event(1), markets: [one, one, contract(2, 'second')] };
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push(url);
    return Response.json(url.searchParams.has('after_cursor')
      ? { events: [primary, { ...event(10), volume24hr: 1000 }] }
      : { events: [primary, { ...event(2), markets: [{ ...contract(20, 'missing'), volume24hr: undefined }] },
        { ...event(3), slug: 'eth-updown-5m-42' }, ...[4, 5, 6, 7, 8, 9].map(event)], next_cursor: 'next' });
  } });
  t.mock.method(client, 'listEvents', sdk.listEvents);
  const preview = await fetchPreviewSource(previewSources.find(s => s.tag === 'politics')!);
  assert.equal(preview.length, 4);
  assert.equal(preview[0].volume, 10);
  assert.equal(preview.some(item => item.volume === null), false);
  assert.equal(preview[0].category, 'Politics');
  assert.equal(preview[0].slug, 'first');
  assert(!preview.some(item => item.id === '3'));
  const first = await fetchTrendingPage();
  assert.ok(first.nextCursor);
  assert.equal(first.items.find(item => item.id === '2')?.volume, null);
  assert.equal(requests.length, 2);
  const second = await fetchTrendingPage(first.nextCursor);
  assert.equal(requests[2].searchParams.get('after_cursor'), 'next');
  assert(!requests[2].searchParams.has('tag_slug'));
  assert.deepEqual(rankPreviews([...first.items, ...second.items]).map(item => item.id),
    ['10', '1', '4', '5', '6', '7', '8', '9']);
});

test('Discover and Trending reject resolved and timestamp-closed v2 questions and use the earliest valid deadline', async t => {
  const past = '2020-04-01T12:00:00Z';
  const first = '2100-04-01T12:00:00.000Z';
  const last = '2100-04-05T12:00:00.000Z';
  const highVolume = (id: number, changes: object, endDate = last) => ({
    ...event(id), volume24hr: 1_000_000, endDate, markets: [{ ...contract(id, 'ended-' + id), endDate: last, ...changes }],
  });
  const sdk = createPublicClient({ fetch: async () => Response.json({ events: [
    highVolume(1, { resolutionStatus: 'resolved' }),
    highVolume(2, { closedTime: past }),
    highVolume(3, {}, past),
    highVolume(4, { endDate: past }),
    highVolume(5, { umaResolutionStatus: 'disputed' }),
    { ...event(6), endDate: first, markets: [{ ...contract(6, 'event-earlier'), endDate: last }] },
    { ...event(7), endDate: last, markets: [{ ...contract(7, 'market-earlier'), endDate: first }] },
    { ...event(8), endDate: first, markets: [contract(8, 'event-only')] },
    { ...event(9), markets: [
      { ...contract(91, 'resolved-sibling'), resolutionStatus: 'resolved', volume24hr: 1_000_000 },
      { ...contract(92, 'open-sibling'), endDate: first },
    ] },
  ] }) });
  t.mock.method(client, 'listEvents', sdk.listEvents);
  const preview = await fetchPreviewSource(previewSources.find(s => s.tag === 'politics')!);
  const trending = await fetchTrendingPage();
  for (const page of [preview, rankPreviews(trending.items)]) {
    assert.deepEqual(page.map(item => item.slug), ['event-earlier', 'market-earlier', 'event-only', 'open-sibling']);
    assert.ok(page.every(item => item.endDate === first && item.volume === 5));
  }
  const parent = await sdk.listEvents().firstPage();
  assert.equal(previewFor(parent.items.find(item => item.id === '6')!, Date.parse(first)), null);
});

async function liveFixture(score?: string | null, period = '2H') {
  const raw = {
    ...event(55), slug: 'cs2-5s-lvg-2026-12-30', title: '5star vs. Lynn Vision',
    live: true, score, period, volume24hr: 300,
    markets: fixture().map(m => ({ ...m, gameStartTime: '2020-01-01T10:00:00Z' })),
  };
  const sdk = createPublicClient({ fetch: async () => Response.json(raw) });
  return sdk.fetchEvent({ id: '55' });
}

test('Discover omits missing, placeholder and incomplete live scores and keeps the fixture', async () => {
  const now = Date.now();
  for (const score of ['missing,missing', '  ', 'placeholder', '2-', '-1', '2']) {
    const match = previewFor(await liveFixture(score), now);
    assert.ok(match && match.type === 'match', String(score));
    assert.equal(match.score, undefined, String(score));
    assert.equal(match.period, '2H');
    assert.equal(match.status, 'live');
    assert.equal(match.slug, 'cs2-5s-lvg-2026-12-30');
    assert.equal(match.id, '55');
  }
  const absent = previewFor(await liveFixture(null), now);
  assert.ok(absent && absent.type === 'match');
  assert.equal(absent.score, undefined);
  assert.equal(absent.period, '2H');
  assert.equal(absent.status, 'live');
});

test('Discover keeps a verified zero and a supported multi-part live score', async () => {
  const now = Date.now();
  for (const score of ['0-0', '2-1', '0-6, 0-0', '7-6(7-5), 5-1', '000-000|0-0|Bo3']) {
    const match = previewFor(await liveFixture(score), now);
    assert.ok(match && match.type === 'match', score);
    assert.equal(match.score, score);
    assert.equal(match.period, '2H');
    assert.equal(match.status, 'live');
  }
});

test('Discover keeps real Counter-Strike map and series scores after trailing placeholders', async () => {
  const now = Date.now();
  const cases = [
    ['5-2,missing,missing|0-0|Bo3', '5-2|0-0|Bo3'],
    ['8-13,missing,NA|0-2|Bo3', '8-13|0-2|Bo3'],
    ['missing,missing|0-0|Bo3', '0-0|Bo3'],
    ['missing,5-2|0-0|Bo3', '0-0|Bo3'],
  ] as const;
  for (const [raw, shown] of cases) {
    const match = previewFor(await liveFixture(raw), now);
    assert.ok(match && match.type === 'match', raw);
    assert.equal(match.score, shown, raw);
    assert.equal(match.period, '2H');
    assert.equal(match.status, 'live');
    assert.equal(match.slug, 'cs2-5s-lvg-2026-12-30');
  }
});

test('a valid then invalid then valid score refresh restores the same live fixture', async () => {
  const now = Date.now();
  const first = previewFor(await liveFixture('2-1'), now);
  const invalid = previewFor(await liveFixture('missing,missing'), now);
  const restored = previewFor(await liveFixture('0-0'), now);
  assert.ok(first && first.type === 'match' && invalid && invalid.type === 'match' && restored && restored.type === 'match');
  assert.equal(first.score, '2-1');
  assert.equal(invalid.score, undefined);
  assert.equal(restored.score, '0-0');
  for (const match of [first, invalid, restored]) {
    assert.equal(match.id, '55');
    assert.equal(match.slug, 'cs2-5s-lvg-2026-12-30');
    assert.equal(match.status, 'live');
    assert.equal(match.period, '2H');
  }
});

test('multi-market questions open an exact grouped line with both assets, including No-first ordering', async () => {
  const question = { ...event(81), markets: [
    { ...contract(82, 'one'), outcomes: '["No","Yes"]', volume24hr: 15 },
    contract(83, 'two'),
  ] };
  const sdk = createPublicClient({ fetch: async input =>
    new URL(input instanceof Request ? input.url : input).pathname === '/events/keyset'
      ? Response.json({ events: [] }) : Response.json(question) });
  const mapped = previewFor(await sdk.fetchEvent({ id: '81' }), Date.now());
  assert.ok(mapped && mapped.type === 'binary');
  assert.deepEqual(mapped.outcomes.map(o => [o.label, o.asset]), [['Yes', '821'], ['No', '820']]);
  const link = parsePreviewLink({
    previewEventId: mapped.id, questionSlug: mapped.slug, ...mapped.inspectQuestion,
    yesId: '821', noId: '820',
  });
  assert.ok(link && 'questionSlug' in link);
  const result = await inspectPreview(link, sdk);
  assert.equal(result?.marketTitle, 'one');
  assert.equal(result?.binary?.grouped?.groups[0].lines.length, 2);
  assert.equal(result?.binary?.outcomes[0].target?.assetId, link.yesId);
  assert.equal(result?.outcome, 'Yes / No');
  assert.equal(await inspectPreview({ ...link, noId: '831' }, sdk), null);
  assert.equal(await inspectPreview({ ...link, questionId: '83' }, sdk), null);
  assert.equal(parsePreviewLink({ ...link, side: 'no' }), null);
});
