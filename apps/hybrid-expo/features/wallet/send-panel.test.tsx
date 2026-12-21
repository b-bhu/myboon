import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);

function host(name: string) {
  const Component = React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => {
    React.useImperativeHandle(ref, () => ({}));
    return React.createElement(name, props, props.children as React.ReactNode);
  });
  Component.displayName = name;
  return Component;
}

function loadPanel(getStringAsync: () => Promise<string>, getStage: () => string) {
  const src = ts.transpileModule(
    readFileSync(new URL('./components/SendPanel.tsx', import.meta.url), 'utf8'),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    },
  ).outputText;
  const exports: { SendPanel?: React.ComponentType<Record<string, unknown>> } = {};
  const Text = host('Text'),
    TextInput = host('TextInput'),
    Pressable = host('Pressable'),
    View = host('View');
  const state = {
    SEND_CHIPS: [
      { label: '25%', percent: 25 },
      { label: 'Max', percent: 100 },
    ],
    SEND_SECOND_REFETCH_MS: 16000,
    SEND_USDC_DECIMALS: 6,
    balanceText: () => '10',
    chipAmountText: () => '2.5',
    pickSendBalance: () => '10000000',
    sanitizeAmountText: (text: string) => text,
    sendBalanceAfter: () => '0',
    sendInputsLocked: (stage: string) => stage === 'pending' || stage === 'checking',
    sendAmountAtomic: () => null,
    sendAmountLabel: () => '0',
    sendOffReason: () => 'incomplete',
    spotUsdcAtomic: () => '10000000',
  };
  const clipboard = { getStringAsync };
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': { Pressable, StyleSheet: { create: (value: unknown) => value }, Text, TextInput, View },
    '@expo/vector-icons/MaterialIcons': { __esModule: true, default: host('Icon') },
    'expo-clipboard': clipboard,
    '@myboon/shared/wallet-summary': {},
    '@/theme': { tokens: { colors: { textFaint: '#888' } } },
    '@/features/swap/swap.theme': {
      swapTheme: {
        positive: '#0f0',
        dim: '#888',
        navy: '#123',
        card: '#234',
        border: '#345',
        composerRadius: 12,
        gold: '#f90',
        error: '#f00',
        lift: '#456',
        text: '#fff',
      },
    },
    '@/features/swap/components/AssetSwap': { SwapTokenAvatar: host('Avatar') },
    '@/features/swap/useSwapController': { USDC: { symbol: 'USDC' } },
    '@/features/wallet/useWalletSummary': {
      useWalletSummary: () => ({ summary: null, loading: false, error: null, retry() {} }),
    },
    '@/features/wallet/send-panel.state': state,
    '@/features/wallet/send-address': {
      sendAddressError: (value: string) => (value ? null : ''),
      trimSendAddress: (value: string) => value.trim(),
    },
    '@/features/wallet/useSendTransfer': {
      useSendTransfer: () => ({
        stage: getStage(),
        canSign: true,
        rentLamports: 0,
        tookSeconds: 1,
        reset() {},
        send() {},
        check() {},
      }),
    },
    '@/features/wallet/components/SendSlider': { SendSlider: host('SendSlider') },
    '@/features/wallet/components/SendStrip': { SendStrip: host('SendStrip') },
    '@/components/ui/AmountInput': {
      AmountInput: (props: Record<string, unknown>) => React.createElement('AmountInputHost', props),
    },
    '@/components/ui/StretchSlider': { __esModule: true, default: host('StretchSlider') },
    '@/components/ui/RollingNumber': { __esModule: true, default: host('RollingNumber') },
  };
  runInNewContext(
    src,
    {
      exports,
      React,
      require: (name: string) => (name in mocks ? mocks[name] : require(name)),
      setTimeout,
      clearTimeout,
    },
    { filename: 'SendPanel.fixture.js' },
  );
  return exports.SendPanel!;
}

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
}

test('SendPanel reports empty and rejected clipboard reads without changing recipient', async () => {
  for (const [read, message] of [
    [async () => '   ', 'Clipboard is empty.'],
    [
      async () => {
        throw new Error('permission denied');
      },
      'Clipboard unavailable. Type an address.',
    ],
  ] as const) {
    const Panel = loadPanel(read, () => 'idle');
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(React.createElement(Panel, { solanaAddress: 'wallet', evmAddress: null }));
    });
    const paste = tree.root.findByProps({ accessibilityLabel: 'Paste address from clipboard' });
    await act(async () => {
      paste.props.onPress();
      await settle();
    });
    assert.equal(tree.root.findByProps({ accessibilityLabel: 'Address error' }).props.children, message);
    assert.equal(tree.root.findByProps({ accessibilityLabel: 'Recipient Solana address' }).props.value, '');
    await act(async () => tree.unmount());
  }
});

test('a paste resolving after Send locks cannot change the recipient', async () => {
  let resolve!: (value: string) => void;
  let stage = 'idle';
  const Panel = loadPanel(
    () =>
      new Promise<string>((done) => {
        resolve = done;
      }),
    () => stage,
  );
  let tree!: ReactTestRenderer;
  const props = { solanaAddress: 'wallet', evmAddress: null };
  await act(async () => {
    tree = create(React.createElement(Panel, props));
  });
  const paste = tree.root.findByProps({ accessibilityLabel: 'Paste address from clipboard' });
  await act(async () => {
    paste.props.onPress();
  });
  stage = 'pending';
  await act(async () => {
    tree.update(React.createElement(Panel, props));
  });
  assert.equal(
    tree.root.findByProps({ accessibilityLabel: 'Paste address from clipboard' }).props.disabled,
    true,
  );
  await act(async () => {
    resolve('valid-recipient');
    await settle();
  });
  assert.equal(tree.root.findByProps({ accessibilityLabel: 'Recipient Solana address' }).props.value, '');
  await act(async () => tree.unmount());
});
