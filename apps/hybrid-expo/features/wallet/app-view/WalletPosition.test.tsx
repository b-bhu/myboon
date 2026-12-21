import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { Holding, WalletHoldings } from '@myboon/shared/wallet-summary';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const require = createRequire(import.meta.url);
const source = ts.transpileModule(readFileSync(new URL('./WalletPosition.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
}).outputText;

function mount({ holding, rows = [holding], assetKey, hidden = false }: {
  holding: Holding; rows?: Holding[]; assetKey?: string; hidden?: boolean;
}) {
  const actions: { label: string; onPress: () => void; disabled?: boolean }[] = [];
  const details: { item: Holding; hidden: boolean }[] = [];
  const native = {
    View: 'View', Text: 'Text',
    StyleSheet: { create: (value: unknown) => value },
  };
  const Action = (props: { label: string; onPress: () => void; disabled?: boolean; active?: boolean }) => {
    actions.push(props);
    return React.createElement('Pressable', { accessibilityRole: 'button', accessibilityLabel: props.label, onPress: props.onPress, disabled: props.disabled }, props.label);
  };
  const exports: { WalletPosition?: React.ComponentType<Record<string, unknown>> } = {};
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': native,
    '@/features/swap/useSwapController': { SOL: { address: 'So11111111111111111111111111111111111111112' }, USDC: { address: 'USDC-MINT' } },
    '../components/WalletRead': {
      Action,
      State: () => null,
      s: { panel: {}, row: {}, title: {}, note: {} },
      useWalletRead: () => ({ loading: false, retry: () => {} }),
    },
    '../components/HeldTokens': {
      TokenDetail: ({ item, hidden: masked }: { item: Holding; hidden: boolean }) => {
        details.push({ item, hidden: masked });
        return React.createElement('TokenDetail', { assetKey: item.assetKey, hidden: masked });
      },
    },
    './holding-detail': {
      selectHolding: (matches: Holding[], mint: string, key?: string) => {
        const found = matches.filter((item) => item.mint === mint && (!key || item.assetKey === key));
        return found.length === 1 ? found[0] : null;
      },
    },
  };
  runInNewContext(source, { exports, React, require: (id: string) => id in mocks ? mocks[id] : require(id) });
  const holdings: WalletHoldings = { asOf: new Date(0).toISOString(), gaps: [], partial: false, items: rows };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(React.createElement(exports.WalletPosition!, {
      solana: 'wallet', mint: holding.mint, assetKey, hidden, holdings, holdingsLoading: false,
      onSwap: (mint: string) => actions.push({ label: `swap:${mint}`, onPress: () => {} }),
      onMove: (item: Holding) => actions.push({ label: `move:${item.assetKey}`, onPress: () => {} }),
      onSend: () => actions.push({ label: 'send', onPress: () => {} }),
      onReceive: () => actions.push({ label: 'receive', onPress: () => {} }),
    }));
  });
  return { renderer, actions, details };
}

function holding(assetKey: string, mint: string, kind: Holding['kind'] = 'spl'): Holding {
  return {
    assetKey, mint, kind, symbol: mint === 'USDC-MINT' ? 'USDC' : 'SOL', quantityRaw: '100', decimals: 2,
    valueUsd: null, priceUsd: null, move24hPct: null, quoteAt: null, freshness: 'missing', source: 'test',
  };
}

test('wallet detail preserves exact native and wrapped identity and masks the position', () => {
  const mint = 'So11111111111111111111111111111111111111112';
  const native = holding('native:sol', mint, 'native');
  const wrapped = holding('spl:wrapped', mint, 'spl');
  const loaded = mount({ holding: native, rows: [native, wrapped], assetKey: native.assetKey, hidden: true });
  assert.equal(loaded.details.at(-1)?.item.assetKey, native.assetKey);
  assert.equal(loaded.details.at(-1)?.hidden, true);
  const wrappedChoice = loaded.renderer.root.findByProps({ accessibilityLabel: 'Wrapped SOL' });
  act(() => wrappedChoice.props.onPress());
  assert.equal(loaded.details.at(-1)?.item.assetKey, wrapped.assetKey);
  assert.equal(loaded.renderer.root.findAllByProps({ accessibilityLabel: 'Swap' }).length, 0);
  assert.equal(loaded.renderer.root.findAllByProps({ accessibilityLabel: 'Send' }).length, 0);
  assert.equal(loaded.renderer.root.findAllByProps({ accessibilityLabel: 'Receive' }).length, 1);
});

test('Send is offered only for Solana USDC and Swap receives the selected mint', () => {
  const token = holding('spl:other', 'OTHER-MINT');
  const other = mount({ holding: token });
  assert.equal(other.actions.some((action) => action.label === 'Send'), false);
  act(() => other.renderer.root.findByProps({ accessibilityLabel: 'Swap' }).props.onPress());
  assert.equal(other.actions.some((action) => action.label === 'swap:OTHER-MINT'), true);

  const usdc = holding('spl:usdc', 'USDC-MINT');
  const stable = mount({ holding: usdc });
  assert.equal(stable.actions.some((action) => action.label === 'Send'), true);
});

test('a selected identity that disappears is unavailable instead of selecting its same-mint sibling', () => {
  const native = holding('native:sol', 'So11111111111111111111111111111111111111112', 'native');
  const wrapped = holding('spl:wrapped', native.mint, 'spl');
  const loaded = mount({ holding: native, rows: [wrapped], assetKey: native.assetKey });
  assert.equal(loaded.details.length, 0);
});
