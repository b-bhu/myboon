import assert from 'node:assert/strict';
import test from 'node:test';
import { createPublicClient } from '@polymarket/client';
import { client } from './client';
import {
  fetchCuratedMarketDetail, fetchLivePrices, fetchOrderbook, fetchOrderbooks, fetchPriceHistory, mapOrderbook,
} from './reads';

test('history keeps the 7-day window and buckets while converting milliseconds to chart seconds', async t => {
  const calls = t.mock.method(client, 'listPriceHistory', () => (async function* () {
    yield { items: [{ timestamp: 1798353509000, price: '0' }] };
    yield { items: [{ timestamp: 1798353569000, price: '0.42' }, { timestamp: 1798353600000, price: 'invalid' }] };
  })());
  for (const interval of ['5m', '1h', '1d'] as const) {
    const result = await fetchPriceHistory('101', interval);
    assert.deepEqual(result.history, [{ t: 1798353509, p: 0 }, { t: 1798353569, p: 0.42 }]);
  }
  assert.deepEqual(calls.mock.calls.map(c => c.arguments[0]?.bucketSeconds), [300, 3600, 86400]);
  for (const { arguments: [request] } of calls.mock.calls) {
    assert(request);
    assert.equal(Number(request.end) - Number(request.start), 604800);
  }
});

test('public quotes deduplicate IDs, keep zero and use the display fallback only for missing prices', async t => {
  const mids = t.mock.method(client, 'fetchMidpoints', async () => ({ 101: '0' }));
  const buys = t.mock.method(client, 'fetchPrices', async () => ({ 202: { BUY: '0.63' } }));
  assert.deepEqual(await fetchLivePrices(['101', '202', '101']), { 101: 0, 202: 0.63 });
  assert.deepEqual(mids.mock.calls[0].arguments[0], [{ assetId: '101' }, { assetId: '202' }]);
  assert.deepEqual(buys.mock.calls[0].arguments[0], [{ assetId: '202', side: 'BUY' }]);
});

test('book snapshots bind by ID, handle missing sides and bypass the batch cache before submission', async t => {
  const levels = (...values: string[]) => values.map(price => ({ price, size: '8' }));
  const book = { assetId: '11', bids: levels('0.4', '0.3'), asks: levels('0.5', '0.7'), minOrderSize: '5' };
  const other = { ...book, assetId: '22', asks: [] };
  t.mock.method(client, 'fetchOrderBooks', async () => [other, book]);
  const fresh = t.mock.method(client, 'fetchOrderBook', async () => book);
  const batch = await fetchOrderbooks(['11', '22', '33']);
  assert.equal(batch['33'], undefined);
  assert.equal(batch['22'].spread, null);
  assert.equal(batch['11'].minOrderSize, 5);
  assert.equal(batch['11'].lastPrice, null);
  assert.equal(mapOrderbook(book).spread?.toFixed(2), '0.10');
  assert.deepEqual(await fetchOrderbook('11'), batch['11']);
  await assert.rejects(fetchOrderbook('22'), /mismatch/);
  assert.equal(fresh.mock.callCount(), 2);
});

test('detail follows the actual event ID, preserves reversed V1 and V2 identities and excludes inactive candidates', async t => {
  const condition = (digit: string) => '0x' + digit.repeat(64);
  const first = {
    id: '11', slug: 'will-a-win', question: 'Will A win?', groupItemTitle: 'A', version: 'v1',
    conditionId: condition('1'), active: true, closed: false, acceptingOrders: true, negRisk: true,
    outcomes: ['No', 'Yes'], outcomePrices: ['0.6', '0.4'], clobTokenIds: ['101', '102'], positionIds: ['1', '2'],
  };
  const second = {
    ...first, id: '12', groupItemTitle: 'B', slug: 'will-b-win', version: 'v2', conditionId: condition('2'),
    outcomes: ['Yes', 'No'], positionIds: ['201', '202'], closed: true,
  };
  const parent = {
    id: '9', slug: 'election', title: 'Election winner', active: true, closed: false, negRisk: true,
    markets: [first, second, { ...first, id: '13', conditionId: condition('3'), active: false }],
  };
  const sdk = createPublicClient({ fetch: async input => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/markets/slug/will-a-win') return Response.json({ ...first, events: [{ id: 9 }] });
    assert.equal(url.pathname, '/events/9');
    return Response.json(parent);
  } });
  t.mock.method(client, 'fetchMarket', sdk.fetchMarket);
  t.mock.method(client, 'fetchEvent', sdk.fetchEvent);
  const detail = await fetchCuratedMarketDetail(first.slug);
  assert.equal(detail.active, true);
  assert.deepEqual(detail.clobTokenIds, ['102', '101']);
  assert.deepEqual(detail.outcomePrices, [0.4, 0.6]);
  assert.deepEqual(detail.event?.outcomes.map(o => [o.label, o.clobTokenIds[0], o.closed]),
    [['A', '102', false], ['B', '201', true]]);
  parent.closed = true;
  const closed = await fetchCuratedMarketDetail(first.slug);
  assert.equal(closed.active, false);
  assert(closed.event?.outcomes.every(o => o.closed));
});
