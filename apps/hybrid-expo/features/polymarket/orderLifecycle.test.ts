import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { SecureClient } from '@polymarket/client';
import { projectAccountOverview, sharesAvailable } from './accountOverview';
import { navigationFixture } from './navigationSession.fixture';
import * as guard from './operationGuard';
import * as recovery from './operationRecovery';
import * as life from './orderLifecycle';
import * as navigation from './polymarket.navigation';
import * as receipt from './orderReceipt';
import { mergeOpenOrders, prunePendingOpenOrders } from './pendingOpenOrders';
import { applyPolymarketUserEvent } from './usePolymarketUserStream';
import type { OpenOrder, PortfolioData } from './polymarket.api';
import { buildPolymarketOrdersTab } from '../portfolio/polymarket/PolymarketOrdersTab';

const owner = { signer: '0xa1', wallet: '0xb1' };
const target = { rootEventId: '42', eventId: '42', marketId: '11', conditionId: '0x' + 'f'.repeat(64),
  assetId: '11', side: 'yes' as const, version: 'v2' as const };
const buy: OpenOrder = {
  id: 'buy', side: 'BUY', status: 'LIVE', market: target.conditionId, asset_id: target.assetId,
  outcome: 'Under', price: '0.32', original_size: '10', size_matched: '3', created_at: 1777458201000, order_type: 'GTC',
};
const sell: OpenOrder = { ...buy, id: 'sell', side: 'SELL', size_matched: '2' };
const never = async (): Promise<OpenOrder> => { throw Error('No venue proof'); };
const funded = (rows: OpenOrder[]) => projectAccountOverview({
  openOrders: rows, cashBalance: 40, fresh: true, wallet: owner.wallet,
  portfolio: { address: owner.wallet, summary: { openValue: 10 }, closedPositions: [] } as unknown as PortfolioData,
});
const storage = () => {
  const disk = new Map<string, string>();
  return {
    getItem: async (key: string) => disk.get(key) ?? null,
    setItem: async (key: string, value: string) => { disk.set(key, value); },
  };
};
const enabled = () => true;

test('identical terms, pre-existing holdings and the opposite side never consume a pending order', async () => {
  const twin = { ...buy, id: 'other' };
  const pending = { ...buy, status: 'local-pending' };
  const held = [{ asset: buy.asset_id }] as PortfolioData['positions'];
  assert.deepEqual(prunePendingOpenOrders([pending], [twin, sell], held), [pending]);
  assert.deepEqual(mergeOpenOrders([pending], [buy, twin, buy, sell]).map(o => o.id), ['buy', 'other', 'sell']);
  const rows = await life.reconcileOrders([buy], [twin, sell, buy, buy, sell], [], never);
  assert.equal(rows.length, 3);
  assert.equal(funded(rows).reservedCash, 4.48);
  assert.deepEqual(sharesAvailable(buy.asset_id, '14', rows), { locked: 8, free: 6 });
  const event = { type: 'trade', payload: { id: 'f1', status: 'CONFIRMED', size: '3', takerOrderId: buy.id,
    makerOrders: [{ orderId: sell.id, matchedAmount: '2' }] } };
  const merged = applyPolymarketUserEvent(applyPolymarketUserEvent(rows, event), event);
  assert.equal(funded(merged).reservedCash, 4.48);
  assert.equal(sharesAvailable(buy.asset_id, '14', merged)?.locked, 8);
  assert.equal(life.remaining({ ...buy, original_size: '0.3', size_matched: '0.1' }), 0.2);
});

test('a placement before ACK is unresolved until its own ID is indexed. Missing rows retain reservations', async () => {
  const placement: guard.OperationAttempt = { ...guard.orderIntent(owner, 'buy', target), state: 'pending',
    id: 'new', createdAt: 1, orderType: 'GTD' };
  const dated = { ...buy, order_type: 'GTD', expiration: 2200000000 };
  const pending = await life.reconcileOrders([], [], [placement], never);
  assert.equal(pending.incomplete, true);
  const first = await life.reconcileOrders([], [], [{ ...placement, orderId: buy.id }], async () => dated);
  assert.equal(first.length, 1);
  const missing = await life.reconcileOrders(first, [], [], never);
  assert.equal(missing.incomplete, true);
  assert.equal(funded(missing).reservedCash, 2.24);
  const old = await life.reconcileOrders(first, [], [], async () => ({ ...dated, asset_id: 'wrong' }));
  assert.equal(old.incomplete, true);
  const expired = await life.reconcileOrders(first, [], [], async () => ({ ...dated, status: 'EXPIRED' }));
  assert.equal(expired.length, 0);
  assert.equal(life.disposition(expired.closedOrders![0]), 'Expired');
  const stale = await life.reconcileOrders(expired.closedOrders!, [dated], [], never);
  assert.equal(stale.length, 0);
});

test('a GTD clock or an incomplete MATCHED never unlocks. A reconnect requires an exact terminal read', async () => {
  const order = { ...sell, order_type: 'GTD', expiration: 1600000000 };
  const late = await life.reconcileOrders([], [order], [], async () => ({ ...order, status: 'MATCHED' }));
  assert.equal(late.incomplete, true);
  assert.equal(life.executable(late[0]), false);
  assert.equal(funded(late).lockedShares.get(sell.asset_id), 8);
  assert.equal(sharesAvailable(sell.asset_id, '12', late), null);
  const client = {} as SecureClient;
  life.noteOrderChange(client, { type: 'order', payload: { id: sell.id, orderEventType: 'CANCELLATION', sizeMatched: '5' } });
  const stale = await life.reconcileOrders([sell], [sell], [], async () => sell, life.orderSignals(client));
  assert.equal(stale.incomplete, true);
  const ended = await life.reconcileOrders(stale, [], [], async () =>
    ({ ...sell, status: 'CANCELED', size_matched: '5' }), life.orderSignals(client));
  assert.equal(ended.length, 0);
  assert.equal(ended.closedOrders![0].size_matched, '5');
  assert.equal(funded(ended).reservedCash, 0);
});

test('late fill can shrink a cancellation, fully matched order never sends and a lost ACK never resends', async () => {
  const service = guard.createOperationGuard(storage(), enabled);
  const intent = life.cancelIntent(owner, sell.id);
  const sent: string[] = [];
  let fresh = { ...sell, status: 'MATCHED', size_matched: '10' };
  const context = {
    reviewed: sell, current: enabled, exact: async () => fresh,
    cancel: async (id: string) => { sent.push(id); throw Error('lost ACK'); },
  };
  const dispatch = (a: guard.DispatchContext) => life.dispatchCancel(a, context);
  const done = await service.start(intent, null, enabled, dispatch);
  assert.equal(done?.state, 'failed');
  assert.equal(sent.length, 0);
  fresh = { ...sell, size_matched: '6' };
  const lost = await service.start(intent, done!.id, enabled, dispatch);
  assert.equal(lost?.state, 'pending');
  await assert.rejects(service.start(intent, lost!.id, enabled, dispatch));
  const check = () => service.check(intent, lost!.id, enabled, row => life.checkCancel(row, context));
  assert.equal((await check())?.state, 'pending');
  fresh = { ...sell, status: 'MATCHED', size_matched: '10' };
  assert.equal((await check())?.state, 'completed');
  assert.deepEqual(sent, ['sell']);
});

test('only a definite refusal of an open order permits another hold. Accepted cancellation alone stays pending', async () => {
  const service = guard.createOperationGuard(storage(), enabled);
  const intent = life.cancelIntent(owner, buy.id);
  let calls = 0;
  const dispatch = (a: guard.DispatchContext) => life.dispatchCancel(a, {
    reviewed: buy, current: enabled, exact: async () => buy,
    cancel: async () => { calls++; return { ok: calls > 1, rejected: calls === 1 }; },
  });
  const first = await service.start(intent, null, enabled, dispatch);
  assert.equal(first?.state, 'failed');
  await assert.rejects(service.start(intent, null, enabled, dispatch));
  assert.equal((await service.start(intent, first!.id, enabled, dispatch))?.state, 'pending');
  assert.equal(calls, 2);
});

function harness() {
  const f = navigationFixture();
  const disk = storage();
  const native = {
    Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { create: (s: unknown) => s },
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  };
  const environment = { process: { env: { EXPO_PUBLIC_POLYMARKET_OPERATIONS: '1', EXPO_PUBLIC_POLYMARKET_PREVIEW: '1' } } };
  const confirm = f.load('OperationConfirm.tsx', {
    'react-native': native, './navigationSession': { isPolymarketPreviewEnabled: enabled }, './operationGuard': guard,
    '@react-native-async-storage/async-storage': disk, '@/components/ui/HoldToConfirm': 'Hold',
  }, environment);
  const source = f.load('orderSource.ts', {
    '@react-native-async-storage/async-storage': disk, './OperationConfirm': confirm, './orderLifecycle': life,
    './operationGuard': guard, './operationRecovery': recovery,
  });
  const api = f.load('polymarket.api.ts', {
    './orderSource': source, '@polymarket/client': {}, '@polymarket/client/actions': {}, '@/lib/api': {},
    './polymarket.errors': { normalizePolymarketError: () => ({ message: 'Unknown' }) }, './polymarket.signing': {},
    './datedOrder': {}, './withdraw-impact': {}, '@myboon/shared/wallet-summary': {}, './catalog/crypto': {},
    './catalog/feed': {}, './catalog/search': {}, './catalog/reads': {},
  }, environment);
  const state = {
    order: { ...buy }, truncated: false, missing: false, owner: owner.wallet, sends: 0, unreadable: false,
    refresh: () => {}, event: () => {}, exact: [] as string[],
  };
  const remote = () => ({
    id: state.order.id, assetId: state.order.asset_id, conditionId: state.order.market, side: state.order.side,
    makerAddress: state.owner, status: state.order.status, orderType: state.order.order_type,
    sizeMatched: state.order.size_matched, originalSize: state.order.original_size, outcome: state.order.outcome,
    price: state.order.price, createdAt: new Date(state.order.created_at).toISOString(),
  });
  const client = {
    account: { ...owner },
    async *listOpenOrders() {
      yield { items: [], hasMore: true };
      yield { items: state.missing ? [] : [remote()], hasMore: false, limitReached: state.truncated };
    },
    async fetchOrder({ orderId }: { orderId: string }) {
      state.exact.push(orderId);
      if (state.unreadable) throw Error('Missing');
      return remote();
    },
    async cancelOrder({ orderId }: { orderId: string }) {
      state.sends++;
      state.missing = true;
      state.order = { ...state.order, status: 'CANCELED', size_matched: '6' };
      return { canceled: [orderId], notCanceled: {} };
    },
  };
  const components = f.load('OrderManager.tsx', {
    'react-native': native, '@/components/ui/ActionTray': { ActionTray: 'Tray' }, '@/hooks/usePolymarketWallet': {},
    './catalog/personalActivity': { readActivityEvents: async () => ({}), personalRows: () => ({ rows: [] }) },
    './operationGuard': guard, './OperationConfirm': confirm, './orderLifecycle': life, './operationRecovery': recovery,
    './polymarket.api': api, './orderReceipt': receipt, './polymarket.navigation': navigation,
    './usePolymarketUserStream': {
      usePolymarketUserStream: (_client: unknown, event: () => void, resync: () => void) => {
        state.event = event;
        state.refresh = resync;
      },
    },
  });
  return { api, client, state, components, environment, operations: confirm.operations as ReturnType<typeof guard.createOperationGuard> };
}

test('SDK page truncation and foreign orders fail closed, missing rows survive a replacement session', async () => {
  const { api, client, state } = harness();
  assert.equal((await api.fetchOpenOrders(client)).length, 1);
  state.truncated = true;
  await assert.rejects(api.fetchOpenOrders(client));
  state.truncated = false;
  state.owner = 'foreign';
  await assert.rejects(api.fetchOpenOrders(client));
  await assert.rejects(api.fetchOpenOrder(client, buy.id));
  state.owner = owner.wallet;
  state.missing = state.unreadable = true;
  await assert.rejects(api.fetchOpenOrders(client));
  const stale = await api.fetchOpenOrders({ ...client }, true);
  assert.equal(stale[0].unverified, true);
  assert.equal(stale.incomplete, true);
  assert.equal((await api.cancelOrder(client, buy.id)).ok, false);
  assert.equal(state.sends, 0);
});

test('wallet snapshots retire older reads only for material order or coverage changes across clients', async () => {
  const { api, state, client } = harness();
  state.missing = true;
  const empty = await api.fetchOpenOrders(client);
  assert.equal(sharesAvailable(sell.asset_id, '10', empty)?.free, 10);
  state.missing = false;
  state.order = { ...sell, size_matched: '0' };
  const locked = await api.fetchOpenOrders({ ...client });
  assert.equal(empty.current(), false);
  assert.equal(sharesAvailable(sell.asset_id, '10', empty), null);
  assert.equal(sharesAvailable(sell.asset_id, '10', locked)?.free, 0);
  state.order.size_matched = '0.000';
  const equal = await api.fetchOpenOrders(client);
  assert.equal(locked.current(), true, 'equivalent refresh must not invalidate an order');
  state.order.size_matched = '2';
  const partial = await api.fetchOpenOrders({ ...client });
  assert.equal(locked.current(), false);
  assert.equal(equal.current(), false);
  assert.equal(sharesAvailable(sell.asset_id, '10', partial)?.free, 2);
  state.missing = state.unreadable = true;
  const missing = await api.fetchOpenOrders(client, true);
  assert.equal(missing.incomplete, true);
  assert.equal(partial.current(), false);
  state.unreadable = false;
  const recovered = await api.fetchOpenOrders(client);
  assert.equal(missing.current(), false);
  state.truncated = true;
  await assert.rejects(api.fetchOpenOrders(client));
  assert.equal(recovered.current(), false);
});

test('INVALID and REJECTED retire a live row until the exact order and matched size agree', async () => {
  for (const status of ['INVALID', 'REJECTED']) {
    const session = {} as SecureClient;
    const original = { ...sell, size_matched: '0' };
    life.noteOrderChange(session, { type: 'order', payload: { id: sell.id, orderEventType: 'UPDATE',
      status, orderType: 'GTC', sizeMatched: '0' } });
    let exact = 0;
    const hints = life.orderSignals(session)!;
    const stale = await life.reconcileOrders([original], [original], [], async () => { exact++; return original; }, hints);
    assert.equal(exact, 1);
    assert.equal(stale.incomplete, true);
    assert.equal(life.executable(stale[0]), false);
    assert.equal(hints.has(sell.id), true);
    const conflict = await life.reconcileOrders(stale, [], [], async () => ({ ...sell, status }), hints);
    assert.equal(conflict.incomplete, true);
    assert.equal(conflict.closedOrders?.length, 0);
    assert.equal(hints.has(sell.id), true);
    const rejected = await life.reconcileOrders(stale, [], [], async () => ({ ...original, status }), hints);
    assert.equal(rejected.incomplete, false);
    assert.equal(life.disposition(rejected.closedOrders![0]), 'Rejected');
    assert.equal(hints.has(sell.id), false);
  }
});

test('confirmed own maker allocations survive late cancellation, duplicate delivery and replacement SDK sessions', async () => {
  const { api, state, client } = harness();
  state.order = { ...sell, size_matched: '0' };
  await api.fetchOpenOrders(client);
  const signal = (id: string, size: string) => life.noteOrderChange(client as unknown as SecureClient, {
    type: 'trade', payload: { id, traderSide: 'MAKER', status: 'TRADE_STATUS_CONFIRMED',
      takerOrderId: 'another-account', makerOrders: [
        { makerAddress: owner.wallet, side: 'SELL', assetId: sell.asset_id, orderId: sell.id, matchedAmount: size },
        { makerAddress: 'foreign', orderId: 'foreign', matchedAmount: '7' },
      ] },
  });
  signal('fill', '4');
  signal('fill', '4');
  assert.deepEqual([...life.orderSignals(client as unknown as SecureClient)!.keys()], ['sell']);
  state.missing = true;
  state.order.status = 'CANCELED';
  const stale = await api.fetchOpenOrders(client, true);
  assert.equal(stale.incomplete, true);
  assert.equal(stale.closedOrders.length, 0);
  assert.equal(sharesAvailable(sell.asset_id, '10', stale), null);
  assert.equal((await api.fetchOpenOrders({ ...client }, true)).incomplete, true);
  signal('fill-two', '1');
  state.order.size_matched = '4';
  await assert.rejects(api.fetchOpenOrders(client));
  state.order.size_matched = '5';
  const confirmed = await api.fetchOpenOrders({ ...client });
  assert.equal(confirmed.closedOrders[0].size_matched, '5');
  assert.equal(confirmed.closedOrders[0].status, 'CANCELED');
  assert.equal(confirmed.length, 0);
  const taker = { account: { ...owner } } as unknown as SecureClient;
  life.noteOrderChange(taker, { type: 'trade', payload: { id: 't', traderSide: 'TAKER', size: '5',
    takerOrderId: 'ours', makerAddress: owner.wallet, status: 'CONFIRMED',
    makerOrders: [{ makerAddress: 'foreign', orderId: 'theirs', matchedAmount: '5' }] } });
  assert.deepEqual([...life.orderSignals(taker)!.keys()], ['ours']);
});

// Parse the wire format through the exact bindings used by the installed
// SDK. The venue can independently omit either the role or the address.
const sdk = createRequire(createRequire(import.meta.url).resolve('@polymarket/client'));
const { UserTradeEventSchema } = sdk('@polymarket/bindings/subscriptions');

for (const role of ['MAKER', 'TAKER']) {
  test(role + ' confirmed fill with nullable role or address cannot release a stale cancellation', async () => {
    for (const proof of ['address', 'role', 'neither']) {
      const { api, client, state } = harness();
      state.order = { ...sell, size_matched: '0' };
      await api.fetchOpenOrders(client);
      const maker = role === 'MAKER';
      const address = proof === 'address' ? owner.wallet : null;
      const trade = UserTradeEventSchema.parse({
        event_type: 'trade', type: 'TRADE', id: 'fill', trader_side: proof === 'role' ? role : null,
        taker_order_id: maker ? 'opposite' : sell.id, maker_address: maker ? null : address,
        market: sell.market, asset_id: sell.asset_id, side: maker ? 'BUY' : 'SELL',
        price: sell.price, size: '4', status: 'CONFIRMED', owner: 'key', timestamp: '1777458201000',
        maker_orders: [{ order_id: maker ? sell.id : 'opposite', maker_address: maker ? address : null,
          asset_id: sell.asset_id, side: maker ? 'SELL' : 'BUY', price: sell.price, matched_amount: '4', owner: 'key' }],
      });
      assert.equal(trade.payload.traderSide, proof === 'role' ? role : null);
      assert.equal(trade.payload.status, 'TRADE_STATUS_CONFIRMED');
      for (let i = 0; i < 2; i++) life.noteOrderChange(client as unknown as SecureClient, trade);
      state.missing = true;
      state.order.status = 'CANCELED';
      const lagging = await api.fetchOpenOrders(client, true);
      assert.equal(lagging.incomplete, true, proof);
      assert.equal(lagging.closedOrders.length, 0);
      assert.equal(sharesAvailable(sell.asset_id, '10', lagging), null);
      await assert.rejects(api.fetchOpenOrders({ ...client }), /pending verification/);
      state.order.size_matched = '4';
      const verified = await api.fetchOpenOrders({ ...client });
      assert.equal(verified.incomplete, false);
      assert.equal(verified.closedOrders[0].size_matched, '4', proof);
      assert.deepEqual(state.exact, [sell.id, sell.id, sell.id], 'never query the counterparty order');
    }
  });
}

test('unlisted stream placement survives repeat reads and a restarted session until the exact ID resolves', async () => {
  const { api, client, state } = harness();
  state.missing = state.unreadable = true;
  life.noteOrderChange(client as unknown as SecureClient, {
    type: 'order', payload: { id: buy.id, orderEventType: 'PLACEMENT', orderType: 'GTC', sizeMatched: '0' },
  });
  for (const session of [client, client, { ...client }]) {
    assert.equal((await api.fetchOpenOrders(session, true)).incomplete, true);
  }
  state.unreadable = false;
  assert.equal((await api.fetchOpenOrders({ ...client }))[0].id, buy.id);
});

test('unknown FOK debit or sale blocks sizing, prepared holds and resolved FOKs never reserve', async () => {
  for (const kind of ['buy', 'sell'] as const) {
    const ref: guard.OperationAttempt = { ...guard.orderIntent(owner, kind, target),
      state: 'pending', orderType: 'FOK', id: 'operation', createdAt: 1 };
    for (const state of ['prepared', 'pending', 'accepted', 'completed', 'failed'] as const) {
      const rows = await life.reconcileOrders([], [], [{ ...ref, state }], never);
      assert.equal(rows.incomplete, state === 'pending');
      assert.equal(funded(rows).reservedCash, 0);
      assert.equal(sharesAvailable(sell.asset_id, '12', rows)?.free, state === 'pending' ? undefined : 12);
    }
  }
});

test('a returned order snapshot is retired on send or stream event, never by preparing a hold', async () => {
  const { api, client, operations } = harness();
  const read = await api.fetchOpenOrders(client);
  await operations.start(guard.orderIntent(owner, 'buy', target), null, enabled, async attempt => {
    assert.equal(read.current(), true);
    await attempt.beforeDispatch({ orderType: 'GTC' });
    assert.equal(read.current(), false);
    return 'failed';
  });
  const newer = await api.fetchOpenOrders(client);
  assert.equal(newer.current(), true);
  life.noteOrderChange(client as unknown as SecureClient, { type: 'trade', payload: { id: 'fill' } });
  assert.equal(newer.current(), false);
});

test('a new operation invalidates an earlier page before the ticket can size against it', async () => {
  const { api, client, operations } = harness();
  let release!: () => void;
  let started!: () => void;
  const wait = new Promise<void>(done => { release = done; });
  const first = new Promise<void>(done => { started = done; });
  const prior = api.fetchOpenOrders({ ...client, async *listOpenOrders() {
    started();
    await wait;
    yield { items: [], hasMore: false };
  } });
  await first;
  await operations.start(guard.orderIntent(owner, 'buy', target), null, enabled, async dispatch => {
    await dispatch.beforeDispatch({ orderType: 'GTD' });
    return 'pending';
  });
  release();
  await assert.rejects(prior, /Orders changed/);
  await assert.rejects(api.fetchOpenOrders(client), /pending verification/);
});

test('unrelated pending FOK disables spending but an exact fresh resting order can still be canceled', async t => {
  const { operations, api, client, state, components } = harness();
  await operations.start(guard.orderIntent(owner, 'sell', target), null, enabled, async attempt => {
    await attempt.beforeDispatch({ orderType: 'FOK' });
    return 'pending';
  });
  await assert.rejects(api.fetchOpenOrders(client), /pending verification/);
  const live = await api.fetchOpenOrders(client, true);
  assert.equal(live.incomplete, true);
  assert.equal(life.executable(live[0]), true);
  assert.equal(sharesAvailable(sell.asset_id, '10', live), null);
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(components.OrderManager, {
    client, owner, orderId: buy.id, close: () => {},
  })); });
  t.after(() => act(() => tree.unmount()));
  const hold = () => tree.root.findByType('Hold' as never).props;
  assert.equal(hold().eligible, true);
  state.unreadable = true;
  await act(async () => hold().onConfirm());
  assert.equal(state.sends, 0, 'an exact SDK recheck is mandatory');
  state.unreadable = false;
  await act(async () => hold().onConfirm());
  assert.equal(state.sends, 1);
  await assert.rejects(api.fetchOpenOrders(client), /pending verification/);
  const blocked = await life.reconcileOrders([], [buy], [{ id: 'unresolved', createdAt: 1,
    kind: 'cancel', subject: buy.id, orderId: buy.id, state: 'pending' }], async () => buy);
  assert.equal(life.executable(blocked[0]), false, 'same order pending remains blocked');
});

test('Profile, selected detail, stale recovery, one hold and terminal history retain exact identity', async t => {
  const { client, state, components, environment } = harness();
  const selected: string[] = [];
  const { orderRows } = buildPolymarketOrdersTab({
    sortedOrders: [buy, sell], cancellingId: null, cancelError: null, actionsDisabled: false,
    reservedCash: 2.24, onCancel: async id => { selected.push(id); }, onReview: id => selected.push(id),
  });
  orderRows[1].onPress?.();
  orderRows[0].onActionPress?.();
  assert.deepEqual(selected, ['sell', 'buy']);
  let tree!: ReactTestRenderer;
  let closed = 0;
  const render = () => React.createElement(components.OrderManager, {
    client, owner, orderId: buy.id, close: () => { closed++; },
  });
  await act(async () => { tree = create(render()); });
  t.after(() => act(() => tree.unmount()));
  const text = () => tree.root.findAllByType('Text' as never).map(n => n.children.join('')).join('|');
  const hold = () => tree.root.findByType('Hold' as never).props;
  assert.match(text(), /7 shares remaining/);
  assert.equal(hold().eligible, true);
  state.truncated = true;
  await act(async () => state.event());
  assert.match(text(), /Previous amounts may be stale/);
  assert.equal(tree.root.findAllByType('Hold' as never).length, 0);
  state.truncated = false;
  await act(async () => state.refresh());
  assert.equal(hold().eligible, true);
  environment.process.env.EXPO_PUBLIC_POLYMARKET_OPERATIONS = '0';
  await act(async () => hold().onConfirm());
  assert.equal(state.sends, 0);
  environment.process.env.EXPO_PUBLIC_POLYMARKET_OPERATIONS = '1';
  await act(async () => state.refresh());
  await act(async () => { const press = hold().onConfirm; press(); press(); });
  assert.equal(state.sends, 1);
  assert.match(text(), /6 of 10 shares matched/);
  assert.match(text(), /Canceled/);
  assert.equal(tree.root.findAllByType('Hold' as never).length, 0);
  await act(async () => tree.root.findByType('Tray' as never).props.onDismiss());
  assert.equal(closed, 1);
  client.account.wallet = 'another';
  await act(async () => tree.update(render()));
  assert.equal(tree.root.findAllByType('Tray' as never).length, 0);
});
