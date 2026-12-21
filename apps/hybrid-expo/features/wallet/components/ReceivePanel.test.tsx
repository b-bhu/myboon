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
const sol = '11111111111111111111111111111111';
const evm = '0x1234567890abcdef1234567890abcdef12345678';

function host(name: string) {
  const Component = React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => {
    React.useImperativeHandle(ref, () => ({}));
    return React.createElement(name, props, props.children as React.ReactNode);
  });
  Component.displayName = name;
  return Component;
}

function loadPanel(setStringAsync: (value: string) => Promise<boolean>) {
  const source = ts.transpileModule(readFileSync(new URL('./ReceivePanel.tsx', import.meta.url), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: { ReceivePanel?: React.ComponentType<Record<string, unknown>> } = {};
  const View = host('View'),
    Text = host('Text'),
    Pressable = host('Pressable');
  const QRCode = host('QRCode'),
    SegmentedControl = host('Segments'),
    ChainMark = host('ChainMark');
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': { Pressable, StyleSheet: { create: (value: unknown) => value }, Text, View },
    '@expo/vector-icons/MaterialIcons': { __esModule: true, default: host('Icon') },
    'react-native-qrcode-svg': { __esModule: true, default: QRCode },
    'expo-clipboard': { setStringAsync },
    'expo-haptics': { notificationAsync: async () => {}, NotificationFeedbackType: { Success: 'success' } },
    '@/features/chain/chain.contract': {},
    '@/theme': {
      tokens: {
        colors: {
          walletCore: '#123',
          viridian: '#0f0',
          accent: '#fa0',
          borderMuted: '#345',
          ground: '#234',
          lift: '#456',
          bone: '#fff',
          textDim: '#888',
        },
      },
    },
    '@/components/ui/SegmentedControl': { __esModule: true, default: SegmentedControl },
    '@/features/wallet/WalletSheetProvider': { useWalletSheet: () => ({ open: () => {} }) },
    '@/features/swap/swap.theme': {
      swapTheme: {
        composerRadius: 12,
        navy: '#123',
        border: '#345',
        card: '#234',
        dim: '#888',
        positive: '#0f0',
      },
    },
    '../send-address': { SOLANA_ADDRESS_PATTERN: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ },
    '@/features/wallet/components/ChainMarks': { ChainMark },
    '@/features/wallet/components/receive-panel-state': {
      receivePanelState: ({
        chain,
        solanaAddress,
        evmAddress,
        activeChains,
      }: {
        chain: string;
        solanaAddress: string | null;
        evmAddress: string | null;
        activeChains: string[];
      }) => {
        const address = chain === 'solana' ? solanaAddress : evmAddress;
        return address && activeChains.includes(chain)
          ? 'connected'
          : chain === 'evm' && activeChains.includes(chain)
            ? 'dormant-evm'
            : 'not-connected';
      },
      receivePanelCopy: (chain: string) =>
        chain === 'solana'
          ? {
              strip: ['Solana address · SOL and SPL tokens', 'Send only Solana tokens to this address'],
              copyLabel: 'Copy Solana address',
            }
          : {
              strip: ['One address for all EVM chains', 'Send only EVM tokens to this address'],
              copyLabel: 'Copy EVM address',
            },
    },
  };
  runInNewContext(
    source,
    {
      exports,
      React,
      require: (name: string) => (name in mocks ? mocks[name] : require(name)),
      setTimeout,
      clearTimeout,
    },
    { filename: 'ReceivePanel.fixture.js' },
  );
  return exports.ReceivePanel!;
}

function qrValue(tree: ReactTestRenderer) {
  return tree.root.findAllByType('QRCode' as never)[0]?.props.value;
}
function button(tree: ReactTestRenderer, label: string) {
  return tree.root.findByProps({ accessibilityLabel: label });
}
function text(tree: ReactTestRenderer, value: string) {
  return (
    tree.root.findAll((node) => {
      const children = node.props.children;
      return (
        String(node.type) === 'Text' &&
        (Array.isArray(children) ? children.join('') === value : children === value)
      );
    }).length > 0
  );
}

test('Solana and EVM show and copy the exact address encoded by their QR', async () => {
  const copied: string[] = [];
  const Panel = loadPanel(async (value) => {
    copied.push(value);
    return true;
  });
  let tree!: ReactTestRenderer;
  const props = { solanaAddress: sol, evmAddress: evm, chains: ['solana', 'evm'] };
  await act(async () => {
    tree = create(React.createElement(Panel, props));
  });
  assert.equal(qrValue(tree), sol);
  await act(async () => {
    await button(tree, 'Copy Solana address').props.onPress();
  });
  assert.deepEqual(copied, [sol]);
  await act(async () => {
    tree.root.findByType('Segments' as never).props.onValueChange('evm');
  });
  assert.equal(qrValue(tree), evm);
  await act(async () => {
    await button(tree, 'Copy EVM address').props.onPress();
  });
  assert.deepEqual(copied, [sol, evm]);
  await act(async () => tree.unmount());
});

test('a pending old-address copy cannot mark the new network as copied', async () => {
  let resolve!: (value: boolean) => void;
  const Panel = loadPanel(
    () =>
      new Promise<boolean>((done) => {
        resolve = done;
      }),
  );
  let tree!: ReactTestRenderer;
  const props = { solanaAddress: sol, evmAddress: evm, chains: ['solana', 'evm'] };
  await act(async () => {
    tree = create(React.createElement(Panel, props));
  });
  await act(async () => {
    button(tree, 'Copy Solana address').props.onPress();
  });
  await act(async () => {
    tree.root.findByType('Segments' as never).props.onValueChange('evm');
  });
  resolve(true);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(qrValue(tree), evm);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'Address copied' }).length, 0);
  assert.ok(button(tree, 'Copy EVM address'));
  await act(async () => tree.unmount());
});

test('a pending copy cannot mark a replacement account address as copied', async () => {
  let resolve!: (value: boolean) => void;
  const Panel = loadPanel(
    () =>
      new Promise<boolean>((done) => {
        resolve = done;
      }),
  );
  let tree!: ReactTestRenderer;
  const props = { solanaAddress: sol, evmAddress: evm, chains: ['solana', 'evm'] };
  await act(async () => {
    tree = create(React.createElement(Panel, props));
  });
  await act(async () => {
    button(tree, 'Copy Solana address').props.onPress();
  });
  const replacement = '22222222222222222222222222222222';
  await act(async () => {
    tree.update(React.createElement(Panel, { ...props, solanaAddress: replacement }));
  });
  resolve(true);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(qrValue(tree), replacement);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'Address copied' }).length, 0);
  await act(async () => tree.unmount());
});

test('clipboard failure offers a retry message without changing the address', async () => {
  const Panel = loadPanel(async () => {
    throw new Error('clipboard unavailable');
  });
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(
      React.createElement(Panel, { solanaAddress: sol, evmAddress: evm, chains: ['solana', 'evm'] }),
    );
  });
  await act(async () => {
    await button(tree, 'Copy Solana address').props.onPress();
  });
  assert.equal(qrValue(tree), sol);
  assert.ok(text(tree, 'Copy failed · Retry'));
  await act(async () => tree.unmount());
});

test('dormant EVM clears copy feedback and exposes no QR or copy action', async () => {
  const Panel = loadPanel(async () => true);
  let tree!: ReactTestRenderer;
  const props = { solanaAddress: sol, evmAddress: null, chains: ['solana', 'evm'] };
  await act(async () => {
    tree = create(React.createElement(Panel, props));
  });
  await act(async () => {
    await button(tree, 'Copy Solana address').props.onPress();
  });
  assert.ok(text(tree, 'Address copied'));
  await act(async () => {
    tree.root.findByType('Segments' as never).props.onValueChange('evm');
  });
  assert.equal(qrValue(tree), undefined);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'Copy EVM address' }).length, 0);
  assert.ok(text(tree, 'EVM is not set up yet'));
  await act(async () => tree.unmount());
});
