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
import * as entryOptions from './connect.options';
import * as otp from './otp-resend';
import * as signOut from '../signOut';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Render the actual sheet and its hooks. Only platform services, wallet
// providers, visual primitives and unrelated keyboard/export hooks are fakes.
async function sheet(method: 'email' | 'wallet' | null, ready = false, platform = 'android', options: {
  recoverSolana?: boolean;
  recoverEvm?: boolean;
  missingEvm?: boolean;
  failLogout?: boolean;
  externalAddress?: string;
  adapterError?: string;
  invalidOtp?: boolean;
} = {}) {
  const calls: string[] = [];
  const privy = {
    isReady: true, isPrivyUser: !!method, authMethod: method, needsRecovery: options.recoverSolana,
    connected: ready && method === 'email', address: ready && method === 'email' ? 'embedded-address' : null,
    identityEmail: method === 'email' ? 'alice@example.org' : null,
    linkedSolanaAddresses: ['example-wallet'],
    sendEmailOTP: async () => { calls.push('send'); },
    loginWithEmailOTP: async () => {
      if (options.invalidOtp) throw new Error('Code expired');
      privy.isPrivyUser = true;
      privy.authMethod = 'email';
      privy.identityEmail = 'alice@example.org';
    },
    waitForWallet: async () => {
      if (!options.recoverSolana) throw new Error('Wallet setup timed out');
      calls.push('restore-solana');
      privy.connected = true;
      privy.address = 'restored-solana-address';
    },
    disconnect: async () => {
      calls.push('logout');
      if (options.failLogout) throw new Error('Logout unavailable');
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
      StyleSheet: { create: (value: unknown) => value }, Animated: { View: 'View', multiply: () => 0 }, Platform: { OS: platform },
      ...Object.fromEntries(['ActivityIndicator', 'Modal', 'Text', 'TextInput', 'ScrollView', 'Pressable', 'View'].map(k => [k, k])),
    },
    'react-native-svg': { default: 'Svg', Path: 'Path', Circle: 'Circle', Rect: 'Rect', Defs: 'Defs', SvgXml: 'SvgXml', LinearGradient: 'Gradient', Stop: 'Stop' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    'react-native-keyboard-controller': { KeyboardAvoidingView: 'KeyboardAvoidingView' },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' }, 'expo-haptics': { notificationAsync: async () => {}, NotificationFeedbackType: { Success: 'success' } }, 'expo-clipboard': {
      setStringAsync: async (address: string) => { calls.push('copy:' + address); return true; },
      getStringAsync: async () => '123456',
    },
    '@/theme': { semantic: { text: {} }, tokens: { colors: {} } },
    '@/features/chain/activation': { useChainActivation: () => ({ activate: async () => calls.push('active') }) },
    '@/features/chain/usePrivyEvmWallet': { usePrivyEvmWallet: () => ({
      isProvisioned: privy.isPrivyUser && !options.recoverEvm && !options.missingEvm,
      address: '0x1234567890abcdef', needsRecovery: options.recoverEvm,
      provision: async () => {
        calls.push(options.recoverEvm ? 'restore-evm' : 'setup-evm');
        options.recoverEvm = false;
        options.missingEvm = false;
      },
    }) },
    '@/features/polymarket/polymarketConnect': {},
    '@/hooks/useWallet': { useWallet: () => ({
      connected: ready || privy.connected, address: options.externalAddress ?? privy.address,
      source: options.externalAddress ? 'mwa' : 'privy',
      connectExternal: async () => {
        calls.push('adapter');
        if (options.adapterError) throw new Error(options.adapterError);
        return 'new-address';
      },
      disconnectMwa: async () => { calls.push('discard'); },
    }) },
    '@/hooks/usePrivyWallet': { usePrivyWallet: () => privy },
    '@/hooks/usePrivySiws': { usePrivySiws: () => ({
      authenticate: async () => { calls.push(privy.isPrivyUser ? 'link' : 'login'); },
    }) },
    '@/features/wallet/signOut': signOut,
  };
  const prefix = '@/features/wallet/components/';
  for (const [name, module] of Object.entries({
    'connect.flow': flow, 'connect.options': entryOptions, 'otp-resend': otp,
    ChainMarks: { SOLANA_MARK_SVG: 'solana' },
    'ConnectionSheet.styles': { styles: {} },
    useKeyboardLift: { useKeyboardLift: () => ({}) }, usePrivyExport: { usePrivyExport: () => ({}) },
  })) modules[prefix + name] = module;

  for (const name of ['useCopyAddress', 'useConnectFlow', 'useSheetDisconnect', 'useWalletSetup', 'useEmailOtp',
    'ConnectionAccount', 'ConnectionSheetParts', 'ConnectionSheetSteps', 'ConnectionSheet']) {
    const fileName = name + (name.startsWith('Connection') ? '.tsx' : '.ts');
    const { outputText } = ts.transpileModule(readFileSync(new URL(fileName, import.meta.url), 'utf8'), {
      fileName, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    });
    const exports = {};
    runInNewContext(outputText, {
      exports, Error, setInterval, clearInterval, setTimeout, clearTimeout, require: (key: string) => {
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
    text: (value: string) => tree.root.findAll((node) => node.props.children === value).length > 0,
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
    assert.ok(s.button('Export & recovery'));
    assert.equal(s.button('Use another sign-in method'), undefined);
    await s.tap('Log out');
    assert.deepEqual(s.calls, []);
    await s.tap('Cancel');
    assert.deepEqual(s.calls, []);
    await s.tap('Log out');
    await s.tap('Log out');
    assert.deepEqual(s.calls, ['logout', 'close']);
    await s.reopen();
    assert.ok(s.button('Connect external wallet'));
    assert.equal(s.input('Email').props.value, '');
    assert.equal(s.button('Copy Solana address'), undefined);
    assert.equal(s.button('Export & recovery'), undefined);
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
    assert.equal(s.button('Export & recovery'), undefined);
  } finally { await s.close(); }
});

test('copy takes the full EVM address and leaves Solana recovery actionable', async () => {
  const s = await sheet('email', false, 'android', { recoverSolana: true });
  try {
    assert.ok(s.text('0x12…cdef'));
    assert.equal(s.button('Copy Solana address'), undefined);
    await s.tap('Copy EVM address');
    assert.ok(s.text('Copied'));
    assert.ok(s.text('Restore needed'));
    await s.tap('Restore wallet');
    assert.deepEqual(s.calls, ['copy:0x1234567890abcdef', 'restore-solana', 'active', 'close']);
  } finally { await s.close(); }
});

test('restoring EVM from the Solana account keeps the original sheet and activation', async () => {
  const s = await sheet('email', true, 'android', { recoverEvm: true });
  try {
    assert.ok(s.button('Copy Solana address'));
    assert.equal(s.button('Copy EVM address'), undefined);
    await s.tap('Restore wallet');
    assert.deepEqual(s.calls, ['restore-evm']);
    assert.ok(s.button('Copy EVM address'));
    assert.ok(s.button('Copy Solana address'));
    assert.equal(s.button('Restore wallet'), undefined);
  } finally { await s.close(); }
});

test('external account can copy both ready addresses without an export action', async () => {
  const s = await sheet('wallet', true, 'android', { externalAddress: 'example-wallet' });
  try {
    assert.ok(s.button('Copy EVM address'));
    await s.tap('Copy Solana address');
    assert.deepEqual(s.calls, ['copy:example-wallet']);
    assert.equal(s.button('Export & recovery'), undefined);
  } finally { await s.close(); }
});

test('reconnect discards a mismatched wallet before sign-in and keeps logout available', async () => {
  const s = await sheet('wallet');
  try {
    await s.tap('Reconnect wallet');
    assert.deepEqual(s.calls, ['adapter', 'discard']);
    assert.ok(s.text('Choose the Solana wallet you signed in with.'));
    assert.equal(s.button('Copy Solana address'), undefined);
    assert.ok(s.button('Reconnect wallet'));
    assert.ok(s.button('Log out'));
  } finally { await s.close(); }
});

for (const adapterError of ['User cancelled', 'Unavailable']) {
  test('external approval can be retried after ' + adapterError, async () => {
    const s = await sheet(null, false, 'android', { adapterError });
    try {
      await s.tap('Connect external wallet');
      assert.ok(s.button('Try again'));
      await s.tap('Back to sign-in');
      assert.ok(s.button('Connect external wallet'));
      assert.deepEqual(s.calls, ['adapter']);
      assert.ok(s.input('Email'));
    } finally { await s.close(); }
  });
}

test('connected logout failure leaves retry or cancel available', async () => {
  const s = await sheet('email', true, 'android', { failLogout: true });
  try {
    await s.tap('Log out');
    await s.tap('Log out');
    assert.deepEqual(s.calls, ['logout']);
    assert.ok(s.button('Log out'));
    await s.tap('Cancel');
    assert.equal(s.text('Could not disconnect. Please try again.'), false);
    assert.ok(s.button('Copy Solana address'));
  } finally { await s.close(); }
});

test('OTP rejects partial codes, preserves same-email drafts and resets for a new recipient', async () => {
  const s = await sheet(null, false, 'android', { invalidOtp: true });
  try {
    const type = (label: string, value: string) => act(async () => s.input(label).props.onChangeText(value));
    await type('Email', 'wrong');
    await s.tap('Continue');
    assert.ok(s.text('Enter a valid email address.'));
    await type('Email', 'a@example.org');
    await s.tap('Continue');
    await type('Enter code', '123');
    assert.ok(s.button('Verify').props.disabled);
    await s.tap('Paste');
    await s.tap('Verify');
    assert.ok(s.text('Code expired'));
    await s.tap('Back');
    await s.tap('Continue');
    assert.equal(s.input('Enter code').props.value, '123456');
    await s.tap('Back');
    await type('Email', 'b@example.org');
    await s.tap('Continue');
    assert.equal(s.input('Enter code').props.value, '');
    assert.deepEqual(s.calls, ['send', 'send']);
  } finally { await s.close(); }
});

test('only an embedded account offers secondary EVM creation on the Solana sheet', async () => {
  const email = await sheet('email', true, 'android', { missingEvm: true });
  try {
    assert.equal(email.button('Copy EVM address'), undefined);
    await email.tap('Finish EVM setup');
    assert.deepEqual(email.calls, ['setup-evm']);
    assert.ok(email.button('Copy EVM address'));
  } finally { await email.close(); }
  const external = await sheet('wallet', true, 'android', { missingEvm: true, externalAddress: 'example-wallet' });
  try {
    assert.ok(external.button('Copy Solana address'));
    assert.equal(external.button('Finish EVM setup'), undefined);
    assert.equal(external.button('Copy EVM address'), undefined);
  } finally { await external.close(); }
});
