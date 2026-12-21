import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { URL } from 'node:url';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import {
  eligibleSwapBalanceAtomic,
  swapConfirmIntentKey,
  type SwapConfirmIntent,
} from '@/features/swap/swap.confirm-intent';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const intent: SwapConfirmIntent = {
  walletSession: 'session-a',
  walletAddress: 'wallet-a',
  inputMint: 'mint-pay',
  outputMint: 'mint-receive',
  amount: '1000000',
  draft: '1',
  quoteId: 'quote-a',
  quotedInput: '1000000',
  quotedOutput: '2000000',
  minimumOutput: '1990000',
  expiresAt: '2026-12-21T00:01:00.000Z',
  slippageBps: 50,
  route: [{ label: 'route-a', percent: 100 }],
};

test('Swap confirmation identity changes with wallet, assets, typed or Max amount, and refreshed quote', () => {
  const key = swapConfirmIntentKey(intent);
  assert.notEqual(swapConfirmIntentKey({ ...intent, walletSession: 'session-b' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, walletAddress: 'wallet-b' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, inputMint: 'mint-other' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, outputMint: 'mint-other' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, amount: '2000000', draft: '2' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, quoteId: 'quote-b' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, minimumOutput: '1800000' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, slippageBps: 100 }), key);
});

test('Swap sizing uses the spendable balance after the native SOL fee reserve', () => {
  assert.equal(eligibleSwapBalanceAtomic('3000000000', 'sol', 'sol', 5000000n), '2995000000');
  assert.equal(eligibleSwapBalanceAtomic('3000000000', 'usdc', 'sol', 5000000n), '3000000000');
  assert.equal(eligibleSwapBalanceAtomic('4000000', 'sol', 'sol', 5000000n), '0');
  assert.equal(eligibleSwapBalanceAtomic(undefined, 'sol', 'sol', 5000000n), undefined);
  assert.equal(eligibleSwapBalanceAtomic('1.1', 'sol', 'sol', 5000000n), undefined);
});

function host(name: string) {
  const Component = (props: Record<string, unknown>) =>
    React.createElement(name, props, props.children as React.ReactNode);
  Component.displayName = name;
  return Component;
}

function loadAssetSwap() {
  const source = ts.transpileModule(
    readFileSync(new URL('../swap/components/AssetSwap.tsx', import.meta.url), 'utf8'),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    },
  ).outputText;
  const exports: Record<string, unknown> = {};
  const AmountInput = host('AmountInput');
  const RollingNumber = host('RollingNumber');
  const StretchSlider = host('StretchSlider');
  const View = host('View');
  const Text = host('Text');
  const Pressable = host('Pressable');
  const BackHandler = { addEventListener: () => ({ remove() {} }) };
  const mocks: Record<string, unknown> = {
    react: React,
    '@expo/vector-icons/MaterialIcons': host('MaterialIcons'),
    'react-native': {
      Animated: { View: host('AnimatedView') },
      BackHandler,
      Keyboard: { dismiss() {} },
      Platform: { OS: 'ios' },
      Pressable,
      StyleSheet: { create: (styles: unknown) => styles },
      Text,
      TextInput: host('TextInput'),
      View,
    },
    'expo-image': { Image: host('Image') },
    '@/features/swap/swap.math': {
      parseUiAmountToAtomic: (draft: string, decimals: number) => {
        const [whole = '0', fraction = ''] = draft.split('.');
        return (BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals) || '0')).toString();
      },
      sanitizeAmountInput: (draft: string) => draft,
    },
    '@/features/swap/swap.display': {
      amountFontSize: () => 24,
      formatBalance: (atomic: string) => atomic,
    },
    '@/features/swap/swap.format': { formatUsd: (value: number) => `$${value}` },
    '@/features/swap/swap.motion': { useSwapValueAnimation: () => ({}) },
    '@/features/swap/swap.theme': { swapTheme: { navy: '#000', gold: '#fff', dim: '#777', border: '#333', text: '#111', card: '#eee', composerRadius: 12 } },
    '@/components/ui/AmountInput': { AmountInput },
    '@/components/ui/RollingNumber': { __esModule: true, default: RollingNumber },
    '@/components/ui/StretchSlider': { __esModule: true, default: StretchSlider },
  };
  runInNewContext(source, {
    exports,
    React,
    require: (name: string) => {
      if (name === 'react') return React;
      return mocks[name];
    },
  }, { filename: 'AssetSwap.controls.fixture.js' });
  return { Component: exports.AssetSwap as React.ComponentType<Record<string, unknown>>, AmountInput, RollingNumber, StretchSlider };
}

test('Swap connects the custom keypad and sizing slider to the exact controlled draft; stale receive does not roll', async () => {
  const loaded = loadAssetSwap();
  const calls: { amount?: string; percent?: number } = {};
  const payToken = { address: 'sol', symbol: 'SOL', decimals: 9 };
  const receiveToken = { address: 'usdc', symbol: 'USDC', decimals: 6 };
  const props = {
    inputToken: payToken,
    outputToken: receiveToken,
    amount: '0.75',
    outputAmount: '112.5',
    inputUsd: 112.5,
    outputUsd: 112.5,
    inputBalance: '3000000000',
    eligibleBalanceAtomic: '2995000000',
    outputBalance: '0',
    projected: { pay: '750000000', receive: '112500000' },
    connected: true,
    balancesResolved: true,
    busy: false,
    fixed: true,
    payInputRef: { current: null },
    onAmount: (value: string) => { calls.amount = value; },
    onAmountFocus() {},
    onAmountBlur() {},
    onPicker() {},
    onReverse() {},
    onBalancePercent: (percent: number) => { calls.percent = percent; },
  };
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(React.createElement(loaded.Component, props));
  });
  const amountInput = renderer.root.findByType(loaded.AmountInput);
  assert.equal(amountInput.props.customKeypad, true);
  await act(async () => amountInput.props.onFocus());
  assert.equal(renderer.root.findByType(loaded.AmountInput).props.showKeypad, true);
  assert.equal(renderer.root.findByType(loaded.AmountInput).props.value, '0.75');
  await act(async () => amountInput.props.onChangeText('0.751'));
  assert.equal(calls.amount, '0.751');

  const slider = renderer.root.findByType(loaded.StretchSlider);
  assert.equal(slider.props.max, 100);
  assert.deepEqual(Array.from(slider.props.shortcuts as { value: number }[], (item) => item.value), [25, 50, 75, 100]);
  await act(async () => slider.props.onChange(75));
  assert.equal(calls.percent, 75);
  assert.equal(renderer.root.findAllByType(loaded.RollingNumber).some((node) => node.props.value === '112.5'), true);

  await act(async () => {
    renderer.update(React.createElement(loaded.Component, { ...props, receiveDimmed: true }));
  });
  assert.equal(renderer.root.findAllByType(loaded.RollingNumber).some((node) => node.props.value === '112.5'), false);
  await act(async () => renderer.unmount());
});
