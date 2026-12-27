import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const owner = 'test-solana-owner';
const data = {
  account: { available_to_withdraw: '73.1284' },
  positions: [{ symbol: 'SOL', side: 'bid', amount: '9.312' }],
  orders: [{ symbol: 'ETH', side: 'ask', order_type: 'limit', order_id: 728411 }],
};
const sign = () => assert.fail('Unexpected financial action');
function compile(file: string) {
  return ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}
const appView = compile('./AppView.tsx');
const exit = compile('./PacificaExit.tsx');

function fixture(
  read: (name: keyof typeof data) => Promise<unknown> = async name => data[name],
  request: (kind: string) => Promise<unknown> = sign,
) {
  const reads: string[] = [];
  const bodies: string[] = [];
  const focus: unknown[] = [];
  const frames = new Set<() => void>();
  const body = (name: string) => function PrivateBody() {
    bodies.push(name);
    return React.createElement('Text', { accessibilityLabel: 'Sensitive private details' }, name);
  };
  const reader = (...addresses: (string | null)[]) => {
    if (addresses.some(Boolean)) reads.push('addressed');
    return { positions: null, summary: null, retry() {} };
  };
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': {
      Text: 'Text', View: 'View', ScrollView: 'ScrollView', Pressable: 'Pressable',
      StyleSheet: { create: (s: unknown) => s },
    },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    '@/features/swap/swap.theme': { swapTheme: {} },
    '@/features/perps/profile/launcher': { focusOrigin: (node: unknown) => focus.push(node) },
    '@/features/portfolio/VenuePortfolioScreen': { PortfolioTabBar: 'Bar', PortfolioTabBody: 'Body' },
    '@/features/wallet/useWalletSummary': { useWalletSummary: reader },
    '@/theme': { semantic: { text: {} }, tokens: { colors: {} } },
    '@/hooks/useWallet': { useWallet: () => ({ connected: true, address: owner, signMessage: sign }) },
    '@/features/perps/perps.signed-api': {
      cancelOrder: () => request('Cancel'), cancelStopOrder: sign, closePosition: () => request('Close'),
    },
    '@/features/perps/perps.public-api': {
      pacificGet: (path: string) => {
        const name = path.slice(1).split('?')[0] as keyof typeof data;
        reads.push(name);
        return read(name);
      },
    },
    './PacificaExit': {},
    './MeteoraAppTop': { MeteoraAppTop: body('meteora') },
    './MeteoraMark': { MeteoraMark: 'Mark' },
    './MeteoraPerformance': { RecentPositions: body('recent') },
    './MeteoraPositionsTab': { MeteoraPositionsTab: body('pools') },
    './PhoenixAppTop': { PhoenixAppTop: body('phoenix') },
    './PhoenixOrdersTab': { PhoenixOrdersTab: body('orders') },
    './PhoenixPositionsTab': { PhoenixPositionsTab: body('positions') },
    './PolymarketAppView': { PolymarketAppView: body('polymarket') },
    './SpotTokenList': { SpotTokenList: 'Spot' },
    './WalletPosition': { WalletPosition: 'Detail' },
    './usePhoenixCancel': { usePhoenixCancel: () => ({ cancel: sign }) },
    './usePhoenixOrders': { usePhoenixOrders: reader },
    './useMeteoraPositions': { useMeteoraPositions: reader },
    './usePerpPositions': { usePerpPositions: (_venue: string, address: string | null) => reader(address) },
  };
  const context = {
    React, require: (id: string) => id in mocks ? mocks[id] : require(id),
    requestAnimationFrame: (fn: () => void) => { frames.add(fn); return fn; },
    cancelAnimationFrame: (fn: () => void) => frames.delete(fn),
  };
  runInNewContext(exit, { ...context, exports: mocks['./PacificaExit'] });
  const exports = {} as { AppView: React.ComponentType<Record<string, unknown>> };
  runInNewContext(appView, { ...context, exports });
  let tree: ReactTestRenderer;
  const render = async (app: string, hidden: boolean, solana: string | null = owner) => {
    const node = React.createElement(exports.AppView, {
      app, solana, hidden, evm: 'test-deposit', onBack() {}, onSwapFromSpot() {},
      selectedSpotMint: 'mint', onOpenMove: sign, onShowBalances: () => render(app, false, solana),
    });
    await act(async () => {
      if (tree) tree.update(node);
      else tree = create(node, { createNodeMock: ({ props }) => (props as { accessibilityRole?: string }).accessibilityRole });
    });
    for (const fn of frames) fn();
    frames.clear();
  };
  const snapshot = () => JSON.stringify(tree.toJSON());
  const expectPrivate = () => {
    const text = snapshot();
    assert.doesNotMatch(text, /73\.1284|9\.312|728411|test-solana-owner|test-deposit|Sensitive|Confirm and sign|Loading…|Unavailable/);
    assert.match(text, /Balances hidden/);
    assert.deepEqual(tree.root.findAllByProps({ accessibilityRole: 'button' }).map(node => node.props.accessibilityLabel),
      ['Back to Portfolio', 'Show balances']);
    assert.equal(tree.root.findByProps({ accessibilityLabel: 'Show balances' }).props.accessibilityHint,
      'Also shows balances in Wallet and Phoenix Profile');
  };
  return {
    render, snapshot, expectPrivate, reads, bodies, focus,
    action: (prefix: string) => {
      const button = tree.root.findAllByProps({ accessibilityRole: 'button' })
        .find(node => node.children.some(child => typeof child !== 'string' && child.children.join('').startsWith(prefix)));
      assert.ok(button, prefix);
      return button.props;
    },
    spotMask: () => tree.root.findAll(node => ['Spot', 'Detail'].includes(String(node.type))).map(node => node.props.hidden),
    reveal: () => tree.root.findByProps({ accessibilityLabel: 'Show balances' }).props.onPress(),
    close: () => act(() => tree.unmount()),
  };
}

test('masked Pacifica exits make no reads and expose no owner, funds, actions or announcements', async () => {
  const l = fixture();
  await l.render('pacifica', true);
  l.expectPrivate();
  assert.match(l.snapshot(), /Pacifica/);
  assert.deepEqual(l.reads, []);
  await l.reveal();
  assert.deepEqual(l.focus, ['header']);
  for (const value of [owner, '73.1284', '9.312', '728411', 'Withdraw with Move', 'Exit only']) {
    assert.ok(l.snapshot().includes(value), value);
  }
  assert.equal(l.reads.filter(name => name === 'account').length, 1);
  await l.render('pacifica', true);
  l.expectPrivate();
  await l.render('pacifica', true, null);
  l.expectPrivate();
  await l.reveal();
  assert.match(l.snapshot(), /Connect your Solana wallet/);
  l.close();
});

test('a late Pacifica response cannot undo masking on success or failure', async () => {
  for (const fail of [false, true]) {
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    const l = fixture(async name => {
      await waiting;
      if (fail) throw Error('fixture offline');
      return data[name];
    });
    await l.render('pacifica', false);
    assert.match(l.snapshot(), /Loading…/);
    await l.render('pacifica', true);
    l.expectPrivate();
    await act(async () => { finish(); });
    l.expectPrivate();
    await l.reveal();
    assert.match(l.snapshot(), fail ? /Unavailable/ : /73\.1284/);
    l.close();
  }
});

test('masked Pacifica exits keep pending close and cancel locked until settlement and request fresh reads', async () => {
  for (const kind of ['Cancel', 'Close']) {
    const calls: string[] = [];
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    const l = fixture(undefined, async action => {
      calls.push(action);
      await waiting;
      if (kind === 'Close') throw Error('offline');
    });
    await l.render('pacifica', false);
    act(l.action(kind).onPress);
    const confirm = l.action('Confirm and sign').onPress;
    act(() => { confirm(); confirm(); });
    assert.deepEqual(calls, [kind]);
    const before = l.reads.length;
    await l.render('pacifica', true);
    l.expectPrivate();
    assert.equal(l.reads.length, before);
    await l.reveal();
    for (const action of ['Close', 'Cancel', 'Withdraw', 'Refresh']) assert.equal(l.action(action).disabled, true, action);
    assert.match(l.snapshot(), /Checking request/);
    act(l.action(kind).onPress);
    assert.doesNotMatch(l.snapshot(), /Confirm and sign/);
    act(confirm);
    assert.deepEqual(calls, [kind]);
    if (kind === 'Close') await l.render('pacifica', true);
    const pendingReads = l.reads.length;
    await act(async () => { finish(); });
    if (kind === 'Close') {
      l.expectPrivate();
      assert.equal(l.reads.length, pendingReads);
      await l.reveal();
    }
    assert.ok(l.reads.length > pendingReads);
    assert.match(l.snapshot(), kind === 'Close' ? /Could not confirm/ : /Request submitted/);
    assert.equal(l.action(kind).disabled, false);
    act(confirm);
    assert.deepEqual(calls, [kind]);
    l.close();
  }
});

test('masking Pacifica retires unconfirmed reviews and their retained actions', async () => {
  const calls: string[] = [];
  const l = fixture(undefined, async kind => calls.push(kind));
  await l.render('pacifica', false);
  act(l.action('Cancel').onPress);
  const confirm = l.action('Confirm and sign').onPress;
  await l.render('pacifica', true);
  await act(async () => { confirm(); });
  l.expectPrivate();
  await l.reveal();
  assert.doesNotMatch(l.snapshot(), /Confirm and sign/);
  await act(async () => { confirm(); });
  act(l.action('Close').onPress);
  const cancelled = l.action('Confirm and sign').onPress;
  await act(async () => { l.action('Go back').onPress(); cancelled(); });
  assert.deepEqual(calls, []);
  l.close();
});

test('private venue bodies stay unmounted and Spot keeps its own masking', async () => {
  for (const venue of ['phoenix', 'meteora', 'polymarket']) {
    const l = fixture();
    await l.render(venue, true);
    await l.render(venue, true);
    l.expectPrivate();
    assert.equal(l.bodies.length, 0);
    assert.deepEqual(l.reads, []);
    await l.reveal();
    assert.ok(l.bodies.includes(venue));
    assert.deepEqual(l.focus, ['header']);
    const before = l.reads.length;
    await l.render(venue, true);
    l.expectPrivate();
    assert.equal(l.reads.length, before);
    l.close();
  }
  const spot = fixture();
  await spot.render('spot', true);
  assert.deepEqual(spot.spotMask(), [true, true]);
  assert.doesNotMatch(spot.snapshot(), /Balances hidden/);
  spot.close();
});
