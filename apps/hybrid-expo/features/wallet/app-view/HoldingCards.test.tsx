import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import type { WalletMeteoraPosition, WalletPerpPositionDetail } from '@myboon/shared/wallet-summary';
import { triggerBar } from './holding-bars';
import { perpCardFigures, perpPrice } from './phoenix-positions';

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
const perp = (extra: Partial<WalletPerpPositionDetail> = {}): WalletPerpPositionDetail => ({
  symbol: 'SOL-PERP',
  side: 'long',
  size: 1.24,
  leverage: 5,
  valueUsd: 213.5,
  entryPriceUsd: 150,
  markPriceUsd: 160,
  liquidationPriceUsd: 100,
  unrealizedPnlUsd: 11.43,
  pnlPct: 29.3,
  takeProfitPriceUsd: 175,
  stopLossPriceUsd: 140,
  traderPdaIndex: 0,
  traderSubaccountIndex: 0,
  ...extra,
});
function loadCards(perpRead: { positions: WalletPerpPositionDetail[] | null; error?: string | null; loading?: boolean } = { positions: [] }) {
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
  const sheetProps: Record<string, unknown>[] = [];
  const retryCalls: string[] = [];
  function PhoenixTpslSheetStub(props: Record<string, unknown>) {
    sheetProps.push(props);
    return null;
  }
  PhoenixTpslSheetStub.displayName = 'PhoenixTpslSheetStub';
  const modules: Record<string, unknown> = {
    react: React,
    'react-native': native,
    'expo-router': { useRouter: () => router },
    '@/components/ui/RangeIndicator': range,
    '@/features/swap/swap.theme': theme,
    './meteora-positions-view': view,
    './usePerpPositions': { usePerpPositions: () => ({ ...perpRead, retry: () => retryCalls.push('positions') }) },
    './usePhoenixOrders': { usePhoenixOrders: () => ({ retry: () => retryCalls.push('orders') }) },
    './perp-refresh': {
      createPerpRefresher: (refetchers: (() => void)[]) => ({
        run: () => refetchers.forEach((fn) => fn()),
        dispose: () => {},
      }),
    },
    './phoenix-positions': { perpCardFigures, perpPrice },
    './PhoenixTpslSheet': { PhoenixTpslSheet: PhoenixTpslSheetStub },
    './holding-bars': { triggerBar },
  };
  runInNewContext(code, { exports, React, require: (name: string) => modules[name] ?? {} }, { filename: 'HoldingCards.fixture.js' });
  return { LiquidityCards: exports.LiquidityCards as React.ComponentType<Record<string, unknown>>, PerpCards: exports.PerpCards as React.ComponentType<Record<string, unknown>>, pushes, sheetProps, retryCalls };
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
  assert.deepEqual(pushes, []);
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

test('Phoenix cards use live position triggers, direction, accessible prices, and existing handoffs', async () => {
  const rows = [
    perp({ markPriceUsd: 190 }),
    perp({ symbol: 'BTC-PERP', side: 'short', leverage: 3, markPriceUsd: 120, takeProfitPriceUsd: 140, stopLossPriceUsd: 180, traderPdaIndex: 1 }),
    perp({ symbol: 'ETH-PERP', markPriceUsd: null, takeProfitPriceUsd: null, stopLossPriceUsd: 140, traderPdaIndex: 2 }),
    ...Array.from({ length: 4 }, (_, index) => perp({ symbol: `ASSET${index}-PERP`, traderPdaIndex: index + 3 })),
  ];
  const { PerpCards, pushes, sheetProps, retryCalls } = loadCards({ positions: rows });
  let moves = 0;
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(React.createElement(PerpCards, { solana: 'solana-1', locked: false, canMove: true, move: () => moves++ }));
  });
  const ranges = renderer.root.findAllByType('RangeIndicator' as never);
  assert.equal(ranges.length, 7, 'there is no six-position cap');
  assert.equal(ranges[0].props.startLabel, 'SL 140.00');
  assert.equal(ranges[0].props.endLabel, 'TP 175.00');
  assert.equal(ranges[0].props.mark, 175, 'an above-range mark is clamped to the trigger edge');
  assert.equal(ranges[0].props.startColor, '#f00');
  assert.equal(ranges[0].props.endColor, '#0f0');
  assert.equal(ranges[1].props.startLabel, 'TP 140.00');
  assert.equal(ranges[1].props.endLabel, 'SL 180.00');
  assert.equal(ranges[1].props.mark, 140, 'short trigger direction keeps TP and SL meaning');
  assert.equal(ranges[2].props.mark, null, 'unknown mark does not create a dot');
  assert.match(String(ranges[2].props.description), /take profit —; stop loss 140\.00/);
  const cards = renderer.root.findAllByType('Pressable' as never).filter((node) => node.props.style?.[1]?.width === '49%');
  assert.equal(cards.length, 7);
  await act(async () => { cards[0].props.onPress(); });
  assert.match(text(renderer), /1\.24 SOL · \+\$11\.43/);
  assert.match(text(renderer), /Entry 150\.00 · Mark 190\.00 · Est\. liquidation 100\.00/);
  const close = renderer.root.findAllByType('Pressable' as never).find((node) => node.props.children?.props?.children === 'Close position in market ↗');
  assert.ok(close);
  await act(async () => { close.props.onPress(); });
  assert.deepEqual(pushes, ['/markets/phoenix/SOL-PERP']);
  await act(async () => { renderer.root.findAllByType('Pressable' as never).filter((node) => node.props.style?.[1]?.width === '49%')[0].props.onPress(); });
  await act(async () => { renderer.root.findAllByType('Pressable' as never).find((node) => node.props.children?.props?.children === 'Edit TP \/ SL')!.props.onPress(); });
  assert.equal((sheetProps.at(-1)?.position as WalletPerpPositionDetail).symbol, 'SOL-PERP');
  (sheetProps.at(-1)?.onUpdated as () => void)();
  assert.deepEqual(retryCalls, ['positions', 'orders']);
  await act(async () => { renderer.root.findAllByType('Pressable' as never).find((node) => node.props.children?.props?.children === 'Move USDC')!.props.onPress(); });
  assert.equal(moves, 1);
});

test('Phoenix stale refresh retains cards and exposes retry while disabling edit and market actions', async () => {
  const row = perp();
  const { PerpCards, retryCalls } = loadCards({ positions: [row], error: 'stale', loading: false });
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(React.createElement(PerpCards, { solana: 'solana-1', locked: false, move: () => {} })); });
  assert.equal(renderer.root.findAllByType('RangeIndicator' as never).length, 1);
  const retry = renderer.root.findAllByType('Pressable' as never).find((node) => node.props.children?.props?.children === 'Positions may be stale · Retry');
  assert.ok(retry);
  await act(async () => { retry.props.onPress(); });
  assert.deepEqual(retryCalls, ['positions']);
  await act(async () => { renderer.root.findAllByType('Pressable' as never).find((node) => node.props.style?.[1]?.width === '49%')!.props.onPress(); });
  const edit = renderer.root.findAllByType('Pressable' as never).find((node) => node.props.children?.props?.children === 'Edit TP / SL');
  assert.equal(edit?.props.disabled, true, 'stale data cannot open a management action');
});
