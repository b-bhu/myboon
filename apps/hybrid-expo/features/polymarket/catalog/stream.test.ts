import assert from 'node:assert/strict';
import { ReadableStream, type ReadableStreamDefaultController } from 'node:stream/web';
import test, { type TestContext } from 'node:test';
import { client } from './client';
import { watchMarket, type MarketState } from './stream';

const sequence = (value: number) => ({ epoch: 'a', value });
const book = (value: number, assetId = '1', size = '4') => ({
  type: 'book', payload: {
    assetId, conditionId: 'c', sequence: sequence(value), timestamp: 100,
    bids: [{ price: '0.4', size }], asks: [{ price: '0.6', size: '8' }],
  },
});
const change = (value: number, size: string, assetId = '1') => ({
  type: 'price_change', payload: { conditionId: 'c', priceChanges: [
    { assetId, sequence: sequence(value), price: '0.4', side: 'BUY', size, bestBid: '0.4', bestAsk: '0.6' },
  ] },
});
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function setup(t: TestContext, books = true, conditionId?: string) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 100_000 });
  const streams: ReadableStreamDefaultController<unknown>[] = [];
  const sub = t.mock.method(client, 'subscribe', async () => {
    const stream = new ReadableStream({ start: c => { streams.push(c); } });
    return { [Symbol.asyncIterator]: () => stream.values(), close: async () => {} };
  });
  const depth = t.mock.method(client, 'fetchOrderBooks', async () => []);
  const quotes = t.mock.method(client, 'fetchMidpoints', async () => ({ '1': '0.5' }));
  const states: MarketState[] = [];
  const stop = watchMarket(['1', '1'], s => states.push(s), { books, conditionId });
  t.after(stop);
  return {
    states, stop, streams, sub, depth, quotes, current: () => states[states.length - 1],
    async send(...events: unknown[]) {
      for (const e of events) streams[streams.length - 1].enqueue(e);
      await flush();
      t.mock.timers.tick(125);
    },
  };
}

test('a condition-bound stream verifies snapshots, tick changes and settlement before exposing them', async t => {
  const { current, send } = setup(t, true, 'c');
  await flush();
  const wrong = book(5);
  wrong.payload.conditionId = 'different';
  await send(wrong);
  assert.deepEqual(current().books, {});
  await send(book(6));
  assert.equal(current().books['1'].conditionId, 'c');
  assert.equal(current().books['1'].tickSize, undefined);
  await send({ type: 'tick_size_change', payload: { conditionId: 'c', assetId: '1', newTickSize: '0.005' } });
  assert.equal(current().books['1'].tickSize, 0.005);
  await send({ type: 'market_resolved', payload: { conditionId: 'different', assetIds: ['1'] } });
  assert.deepEqual(current().closed, []);
  await send({ type: 'market_resolved', payload: { conditionId: 'c' } });
  assert.deepEqual(current().closed, ['1']);
  assert.deepEqual(current().books, {});
});

test('stream accepts only selected sequenced books, coalesces bursts and ignores delayed updates', async t => {
  const { send, sub, states, current } = setup(t);
  await flush();
  assert.deepEqual(sub.mock.calls[0].arguments[0], [{ topic: 'market', assetIds: ['1'], customFeatureEnabled: true }]);
  await send(book(3), book(2, '1', '99'), book(7, '2'), change(2, '50'), change(4, '5'), change(5, '6'));
  assert.equal(current().snapshots, 1);
  assert.equal(current().books['1'].bids[0].size, 6);
  assert.equal(current().prices['1'], 0.5);
  assert.equal(current().books['2'], undefined);
  assert.equal(states.length, 2);
  await send({ type: 'last_trade_price', payload: { conditionId: 'c', assetId: '1', price: '0.47', timestamp: 102 } },
    change(6, '0'));
  assert.equal(current().books['1'].bids.length, 0);
  assert.equal(current().books['1'].lastPrice, 0.47);
  assert.equal(current().prices['1'], null);
});

test('sequence gap drops depth, retries once and waits for a new WS snapshot; resolution is terminal', async t => {
  const { send, current, sub } = setup(t);
  await send(book(1));
  await send(change(3, '2'));
  assert.equal(current().status, 'degraded');
  assert.deepEqual(current().books, {});
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(sub.mock.callCount(), 2);
  await send(change(4, '11'));
  assert.deepEqual(current().books, {});
  await send(book(5), book(5));
  assert.equal(current().status, 'live');
  assert.equal(current().snapshots, 3);
  await send({ type: 'market_resolved', payload: { conditionId: 'c', assetIds: ['1'] } }, book(6));
  assert.deepEqual(current().closed, ['1']);
  assert.deepEqual(current().books, {});
  assert.deepEqual(current().prices, {});
});

test('a quiet asset expires when REST cannot confirm it; stopped handles never publish or reconnect', async t => {
  const { send, current, states, stop, sub } = setup(t);
  await send(book(5));
  t.mock.timers.tick(26_000);
  await flush();
  t.mock.timers.tick(125);
  assert.equal(current().status, 'degraded');
  await send(change(6, '5'));
  assert.deepEqual(current().books, {});
  stop();
  const length = states.length;
  await send(book(8));
  t.mock.timers.tick(40_000);
  assert.equal(states.length, length);
  assert.equal(sub.mock.callCount(), 1);
});

test('price-only mode uses batch midpoints when the stream ends and never requests depth', async t => {
  const { send, streams, depth, quotes, current } = setup(t, false);
  await send(book(3));
  assert.equal(current().status, 'live');
  assert.deepEqual(current().books, {});
  streams[0].close();
  await flush();
  t.mock.timers.tick(125);
  assert.equal(current().status, 'degraded');
  assert.equal(current().prices['1'], 0.5);
  assert.equal(depth.mock.callCount(), 0);
  assert.equal(quotes.mock.callCount(), 2);
});
