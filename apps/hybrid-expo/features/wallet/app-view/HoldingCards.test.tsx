import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = (name: string) => {
  const Host = (props: Record<string, unknown>) =>
    React.createElement(name, props, props.children as React.ReactNode);
  Host.displayName = `Stub${name}`;
  return Host;
};
const position = (address: string, extra: Partial<WalletMeteoraPosition> = {}): WalletMeteoraPosition => ({
  address,
  poolAddress: 'shared-pool',
  poolName: 'SOL / USDC',
  minPrice: 100,
  maxPrice: 120,
  lowerBinId: 1,
  upperBinId: 10,
  activePrice: 110,
  activeBinId: 5,
  outOfRange: false,
  pnlUsd: 1,
  pnlPct: 1,
  feeTvl24hPct: 0.5,
  poolUnclaimedFeesUsd: 99,
  balances: { x: { amount: '1', usd: 10 }, y: { amount: '2', usd: 20 }, totalUsd: 30 },
  unclaimedFees: { x: { amount: '0.01', usd: 0.1 }, y: { amount: '0.02', usd: 0.2 }, totalUsd: 0.3 },
  ...extra,
});
function loadCards() {
  const code = ts.transpileModule(readFileSync(new URL('./HoldingCards.tsx', import.meta.url), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: Record<string, unknown> = {};
  const pushes: unknown[] = [];
  const native = {
    Modal: host('Modal'),
    Pressable: host('Pressable'),
    View: host('View'),
    Text: host('Text'),
    ScrollView: host('ScrollView'),
    StyleSheet: { create: (value: unknown) => value },
    useWindowDimensions: () => ({ width: 390, fontScale: 1 }),
  };
  const theme = {
    swapTheme: {
      card: '#111',
      border: '#222',
      text: '#fff',
      dim: '#aaa',
      gold: '#ff0',
      navy: '#031F2C',
      error: '#f00',
      positive: '#0f0',
    },
  };
  const range = {
    __esModule: true,
    default: (props: Record<string, unknown>) => React.createElement('RangeIndicator', props),
  };
  const router = { push: (value: unknown) => pushes.push(value) };
  const view = {
    rangeLabel: () => '100–120',
    poolMetaLine: () => '0.04% · now 110',
    shortPosition: (address: string) => address,
    useMeteoraPositions: undefined,
  };
  const modules: Record<string, unknown> = {
    react: React,
    'react-native': native,
    'expo-router': { useRouter: () => router },
    '@/components/ui/RangeIndicator': range,
    '@/features/swap/swap.theme': theme,
    './meteora-positions-view': view,
  };
  runInNewContext(code, { exports, React, require: (name: string) => modules[name] ?? {} }, { filename: 'HoldingCards.fixture.js' });
  const Cards = exports.LiquidityCards as React.ComponentType<Record<string, unknown>>;
  const cards = new Map();
  const LiquidityCards = (props: Record<string, unknown>) =>
    React.createElement(Cards, {
      cards, canInteract: () => true, onSelect: () => {},
      onLaunch: (_key: string, push: () => void) => push(),
      ...props,
    });
  return { LiquidityCards, pushes };
}
const read = (positions: WalletMeteoraPosition[], extra: Record<string, unknown> = {}) => ({
  positions,
  loading: false,
  updating: false,
  error: null,
  retry: () => {},
  hasMore: false,
  ...extra,
});
function text(renderer: ReturnType<typeof create>) {
  return renderer.root
    .findAllByType('Text' as never)
    .map((node) => React.Children.toArray(node.props.children)
      .map((child) => typeof child === 'string' || typeof child === 'number' ? String(child) : '')
      .join(''))
    .join('|');
}

test('seven positions render as address-keyed cards, keep aggregate fees once and route the exact selected position', async () => {
  const { LiquidityCards, pushes } = loadCards();
  const rows = [
    position('position-a'),
    position('position-b'),
    ...Array.from({ length: 5 }, (_, index) =>
      position(`position-${index + 3}`, { poolAddress: `pool-${index}` }),
    ),
  ];
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(LiquidityCards, { read: read(rows), meta: new Map(), locked: false, fees: 99 }),
    );
  });
  assert.equal(renderer.root.findAllByType('RangeIndicator' as never).length, 7);
  assert.equal(
    (text(renderer).match(/unclaimed/g) ?? []).length,
    1,
    'pool aggregate is shown once above the cards',
  );
  const cards = renderer.root
    .findAllByType('Pressable' as never)
    .filter((node) => node.props.style?.[1]?.width === '49%');
  assert.equal(cards.length, 7);
  await act(async () => {
    cards[1].props.onPress();
  });
  assert.match(text(renderer), /position-b/);
  const manage = renderer.root
    .findAllByType('Pressable' as never)
    .find((node) => node.props.children?.props?.children === 'Manage position ↗');
  assert.ok(manage);
  await act(async () => {
    manage.props.onPress();
  });
  assert.deepEqual(JSON.parse(JSON.stringify(pushes[0])), {
    pathname: '/markets/meteora/positions',
    params: { poolAddress: 'shared-pool', positionAddress: 'position-b', action: 'manage' },
  });
});

test('removed selection closes the detail tray and missing position evidence stays unknown', async () => {
  const { LiquidityCards, pushes } = loadCards();
  const rows = [
    position('position-a'),
    position('position-b', {
      outOfRange: null,
      activePrice: null,
      minPrice: null,
      maxPrice: null,
      feeTvl24hPct: null,
      unclaimedFees: undefined,
    }),
  ];
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(LiquidityCards, { read: read(rows), meta: new Map(), locked: false, fees: 99 }),
    );
  });
  const ranges = renderer.root.findAllByType('RangeIndicator' as never);
  assert.equal(ranges[1].props.mark, null);
  assert.equal(ranges[1].props.markLabel, 'Current price unavailable');
  await act(async () => {
    renderer.root
      .findAllByType('Pressable' as never)
      .filter((node) => node.props.style?.[1]?.width === '49%')[1]
      .props.onPress();
  });
  assert.match(text(renderer), /position-b/);
  const nextRows = [position('position-a')];
  await act(async () => {
    renderer.update(
      React.createElement(LiquidityCards, { read: read(nextRows), meta: new Map(), locked: false, fees: 99 }),
    );
  });
  assert.equal(renderer.root.findAllByType('Modal' as never).length, 0);
  assert.doesNotMatch(text(renderer), /Manage position/);
  await act(async () => {
    renderer.update(React.createElement(LiquidityCards, { read: read(rows), meta: new Map(), locked: false, fees: 99 }));
  });
  assert.equal(renderer.root.findAllByType('Modal' as never).length, 0);
  assert.deepEqual(pushes, []);
});

test('a retired tray cannot manage a replacement or a repeated range after a retry', () => {
  const { LiquidityCards, pushes } = loadCards();
  const a = position('A');
  const b = position('B');
  const view = (rows = [a, b], extra = {}) => React.createElement(LiquidityCards, {
    read: read(rows, extra), meta: new Map(), locked: false, fees: null,
  });
  let renderer!: ReturnType<typeof create>;
  act(() => { renderer = create(view()); });
  const tapB = () => act(() => renderer.root.findAllByType('Pressable' as never)
    .find(node => node.props.accessibilityLabel?.includes(', B,'))!.props.onPress());
  const action = (label: string) => renderer.root.findAllByType('Pressable' as never)
    .find(node => node.props.children?.props?.children === label)?.props.onPress;
  const manage = () => action('Manage position ↗');
  for (const rows of [[a], [a, b, b], [a, { ...b, poolAddress: 'other' }], [a, { ...b, lowerBinId: 3 }]]) {
    tapB();
    const stale = manage();
    act(() => renderer.update(view(rows)));
    assert.equal(manage(), undefined);
    act(() => renderer.update(view()));
    act(stale);
    assert.equal(manage(), undefined);
  }
  tapB();
  for (const extra of [{ loading: true }, { updating: true }, { error: 'offline' }, { hasMore: true }]) {
    const stale = manage();
    act(() => renderer.update(view([a, b], extra)));
    assert.equal(manage(), undefined);
    act(() => renderer.update(view()));
    act(stale);
  }
  const stale = manage();
  act(action('Done'));
  tapB();
  act(stale);
  assert.equal(pushes.length, 0);
  act(() => renderer.update(view([{ ...b, activePrice: 115 }, a])));
  const add = action('Add liquidity ↗');
  const other = manage();
  act(() => { add(); other(); add(); });
  assert.deepEqual(JSON.parse(JSON.stringify(pushes)), [{
    pathname: '/markets/meteora/positions',
    params: { poolAddress: 'shared-pool', positionAddress: 'B', action: 'add' },
  }]);
  act(() => renderer.unmount());
});

test('failed or pending refresh disables actions while browse and retry remain available', async () => {
  const { LiquidityCards, pushes } = loadCards();
  const retries: number[] = [];
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(LiquidityCards, {
        read: read([position('position-a')], {
          error: 'unavailable',
          loading: false,
          retry: () => retries.push(1),
          hasMore: true,
        }),
        meta: new Map(),
        locked: false,
        fees: null,
      }),
    );
  });
  assert.match(text(renderer), /Positions may be stale/);
  assert.match(text(renderer), /Partial list/);
  const actions = renderer.root.findAllByType('Pressable' as never);
  const retry = actions.find(
    (node) => node.props.children?.props?.children === 'Positions may be stale · Retry',
  );
  const partial = actions.find(
    (node) => node.props.children?.props?.children === 'Partial list · View positions ↗',
  );
  assert.ok(retry && partial);
  await act(async () => {
    retry.props.onPress();
    partial.props.onPress();
  });
  assert.equal(retries.length, 1);
  assert.deepEqual(pushes, ['/markets/meteora/positions']);
});
