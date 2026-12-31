import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { projectAccountOverview } from './accountOverview';
import type { OpenOrder, PortfolioData, PortfolioPosition } from './polymarket.api';
import { polymarketView } from '../wallet/app-view/polymarket-view.fixture';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const live: PortfolioPosition = {
  asset: 'yes', conditionId: 'match', proxyWallet: 'deposit', title: 'Liverpool', outcome: 'Yes',
  outcomeIndex: 0, negativeRisk: false, avgPrice: 0.4, currentValue: 5, size: 10, curPrice: 0.5,
  cashPnl: 1, percentPnl: 25, icon: null, slug: 'live', eventSlug: '', endDate: null,
};
const winner = { ...live, asset: 'won', conditionId: 'another', title: 'Settled', currentValue: 10, curPrice: 1 };
const buy: OpenOrder = {
  id: 'buy', side: 'BUY', status: 'live', asset_id: 'yes', market: 'Liverpool', outcome: 'Yes',
  original_size: '9.2', size_matched: '4.2', price: '0.4', created_at: 1700000000, order_type: 'GTC',
};
const sell = { ...buy, id: 'sell', side: 'sell', original_size: '6', size_matched: '3' };
const portfolio: PortfolioData = {
  address: 'deposit', positions: [live, winner], openOutcomes: [live], redeemablePositions: [winner],
  activity: [], closedPositions: [], recentTrades: [], profile: null, portfolioValue: null,
  // The summary includes another $8 of open positions outside the visible page.
  summary: {
    openPositions: 2, openValue: 13, totalPnl: -1.3, cashOutNow: 23, readyToCollect: 10,
    totalPositionCount: 3, collectibleCount: 1, totalsPartial: false,
  },
};
const input = { portfolio, wallet: 'DEPOSIT', openOrders: [buy, sell], cashBalance: 3, fresh: true };

test('current SDK cash includes remaining buys, held includes sell locks and every winner just once', () => {
  const account = projectAccountOverview(input);
  assert.equal(account.grossCash, 3);
  assert.equal(account.reservedCash, 2);
  assert.equal(account.availableCash, 1);
  assert.equal(account.spendableCash, 1);
  assert.equal(account.lockedShares.get('yes'), 3);
  assert.equal(account.freeShares.get('yes'), 7);
  assert.equal(account.freeShares.has('won'), false);
  assert.equal(account.readyToCollect, 10);
  assert.equal(account.heldValue, 23);
  assert.equal(account.total, 26);
  assert.equal(account.heldPnl, -1.3);
  assert.equal(account.realizedPnl, null);
});

test('legacy caches report free cash, positions and winnings separately', () => {
  const legacy = { ...portfolio, summary: { ...portfolio.summary, openValue: undefined, cashOutNow: 13 } };
  const account = projectAccountOverview({ ...input, portfolio: legacy, cashBalance: 1 });
  assert.equal(account.grossCash, 3);
  assert.equal(account.availableCash, 1);
  assert.equal(account.heldValue, 23);
  assert.equal(account.total, 26);
});

test('unknown commitments, stale reads, partial pages and mismatched identities cannot size trades', () => {
  for (const changed of [
    { openOrders: [buy, buy] }, { openOrders: [ { ...buy, size_matched: '4oops' } ] },
    { openOrders: null }, { portfolio: null }, { cashBalance: null }, { fresh: false },
    { wallet: 'other' }, { wallet: null },
    { portfolio: { ...portfolio, summary: { ...portfolio.summary, totalsPartial: true } } },
    { portfolio: { ...portfolio, summary: { ...portfolio.summary, cashOutNow: undefined } } },
  ]) {
    const account = projectAccountOverview({ ...input, ...changed });
    assert.equal(account.spendableCash, null);
    assert.equal(account.freeShares.size, 0);
  }
  const changed = projectAccountOverview({ ...input, wallet: 'other' });
  assert.equal(changed.total, null);
  assert.equal(changed.reservedCash, null);
  assert.equal(changed.heldPnl, null);
  assert.equal(changed.lockedShares.size, 0);
});

test('confirmed zero is distinct from unverified cash and no positions is a valid portfolio', () => {
  const empty = { ...portfolio, positions: [], openOutcomes: [], redeemablePositions: [],
    summary: { openPositions: 0, totalPnl: 0, openValue: 0, cashOutNow: 0, readyToCollect: 0,
      totalPositionCount: 0, collectibleCount: 0, totalsPartial: false } };
  const account = projectAccountOverview({ ...input, openOrders: [], cashBalance: 0, portfolio: empty });
  assert.equal(account.spendableCash, 0);
  assert.equal(account.heldPnl, 0);
  assert.equal(account.total, 0);
  assert.equal(account.complete, true);
});

async function mount(orders = [buy, sell], evm: string | null = 'deposit',
  readPositions: () => Promise<PortfolioData> = async () => portfolio) {
  const h = polymarketView(true, false, true);
  h.data.orders = orders;
  h.data.readPositions = readPositions;
  const moves: unknown[] = [];
  let currentEvm = evm;
  let tree!: ReactTestRenderer;
  const render = async (suspended = false) => act(async () => {
    const node = React.createElement(h.PolymarketAppView, {
      evm: currentEvm, solana: 'solana', suspended,
      onOpenMove: (prefill: unknown) => moves.push(prefill),
    });
    if (tree) tree.update(node);
    else tree = create(node);
  });
  await render();
  const text = () => tree.root.findAllByType('Text' as never)
    .map(node => [node.props.children].flat().join('')).join('|');
  const button = (label: string) => tree.root.findByProps({ children: label }).parent!.props;
  const refresh = (ms = 15000) => act(async () => { h.intervals.get(ms)!(); });
  const tab = (key: string) => tree.root.findAllByProps({ tabKey: key })[0]?.props.tab ?? null;
  return {
    ...h, tree, text, button, render, moves, refresh, tab,
    setEvm: async (next: string | null) => { currentEvm = next; await render(); },
    close: () => act(() => tree.unmount()),
  };
}

test('Wallet exposes a native breakdown, labels P&L scope, preserves tabs and hands cash actions to Move', async () => {
  const h = await mount();
  assert.match(h.text(), /Held P&L/);
  assert.doesNotMatch(h.text(), /Total P&L|lifetime/i);
  assert.match(h.text(), /\$26\.00/);
  act(() => h.tree.root.findByProps({ accessibilityHint: 'Show account value breakdown' }).props.onPress());
  assert.match(h.text(), /Cash balance\|\$3\.00/);
  assert.match(h.text(), /Ready to collect\|\$10\.00/);
  act(() => h.tree.root.findByType('Tray' as never).props.onDismiss());
  act(() => h.tree.root.findAllByProps({ accessibilityRole: 'tab' })[1].props.onPress());
  assert.match(h.text(), /3 shares locked/);
  assert.match(h.text(), /Reserved for these orders: \$2\.00 pUSD/);
  act(() => { h.button('Deposit').onPress(); h.button('Withdraw').onPress(); });
  assert.equal(JSON.stringify(h.moves), '[{"to":"polymarket"},{"from":"polymarket"}]');
  assert.deepEqual(h.operations, []);
  h.close();
});

test('an identical quiet order poll recovers a retired snapshot with a new account read', async () => {
  let live = true;
  const h = await mount(Object.assign([buy], { current: () => live }));
  assert.equal(h.button('Withdraw').disabled, false);
  let reads = 0;
  h.data.readPositions = async () => { reads++; return portfolio; };
  live = false;
  h.data.orders = Object.assign([{ ...buy }], { current: () => true });
  await h.refresh(7000);
  assert.equal(reads, 1);
  assert.equal(h.button('Withdraw').disabled, false);
  h.close();
});

test('failed cash or order reads keep context, close old handlers and recover in place without replay', async () => {
  const h = await mount();
  const withdraw = h.button('Withdraw').onPress;
  h.data.readCash = async () => null;
  await h.refresh();
  assert.match(h.text(), /out of date/);
  assert.match(h.text(), /\$26\.00/);
  assert.equal(h.button('Withdraw').disabled, true);
  act(() => withdraw());
  assert.deepEqual(h.moves, []);
  h.data.readCash = async () => ({ balance: 4 });
  h.data.ordersFailed = true;
  await h.refresh(7000);
  await h.refresh();
  assert.equal(h.button('Withdraw').disabled, true, 'a cash refresh must not mask an orders failure');
  h.data.ordersFailed = false;
  await act(async () => h.button('Retry').onPress());
  assert.equal(h.button('Withdraw').disabled, false);
  assert.match(h.text(), /\$27\.00/);
  assert.deepEqual(h.operations, []);
  h.close();
});

test('late account reads across sign-out never republish previous balances, tabs or orders', async () => {
  const h = await mount();
  let finish!: (data: PortfolioData) => void;
  h.data.readPositions = () => new Promise(resolve => { finish = resolve; });
  await h.refresh();
  h.data.account = 'signed_out';
  await h.render();
  await act(async () => finish(portfolio));
  assert.doesNotMatch(h.text(), /Liverpool|Held P&L|Positions|Reserved|\$/);
  act(() => h.button('Connect wallet').onPress());
  assert.deepEqual(h.operations, ['connect']);
  h.data.account = 'wallet_setup';
  await h.render();
  assert.match(h.text(), /Set up wallet/);
  h.data.account = 'session_expired';
  await h.render();
  act(() => h.button('Reconnect').onPress());
  assert.deepEqual(h.operations, ['connect', 'reconnect']);
  await h.render(true);
  assert.match(h.text(), /Account paused/);
  h.close();
});

test('a partial or mismatched snapshot disables financial actions without inventing an empty state', async () => {
  const h = await mount();
  h.data.readPositions = async () => ({ ...portfolio, summary: { ...portfolio.summary, totalsPartial: true } });
  await h.refresh();
  assert.match(h.text(), /Partial totals/);
  assert.match(h.text(), /Liverpool/);
  assert.doesNotMatch(h.text(), /\$26\.00/);
  assert.equal(h.button('Deposit').disabled, true);
  assert.equal(h.button('Withdraw').disabled, true);
  h.data.readPositions = async () => ({ ...portfolio, address: 'another' });
  await h.refresh();
  assert.match(h.text(), /Account unavailable/);
  assert.doesNotMatch(h.text(), /Liverpool|No positions yet|\$/);
  assert.equal(h.button('Withdraw').disabled, true);
  assert.equal(h.tab('positions').status, 'failed');
  act(() => h.tree.root.findAllByProps({ accessibilityRole: 'tab' })[1].props.onPress());
  assert.equal(h.tab('orders').status, 'failed');
  assert.equal(h.tree.root.findAllByType('Spinner' as never).length, 0);
  h.close();
});

const fullyReserved = { ...buy, original_size: '6', size_matched: '0', price: '0.5' };
for (const source of ['order poll', 'MATCHED without a trade'] as const) {
  test(source + ' cannot release $3 against the pre-fill cash balance', async () => {
    const h = await mount([fullyReserved]);
    assert.equal(h.button('Withdraw').disabled, true);
    assert.match(h.text(), /Available\|\$0\.00/);
    let finish!: (value: null) => void;
    h.data.readCash = () => new Promise(resolve => { finish = resolve; });
    h.data.orders = [];
    if (source === 'order poll') await h.refresh(7000);
    else await act(async () => h.data.emit({ type: 'order', payload: { id: buy.id, status: 'MATCHED' } }));
    assert.match(h.text(), /Available\|\$0\.00/);
    assert.equal(h.button('Withdraw').disabled, true);
    assert.equal(h.button('Deposit').disabled, true);
    await act(async () => finish(null));
    assert.match(h.text(), /Available\|\$0\.00/);
    assert.match(h.text(), /out of date/);
    assert.equal(h.button('Withdraw').disabled, true);
    h.data.readCash = async () => ({ balance: 0 });
    await act(async () => h.button('Retry').onPress());
    assert.equal(h.button('Withdraw').disabled, true);
    assert.equal(h.button('Deposit').disabled, false);
    assert.match(h.text(), /Reserved\|\$0\.00/);
    assert.deepEqual(h.operations, []);
    h.close();
  });
}

test('a delayed order poll cannot overwrite a later stream placement', async () => {
  const h = await mount([]);
  assert.equal(h.button('Withdraw').disabled, false);
  let finish!: (rows: OpenOrder[]) => void;
  h.data.readOrders = () => new Promise(resolve => { finish = resolve; });
  await h.refresh(7000);
  h.data.readOrders = undefined;
  h.data.orders = [fullyReserved];
  await act(async () => h.data.emit({ type: 'order', payload: {
    id: buy.id, orderEventType: 'PLACEMENT', assetId: buy.asset_id, side: 'BUY', originalSize: '6', price: '0.5',
  } }));
  assert.equal(h.button('Withdraw').disabled, true);
  await act(async () => finish([]));
  assert.equal(h.button('Withdraw').disabled, true);
  assert.match(h.text(), /Reserved\|\$3\.00/);
  h.close();
});

test('a disappearing sell order does not free shares against stale holdings', async () => {
  const h = await mount([sell]);
  let finish!: (data: PortfolioData) => void;
  h.data.readPositions = () => new Promise(resolve => { finish = resolve; });
  h.data.orders = [];
  await h.refresh(7000);
  const actions = h.tree.root.findAllByType('Pressable' as never);
  assert.ok(!actions.some(node => /Cash out Liverpool/.test(node.props.accessibilityLabel)));
  assert.equal(actions.find(node => /Manage Liverpool/.test(node.props.accessibilityLabel))!.props.disabled, true);
  await act(async () => finish({ ...portfolio, positions: [winner], openOutcomes: [] }));
  assert.doesNotMatch(h.text(), /Liverpool/);
  assert.deepEqual(h.operations, []);
  h.close();
});

const emptyPortfolio: PortfolioData = {
  ...portfolio, positions: [], openOutcomes: [], redeemablePositions: [],
  summary: {
    openPositions: 0, openValue: 0, totalPnl: 0, cashOutNow: 0, readyToCollect: 0,
    totalPositionCount: 0, collectibleCount: 0, totalsPartial: false,
  },
};

test('delayed identity restoration keeps a successful read hidden until the deposit wallet arrives', async () => {
  const h = await mount([buy, sell], null);
  assert.match(h.text(), /Account unavailable/);
  assert.doesNotMatch(h.text(), /Liverpool|No positions yet|\$26/);
  assert.equal(h.tab('positions'), null);
  await h.setEvm('deposit');
  assert.match(h.text(), /Liverpool/);
  assert.match(h.text(), /\$26\.00/);
  assert.equal(h.button('Deposit').disabled, false);
  act(() => h.tree.root.findAllByProps({ accessibilityRole: 'tab' })[2].props.onPress());
  assert.equal(h.tree.root.findAllByType('HistoryFeed' as never).length, 1);
  assert.deepEqual(h.operations, []);
  h.close();
});

test('a verified empty wallet stays distinct from a failed positions read', async () => {
  const empty = await mount([]);
  empty.data.readCash = async () => ({ balance: 0 });
  empty.data.readPositions = async () => emptyPortfolio;
  await empty.refresh();
  assert.match(empty.text(), /No positions yet/);
  assert.doesNotMatch(empty.text(), /Account unavailable|Positions unavailable/);
  assert.equal(empty.tab('positions').status, 'ready');
  empty.close();

  const failed = await mount([], 'deposit', async () => { throw new Error('positions down'); });
  assert.match(failed.text(), /Account unavailable/);
  assert.doesNotMatch(failed.text(), /No positions yet|Liverpool/);
  assert.equal(failed.tab('positions').status, 'failed');
  act(() => failed.tree.root.findAllByProps({ accessibilityRole: 'tab' })[1].props.onPress());
  assert.equal(failed.tab('orders').status, 'failed');
  act(() => failed.tree.root.findAllByProps({ accessibilityRole: 'tab' })[0].props.onPress());
  assert.equal(failed.tree.root.findAllByType('Spinner' as never).length, 0);
  failed.data.readPositions = async () => portfolio;
  await act(async () => failed.tree.root.findByProps({ accessibilityLabel: 'Try again' }).props.onPress());
  assert.match(failed.text(), /Liverpool/);
  assert.equal(failed.tab('positions').status, 'ready');
  assert.deepEqual(failed.operations, []);
  failed.close();
});

test('switching the deposit wallet drops the previous snapshot and ignores its late read', async () => {
  const h = await mount();
  assert.match(h.text(), /Liverpool/);
  let finish!: (data: PortfolioData) => void;
  h.data.readPositions = () => new Promise(resolve => { finish = resolve; });
  await h.refresh();
  h.data.deposit = 'another';
  h.data.client = { account: { wallet: 'another' } };
  h.data.readPositions = async () => ({ ...emptyPortfolio, address: 'another' });
  h.data.readCash = async () => ({ balance: 0 });
  await h.setEvm('another');
  await act(async () => finish(portfolio));
  assert.doesNotMatch(h.text(), /Liverpool|\$26/);
  assert.match(h.text(), /No positions yet/);
  assert.deepEqual(h.operations, []);
  h.close();
});
