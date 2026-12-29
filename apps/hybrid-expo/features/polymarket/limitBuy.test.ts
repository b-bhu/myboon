import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { projectAccountOverview } from './accountOverview';
import * as depth from './catalog/selectedDepth';
import * as math from './components/orderComposerMath';
import { expiryText, legacyDeadline, validGtd } from './datedOrder';
import { limitBuy, recheckLimitBuy } from './limitBuy';
import { marketBuy, type BuyContext } from './marketBuy';
import * as minimum from './minimumOrderSize';
import { navigationFixture } from './navigationSession.fixture';
import { createOrderPoll, datedUpdate, makePendingOpenOrder, mergeOpenOrders, pendingLimit, prunePendingOpenOrders } from './pendingOpenOrders';
import type { OpenOrder, PortfolioData } from './polymarket.api';
import type { Orderbook } from './polymarket.types';
import { applyPolymarketUserEvent, terminalOrderIds } from './usePolymarketUserStream';

const now = Date.UTC(2026, 11, 1);
const target = { rootEventId: '10', eventId: '11', marketId: '15', version: 'v2' as const,
  side: 'no' as const, assetId: '301', conditionId: '0x' + 'b'.repeat(64) };
const pair = { assetId: target.assetId, conditionId: target.conditionId };
const fees = { rate: 0, exponent: 1, builder: 0, maker: 0, builderCode: 'fixture', tickSize: .01 };
const context: BuyContext = {
  target, event: 'Liverpool vs Everton', question: 'Total goals', termsKey: 'terms', accountKey: 'owner',
  eligible: true, cash: 3, cutoff: now + 600_000, checked: now, reference: null, fees, exposure: null,
};
function select(changes: Partial<Orderbook> = {}): depth.DepthSelection {
  return { ...pair, book: { ...pair, asks: [], bids: [], minOrderSize: 5, tickSize: .01,
    spread: null, lastPrice: null, stale: false, ...changes } };
}
const crossing = select({ asks: [{ price: .29, size: 3 }, { price: .28, size: 2 }, { price: .31, size: 40 }] });
function reject(result: ReturnType<typeof limitBuy>, expected: RegExp) {
  assert(!result.ok);
  assert.match(result.message, expected);
}

test('verified empty ask can rest on fractional ticks, with the final rounded quantity meeting the minimum', () => {
  const tickSize = .0025;
  const fresh = { ...context, fees: { ...fees, tickSize } };
  const book = select({ tickSize });
  const order = limitBuy(fresh, book, 1.42, '28.25', now);
  assert(order.ok);
  assert.equal(order.review.order.size, 5.02);
  assert.equal(order.review.order.price, .2825);
  assert.equal(order.review.principal, 1.41815);
  assert.equal(order.review.immediate, 0);
  assert.equal(order.review.resting, 5.02);
  assert(order.review.totalCost <= 1.42);
  reject(limitBuy(fresh, book, 1.41, '28.25', now), /Minimum 5/);
  reject(limitBuy(fresh, book, 1.42, '28.2', now), /0.25¢/);
  reject(limitBuy(fresh, book, 1.42, '28.251', now), /0.25¢/);
  reject(limitBuy(fresh, select({ tickSize, stale: true }), 2, '28.25', now), /book/);
  reject(limitBuy(fresh, select({ tickSize, assetId: '302' }), 2, '28.25', now), /outcome/);
  reject(limitBuy({ ...fresh, cash: 1.419999 }, book, 1.42, '28.25', now), /available/);
  reject(limitBuy({ ...context, fees: { ...fees, maker: undefined } }, select(), 3, '30', now), /Maker fees/);
});

test('sports kickoff, selected contract and fixed window use the earlier exact Unix second and 180-second lead', () => {
  const seconds = now / 1000;
  const sports = { ...context, schedule: { start: now + 190_999, sports: true, windowEnd: null } };
  const fast = { ...context, target: { ...target, roundSlug: 'btc-updown-5m-1' }, reference: 51000,
    schedule: { start: now - 200, sports: false, windowEnd: now + 200_000 } };
  for (const [input, expiry] of [[context, 600], [sports, 190], [fast, 200],
    [{ ...sports, cutoff: now + 180_000 }, 180], [{ ...fast, cutoff: now + 180_100 }, 180]] as const) {
    const result = limitBuy(input, select(), 3, '30', now);
    assert(result.ok);
    assert.equal(result.review.order.expiration, seconds + expiry);
    assert.equal(result.review.effective, now + (expiry - 60) * 1000);
    assert.equal(validGtd(seconds + expiry, now + (expiry - 180) * 1000), true);
    assert.equal(validGtd(seconds + expiry, now + (expiry - 180) * 1000 + 1), false);
    assert.equal(recheckLimitBuy(result.review, input, select(), 3, '30', now + (expiry - 180) * 1000 + 1), null);
  }
  assert.match(expiryText(seconds + 180), /00:02:00 UTC\nStated expiry .*00:03:00 UTC/);
  assert.equal(legacyDeadline('2026-12-01 00:10:00+00', '2026-12-01T00:08:00Z'), seconds + 480);
  assert.equal(legacyDeadline('2026-12-01 00:10:00'), undefined);
  for (const input of [{ ...context, cutoff: null }, { ...sports, schedule: { ...sports.schedule, start: null } },
    { ...fast, schedule: { ...fast.schedule, windowEnd: null } }]) {
    reject(limitBuy(input, select(), 3, '30', now), /verified trading deadline/);
  }
  reject(limitBuy({ ...context, cutoff: now + 179_999 }, select(), 3, '30', now), /3 minutes/);
  reject(limitBuy({ ...fast, schedule: { ...fast.schedule, start: now + 1 } }, select(), 3, '30', now), /not active/);
  reject(limitBuy({ ...fast, cutoff: now }, select(), 3, '30', now), /expired/);
  reject(limitBuy(fast, select(), 3, '30', now + 15_000), /expired/);
});

test('round fee ties upward, protect improved and resting prices and block at or below fee break-even', () => {
  const tie = limitBuy({ ...context, fees: { ...fees, rate: .05 } }, select(), 2.81, '10', now);
  assert(tie.ok);
  assert.equal(tie.review.order.size, 26.88);
  assert.equal(tie.review.fee, .12096);
  assert.equal(tie.review.totalCost, 2.80896);
  const book = select({ minOrderSize: 1 });
  const rate = (maker: number) => limitBuy({ ...context, fees: { ...fees, maker } }, book, 1.01, '99', now);
  reject(rate(.01011), /No net gain/);
  reject(rate(.01010101), /No net gain/);
  const positive = rate(.01009);
  assert(positive.ok);
  assert.equal(positive.review.gain, .00001);
  const taker = limitBuy({ ...context, fees: { ...fees, builder: .01010101 } }, book, 1.01, '99', now);
  reject(taker, /No net gain/);
  const ask = select({ minOrderSize: 1, asks: [{ price: .99, size: 10 }] });
  const almost = marketBuy({ ...context, fees: { ...fees, builder: .010096 } }, ask, 1.01, now);
  assert(!almost.ok);
  assert.match(almost.message, /No net gain/);
});

test('crossing offers preview only eligible levels and require matching fresh cap, tick, expiry, fees and owner', () => {
  const order = limitBuy(context, crossing, 3, '30', now);
  assert(order.ok);
  assert.deepEqual(order.used.map(row => row.used), [2, 3]);
  assert.equal(order.review.immediate, 5);
  assert.equal(order.review.resting, 5);
  assert.equal(order.review.reservation, 1.5);
  assert.equal(order.review.totalCost, 3);
  assert(Object.isFrozen(order.review.order));
  assert(recheckLimitBuy(order.review, context, crossing, 3, '30', now));
  for (const patch of [{ accountKey: 'other' }, { eligible: false }, { cash: 2 }, { cutoff: now + 610_000 },
    { fees: { ...fees, maker: .001 } }, { fees: { ...fees, tickSize: .001 } }]) {
    assert.equal(recheckLimitBuy(order.review, { ...context, ...patch }, crossing, 3, '30', now), null);
  }
  assert.equal(recheckLimitBuy(order.review, context, crossing, 2, '30', now), null);
  assert.equal(recheckLimitBuy(order.review, context, crossing, 3, '32', now), null);
  assert.equal(recheckLimitBuy(order.review, context, select(), 3, '30', now), null);
});

test('SDK rejects missing deadlines without GTC fallback and preserves GTD metadata, actual fills and cancellation', async t => {
  for (const name of ['@/lib/api', './polymarket.signing', '@react-native-async-storage/async-storage']) {
    const id = require.resolve(name);
    const previous = require.cache[id];
    require.cache[id] = { loaded: true, exports: { POLYMARKET_BUILDER_CODE: 'fixture',
      default: { getItem: async () => null } } } as NodeModule;
    t.after(() => {
      if (previous) require.cache[id] = previous;
      else delete require.cache[id];
    });
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { placeBet } = require('./polymarket.api') as typeof import('./polymarket.api');
  const expiration = Math.ceil(Date.now() / 1000) + 600;
  const intent = limitBuy({ ...context, cutoff: expiration * 1000, checked: Date.now() }, crossing, 3, '30', Date.now());
  assert(intent.ok);
  const calls: unknown[] = [];
  let indexed = true;
  let matched = '5';
  const client = {
    account: { signer: 'signer', wallet: 'wallet' },
    placeLimitOrder: async (request: unknown) => {
      calls.push(request);
      return { ok: true, orderId: 'order', status: 'matched', makingAmount: '1.43', takingAmount: '5' };
    },
    fetchOrder: async () => {
      if (!indexed) throw Error('Order not indexed yet');
      return { ...pair, id: 'order', side: 'BUY', outcome: 'Under', price: '.30', originalSize: '10', sizeMatched: matched,
        orderType: 'GTD', expiresAt: new Date(expiration * 1000).toISOString(), status: matched === '10' ? 'MATCHED' : 'LIVE',
        createdAt: new Date().toISOString() };
    },
  } as unknown as Parameters<typeof placeBet>[0];
  for (const invalid of [undefined, NaN, Infinity, 0, expiration + .5, Math.floor(Date.now() / 1000) + 179, expiration * 1000]) {
    const result = await placeBet(client, { ...intent.review.order, expiration: invalid });
    assert.equal(result.code, 'INVALID_EXPIRATION');
  }
  assert.equal(calls.length, 0);
  const result = await placeBet(client, intent.review.order);
  assert.deepEqual(calls, [{ assetId: target.assetId, side: 'BUY', price: .30, size: 10, expiration, builderCode: 'fixture' }]);
  assert.equal(result.amount, 1.43);
  assert.equal(result.status, 'waiting_to_match');
  assert.equal(result.shares, 5);
  assert.equal(result.datedOrder?.expiration, expiration);
  const params = { ...intent.review.order, slug: 'goals', outcome: 'Under' };
  const pending = pendingLimit(result, params)!;
  assert.equal(pending.order_type, 'GTD');
  assert.equal(pending.expiration, expiration);
  assert.equal(pending.asset_id, target.assetId);
  assert.equal(pending.size_matched, '5');
  const unrelated = { ...pending, id: 'different' };
  assert.deepEqual(prunePendingOpenOrders([pending], [unrelated], []), [pending]);
  assert.deepEqual(mergeOpenOrders([pending], [unrelated]), [pending, unrelated]);
  const reserve = (openOrders: OpenOrder[]) => projectAccountOverview({
    cashBalance: 3, fresh: true, wallet: 'owner', openOrders,
    portfolio: { address: 'owner', summary: { openValue: 0 }, closedPositions: [] } as unknown as PortfolioData,
  }).reservedCash;
  assert.equal(reserve([pending]), 1.5);
  indexed = false;
  const delayedRead = await placeBet(client, intent.review.order);
  assert.equal(delayedRead.status, 'waiting_to_match');
  assert.equal(delayedRead.datedOrder, undefined);
  assert.equal(reserve([pendingLimit(delayedRead, params)!]), 1.5);
  indexed = true;
  matched = '10';
  const full = await placeBet(client, intent.review.order);
  assert.equal(full.status, 'filled');
  assert.equal(pendingLimit(full, params), null);
  const poll = createOrderPoll();
  poll.placed(result);
  assert.equal(poll.visible(pending), true);
  poll.placed(full);
  const delayedOpen = await poll.begin()([], [pending], async () => pending);
  assert.deepEqual(delayedOpen?.snapshot([]), []);
  const event = (kind: string, matched: string) => ({ type: 'order',
    payload: { id: 'order', orderEventType: kind, sizeMatched: matched } });
  const more = applyPolymarketUserEvent([pending], event('UPDATE', '7'));
  assert.equal(more[0].order_type, 'GTD');
  assert.equal(more[0].expiration, expiration);
  assert.equal(reserve(more), .9);
  assert.deepEqual(prunePendingOpenOrders(more, [pending], []), more);
  assert.deepEqual(mergeOpenOrders(more, [pending]), more);
  assert.deepEqual(mergeOpenOrders(more, [{ ...pending, status: 'CANCELED' }]), []);
  const delayed = applyPolymarketUserEvent(more, event('UPDATE', '6'));
  assert.equal(reserve(delayed), .9);
  const cancelled = applyPolymarketUserEvent(delayed, event('CANCELLATION', '7'));
  assert.equal(reserve(cancelled), 0);
  assert.deepEqual(applyPolymarketUserEvent(cancelled, event('UPDATE', '9')), []);
  assert.equal(pendingLimit({ ...result, datedOrder: { ...pending, status: 'CANCELED' } }, params), null);
});

const local = makePendingOpenOrder({
  id: 'order', slug: 'match', tokenID: '301', outcome: 'Under', price: .30, size: 5, matched: 2,
  orderType: 'GTD', expiration: 1_900_000_000,
});
const remote = { ...local, status: 'LIVE', size_matched: '3', expiration: undefined };

test('GTD dates and cumulative fills survive optional SDK fields after local handoff and on later refreshes', async () => {
  const poll = createOrderPoll();
  const unexpected = async () => assert.fail('listed order does not need an exact lookup');
  const first = await poll.begin()([local], [remote], unexpected);
  assert(first && first.current());
  const listed = first.snapshot([]);
  const pending = prunePendingOpenOrders(first.pending([local]), listed, []);
  assert.deepEqual(pending, []);
  const [current] = mergeOpenOrders(pending, listed);
  assert.equal(current.expiration, local.expiration);
  assert.equal(current.size_matched, '3');
  const stale = await poll.begin()([], [{ ...remote, size_matched: '2' }], unexpected);
  assert.deepEqual(stale?.snapshot(listed), listed);
  assert.equal(datedUpdate(remote, local).expiration, local.expiration);
  assert.equal(datedUpdate({ ...remote, expiration: 1_910_000_000 }, local).expiration, 1_910_000_000);
  for (const change of [{ side: 'SELL' }, { id: 'other' }, { asset_id: '302' }]) {
    assert.equal(datedUpdate({ ...remote, ...change }, local).expiration, undefined);
  }
});

test('a missed stream event clears the unlisted GTD only with exact terminal evidence', async () => {
  const poll = createOrderPoll();
  const attempt = async (read: (id: string) => Promise<OpenOrder>) => {
    const result = await poll.begin()([local], [], read);
    assert(result && result.current());
    return prunePendingOpenOrders(result.pending([local]), result.snapshot([]), []);
  };
  assert.deepEqual(await attempt(async () => { throw Error('not indexed'); }), [local]);
  for (const change of [{ side: 'SELL' }, { id: 'other' }, { asset_id: '302' },
    { size_matched: '-1' }, { size_matched: '' }, { original_size: '7' }]) {
    assert.deepEqual(await attempt(async () => ({ ...remote, status: 'CANCELED', ...change })), [local]);
  }
  const partial = await attempt(async id => {
    assert.equal(id, 'order');
    return remote;
  });
  assert.deepEqual(partial, [{ ...local, size_matched: '3' }]);
  assert.deepEqual(await attempt(async () => ({ ...remote, status: 'MATCHED', size_matched: '5' })), []);
  poll.reset();
  assert.deepEqual(await attempt(async () => ({ ...remote, status: 'CANCELED' })), []);
});

test('terminal exact reads and stream events prevent later lagging open pages from resurrecting a GTD until owner reset', async () => {
  const cancellation = { type: 'order', payload: { id: local.id, orderEventType: 'CANCELLATION' } };
  const full = { type: 'order', payload: { id: local.id, orderEventType: 'UPDATE', status: 'MATCHED', sizeMatched: '5' } };
  const filled = { type: 'trade', payload: { id: 'fill', takerOrderId: local.id, size: '5', status: 'TRADE_STATUS_MATCHED' } };
  const unexpected = async () => assert.fail('a known terminal order needs no repeat lookup');
  for (const event of [null, cancellation, full, filled]) {
    const poll = createOrderPoll();
    if (event) {
      poll.invalidate(terminalOrderIds(event, [local]));
      assert.deepEqual(applyPolymarketUserEvent([local], event), []);
    } else {
      const exact = await poll.begin()([local], [], async () => ({ ...remote, status: 'CANCELED' }));
      assert.deepEqual(exact?.pending([local]), []);
    }
    assert.equal(poll.visible(local), false);
    const lagging = await poll.begin()([], [remote], unexpected);
    assert.deepEqual(lagging?.snapshot([]), []);
    assert.deepEqual(lagging?.pending([local]), []);
    poll.reset();
    const otherOwner = await poll.begin()([], [remote], unexpected);
    assert.deepEqual(otherOwner?.snapshot([]), [remote]);
  }
});

test('MATCHED can still mean three of five GTD shares filled, including updates without an order type', async () => {
  const poll = createOrderPoll();
  const event = { type: 'order', payload: { id: local.id, orderEventType: 'UPDATE', status: 'MATCHED', sizeMatched: '3' } };
  poll.invalidate(terminalOrderIds(event, [local]));
  const updated = applyPolymarketUserEvent([local], event);
  assert.equal(updated[0]?.size_matched, '3');
  assert.equal(updated[0]?.expiration, local.expiration);
  assert.equal(poll.visible(local), true);
  const lagging = await poll.begin()([], [local], async () => remote);
  assert.equal(lagging?.snapshot(updated)[0].size_matched, '3');
  assert.equal(mergeOpenOrders([], updated).length, 1);
});

test('late snapshots and lookups cannot reinstate a cancelled order, and unresolved reads rotate in bounded batches', async () => {
  const poll = createOrderPoll();
  const earlier = poll.begin();
  poll.invalidate(); // cancellation arrived on the user stream
  assert.equal(await earlier([local], [remote], async () => remote), undefined);
  let resolve!: (row: OpenOrder) => void;
  const late = poll.begin()([local], [], () => new Promise(done => { resolve = done; }));
  poll.cancelled(local.id); // exact acknowledgement before the lookup completed
  resolve(remote);
  const result = await late;
  assert.equal(result, undefined);
  const delayedList = await poll.begin()([], [remote], async () => remote);
  assert.deepEqual(delayedList?.snapshot([]), []);
  poll.reset();
  const rows = Array.from({ length: 5 }, (_, i) => ({ ...local, id: 'id' + i }));
  const seen = new Set<string>();
  for (let i = 0; i < 5; i++) {
    let calls = 0;
    await poll.begin()(rows, [], async id => { calls++; seen.add(id); throw Error('not indexed'); });
    assert(calls > 0 && calls <= 3);
  }
  assert.equal(seen.size, rows.length);
});

test('mounted ticket keeps price and cap drafts independent, shows UTC expiry and never auto-submits', async t => {
  const f = navigationFixture();
  const { OrderComposerSheet } = f.load('components/OrderComposerSheet.tsx', {
    '../catalog/selectedDepth': depth, './OrderbookView': { ExecutionPreview: 'ExecutionPreview' },
    'react-native': { Modal: 'Modal', Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View',
      StyleSheet: { create: (s: unknown) => s } },
    '@/features/polymarket/components/orderComposerMath': math,
    '@/features/polymarket/minimumOrderSize': minimum,
    '@/features/polymarket/formatPolymarketMoney': { truncateUsd: String },
    '@/features/polymarket/usePolymarketQuickAmounts': { usePolymarketQuickAmounts: () => ({}) },
  }, { Date: class extends Date { static now() { return now; } } }) as typeof import('./components/OrderComposerSheet');
  let submitted = 0;
  function App() {
    const [draft, set] = React.useState({ amount: '2', limitInput: '28', mode: 'market' as 'market' | 'limit' });
    const edit = (patch: object) => set(old => ({ ...old, ...patch }));
    return React.createElement(OrderComposerSheet, { visible: true, side: 'no', pickLabel: 'Under 2.5', amount: draft.amount,
      selectedDepth: select({ tickSize: .0025 }), minimumOrderSize: 5, availableCash: 3, currentPrice: null, executableAvgPrice: null,
      buy: { ...context, fees: { ...fees, tickSize: .0025 } },
      access: { ...draft, limitPriceCents: Number(draft.limitInput), edit, label: 'Preview only', message: 'Review only' },
      onAmountChange: (amount: string) => edit({ amount }), onClose() {}, onConfirm() { submitted++; } });
  }
  let tree!: ReactTestRenderer;
  await act(() => { tree = create(React.createElement(App)); });
  t.after(async () => { await act(() => tree.unmount()); });
  const press = (accessibilityLabel: string) => act(() => tree.root.findByProps({ accessibilityLabel }).props.onPress());
  const text = () => JSON.stringify(tree.toJSON());
  const field = () => tree.root.findByType('AmountInput' as never).props;
  await press('Limit');
  assert.equal(field().unit, '¢');
  await act(() => field().onChangeText('28.20'));
  assert.match(text(), /steps of 0.25/);
  assert.doesNotMatch(text(), /Good till date/);
  await act(() => field().onChangeText('28.25'));
  await press('Edit spend cap');
  assert.equal(field().value, '2');
  await act(() => field().onChangeText('1.42'));
  await press('Market');
  assert.equal(field().value, '1.42');
  await press('Limit');
  assert.equal(field().value, '28.25');
  await press('Review updated quote');
  assert.match(text(), /Good till date/);
  assert.match(text(), /Matching ends.*UTC.*Stated expiry.*UTC/);
  assert.match(text(), /5.02/);
  await press('Preview only');
  assert.equal(submitted, 0);
});
