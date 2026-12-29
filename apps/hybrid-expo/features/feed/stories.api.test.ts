import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchMarkers, fetchStoriesPage, fetchStoryDetail, fetchStoryMarketCandles, parseStorySummary } from './stories.api';
import type { StorySummary } from './feed.types';

const rawStory = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  storySlug: 'us-iran',
  name: 'US vs Iran',
  latestDevelopment: 'Talks stall again.',
  eventCount: 4,
  updatedAt: '2026-10-26T07:02:09.000Z',
  imageUrl: null,
  imageKind: null,
  imageAttribution: null,
  ...overrides,
});

const rawMarket = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  symbol: 'BTC',
  displaySymbol: 'BTC',
  displayName: 'Bitcoin',
  rank: 1,
  price: 68_000.5,
  change24hPct: 2.84,
  asOf: '2026-10-26T07:00:00.000Z',
  ...overrides,
});

test('parseStorySummary reads up to three markets, sorted by rank', () => {
  const parsed = parseStorySummary(rawStory({
    markets: [
      rawMarket({ rank: 2, symbol: 'WTI', displaySymbol: 'WTI', displayName: 'WTI crude oil', price: 71.2, change24hPct: -0.61 }),
      rawMarket({ rank: 1 }),
      rawMarket({ rank: 3, symbol: 'xyz:CL', displayName: 'Crude linking futures', asOf: null }),
    ],
  })) as StorySummary;
  assert.deepEqual(parsed.markets.map((item) => item.symbol), ['BTC', 'WTI', 'xyz:CL']);
  assert.equal(parsed.markets[0]?.rank, 1);
  assert.equal(parsed.markets[0]?.price, 68_000.5);
  assert.equal(parsed.markets[0]?.displaySymbol, 'BTC');
  assert.equal(parsed.markets[1]?.price, 71.2);
  assert.equal(parsed.markets[1]?.change24hPct, -0.61);
  assert.equal(parsed.markets[2]?.asOf, null);
});

test('a missing or non-array markets value gives an empty list', () => {
  assert.deepEqual(parseStorySummary(rawStory())?.markets ?? [], []);
  assert.deepEqual(parseStorySummary(rawStory({ markets: 'markets' }))?.markets ?? [], []);
  assert.deepEqual(parseStorySummary(rawStory({ markets: {} }))?.markets ?? [], []);
});

test('entries missing a field or carrying a bad rank are dropped', () => {
  const parsed = parseStorySummary(rawStory({
    markets: [
      rawMarket({ rank: 4 }),
      rawMarket({ rank: '1' }),
      rawMarket({ symbol: '   ' }),
      rawMarket({ displayName: '' }),
      'not-an-object',
      rawMarket({ symbol: 'KEEP', displaySymbol: 'KEEP', displayName: 'Kept market' }),
    ],
  })) as StorySummary;
  assert.deepEqual(parsed.markets.map((item) => item.symbol), ['KEEP']);
});

test('a duplicate symbol keeps the lowest rank and four valid stay capped at three', () => {
  const duplicate = parseStorySummary(rawStory({
    markets: [rawMarket({ rank: 2 }), rawMarket({ rank: 1, price: 68_001.25 })],
  })) as StorySummary;
  assert.deepEqual(duplicate.markets.map((item) => [item.symbol, item.price]), [['BTC', 68_001.25]]);

  const capped = parseStorySummary(rawStory({
    markets: [
      rawMarket({ rank: 3, symbol: 'C', displayName: 'C' }),
      rawMarket({ rank: 2, symbol: 'B', displayName: 'B' }),
      rawMarket({ rank: 1, symbol: 'A', displayName: 'A' }),
      rawMarket({ rank: 3, symbol: 'D', displayName: 'D' }),
    ],
  })) as StorySummary;
  assert.deepEqual(capped.markets.map((item) => item.symbol), ['A', 'B', 'C']);
});

test('a null or non-finite price forces the move and stamp to null', () => {
  for (const price of [null, Number.NaN, Number.POSITIVE_INFINITY]) {
    const parsed = parseStorySummary(rawStory({
      markets: [rawMarket({ price, change24hPct: 3.2, asOf: '2026-10-26T07:00:00.000Z' })],
    })) as StorySummary;
    const first = parsed.markets[0];
    assert.equal(first?.price, null);
    assert.equal(first?.change24hPct, null);
    assert.equal(first?.asOf, null);
  }
  // A finite price keeps the move; an unusable stamp alone only blanks the stamp.
  const pricedOnly = parseStorySummary(rawStory({
    markets: [rawMarket({ asOf: 'not-a-date' })],
  })) as StorySummary;
  assert.equal(pricedOnly.markets[0]?.change24hPct, 2.84);
  assert.equal(pricedOnly.markets[0]?.asOf, null);
});

test('a malformed markets value never drops the story', () => {
  const parsed = parseStorySummary(rawStory({ markets: [{ nope: true }, 7, null] })) as StorySummary;
  assert.equal(parsed.storySlug, 'us-iran');
  assert.deepEqual(parsed.markets, []);
});

test('a story without market fields still parses', () => {
  const parsed = parseStorySummary(rawStory({
    eventCount: 1,
    markets: [],
  })) as StorySummary;
  assert.equal(parsed.eventCount, 1);
  assert.deepEqual(parsed.markets, []);
});

const originalFetch = globalThis.fetch;

test('marker preview is first-page only, paired and windowed, and cancellation cannot resolve a partial result', async () => {
  const from = '2026-12-13T00:00:00Z', to = '2026-12-14T00:00:00Z';
  const event = { id: 'development:a', text: 'A', occurredAt: from, developmentId: 'a' };
  const linked = { ...event, id: 'update:a', updateId: 'post' };
  const older = { ...event, id: 'development:b', developmentId: 'b' };
  const pages = [
    { items: [event, linked, { ...older, occurredAt: to }], nextCursor: 'first' },
    { items: [older, linked], nextCursor: 'second' },
    { items: [], nextCursor: null },
  ];
  let call = 0;
  const received: string[][] = [];
  globalThis.fetch = async () => Response.json(pages[call++]);
  try {
    const controller = new AbortController();
    const rows = await fetchMarkers('test', 'BTC', from, to, controller.signal, items => {
      assert.equal(call, 1);
      received.push(items.map(item => item.id));
    });
    assert.deepEqual(received, [[linked.id]]);
    assert.deepEqual(rows.map(item => item.id), [linked.id, older.id]);
    call = 0;
    await assert.rejects(fetchMarkers('test', 'BTC', from, to, controller.signal, () => controller.abort()));
    assert.equal(call, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

const candleRow = (timeMs: number, close: number) => ({
  timeMs,
  open: close - 1,
  high: close + 1,
  low: close - 2,
  close,
  volume: 12,
});

test('fetchStoryMarketCandles requests 24 one-hour candles and returns them unshuffled', async () => {
  const requested: URL[] = [];
  const payload = { symbol: 'xyz:CL', interval: '1h', candles: [candleRow(0, 70), candleRow(1, 71), candleRow(2, 72)] };
  globalThis.fetch = async (input) => {
    requested.push(new URL(String(input)));
    return Response.json(payload);
  };
  try {
    const candles = await fetchStoryMarketCandles('xyz:CL');
    assert.equal(requested[0]?.pathname, '/market/hyperliquid/candles');
    assert.equal(requested[0]?.search, '?symbol=xyz%3ACL&interval=1h&count=24');
    assert.deepEqual(candles.map((candle) => candle.close), [70, 71, 72]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('ranked page metadata preserves normalized scores, the exact selected item and opaque cursor', async () => {
  const fields = { entityId: 'entity', score: .852, rank: 9, selectedItemId: 'report', reason: 'New development' };
  globalThis.fetch = async () => Response.json({
    editionId: 'edition', stories: [rawStory(fields)], nextCursor: 'opaque/+==',
  });
  try {
    const page = await fetchStoriesPage({ ranked: true });
    assert.equal(page.editionId, 'edition');
    assert.equal(page.nextCursor, 'opaque/+==');
    assert.deepEqual(page.stories[0], { ...parseStorySummary(rawStory()), ...fields });
    assert.equal(parseStorySummary(rawStory({ score: 95 }))?.score, undefined);
  } finally { globalThis.fetch = originalFetch; }
});

test('only opted-in list reads request ranking and can continue a legacy response', async () => {
  const requests: URL[] = [];
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    requests.push(url);
    return Response.json({ stories: [rawStory()], nextCursor: url.searchParams.has('cursor') ? null : 'old+token/=' });
  };
  try {
    const first = await fetchStoriesPage({ ranked: true });
    assert.equal(first.stories[0]?.storySlug, 'us-iran');
    await fetchStoriesPage({ ranked: true, cursor: first.nextCursor });
    await fetchStoriesPage();
    assert.deepEqual(requests.map(url => url.searchParams.get('discovery')), ['ranked', 'ranked', null]);
    assert.equal(requests[1]?.searchParams.get('cursor'), 'old+token/=');
    assert.ok(requests.every(url => url.searchParams.get('markets') === 'spot'));
  } finally { globalThis.fetch = originalFetch; }
});

test('Story tiles and detail request the spot contract and never retry another instrument', async () => {
  const requests: URL[] = [];
  const story = rawStory({ markets: [rawMarket({symbol:'coin:bitcoin'}),rawMarket({symbol:'coin:bad|symbol'})] });
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    requests.push(url);
    if (url.pathname === '/stories') return Response.json({stories:[story]});
    if (url.pathname === '/stories/us-iran') return Response.json({story,events:[]});
    return Response.json({symbol:requests.length === 3 ? 'coin:bitcoin' : 'BTC',interval:'4h',candles:[candleRow(0,10)]});
  };
  try {
    const page = await fetchStoriesPage({cursor:'next'});
    const detail = await fetchStoryDetail('us-iran');
    assert.deepEqual(page.stories[0]?.markets.map(m => m.symbol), ['coin:bitcoin']);
    assert.deepEqual(page.stories[0]?.markets, detail.story.markets);
    assert.equal(requests[0]?.searchParams.get('cursor'), 'next');
    assert.ok(requests.every(url => url.searchParams.get('markets') === 'spot'));
    assert.ok(requests.every(url => !url.searchParams.has('discovery')));
    const read = () => fetchStoryMarketCandles('coin:bitcoin', {interval:'4h',count:49});
    assert.equal((await read())[0]?.close,10);
    await assert.rejects(read(), /Wrong instrument/);
    assert.equal(requests.length,4);
    assert.ok(requests.slice(2).every(url => url.pathname === '/market/story-candles' &&
      url.searchParams.get('instrumentId') === 'coin:bitcoin' && url.searchParams.get('count') === '49'));
  } finally { globalThis.fetch = originalFetch; }
});

test('a non-OK candles response throws', async () => {
  globalThis.fetch = async () => new Response('nope', { status: 404 });
  try {
    await assert.rejects(fetchStoryMarketCandles('BTC'), /404/);
  } finally {
    globalThis.fetch = originalFetch;
  }
  globalThis.fetch = async () => new Response('nope', { status: 400 });
  try {
    await assert.rejects(fetchStoryMarketCandles('BTC'), /400/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
