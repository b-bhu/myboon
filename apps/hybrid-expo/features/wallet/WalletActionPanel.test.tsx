import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import type { SwapToken } from '@/features/swap/swap.types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SOL: SwapToken = {
  address: 'So11111111111111111111111111111111111111112',
  symbol: 'SOL',
  name: 'Solana',
  decimals: 9,
};
const USDC: SwapToken = {
  address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  symbol: 'USDC',
  name: 'USD Coin',
  decimals: 6,
  verified: true,
};
const OTHER: SwapToken = {
  address: 'mint-other',
  symbol: 'AAA',
  name: 'Alpha Asset',
  decimals: 6,
  verified: true,
};

function load(initial: { inputToken: SwapToken; outputToken: SwapToken }) {
  const outputText = ts.transpileModule(
    readFileSync(new URL('./WalletActionPanel.tsx', import.meta.url), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const callbacks: unknown[] = [];
  const controller = {
    ...initial,
    heldTokens: [SOL, USDC, OTHER],
    selectedToken: initial.inputToken,
    phase: 'compose',
    pickerSide: 'input',
    interactionBusy: false,
  };
  const mocks: Record<string, unknown> = {
    react: React,
    '@/components/ui/ActionTray': { TrayCompactSearch: React.createContext(false) },
    'react-native': { Text: 'Text', View: 'View' },
    '@/features/swap/swap.theme': { swapTheme: { navy: '#001', text: '#fff' } },
    '@/features/swap/components/SwapComposer': { SwapComposer: 'Composer' },
    '@/features/swap/useSwapController': { SOL, USDC, useSwapController: () => controller },
    '@/features/wallet/swap-prefill': { isSwapPrefillPending: () => false, nextSwapPrefillStep: () => null },
  };
  const loaded = {} as { WalletActionPanel: React.ComponentType<Record<string, unknown>> };
  runInNewContext(outputText, { exports: loaded, React, require: (name: string) => mocks[name] });
  const render = (active: boolean, hidden = false) =>
    React.createElement(loaded.WalletActionPanel, {
      active,
      hidden,
      surfaceKey: 'wallet',
      onBusyChange: () => {},
      onChartTokenChange: (token: unknown) => callbacks.push(token),
    });
  return { loaded, controller, callbacks, render };
}

test('default SOL/USDC chart selection reports native SOL with exact mint identity', () => {
  const panel = load({ inputToken: USDC, outputToken: SOL });
  act(() => {
    create(panel.render(true));
  });
  const selection = panel.callbacks.at(-1) as { address: string; symbol: string; native: boolean };
  assert.equal(selection.address, SOL.address);
  assert.equal(selection.symbol, 'SOL');
  assert.equal(selection.native, true);
});

test('verified stable Receive prefers the non-stable Pay asset; unverified metadata falls back to Receive', () => {
  const unverifiedStable = { ...USDC, address: 'stable-mint', symbol: 'USDT', verified: false };
  const panel = load({ inputToken: OTHER, outputToken: unverifiedStable });
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(panel.render(true));
  });
  let selection = panel.callbacks.at(-1) as { address: string; symbol: string; native: boolean };
  assert.equal(selection.address, unverifiedStable.address);
  assert.equal(selection.symbol, 'USDT');
  panel.controller.outputToken = { ...unverifiedStable, verified: true };
  act(() => {
    renderer.update(panel.render(true));
  });
  selection = panel.callbacks.at(-1) as { address: string; symbol: string; native: boolean };
  assert.equal(selection.address, OTHER.address);
  assert.equal(selection.symbol, 'AAA');
  assert.equal(selection.native, false);
});

test('closing Wallet Swap clears the chart selection so Portfolio can return', () => {
  const panel = load({ inputToken: USDC, outputToken: SOL });
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(panel.render(true));
  });
  act(() => {
    renderer.update(panel.render(false));
  });
  assert.equal(panel.callbacks.at(-1), null);
});

test('reversing two volatile tokens preserves the selected market', () => {
  const panel = load({ inputToken: OTHER, outputToken: SOL });
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(panel.render(true));
  });
  Object.assign(panel.controller, { inputToken: SOL, outputToken: OTHER });
  act(() => tree.update(panel.render(true)));
  assert.equal((panel.callbacks.at(-1) as SwapToken).address, SOL.address);
  act(() => tree.unmount());
});

test('a committed volatile Receive replaces Pay history and cancelling preview restores it', () => {
  const panel = load({ inputToken: SOL, outputToken: USDC });
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(panel.render(true));
  });
  const latest = () => panel.callbacks.at(-1) as { address: string; preview: boolean };
  assert.equal(latest().address, SOL.address);
  panel.controller.outputToken = OTHER;
  act(() => tree.update(panel.render(true)));
  assert.equal(latest().address, OTHER.address);
  panel.controller.phase = 'picker';
  act(() => tree.update(panel.render(true)));
  const preview = tree.root.findByType('Composer' as any).props.onPreview;
  act(() => preview(SOL, true));
  assert.equal(latest().preview, true);
  assert.equal(latest().address, SOL.address);
  act(() => preview(OTHER, false));
  assert.equal(latest().address, OTHER.address);
  assert.equal(latest().preview, false);
  panel.controller.inputToken = { ...OTHER, address: 'mint-spl' };
  panel.controller.outputToken = { ...OTHER, address: 'mint-second' };
  act(() => tree.update(panel.render(true)));
  assert.equal(latest().address, 'mint-second');
  act(() => tree.unmount());
});

test('Swap forwards privacy to the composer without changing the chart or controller', () => {
  const panel = load({ inputToken: SOL, outputToken: USDC });
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(panel.render(true, true)); });
  const composer = () => tree.root.findByType('Composer' as never).props;
  assert.equal(composer().hidden, true);
  assert.equal(composer().chartToken.address, SOL.address);
  act(() => tree.update(panel.render(true, false)));
  assert.equal(composer().hidden, false);
  assert.equal(composer().controller, panel.controller);
  act(() => tree.unmount());
});
