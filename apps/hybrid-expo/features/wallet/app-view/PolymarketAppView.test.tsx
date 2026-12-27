import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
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
