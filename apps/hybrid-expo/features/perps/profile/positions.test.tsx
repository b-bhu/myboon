import * as availability from '../../../lib/app-availability';
import { URL } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { phoenixWithdrawalMicros } from '@myboon/shared/wallet-summary';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { protectedFixture as fixture, fixture as accountFixture, precision } from './fixtures';
import { PublicKey } from '@solana/web3.js';
import { accountAction } from '../accountAction';
import * as model from './model';
import * as draft from '../trade/draft';
import { tokens } from '../../../theme/tokens';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
function load(file: string, mocks: Record<string, unknown>) {
  const exports: Record<string, React.ComponentType<Record<string, unknown>>> = {};
  const source = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;
  const native = {
    View: 'View',
    ScrollView: 'ScrollView',
    RefreshControl: 'RefreshControl',
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
    BackHandler: { addEventListener: () => ({ remove() {} }) },
    Text: 'Text',
    Pressable: 'Pressable',
    StyleSheet: { create: (x: unknown) => x },
    useWindowDimensions: () => ({ width: 320, fontScale: 1.5 }),
  };
  runInNewContext(source, {
    React,
    AbortController,
    exports,
    setInterval: () => 1,
    clearInterval: () => {},
    require: (id: string) => (id === 'react' ? React : id === 'react-native' ? native : mocks[id]),
  });
  return exports;
}

test('Wallet Profile route selects once, survives refresh and isolates late account results', async () => {
  const owner = '11111111111111111111111111111111';
  const other = 'So11111111111111111111111111111111111111112';
  const wallet = { address: owner, connected: true, sessionKey: 'A' };
  let params: { tab?: unknown } = {},
    hidden = false,
    focused = true;
  let read = async (key: string) => accountFixture(key);
  const back = test.mock.fn(),
    navigate = test.mock.fn();
  const router = {
    canGoBack: () => true,
    back,
    navigate,
    push: (route: { params: typeof params }) => {
      params = route.params;
    },
  };
  const routes = {
    'expo-router': { useLocalSearchParams: () => params, useRouter: () => router },
    '@react-navigation/native': { useIsFocused: () => focused, useNavigation: () => ({ isFocused: () => focused }) },
  };
  const launcher = load('launcher.ts', routes) as unknown as typeof import('./launcher');
  let launch!: (origin: 'orders' | 'positions' | 'asset') => void;
  function Wallet() {
    launch = launcher.useWalletProfileLauncher({
      active: true,
      selected: true,
      blocked: false,
      identity: wallet.address,
      hidden: false,
      offset: () => 10,
      scrollTo: () => {},
    }).open;
    return null;
  }
  const ui = load('ui.tsx', { '@/theme': { tokens } });
  const markets = new Map(['X', 'Y'].map((symbol) => [symbol, { precision, stats: Date.now(), mark: 100 }]));
  const activity = load('Activity.tsx', {
    './ui': ui,
    '@/components/TokenIcon': { TokenIcon: 'Token' },
    '../trade/draft': draft,
  });
  const { default: Screen } = load('Screen.tsx', {
    '@/lib/app-availability': availability,
    ...routes,
    './ui': ui,
    './model': model,
    './Activity': activity,
    './Positions': { PositionRow: 'PositionRow' },
    './useCancelLimit': { useCancelLimit: () => ({ available: true }) },
    './reads': {
      useRead: load('reads.ts', { './model': model }).useRead,
      account: (key: string) => read(key),
      useHistory: () => ({ rows: [] }),
      useMarkets: () => markets,
    },
    './Move': { useBusy: () => false },
    '../accountAction': { accountAction },
    '@solana/web3.js': { PublicKey },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    'react-native-svg': { SvgXml: 'Mark' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@/features/home/marketBrandAssets': {},
    '@/hooks/useWallet': { useWallet: () => wallet },
    '@/features/wallet/components/useConnectionSheet': { useConnectionSheet: () => ({}) },
    '@/features/wallet/wallet-visibility': { useBalancePrivacy: () => [hidden, () => {}] },
  });
  let tree!: ReactTestRenderer;
  const render = () => React.createElement(Screen);
  const update = () => act(async () => tree.update(render()));
  const tabs = () => tree.root.findAllByProps({ accessibilityRole: 'tab' });
  const chosen = () => tabs().findIndex((n) => n.props.accessibilityState.selected);
  const text = () =>
    tree.root
      .findAllByType('Text' as never)
      .map((t) => t.children.join(''))
      .join('|');
  const open = async (origin: Parameters<typeof launch>[0]) => {
    await act(async () => {
      tree = create(React.createElement(Wallet));
    });
    act(() => launch(origin));
    await act(async () => tree.update(render()));
  };
  await open('orders');
  assert.equal(chosen(), 1);
  assert.equal(tree.root.findByType(activity.Orders).props.orders.length, 5);
  assert.match(text(), /Cancel order/);
  act(() => tabs()[0].props.onPress());
  assert.equal(tree.root.findAllByType('PositionRow' as never).length, 2);
  hidden = true;
  focused = false;
  await update();
  focused = true;
  await update();
  assert.equal(chosen(), 0);
  assert.doesNotMatch(text(), /X-PERP|Cancel order/);
  hidden = false;
  await update();
  assert.equal(chosen(), 0);
  act(() => tree.root.findByProps({ accessibilityLabel: 'Back' }).props.onPress());
  assert.equal(back.mock.callCount(), 1);
  act(() => tree.unmount());

  for (const tab of ['Orders', ['orders'], 'history', undefined]) {
    params = { tab };
    await act(async () => {
      tree = create(render());
    });
    assert.equal(chosen(), 0);
    act(() => tree.unmount());
  }
  read = async (key) => {
    const invalid = accountFixture(key);
    invalid.accounts![0].positions[0].basePositionUnits = '2';
    return invalid;
  };
  await open('positions');
  assert.match(text(), /Could not check your account/);
  assert.doesNotMatch(text(), /No open positions/);
  read = async (key) => {
    const recovered = fixture(key);
    const [y, x] = recovered.accounts!;
    for (const group of [y.positions[0], y.triggers[0]]) {
      Object.assign(group.conditionalTakeProfitTriggers[0].trigger, {
        usePercent: false,
        fillableSizeLots: '-1',
      });
    }
    x.orders[0].orders[0].sizeRemainingLots = '0';
    return recovered;
  };
  markets.delete('X');
  await act(async () => tree.root.findByProps({ children: 'Retry account check' }).parent!.props.onPress());
  const short = tree.root.findAllByType('PositionRow' as never).find((node) => node.props.p.symbol === 'Y')!;
  assert.equal(short.props.p.left.ambiguous, true);
  assert.equal(short.props.p.left.price, null);
  assert.equal(short.props.p.long, false);
  act(() => tabs()[1].props.onPress());
  assert.equal(tree.root.findByType(activity.Orders).props.orders.length, 4);
  act(() => tree.unmount());
  read = async () => {
    throw Error('offline');
  };
  await open('orders');
  assert.match(text(), /Could not check your account/);
  assert.doesNotMatch(text(), /No open orders/);
  read = async (key) => {
    const account = accountFixture(key);
    for (const child of account.accounts!) {
      child.orders = [];
      child.triggers = [];
      for (const p of child.positions) {
        p.takeProfitTriggers = [];
        p.stopLossTriggers = [];
      }
    }
    return account;
  };
  await act(async () => tree.root.findByProps({ children: 'Retry account check' }).parent!.props.onPress());
  assert.equal(chosen(), 1);
  assert.match(text(), /No open orders/);
  act(() => tree.unmount());

  let settle!: (value: ReturnType<typeof accountFixture>) => void;
  read = (key) =>
    key === owner
      ? new Promise((resolve) => {
          settle = resolve;
        })
      : Promise.resolve({ ...accountFixture(key), status: 'restricted', equityUsd: 12 });
  await open('asset');
  assert.match(text(), /Checking account/);
  wallet.address = other;
  await update();
  await act(async () => settle(accountFixture(owner)));
  assert.equal(chosen(), 0);
  assert.match(text(), /read-only/);
  assert.match(text(), /\$12\.00/);
  act(() => tree.root.findByProps({ children: 'Open Phoenix in Wallet' }).parent!.props.onPress());
  assert.equal(navigate.mock.calls[0].arguments[0].params.openApp, 'phoenix');
  act(() => tabs()[1].props.onPress());
  assert.equal(tree.root.findByType(activity.Orders).props.blocked, true);
  wallet.sessionKey = 'B';
  await update();
  assert.equal(chosen(), 0);
  wallet.connected = false;
  await update();
  assert.match(text(), /Connect Solana wallet/);
  assert.equal(tabs().length, 0);
  act(() => tree.unmount());
});

test('position rows show live P&L, link the market and gate closing on fresh account data', () => {
  const ui = load('ui.tsx', { '@/theme': { tokens } });
  const { PositionRow } = load('Positions.tsx', {
    './ui': ui,
    './model': model,
    '../trade/draft': draft,
    './Activity': { Icon: 'Icon' },
    '@expo/vector-icons/MaterialIcons': { default: 'Glyph' },
  });
  const markets = new Map(
    ['X', 'Y'].map((name) => [name, { precision, mark: 100, stats: 1 } as model.Listing]),
  );
  for (const p of model.rows(fixture('A').accounts!, markets).positions) {
    let tree!: ReactTestRenderer;
    const listing = markets.get(p.symbol);
    const view = test.mock.fn();
    const close = test.mock.fn(),
      edit = test.mock.fn();
    const render = (now: number, stale = false) =>
      React.createElement(PositionRow, {
        p,
        markets,
        now,
        stale,
        expanded: true,
        view,
        close,
        edit,
        blocked: stale,
      });
    act(() => {
      tree = create(render(1));
    });
    const pnl = p.long ? '+$15.00' : '+$10.00';
    const editButton = () => tree.root.findByProps({ children: 'Edit TP/SL' }).parent!;
    assert.equal(editButton().props.disabled, false);
    editButton().props.onPress();
    assert.equal(edit.mock.callCount(), 1);
    const closeButton = () => tree.root.findByProps({ children: 'Close position' }).parent!;
    assert.equal(tree.root.findAllByProps({ children: pnl }).length, 1);
    assert.equal(tree.root.findAllByProps({ accessibilityRole: 'adjustable' }).length, 0);
    tree.root.findByProps({ accessibilityLabel: 'View ' + p.symbol + ' market' }).props.onPress();
    assert.equal(view.mock.calls[0].arguments[0], listing);
    assert.equal(closeButton().props.disabled, false);
    closeButton().props.onPress();
    assert.equal(close.mock.calls[0].arguments[0], listing);
    act(() => tree.update(render(30002)));
    assert.equal(tree.root.findAllByProps({ children: pnl }).length, 0);
    act(() => tree.update(render(1, true)));
    assert.equal(closeButton().props.disabled, true);
    assert.equal(editButton().props.disabled, true);
    assert.equal(tree.root.findAllByProps({ children: pnl }).length, 0);
    act(() => tree.unmount());
  }
});

test('profile applies the verified close before dismissal and ignores an older refresh', async () => {
  const { useRead } = load('reads.ts', {
    '@myboon/shared/wallet-summary': { phoenixWithdrawalMicros }, './model': model,
  }) as unknown as typeof import('./reads');
  const old = fixture('A');
  const closed = fixture('A');
  closed.slot = 110;
  closed.slotIndex = 5;
  const child = closed.accounts![0];
  child.positions = [];
  child.triggers = [];
  child.orders = [];
  const snapshot = { ...closed, confirmation: 'finalized' } as import('../trade/review').Snapshot;
  let next = old;
  const read = async () => next;
  let state!: ReturnType<typeof useRead>;
  function Probe({ enabled }: { enabled: boolean }) {
    state = useRead(enabled, 0, read);
    return null;
  }
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(<Probe enabled />);
  });
  act(() => root.update(<Probe enabled={false} />));
  act(() => state.applyClose('B', snapshot));
  assert.equal(state.value, old);
  const inconsistent = structuredClone(snapshot);
  Object.assign(inconsistent.accounts[1].positions[0], { basePositionUnits: '-3' });
  act(() => state.applyClose('A', inconsistent));
  assert.equal(state.value, old);
  act(() => state.applyClose('A', snapshot));
  assert.equal(state.value, snapshot);
  await act(async () => {
    root.update(<Probe enabled />);
  });
  assert.equal(state.value, snapshot);
  next = { ...old, slot: 110, slotIndex: 4 };
  await act(async () => state.renew());
  assert.equal(state.value, snapshot);
  next = { ...old, slot: 111 };
  await act(async () => state.renew());
  assert.equal(state.value, next);
  act(() => state.applyClose('A', snapshot));
  assert.equal(state.value, next);
  act(() => root.unmount());
});
