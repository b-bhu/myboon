import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url);

function host(name: string) {
  const Component = React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => {
    React.useImperativeHandle(ref, () => ({}));
    return React.createElement(name, props, props.children as React.ReactNode);
  });
  Component.displayName = name;
  return Component;
}

export function loadReceivePanel(
  clipboard: object,
  notificationAsync: () => Promise<void> = async () => {},
  AppState = {
    currentState: 'active',
    addEventListener: (_name: string, _fn: (state: string) => void) => ({ remove() {} }),
  },
  clock: { setTimeout: unknown; clearTimeout: unknown } = { setTimeout, clearTimeout },
) {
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
    'react-native': { AppState, Platform: { OS: 'android' }, Pressable, StyleSheet: { create: (value: unknown) => value }, Text, View },
    '@expo/vector-icons/MaterialIcons': { __esModule: true, default: host('Icon') },
    'react-native-qrcode-svg': { __esModule: true, default: QRCode },
    'expo-clipboard': clipboard,
    'expo-haptics': { notificationAsync, NotificationFeedbackType: { Success: 'success' } },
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
    '../send-address': require('../send-address'),
    '@/features/wallet/components/ChainMarks': { ChainMark },
    '@/features/wallet/components/receive-panel-state': require('./receive-panel-state'),
  };
  runInNewContext(
    source,
    {
      exports,
      React,
      require: (name: string) => (name in mocks ? mocks[name] : require(name)),
      ...clock,
    },
    { filename: 'ReceivePanel.fixture.js' },
  );
  return exports.ReceivePanel!;
}
