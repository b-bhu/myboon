import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { WalletSummary } from '@myboon/shared/wallet-summary';
import { walletSummaryFixture } from '@myboon/shared/wallet-summary';
import * as sendPanelState from './send-panel.state';
import { SEND_USDC_MINT, spotUsdcAtomic } from './send-panel.state';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const walletSummary: WalletSummary = {
  ...structuredClone(walletSummaryFixture),
  apps: {
    ...structuredClone(walletSummaryFixture.apps),
    spot: {
      status: 'ok', valueUsd: 10,
      summary: { tokenCount: 1, tokens: [{ mint: SEND_USDC_MINT, symbol: 'USDC', iconUrl: null, balance: 10, priceUsd: 1, valueUsd: 10 }] },
    },
  },
};
const recipient = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

function host(name: string) {
  const Component = (props: Record<string, unknown>) => React.createElement(name, props, props.children as React.ReactNode);
  Component.displayName = name;
  return Component;
}

function load() {
  const source = ts.transpileModule(readFileSync(new URL('./components/SendPanel.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const exports: { SendPanel?: React.ComponentType<Record<string, unknown>> } = {};
  const sendInputs: Record<string, unknown>[] = [];
  const sliders: Record<string, unknown>[] = [];
  const sends: Record<string, unknown>[] = [];
  const View = host('View');
  const Text = host('Text');
  const TextInput = host('TextInput');
  const Pressable = host('Pressable');
  function AmountInput(props: Record<string, unknown>) {
    return React.createElement('AmountInputHost', props);
  }
  function StretchSlider(props: Record<string, unknown>) {
    return React.createElement('StretchSliderHost', props,
      ...((props.shortcuts as { label: string; value: number }[]).map((shortcut) =>
        React.createElement('Pressable', { key: shortcut.label, accessibilityLabel: `Set ${shortcut.label}`, onPress: () => (props.onChange as (value: number) => void)(shortcut.value) }))));
  }
  function SendSlider(props: Record<string, unknown>) {
    sliders.push(props);
    return React.createElement('SendSliderHost', props);
  }
  const native = { Keyboard: { dismiss() {} }, Pressable, StyleSheet: { create: (value: unknown) => value }, Text, TextInput, View };
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': native,
    '@expo/vector-icons/MaterialIcons': { __esModule: true, default: host('Icon') },
    'expo-clipboard': { getStringAsync: async () => '' },
    '@myboon/shared/wallet-summary': {},
    '@/theme': { tokens: { colors: { textFaint: '#888' } } },
    '@/features/swap/swap.theme': { swapTheme: { positive: '#0f0', dim: '#888', navy: '#123', card: '#234', border: '#345', composerRadius: 12, gold: '#f90', error: '#f00', lift: '#456', text: '#fff' } },
    '@/features/swap/components/AssetSwap': { SwapTokenAvatar: host('Avatar') },
    '@/features/swap/useSwapController': { USDC: { address: SEND_USDC_MINT, symbol: 'USDC', decimals: 6 } },
    '@/features/wallet/useWalletSummary': { useWalletSummary: () => ({ summary: walletSummary, loading: false, error: null, retry() {} }) },
    '@/features/wallet/send-panel.state': sendPanelState,
    '@/features/wallet/send-address': { sendAddressError: (value: string) => value === recipient ? null : (value ? 'Invalid recipient' : ''), trimSendAddress: (value: string) => value.trim() },
    '@/features/wallet/useSendTransfer': {
      useSendTransfer: (input: Record<string, unknown>) => {
        sendInputs.push(input);
        return { stage: 'idle', canSign: true, rentLamports: null, tookSeconds: 1, reset() {}, send() { sends.push(input); }, check() {} };
      },
    },
    '@/features/wallet/components/SendSlider': { SendSlider },
    '@/features/wallet/components/SendStrip': { SendStrip: host('SendStrip') },
    '@/components/ui/AmountInput': { AmountInput },
    '@/components/ui/StretchSlider': { __esModule: true, default: StretchSlider },
    '@/components/ui/RollingNumber': { __esModule: true, default: host('RollingNumber') },
  };
  runInNewContext(source, { exports, React, require: (name: string) => { if (name in mocks) return mocks[name]; throw new Error(`Unexpected import ${name}`); }, setTimeout, clearTimeout }, { filename: 'SendActionControls.fixture.js' });
  return { Panel: exports.SendPanel!, sendInputs, sliders, sends };
}

function render(Panel: React.ComponentType<Record<string, unknown>>) {
  let renderer!: ReactTestRenderer;
  act(() => { renderer = create(React.createElement(Panel, { solanaAddress: 'sender', evmAddress: null })); });
  return renderer;
}

test('Send keeps typed and Max amounts on the same exact USDC controller', () => {
  const loaded = load();
  const renderer = render(loaded.Panel);
  const amount = renderer.root.findByType('AmountInputHost' as never);
  assert.equal(amount.props.customKeypad, true);
  assert.equal(amount.props.showKeypad, false);
  act(() => (amount.props.onFocus as () => void)());
  assert.equal(renderer.root.findByType('AmountInputHost' as never).props.showKeypad, true);
  assert.equal(spotUsdcAtomic(walletSummary), '10000000');
  act(() => (renderer.root.findByType('AmountInputHost' as never).props.onChangeText as (text: string) => void)('2.5'));
  let input = loaded.sendInputs.at(-1)!;
  assert.equal(input.amountAtomic, '2500000');
  assert.equal(input.ready, false, 'recipient is still missing');
  act(() => (renderer.root.findByType('AmountInputHost' as never).props.onChangeText as (text: string) => void)('12'));
  assert.match(String(renderer.root.findByType('AmountInputHost' as never).props.projectedText), /amount exceeds balance/);
  act(() => (renderer.root.findByType('AmountInputHost' as never).props.onChangeText as (text: string) => void)('2.5'));
  const address = renderer.root.findByProps({ accessibilityLabel: 'Recipient Solana address' });
  act(() => address.props.onChangeText(recipient));
  input = loaded.sendInputs.at(-1)!;
  assert.equal(input.toAddress, recipient);
  assert.equal(input.ready, true);
  const firstIntent = loaded.sliders.at(-1)!.intentKey;
  const percent = renderer.root.findByProps({ accessibilityLabel: 'Set 25%' });
  act(() => percent.props.onPress());
  input = loaded.sendInputs.at(-1)!;
  assert.equal(input.amountAtomic, '2500000');
  const max = renderer.root.findByProps({ accessibilityLabel: 'Send the full balance' });
  act(() => max.props.onPress());
  input = loaded.sendInputs.at(-1)!;
  assert.equal(input.amountAtomic, '10000000');
  assert.notEqual(loaded.sliders.at(-1)!.intentKey, firstIntent);
  const completedAmount = renderer.root.findByType('AmountInputHost' as never);
  act(() => (completedAmount.props.onDismiss as () => void)());
  assert.equal(renderer.root.findByType('AmountInputHost' as never).props.showKeypad, false);
  assert.equal(renderer.root.findByType('AmountInputHost' as never).props.value, '10');
  const action = loaded.sliders.at(-1)!.onSwipe as () => void;
  act(() => action());
  assert.equal(loaded.sends.length, 1);
  assert.equal(loaded.sends[0]?.amountAtomic, '10000000');
  act(() => renderer.unmount());
});

test('changing recipient changes the confirmation intent before the next completion', () => {
  const loaded = load();
  const renderer = render(loaded.Panel);
  act(() => (renderer.root.findByType('AmountInputHost' as never).props.onChangeText as (text: string) => void)('1'));
  const address = renderer.root.findByProps({ accessibilityLabel: 'Recipient Solana address' });
  act(() => address.props.onChangeText(recipient));
  const prior = loaded.sliders.at(-1)!.intentKey;
  act(() => address.props.onChangeText(recipient.slice(0, -1) + 'V'));
  const latest = loaded.sliders.at(-1)!;
  assert.notEqual(latest.intentKey, prior);
  assert.equal((latest.input as Record<string, unknown>).ready, false);
  act(() => renderer.unmount());
});

test('SendSlider binds hold and retry controls to the current exact intent', () => {
  const source = ts.transpileModule(readFileSync(new URL('./components/SendSlider.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const exports: { SendSlider?: React.ComponentType<Record<string, unknown>> } = {};
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': { Pressable: host('Pressable'), StyleSheet: { create: (value: unknown) => value }, Text: host('Text'), View: host('View') },
    '@/components/ui/HoldToConfirm': { __esModule: true, default: (props: Record<string, unknown>) => React.createElement('HoldHost', props) },
    '@/features/swap/swap.theme': { swapTheme: { gold: '#f90', navy: '#123', dim: '#888', text: '#fff', positive: '#0f0', border: '#345' } },
    '@/features/wallet/send-panel.state': sendPanelState,
  };
  runInNewContext(source, { exports, React, require: (name: string) => { if (name in mocks) return mocks[name]; throw new Error(`Unexpected import ${name}`); } }, { filename: 'SendSlider.fixture.js' });
  const Component = exports.SendSlider!;
  const base = { stage: 'idle', ready: true, amount: '2.5', address: recipient, offReason: 'incomplete' };
  let renderer!: ReactTestRenderer;
  act(() => { renderer = create(React.createElement(Component, { input: base, intentKey: 'intent-a', onSwipe() {}, onCheck() {} })); });
  let hold = renderer.root.findByType('HoldHost' as never);
  assert.equal(hold.props.intentKey, 'intent-a');
  assert.equal(hold.props.eligible, true);
  assert.equal(hold.props.label, 'Hold to send');
  act(() => renderer.update(React.createElement(Component, { input: { ...base, stage: 'failed' }, intentKey: 'intent-b', onSwipe() {}, onCheck() {} })));
  hold = renderer.root.findByType('HoldHost' as never);
  assert.equal(hold.props.intentKey, 'intent-b');
  assert.equal(hold.props.resetKey, 'failed');
  assert.equal(hold.props.label, 'Hold to retry send');
  act(() => renderer.update(React.createElement(Component, { input: { ...base, ready: false }, intentKey: 'intent-c', onSwipe() {}, onCheck() {} })));
  const idleCopy = renderer.root.findAllByType('Text' as never).map((node) => String(node.props.children));
  assert.ok(idleCopy.includes('Hold to send'));
  assert.ok(!idleCopy.includes('Swipe to send'));
  act(() => renderer.unmount());
});
