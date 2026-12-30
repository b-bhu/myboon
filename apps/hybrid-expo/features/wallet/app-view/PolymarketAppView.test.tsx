import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { PortfolioData, PortfolioPosition } from '@/features/polymarket/polymarket.api';
import { polymarketView } from './polymarket-view.fixture';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function mount(initial?: 'orders', hidden = false) {
  const l = polymarketView();
  const moves: string[] = [];
  let tree!: ReactTestRenderer;
  const render = () => act(() => {
    const node = React.createElement(l.AppView, {
      app: 'polymarket', solana: 'solana', evm: l.data.deposit, hidden, polymarketTab: initial,
      onShowBalances: () => { hidden = false; },
      onOpenMove: (move: { to: string }) => moves.push(move.to),
    });
    if (tree) tree.update(node);
    else tree = create(node);
  });
  render();
  return {
    ...l, moves, tree, render,
    selected: () => tree.root.findAllByProps({ accessibilityRole: 'tab' })
      .filter(node => node.props.accessibilityState.selected).map(node => node.findAllByType('Text' as never)[0].props.children),
    text: () => tree.root.findAllByType('Text' as never).map(node => [node.props.children].flat().join('')).join('|'),
    close: () => act(() => tree.unmount()),
  };
}

test('Polymarket Orders first paint matches its tab, waiting order and reserve', () => {
  const l = mount('orders');
  assert.deepEqual(l.bars, ['orders']);
  assert.deepEqual(l.bodies, ['orders']);
  assert.deepEqual(l.selected(), ['Orders']);
  assert.equal(l.tree.root.findByProps({ tabKey: 'orders' }).props.tab.sections[0].rows[0].key, 'order-1');
  assert.match(l.text(), /Reserved for these orders: \$15\.20 pUSD/);
  assert.doesNotMatch(l.text(), /No positions yet/);
  assert.equal(l.data.reads, 0);
  l.data.orders = [];
  l.render();
  assert.match(l.text(), /No open orders/);
  assert.deepEqual(l.selected(), ['Orders']);
  l.close();
});

test('Polymarket default entry remains Positions and masked entry mounts no private content', () => {
  const l = mount();
  assert.deepEqual(l.selected(), ['Positions']);
  assert.match(l.text(), /No positions yet/);
  l.close();
  const hidden = mount('orders', true);
  assert.deepEqual(hidden.bars, []);
  assert.match(hidden.text(), /Balances hidden/);
  assert.doesNotMatch(hidden.text(), /Orders|Fed cuts/);
  hidden.close();
});

test('Polymarket Orders handles setup, retry, settings and a later History choice without replaying entry', async () => {
  const l = mount('orders');
  const root = l.tree.root;
  l.data.account = 'preparing';
  l.data.loading = true;
  l.render();
  assert.equal(root.findAllByType('Spinner' as never).length, 1);
  assert.deepEqual(l.selected(), ['Orders']);
  l.data.loading = false;
  l.data.account = 'session_expired';
  l.data.error = 'Could not refresh';
  l.render();
  assert.match(l.text(), /Could not refresh/);
  const cancel = root.findByProps({ children: 'Cancel order' }).parent!;
  assert.ok(cancel.props.disabled);
  act(() => root.findAllByProps({ accessibilityRole: 'tab' })[2].props.onPress());
  l.data.account = 'ready';
  l.data.error = null;
  l.render();
  await act(async () => root.findByType('ScrollView' as never).props.refreshControl.props.onRefresh());
  assert.equal(l.data.reads, 1);
  act(() => root.findByType('Gear' as never).props.onPress());
  l.render();
  assert.equal(root.findByType('Settings' as never).props.visible, true);
  act(() => root.findByType('Settings' as never).props.closeSettings());
  l.render();
  assert.deepEqual(l.selected(), ['History']);
  assert.equal(l.bodies.at(-1), 'history');
  act(() => root.findByProps({ tabKey: 'history' }).props.tab.sections[0].rows[0].onPress());
  assert.deepEqual(l.markets, ['fed']);
  act(() => root.findByType('Top' as never).props.onDeposit());
  assert.deepEqual(l.moves, ['polymarket']);
  l.close();
});

const open: PortfolioPosition = {
  asset: '101', conditionId: 'one', proxyWallet: 'deposit', title: 'Live', outcome: 'Yes',
  outcomeIndex: 0, negativeRisk: false, avgPrice: 0.4, currentValue: 2, size: 4, curPrice: 0.5,
  cashPnl: 0.4, percentPnl: 25, icon: null, slug: 'live', eventSlug: '', endDate: null,
};
const winner = { ...open, asset: '102', conditionId: 'two', title: 'Won', currentValue: 4, curPrice: 1 };
function snapshot(live = [open], settled = [winner], partial = false): PortfolioData {
  return {
    address: 'deposit', portfolioValue: 6, positions: [...live, ...settled],
    openOutcomes: live, redeemablePositions: settled, activity: [], recentTrades: [], profile: null,
    closedPositions: [], summary: {
      openPositions: live.length, totalPnl: 0, totalsPartial: partial, totalPositionCount: live.length + settled.length,
      collectibleCount: settled.length, openValue: 2, readyToCollect: 4, cashOutNow: 6,
    },
  };
}

async function outcomes(compact: boolean, preview = false) {
  const h = polymarketView(true, false, preview);
  h.data.readPositions = async () => snapshot();
  let tree!: ReactTestRenderer;
  const render = async (suspended = false) => act(async () => {
    const node = React.createElement(h.PolymarketAppView, { compact, suspended, evm: 'deposit', solana: 'solana' });
    if (tree) tree.update(node);
    else tree = create(node);
  });
  await render();
  const button = (label: RegExp) => tree.root.findAllByType('Pressable' as never)
    .find(node => label.test(String(node.props.accessibilityLabel)))!.props;
  return {
    ...h, tree, render, button,
    review: () => tree.root.findByType(h.CashOutConfirmModal).props,
    text: () => tree.root.findAllByType('Text' as never).map(node => [node.props.children].flat().join('')).join('|'),
    refresh: async (ms = 15000) => act(async () => { h.intervals.get(ms)!(); }),
    close: () => act(() => tree.unmount()),
  };
}

for (const compact of [true, false]) {
  const name = compact ? 'compact' : 'full';
  test(name + ' preview keeps holdings visible without any legacy claim or cash-out capability', async () => {
    const h = await outcomes(compact, true);
    assert.match(h.text(), /Live/);
    assert.match(h.text(), /Won/);
    const collect = h.button(/(Collect|Redeem).*Won/);
    assert.equal(collect.disabled, true);
    await act(async () => { collect.onPress?.(); });
    assert.equal(h.tree.root.findAllByType(h.CashOutConfirmModal).length, 0);
    assert.deepEqual(h.operations, []);
    h.close();
  });

  test(name + ' uses only live quotes and rejects stale actions after settlement or a failed read', async () => {
    const h = await outcomes(compact);
    assert.deepEqual(h.data.quoted, ['101']);
    assert.match(h.text(), /Live/);
    assert.match(h.text(), /Won/);
    const collect = h.button(/(Collect|Redeem).*Won/).onPress;
    if (compact) {
      const card = h.tree.root.findAllByType('Pressable' as never).find(row =>
        row.findAllByType('Range' as never).length > 0)!;
      act(() => card.props.onPress());
    }
    const cashOut = h.button(/Cash out Live/).onPress;
    act(() => cashOut());
    assert.equal(h.review().visible, true);
    const confirm = h.review().onConfirm;
    h.data.readPositions = async () => snapshot([], [winner, { ...open, currentValue: 4 }]);
    await h.refresh();
    assert.equal(h.review().visible, false);
    assert.deepEqual(h.data.quoted, []);
    await act(async () => { cashOut(); collect(); await confirm(4, 0.4); });
    assert.deepEqual(h.operations, []);
    const retained = h.button(/(Collect|Redeem).*Won/).onPress;
    h.data.readPositions = async () => { throw new Error('Transient read failure'); };
    await h.refresh();
    await h.refresh(7000);
    assert.match(h.text(), /Could not refresh/);
    assert.equal(h.button(/(Collect|Redeem).*Won/).disabled, true);
    h.data.readPositions = async () => snapshot([open], [winner], true);
    await h.refresh();
    assert.match(h.text(), /Incomplete positions/);
    assert.equal(h.button(/(Collect|Redeem).*Won/).disabled, true);
    h.data.readPositions = async () => snapshot();
    await h.refresh();
    act(() => retained());
    assert.deepEqual(h.operations, []);
    const fresh = h.button(/(Collect|Redeem).*Won/).onPress;
    await act(async () => { fresh(); fresh(); });
    assert.deepEqual(h.operations, ['collect']);
    h.close();
  });
}

test('a delayed client cannot reinstate a winner after reconnect or overwrite the new empty state', async () => {
  const h = await outcomes(false);
  const oldCollect = h.button(/Redeem.*Won/).onPress;
  let finish!: (value: PortfolioData) => void;
  h.data.readPositions = () => new Promise(resolve => { finish = resolve; });
  await h.refresh();
  h.data.client = { account: { wallet: 'deposit' } };
  h.data.readPositions = async () => snapshot([], []);
  await h.render();
  await act(async () => { finish(snapshot()); oldCollect(); });
  assert.match(h.text(), /No positions yet/);
  assert.deepEqual(h.operations, []);
  h.data.client = { account: { wallet: 'another' } };
  await h.render();
  assert.match(h.text(), /Positions unavailable/);
  h.close();
});

test('covered compact callbacks stay retired and a reopened visit uses a fresh read', async () => {
  const h = await outcomes(true);
  const previous = h.button(/Collect.*Won/).onPress;
  await h.render(true);
  assert.equal(h.button(/Collect.*Won/).disabled, true);
  await h.render(false);
  await act(async () => { previous(); });
  assert.deepEqual(h.operations, []);
  assert.equal(h.button(/Collect.*Won/).disabled, false);
  h.close();
});

test('dismissing a review invalidates the old confirmation even on the same pair', async () => {
  const h = await outcomes(false);
  act(() => h.button(/Cash out Live/).onPress());
  const previous = h.review();
  act(() => previous.onClose());
  act(() => h.button(/Cash out Live/).onPress());
  await act(async () => { await previous.onConfirm(4, 0.4); });
  assert.deepEqual(h.operations, []);
  await act(async () => {
    const submit = h.review().onConfirm;
    await Promise.all([submit(4, 0.4), submit(4, 0.4)]);
  });
  assert.deepEqual(h.operations, ['sell']);
  h.close();
});

for (const kind of ['tap', 'activate']) {
  test('cash out rejects delayed ' + kind + ' when the reviewed bid changes', async () => {
    const h = await outcomes(false);
    act(() => h.button(/Cash out Live/).onPress());
    const capture = () => {
      const props = h.tree.root.find(node => !!node.props.onAccessibilityTap).props;
      props.onLayout({ nativeEvent: { layout: { width: 300 } } });
      return kind === 'tap' ? props.onAccessibilityTap
        : () => props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
    };
    const finish = async (action: () => void) => act(async () => {
      action();
      h.animations.splice(0).forEach(done => done());
    });
    const old = capture();
    assert.match(h.text(), /You receive\|.*\$1\.60/);
    h.data.loadingBid = true;
    await h.render();
    h.data.bids = [{ price: 0.2, size: 4 }];
    h.data.loadingBid = false;
    await h.render();
    assert.match(h.text(), /You receive\|.*\$0\.80/);
    await finish(old);
    assert.deepEqual(h.operations, []);

    // Same best bid and limit, but fewer shares available at the better price.
    h.data.bids = [{ price: 0.3, size: 2 }, { price: 0.2, size: 4 }];
    await h.render();
    const better = capture();
    h.data.bids[0].size = 1;
    await h.render();
    assert.match(h.text(), /You receive\|.*\$0\.90/);
    await finish(better);
    assert.deepEqual(h.operations, []);

    const beforeRefresh = capture();
    h.data.loadingBid = true;
    await h.render();
    h.data.loadingBid = false;
    await h.render();
    await finish(beforeRefresh);
    assert.deepEqual(h.operations, []);

    const current = capture();
    await h.render();
    await finish(current);
    assert.deepEqual(h.operations, ['sell']);
    h.close();
  });
}

test('compact collapse and reopen cannot duplicate a pending or successful Collect', async () => {
  const h = await outcomes(true);
  let done!: () => void;
  h.data.collect = () => new Promise(resolve => { done = () => resolve({ ok: true }); });
  const first = h.button(/Collect.*Won/).onPress;
  act(() => { first(); });
  assert.deepEqual(h.operations, ['collect']);
  act(() => h.tree.update(React.createElement('View')));
  await h.render();
  await act(async () => { first(); h.button(/Collect.*Won/).onPress(); });
  assert.deepEqual(h.operations, ['collect']);
  assert.match(h.text(), /Collection already submitted/);
  await act(async () => { done(); });
  await act(async () => { h.button(/Collect.*Won/).onPress(); });
  assert.deepEqual(h.operations, ['collect']);
  h.close();
});

test('an unsuccessful Collect still permits a retry', async () => {
  const h = await outcomes(true);
  h.data.collect = async () => ({ ok: false });
  await act(async () => { h.button(/Collect.*Won/).onPress(); });
  assert.match(h.text(), /Could not collect/);
  h.data.collect = async () => ({ ok: true });
  await act(async () => { h.button(/Collect.*Won/).onPress(); });
  assert.deepEqual(h.operations, ['collect', 'collect']);
  h.close();
});

test('preview holding detail opens without a claim or sale dispatch', async () => {
  const h = polymarketView(true, false, true);
  h.data.orders = [];
  h.data.readPositions = async () => snapshot();
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(React.createElement(h.PolymarketAppView, { evm: 'deposit', solana: 'solana' }));
  });
  const manage = tree.root.findAllByType('Pressable' as never)
    .find(node => /Manage Live/.test(String(node.props.accessibilityLabel)))!.props;
  assert.equal(manage.disabled, false);
  act(() => manage.onPress());
  assert.equal(h.markets.length, 1);
  assert.deepEqual(h.operations, []);
  act(() => tree.unmount());
});
