import assert from 'node:assert/strict';
import { ReadableStream, type ReadableStreamDefaultController } from 'node:stream/web';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as math from '../components/orderComposerMath';
import * as minimum from '../minimumOrderSize';
import { navigationFixture } from '../navigationSession.fixture';
import * as pricing from '../orderbookQuote';
import { client } from './client';
import { mapOrderbook } from './reads';
import * as depth from './selectedDepth';
import { estimateDepth, selectedBook } from './selectedDepth';
import { watchMarket, type MarketState } from './stream';

const target = { assetId: '101', conditionId: '0x' + 'b'.repeat(64) };
const level = (price: number, size: number) => ({ price: String(price), size: String(size) });
const wire = {
  ...target, minOrderSize: '5', tickSize: '0.01',
  asks: [level(.7, 10), level(.5, 2), level(.5, 2), level(.21, 0)],
  bids: [level(.3, 6), level(.4, 3)],
};
const book = mapOrderbook(wire);
const selection = { ...target, book };

test('buy and sell walk aggregated best-first levels with cumulative shares and exact capacity', () => {
  const { asks, bids, spread } = selectedBook(selection);
  assert.equal(spread, .1);
  assert.deepEqual(asks, [{ price: .5, size: 4, cumulative: 4 }, { price: .7, size: 10, cumulative: 14 }]);
  assert.deepEqual(bids, [{ price: .4, size: 3, cumulative: 3 }, { price: .3, size: 6, cumulative: 9 }]);
  const buy = estimateDepth(selection, 'BUY', 3.5)!;
  assert.deepEqual(buy.used.map(l => l.used), [4, 2.142857]);
  assert.equal(buy.worst, .7);
  assert.equal(buy.capacity, 9);
  assert.equal(buy.orderShares, 5);
  assert.equal(buy.executableAverage, 3.5 / 6.142857);
  const sell = estimateDepth(selection, 'SELL', 6)!;
  assert.deepEqual(sell.used.map(l => l.used), [3, 3]);
  assert.equal(sell.capacity, 9);
  assert.equal(sell.worst, .3);
  assert.equal(sell.executableAverage, .35);
  for (const side of ['BUY', 'SELL'] as const) {
    const short = estimateDepth(selection, side, 9.01)!;
    assert.equal(short.unmet, .01);
    assert.equal(short.executableAverage, null);
    assert.equal(short.message, depth.depthMessages.depth);
    assert.equal(estimateDepth(selection, side, 9)?.unmet, 0);
  }
  // Its expected fill is 5.42 shares, but at the protected price this is below five.
  assert.equal(estimateDepth(selection, 'BUY', 3)?.message?.includes('minimum'), true);
});

test('share minimums, protected price increments and missing or mismatched snapshots never fall back', () => {
  for (const [price, spend] of [[.28, 1.4], [.46, 2.3], [.56, 2.8]]) {
    const selected = { ...target, book: mapOrderbook({ ...wire, bids: [], asks: [level(price, 10)] }) };
    assert.equal(estimateDepth(selected, 'BUY', spend)?.orderShares, 5);
    assert.equal(estimateDepth(selected, 'BUY', Number((spend - .01).toFixed(2)))?.executableAverage, null);
  }
  for (const [tickSize, price] of [[.005, .285], [.0025, .2825], [.0001, .2827]]) {
    const selected = { ...target, book: mapOrderbook({ ...wire, tickSize, bids: [], asks: [level(price, 10)] }) };
    assert.equal(estimateDepth(selected, 'BUY', 1.5)?.executableAverage, price);
    assert.equal(selectedBook(selected).spread, null);
    assert.equal(estimateDepth(selected, 'SELL', 5)?.unmet, 5);
    assert.equal(estimateDepth(selected, 'SELL', 5, price)?.orderShares, 5);
  }
  for (const change of [{ book: null }, { assetId: '102' }, { conditionId: 'wrong' }, { book: { ...book, stale: true } }]) {
    assert.equal(estimateDepth({ ...selection, ...change }, 'BUY', 5), null);
  }
  for (const minOrderSize of [null, 0, NaN]) {
    assert.equal(estimateDepth({ ...selection, book: { ...book, minOrderSize } }, 'BUY', 5)?.executableAverage, null);
  }
  const empty = { ...selection, book: { ...book, bids: [], asks: [] } };
  assert.equal(estimateDepth(empty, 'BUY', 5)?.capacity, 0);
  assert.equal(estimateDepth(empty, 'BUY', 5, .5)?.orderShares, 10);
});

test('invalid and crossed levels cannot create a positive spread or silently quote the valid remainder', () => {
  for (const [levelPrice, reason] of [[.51, 'crossed'], [.50, 'crossed'], [.425, 'invalid'], [1, 'invalid']] as const) {
    const invalid = mapOrderbook({ ...wire, bids: [...wire.bids, level(levelPrice, 1)] });
    assert.equal(invalid.spread, null);
    assert.equal(selectedBook({ ...target, book: invalid }).issue, reason);
    assert.equal(pricing.buildExecutableSellQuote(invalid, 5).executable, false);
    assert.equal(pricing.buildExecutableBuyQuote(invalid, 3.5).executable, false);
  }
});

test('delayed snapshots and opposite-side changes cannot change the selected minimum or time', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 100_000 });
  let input!: ReadableStreamDefaultController<unknown>;
  const stream = new ReadableStream({ start(controller) { input = controller; } });
  t.mock.method(client, 'subscribe', async () => ({ [Symbol.asyncIterator]: () => stream.values(), close() { return Promise.resolve(); } }));
  t.mock.method(client, 'fetchOrderBooks', async () => []);
  let latest!: MarketState;
  const stop = watchMarket([target.assetId], state => { latest = state; }, { conditionId: target.conditionId });
  t.after(stop);
  const bookEvent = (timestamp: number, extra = {}) => ({ type: 'book', payload: { ...wire, timestamp, ...extra } });
  const send = async (event: object) => {
    input.enqueue(event);
    await new Promise<void>(resolve => setImmediate(resolve));
    t.mock.timers.tick(125);
  };
  await send(bookEvent(1100));
  await send(bookEvent(1000, { minOrderSize: '8' }));
  await send(bookEvent(1200, { assetId: '102', minOrderSize: '9' }));
  assert.equal(latest.priceTimes?.['101'], 1100);
  assert.equal(latest.books['101'].minOrderSize, 5);
  const change = (timestamp: number, size: string) => ({ type: 'price_change', payload: {
    conditionId: target.conditionId, timestamp,
    priceChanges: [{ assetId: '101', price: '0.5', size, side: 'SELL' }],
  } });
  await send(change(1300, '5'));
  await send(change(1250, '8'));
  assert.equal(latest.books['101'].asks.at(-1)?.size, 5);
  assert.equal(latest.priceTimes?.['101'], 1300);
  t.mock.timers.tick(15_000);
  await send(change(1500, '6'));
  t.mock.timers.tick(11_000);
  t.mock.timers.tick(125);
  assert.equal(latest.books['101'].minOrderSize, null, 'busy prices must not keep an old minimum alive forever');
});

test('mounted depth inspector never places an order and clears another side’s input immediately', async t => {
  const fixture = navigationFixture();
  const { OrderbookView } = fixture.load('components/OrderbookView.tsx', { '../catalog/selectedDepth': depth, '../orderbookQuote': pricing });
  let tree!: ReactTestRenderer;
  const render = (assetId: string) => act(() => {
    const element = React.createElement(OrderbookView, { book, loading: false, selected: { ...target, assetId } });
    if (tree) tree.update(element); else tree = create(element);
  });
  await render('101');
  t.after(async () => { await act(() => tree.unmount()); });
  const input = () => tree.root.findByType('TextInput' as never).props;
  const text = () => JSON.stringify(tree.toJSON());
  await act(() => input().onChangeText('3.50'));
  assert.match(text(), /70¢/);
  await act(() => tree.root.findByProps({ accessibilityLabel: 'Levels used (2)' }).props.onPress());
  assert.match(text(), /2.142857/);
  await act(() => tree.root.findByProps({ accessibilityLabel: 'Sell estimate' }).props.onPress());
  assert.equal(input().value, '');
  await act(() => input().onChangeText('6'));
  assert.match(text(), /35¢/);
  await render('102');
  assert.match(text(), /different outcome/);
  assert.doesNotMatch(text(), /35¢|70¢|Confirm/);
  await render('101');
  assert.equal(input().value, '');
});

test('real ticket uses the selected book, rejects stale levels and keeps cancel usable in disabled preview', async t => {
  const f = navigationFixture();
  const modules = { '../catalog/selectedDepth': depth, '../orderbookQuote': pricing };
  const { OrderComposerSheet } = f.load('components/OrderComposerSheet.tsx', {
    ...modules, './OrderbookView': f.load('components/OrderbookView.tsx', modules),
    'react-native': { Modal: 'Modal', Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
      StyleSheet: { create: (s: unknown) => s } },
    '@/features/polymarket/components/orderComposerMath': math,
    '@/features/polymarket/minimumOrderSize': minimum,
    '@/features/polymarket/formatPolymarketMoney': { truncateUsd: String },
    '@/features/polymarket/usePolymarketQuickAmounts': { usePolymarketQuickAmounts: () => ({}) },
  });
  let tree!: ReactTestRenderer;
  let cancelled = 0;
  let submitted = 0;
  const render = (snapshot = book) => act(() => {
    const element = React.createElement(OrderComposerSheet, {
      visible: true, side: 'no', pickLabel: 'Down', amount: '3.50', selectedDepth: { ...selection, book: snapshot, expectedPrice: .5 },
      currentPrice: .5, executableAvgPrice: .55, minimumOrderSize: 5, availableCash: null, disabled: true,
      guardrail: { blocking: true, title: 'Preview only', message: 'No order' },
      onAmountChange() {}, onClose() { cancelled++; }, onConfirm() { submitted++; },
    });
    if (tree) tree.update(element); else tree = create(element);
  });
  await render();
  t.after(async () => { await act(() => tree.unmount()); });
  const text = () => JSON.stringify(tree.toJSON());
  assert.match(text(), /56\.976746¢/);
  assert.match(text(), /70¢/);
  const changed = mapOrderbook({ ...wire, asks: [level(.50, 4), level(.65, 10)] });
  await render(changed);
  assert.match(text(), /Prices changed/);
  assert.doesNotMatch(text(), /70¢/);
  const recheck = tree.root.findAllByType('Pressable' as never)
    .find(node => JSON.stringify(node.findAllByType('Text' as never).map(t => t.props.children)).includes('Prices changed'));
  assert.ok(recheck);
  await act(() => recheck.props.onPress());
  assert.match(text(), /65¢/);
  await render({ ...changed, assetId: '102' });
  assert.match(text(), /different outcome/);
  assert.doesNotMatch(text(), /65¢/);
  const confirm = tree.root.findByProps({ accessibilityLabel: 'Preview only' }).props;
  assert.ok(confirm.disabled);
  confirm.onPress();
  assert.equal(submitted, 0);
  const cancel = tree.root.findByProps({ accessibilityLabel: 'Cancel order' }).props;
  assert.equal(cancel.disabled, false);
  cancel.onPress();
  assert.equal(cancelled, 1);
});

test('quiet and untimed reads keep the venue watermark and protect newer tick changes', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 100_000 });
  let input!: ReadableStreamDefaultController<unknown>;
  const stream = new ReadableStream({ start(controller) { input = controller; } });
  t.mock.method(client, 'subscribe', async () => ({ [Symbol.asyncIterator]: () => stream.values(), close: async () => {} }));
  let rest: unknown[] = [];
  t.mock.method(client, 'fetchOrderBooks', async () => rest);
  let state!: MarketState;
  const stop = watchMarket([target.assetId], next => { state = next; }, { conditionId: target.conditionId });
  t.after(stop);
  const flush = async (...events: object[]) => {
    events.forEach(event => input.enqueue(event));
    await new Promise<void>(resolve => setImmediate(resolve));
    t.mock.timers.tick(125);
  };
  const snapshot = (timestamp: number, tickSize = '0.01') => ({ type: 'book', payload: { ...wire, timestamp, tickSize } });
  const tick = (timestamp: number, newTickSize: string) =>
    ({ type: 'tick_size_change', payload: { ...target, timestamp, newTickSize } });
  const current = () => state.books[target.assetId];
  await flush(snapshot(1100));
  rest = [{ ...wire, minOrderSize: '8' }];
  t.mock.timers.tick(15_000);
  await flush();
  assert.equal(state.priceTimes?.['101'], undefined);
  await flush(snapshot(1000));
  assert.equal(current().minOrderSize, 8);
  await flush(tick(1400, '0.01'), tick(1200, '0.001'), snapshot(1300, '0.001'));
  assert.equal(current().tickSize, 0.01);
  assert.ok(estimateDepth({ ...target, book: current() }, 'BUY', 10, 0.505)?.message);
  rest = [{ ...wire, asks: [], timestamp: 1600, tickSize: '0.005' }];
  t.mock.timers.tick(10_000);
  await flush({ type: 'price_change', payload: { conditionId: target.conditionId,
    priceChanges: [{ assetId: '101', price: '0.5', size: '8', side: 'SELL' }] } });
  t.mock.timers.tick(10_000);
  await flush();
  assert.deepEqual(current().asks, [], 'newer REST levels replace active WS levels');
  await flush(snapshot(1500));
  assert.deepEqual(current().asks, [], 'late updates never restore removed asks');
  assert.equal(current().tickSize, 0.005);
});
