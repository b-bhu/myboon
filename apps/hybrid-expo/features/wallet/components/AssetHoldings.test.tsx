import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { Holding, WalletMeteoraPosition, WalletSummary } from '@myboon/shared/wallet-summary';
import { assetOwnership } from '../asset-ownership';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const skip = { status: 'not_connected', valueUsd: null, summary: null };
const summary = {
  apps: {
    spot: { status: 'ok', valueUsd: 125.28 },
    meteora: {
      status: 'ok',
      valueUsd: 140,
      summary: { totalPools: 1, pools: [{ poolAddress: 'pool', valueUsd: 140 }] },
    },
    phoenix: {
      status: 'ok',
      valueUsd: 180,
      summary: { collateralUsd: null, quoteCollateralUsdc: 180, withdrawableUsdc: 2.5, unrealizedPnlUsd: 0, positionCount: 1 },
    },
    polymarket: skip,
    pacifica: skip,
  },
} as unknown as WalletSummary;
const wallet = {
  assetKey: 'solana:spl:' + mint,
  kind: 'spl',
  mint,
  symbol: 'USDC',
  decimals: 6,
  valueUsd: '125.28',
  quantityRaw: '125280000',
  priceUsd: '1',
  move24hPct: null,
  quoteAt: null,
  freshness: 'fresh',
  source: 'wallet',
} as Holding;
const holdings = { items: [wallet], partial: false, asOf: '', gaps: [] };
const positions = ['position-one', 'position-two'].map((address) => ({
  address,
  poolAddress: 'pool',
  balances: { x: { amount: '70', usd: 70 }, y: { amount: '0', usd: 0 } },
})) as WalletMeteoraPosition[];
const meta = new Map([
  [
    'pool',
    {
      base: mint,
      quote: 'other',
      baseDecimals: 6,
      quoteDecimals: 8,
      tokenXSymbol: 'USDC',
      tokenYSymbol: 'SOL',
      currentPrice: null,
      baseFeePct: null,
    },
  ],
]);

function load() {
  const opened: string[] = [];
  const source = ts.transpileModule(readFileSync(new URL('./AssetHoldings.tsx', import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;
  const exports: { AssetHoldings?: React.ComponentType<Record<string, unknown>> } = {};
  const routes: Record<string, unknown>[] = [];
  const moves: Record<string, unknown>[] = [];
  const walletOpens: Holding[] = [];
  const native = {
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    Modal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
      visible ? React.createElement('View', null, children) : null,
  };
  const Link = ({ children, press, disabled }: { children: string; press: () => void; disabled?: boolean }) =>
    React.createElement(
      'Pressable',
      { onPress: press, disabled },
      React.createElement('Text', null, children),
    );
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': native,
    'expo-router': { useRouter: () => ({ push: (route: Record<string, unknown>) => routes.push(route) }) },
    '@/components/ui/ActionTray': {
      ActionTray: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
        visible ? React.createElement('View', null, children) : null,
    },
    '@/features/swap/swap.theme': {
      swapTheme: { card: '#112', border: '#223', gold: '#fc0', positive: '#0f0' },
    },
    '../asset-ownership': {
      assetOwnership,
      units: (raw: string, decimals: number) => (decimals ? (Number(raw) / 10 ** decimals).toString() : raw),
    },
    '../app-view/HoldingCards': {
      Link,
      h: { row: { flexDirection: 'row' }, label: {}, note: {} },
      usd: (value: number | null) => (value == null ? '—' : '$' + value.toFixed(2)),
    },
  };
  runInNewContext(`(function(require,exports){${source}\n})`, { React })((id: string) => {
    if (id in mocks) return mocks[id];
    throw new Error('Unexpected import ' + id);
  }, exports);
  const Component = exports.AssetHoldings!;
  const render = (hidden = false, stale = new Set<string>(), refreshing = new Set<string>(), snapshot = summary) => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        React.createElement(Component, {
          summary: snapshot,
          holdings,
          positions,
          meta,
          truncated: false,
          stale,
          refreshing,
          hidden,
          identity: 'wallet-a',
          renderTokens: (items: Holding[], open?: (item: Holding) => void) =>
            React.createElement(
              'View',
              null,
              ...items.map((item) =>
                React.createElement('Pressable', {
                  key: item.assetKey,
                  accessibilityLabel: item.symbol,
                  onPress: () => open?.(item),
                }),
              ),
            ),
          onWalletToken: (item: Holding) => walletOpens.push(item),
          profile: { open: (origin: string) => opened.push(origin) },
          onOpenMove: (prefill: Record<string, unknown>) => moves.push(prefill),
          onOpenApp: (app: string) => opened.push('legacy:' + app),
          onRetry: () => {},
        }),
      );
    });
    return renderer;
  };
  return { render, routes, moves, walletOpens, opened };
}

function press(renderer: ReactTestRenderer, label: string) {
  const button = renderer.root
    .findAllByType('Pressable' as never)
    .find((node) => node.props.accessibilityLabel === label);
  assert.ok(button, `expected button ${label}`);
  act(() => button.props.onPress?.());
}
function pressText(renderer: ReactTestRenderer, text: string) {
  const label = renderer.root
    .findAllByType('Text' as never)
    .find((node) => String(node.props.children).includes(text));
  assert.ok(label, `expected text ${text}`);
  let button = label.parent;
  while (button && (button.type as unknown) !== 'Pressable') button = button.parent;
  assert.ok(button);
  act(() => button.props.onPress?.());
}

test('Phoenix residual goes to Profile even when unavailable and masked', () => {
  const { render, opened, moves } = load();
  const absent = structuredClone(summary);
  absent.apps.phoenix = { status: 'unavailable', valueUsd: null, summary: null };
  for (const hidden of [false, true]) {
    const tree = render(hidden, new Set(), new Set(), absent);
    press(tree, 'Phoenix positions · Unavailable');
    act(() => tree.unmount());
  }
  assert.deepEqual(opened, ['asset', 'asset']);
  assert.equal(moves.length, 0);
});

test('asset lens opens source breakdown in tray and keeps LP positions distinct', () => {
  const loaded = load();
  const renderer = loaded.render();
  press(renderer, 'USDC');
  const labels = renderer.root.findAllByType('Text' as never).map((node) => String(node.props.children));
  assert.ok(labels.join('|').includes('positi,…,-one'), labels.join('|'));
  assert.ok(labels.join('|').includes('positi,…,-two'), labels.join('|'));
  pressText(renderer, 'Meteora');
  pressText(renderer, 'Open exact position');
  assert.equal(
    (loaded.routes[0]?.params as Record<string, unknown> | undefined)?.positionAddress,
    'position-one',
  );
});

test('stale Phoenix does not lock the wallet or a verified Meteora position', () => {
  const loaded = load();
  const renderer = loaded.render(false, new Set(['phoenix']));
  press(renderer, 'USDC');
  pressText(renderer, 'Meteora');
  pressText(renderer, 'Open exact position');
  assert.equal(loaded.routes.length, 1);
  press(renderer, 'USDC');
  pressText(renderer, 'Wallet');
  pressText(renderer, 'Open Wallet token actions');
  assert.equal(loaded.walletOpens[0]?.quantityRaw, '125280000');
});

test('a refreshing Meteora read does not block wallet actions', () => {
  const loaded = load();
  const renderer = loaded.render(false, new Set(), new Set(['meteora']));
  press(renderer, 'USDC');
  pressText(renderer, 'Wallet');
  pressText(renderer, 'Open Wallet token actions');
  assert.equal(loaded.walletOpens[0]?.quantityRaw, '125280000');
});

test('single-source wallet opens exact wallet holding, never the aggregate quantity', () => {
  const loaded = load();
  const renderer = loaded.render();
  // This fixture has multiple sources; verify the callback still passes the original wallet holding.
  press(renderer, 'USDC');
  pressText(renderer, 'Wallet');
  pressText(renderer, 'Open Wallet token actions');
  assert.equal(loaded.walletOpens[0]?.quantityRaw, '125280000');
});

test('Phoenix distinguishes owned cash from availability, gates Move and dismisses on selection', () => {
  for (const limit of [2.5, 0, null, undefined]) {
    const snapshot = structuredClone(summary);
    snapshot.apps.phoenix.summary!.withdrawableUsdc = limit;
    const loaded = load();
    const renderer = loaded.render(false, new Set(), new Set(), snapshot);
    press(renderer, 'USDC');
    pressText(renderer, 'Phoenix');
    const labels = () => renderer.root.findAllByType('Text' as never).map((node) => String(node.props.children));
    assert.ok(labels().includes('180 · $180.00'));
    assert.ok(labels().includes('Available · ' + (limit == null ? '—' : limit + ' USDC')));
    pressText(renderer, 'Move from Phoenix');
    assert.equal(loaded.moves.length, limit ? 1 : 0);
    if (limit) {
      assert.equal(loaded.moves[0].from, 'phoenix');
      assert.ok(!labels().includes('Sources'));
    }
    act(() => renderer.unmount());
  }
});

test('Phoenix collateral is not labelled spendable and privacy hides source proportions', () => {
  const loaded = load();
  const renderer = loaded.render(true);
  press(renderer, 'USDC');
  const labels = renderer.root.findAllByType('Text' as never).map((node) => String(node.props.children));
  assert.ok(!labels.includes('Spendable balance checked in Move'));
  const summaryViews = renderer.root
    .findAllByType('View' as never)
    .filter((node) => node.props.accessibilityLabel === '4 asset sources');
  assert.equal(summaryViews.length, 0);
  assert.ok(labels.some((value) => value.includes('••••')));
});
