import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createPublicClient } from '@polymarket/client';
import { client } from './client';
import { cryptoSeries } from './config';
import { fetchUpDownHistory, fetchUpDownRounds } from './crypto';

function fixture() {
  const now = Date.now();
  return {
    id: '41', slug: 'btc-updown-1h-123', active: true, closed: false,
    startTime: new Date(now - 60_000).toISOString(), endDate: new Date(now + 3540_000).toISOString(),
    series: [{ id: String(cryptoSeries.btc.hourly) }],
    eventMetadata: { priceToBeat: 48999.91 },
    markets: [{
      id: '42', conditionId: '0x' + 'a'.repeat(64), version: 'v2', active: true, closed: false, acceptingOrders: true,
      outcomes: '["Down","Up"]', outcomePrices: '["0.41","0.59"]',
      positionIds: ['101', '102'], clobTokenIds: ['201', '202'],
      resolutionSource: 'https://data.chain.link/streams/btc-usd-twap-60s-streams',
    }],
  };
}

function mockEvents(t: TestContext, events: unknown[]) {
  const requests: URL[] = [];
  const sdk = createPublicClient({
    fetch: async input => {
      requests.push(new URL(input instanceof Request ? input.url : input));
      return Response.json({ events });
    },
  });
  t.mock.method(client, 'listEvents', sdk.listEvents);
  return requests;
}

test('chart and rounds share a single SDK query, use Up/Down position IDs and retain the official TWAP target', async t => {
  const event = fixture();
  const calls = mockEvents(t, [event]);
  const quotes = t.mock.method(client, 'fetchMidpoints', async () => ({ '102': '0.61', '101': '0.39' }));
  const now = Date.now();
  const spotCalls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    spotCalls.push(url.host + url.pathname);
    return Response.json(url.pathname.endsWith('/price') ? [{ symbol: 'BTCUSDT', price: '49050' }] : [
      [0, 0, 0, 0, '49000', 0, now - 1_000],
      [0, 0, 0, 0, '50000', 0, now + 60_000],
    ]);
  });
  const [rounds, history] = await Promise.all([fetchUpDownRounds(), fetchUpDownHistory('btc', 'hourly')]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pathname, '/events/keyset');
  assert.equal(calls[0].searchParams.getAll('series_id').length, 4);
  assert.deepEqual(spotCalls, ['api.binance.com/api/v3/ticker/price', 'api.binance.com/api/v3/klines']);
  const round = rounds.btc.hourly;
  assert(round);
  assert.equal(round.priceToBeat, 48999.91);
  assert.equal(round.resolutionSource, event.markets[0].resolutionSource);
  assert.deepEqual(round.clobTokenIds, ['102', '101']);
  assert.deepEqual(quotes.mock.calls[0].arguments[0], [{ assetId: '102' }, { assetId: '101' }]);
  assert.equal(round.upPrice, 0.61);
  assert.equal(round.downPrice, 0.39);
  assert.equal(history.slug, round.slug);
  assert.equal(history.priceToBeat, round.priceToBeat);
  assert.deepEqual(history.points.map(p => p.p), [49000, 49050]);
  assert.equal(history.currentPrice, 49050);
  assert.equal(rounds.btc.daily, null);
});

test('late targets and spot outages do not produce substituted prices or block SDK market discovery', async t => {
  const event = fixture();
  mockEvents(t, [{ ...event, eventMetadata: {} }]);
  t.mock.method(client, 'fetchMidpoints', async () => { throw new Error('offline'); });
  t.mock.method(globalThis, 'fetch', async () => Response.error());
  const round = (await fetchUpDownRounds()).btc.hourly;
  assert(round);
  assert.equal(round.currentPrice, null);
  assert.equal(round.priceToBeat, null);
  assert.equal(round.priceToBeatSource, null);
  assert.equal(round.upPrice, 0.59);
});

test('reject expired, future and paused contracts', async t => {
  const event = fixture();
  mockEvents(t, [
    { ...event, endDate: event.startTime },
    { ...event, startTime: event.endDate },
    { ...event, markets: [{ ...event.markets[0], acceptingOrders: false }] },
  ]);
  const spots = t.mock.method(globalThis, 'fetch', async () => Response.error());
  const quotes = t.mock.method(client, 'fetchMidpoints', async () => ({}));
  assert.equal((await fetchUpDownRounds()).btc.hourly, null);
  assert.equal(spots.mock.callCount(), 0);
  assert.equal(quotes.mock.callCount(), 0);
});
