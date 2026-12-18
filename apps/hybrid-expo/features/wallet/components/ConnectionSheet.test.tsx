import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as flow from './connect.flow';
import * as options from './connect.options';
import * as otp from './otp-resend';
import * as signOut from '../signOut';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Render the actual sheet and its hooks. Only platform services, wallet
// providers, visual primitives and unrelated keyboard/export hooks are fakes.
async function sheet(method: 'email' | 'wallet' | null, ready = false, platform = 'android') {
  const calls: string[] = [];
  const privy = {
    isReady: true, isPrivyUser: !!method, authMethod: method, connected: ready, address: ready ? 'embedded-address' : null,
    identityEmail: method === 'email' ? 'alice@example.org' : null,
    linkedSolanaAddresses: ['example-wallet'],
    sendEmailOTP: async () => { calls.push('send'); },
    loginWithEmailOTP: async () => {
      privy.isPrivyUser = true;
      privy.authMethod = 'email';
      privy.identityEmail = 'alice@example.org';
    },
    waitForWallet: async () => { throw new Error('Wallet setup timed out'); },
    disconnect: async () => {
      calls.push('logout');
      privy.isPrivyUser = false;
      privy.connected = false;
      privy.address = null;
      privy.authMethod = null;
      privy.identityEmail = null;
    },
  };
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': jsxRuntime,
    'react-native': {
      Animated: { View: 'View', multiply: () => 0 }, Platform: { OS: platform },
      ...Object.fromEntries(['ActivityIndicator', 'Modal', 'Text', 'TextInput', 'ScrollView', 'Pressable', 'View'].map(k => [k, k])),
    },
    'react-native-svg': { default: 'Svg', Path: 'Path', Circle: 'Circle' },
    'react-native-keyboard-controller': { KeyboardAvoidingView: 'KeyboardAvoidingView' },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' }, 'expo-haptics': { notificationAsync: async () => {}, NotificationFeedbackType: { Success: 'success' } }, 'expo-clipboard': {},
    '@/theme': { semantic: { text: {} }, tokens: { colors: {} } },
    '@/features/chain/activation': { useChainActivation: () => ({ activate: async () => calls.push('active') }) },
    '@/features/chain/usePrivyEvmWallet': { usePrivyEvmWallet: () => ({ isProvisioned: privy.isPrivyUser, address: 'evm-address' }) },
    '@/features/polymarket/polymarketConnect': {},
    '@/hooks/useWallet': { useWallet: () => ({
      connected: privy.connected, address: privy.address, source: 'privy',
      connectExternal: async () => { calls.push('adapter'); return 'new-address'; },
    }) },
    '@/hooks/usePrivyWallet': { usePrivyWallet: () => privy },
    '@/hooks/usePrivySiws': { usePrivySiws: () => ({
      authenticate: async () => { calls.push(privy.isPrivyUser ? 'link' : 'login'); },
    }) },
    '@/features/wallet/signOut': signOut,
  };
  const prefix = '@/features/wallet/components/';
  for (const [name, module] of Object.entries({
    'connect.flow': flow, 'connect.options': options, 'otp-resend': otp,
    'ConnectionSheet.styles': { styles: {} }, useCopyAddress: { useCopyAddress: () => ({}) },
    useKeyboardLift: { useKeyboardLift: () => ({}) }, usePrivyExport: { usePrivyExport: () => ({}) },
  })) modules[prefix + name] = module;

  for (const name of ['useConnectFlow', 'useSheetDisconnect', 'useWalletSetup', 'useEmailOtp',
    'ConnectionSheetParts', 'ConnectionSheetSteps', 'ConnectionSheet']) {
    const fileName = name + (name.startsWith('Connection') ? '.tsx' : '.ts');
    const { outputText } = ts.transpileModule(readFileSync(new URL(fileName, import.meta.url), 'utf8'), {
      fileName, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    const exports = {};
    runInNewContext(outputText, {
      exports, Error, setInterval, clearInterval, require: (key: string) => {
        assert.ok(key in modules, key);
        return modules[key];
      },
    });
    modules[prefix + name] = exports;
  }

  const { ConnectionSheet } = modules[prefix + 'ConnectionSheet'] as { ConnectionSheet: React.ComponentType<Record<string, unknown>> };
  let tree!: ReactTestRenderer;
  const render = (visible: boolean) => (
    <ConnectionSheet visible={visible} chain="solana" onClose={() => calls.push('close')} />
  );
  await act(async () => { tree = create(render(true)); });
  const button = (label: string) => tree.root.findAll((node) => String(node.type) === 'Pressable'
    && (node.props.accessibilityLabel === label || node.findAll((child) => child.props.children === label).length > 0))[0];
  const input = (label: string) => tree.root.findByProps({ accessibilityLabel: label });
  return {
    calls, input, button,
    reopen: async () => {
      await act(async () => tree.update(render(false)));
      await act(async () => tree.update(render(true)));
    },
    tap: async (label: string) => act(async () => {
      const target = button(label);
      assert.ok(target && !target.props.disabled, label);
      target.props.onPress();
    }),
    close: () => act(async () => tree.unmount()),
  };
}

test('Android setup timeout offers logout immediately and reopening starts a fresh login', async () => {
  const s = await sheet(null);
  try {
    await act(async () => s.input('Email').props.onChangeText('alice@example.org'));
    await s.tap('Continue');
    await act(async () => s.input('Enter code').props.onChangeText('123456'));
    await s.tap('Verify');
    assert.ok(s.button('Try wallet again'));
    assert.ok(s.button('Log out'));
    assert.ok(s.button('Copy EVM address'));
    assert.equal(s.button('Copy Solana address'), undefined);
    assert.equal(s.button('Use another sign-in method'), undefined);
    await s.tap('Log out');
    assert.deepEqual(s.calls, ['send', 'logout', 'close']);
    await s.reopen();
    assert.equal(s.input('Email').props.value, '');
    assert.ok(s.button('Connect external wallet'));
    assert.equal(s.button('Log out'), undefined);
    await s.tap('Connect external wallet');
    assert.deepEqual(s.calls, ['send', 'logout', 'close', 'adapter', 'login', 'active', 'close']);
  } finally { await s.close(); }
});

for (const method of ['email', 'wallet'] as const) {
  test('restored ' + method + ' account without Solana can immediately log out', async () => {
    const s = await sheet(method);
    try {
      assert.equal(s.button('Use another sign-in method'), undefined);
      await s.tap('Log out');
      assert.deepEqual(s.calls, ['logout', 'close']);
    } finally { await s.close(); }
  });
}

test('connected Android account keeps logout confirmation and clears old wallet details', async () => {
  const s = await sheet('email', true);
  try {
    assert.ok(s.button('Copy Solana address'));
    assert.ok(s.button('Export / recovery'));
    assert.equal(s.button('Use another sign-in method'), undefined);
    await s.tap('Log out');
    assert.deepEqual(s.calls, []);
    await s.tap('Disconnect');
    assert.deepEqual(s.calls, ['logout', 'close']);
    await s.reopen();
    assert.ok(s.button('Connect external wallet'));
    assert.equal(s.input('Email').props.value, '');
    assert.equal(s.button('Copy Solana address'), undefined);
    assert.equal(s.button('Export / recovery'), undefined);
  } finally { await s.close(); }
});

test('web keeps its existing sign-in method shortcut', async () => {
  const s = await sheet('email', true, 'web');
  try {
    await s.tap('Use another sign-in method');
    assert.deepEqual(s.calls, ['logout']);
    assert.ok(s.button('Connect external wallet'));
    assert.equal(s.input('Email').props.value, '');
    assert.equal(s.button('Copy Solana address'), undefined);
    assert.equal(s.button('Export / recovery'), undefined);
  } finally { await s.close(); }
});
