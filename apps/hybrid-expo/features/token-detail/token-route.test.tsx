import { creditFixture } from '../../components/market-credit.fixture';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as state from './state';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function load(path: string, mocks: Record<string, unknown>) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } });
  const exports: Record<string, unknown> = {};
  runInNewContext(outputText, { React, AbortController, URLSearchParams, exports, require: (id: string) => mocks[id] });
  return exports;
}

test('public token panels load independently, retry locally and ignore late reads after switching', async () => {
  const params = { mint: 'So11111111111111111111111111111111111111112' };
  const wallet = { address: 'private-A', connected: false };
  const calls: string[] = [];
  let finish!: () => void;
  let back = 0;
  const mocks: Record<string, unknown> = {
    '@/components/MarketCredit': creditFixture(),
    react: React, './state': state, '@/features/token-detail/state': state,
    'react-native': { View: 'View', Pressable: 'Pressable', Text: 'Text', ScrollView: 'ScrollView',
      StyleSheet: { create: (s: unknown) => s } },
    'react-native-svg': {}, 'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
    'expo-router': { Stack: { Screen: 'Screen' }, useLocalSearchParams: () => params,
      useRouter: () => ({ canGoBack: () => true, back: () => back++ }) },
    '@/hooks/useWallet': { useWallet: () => wallet },
    '@/features/wallet/app-view/WalletPosition': { WalletPosition: 'Position' },
    '@/features/token-detail/TokenConnections': { TokenConnections: 'Connections' },
    '@/theme': { semantic: { background: {}, border: {}, text: {} }, tokens: { colors: {} } },
    '@/lib/api': { resolveApiBaseUrl: () => '', fetchWithTimeout: async (path: string) => {
      calls.push(path);
      const part = path.split('part=')[1];
      if (!part) return { status: 503 };
      const data = { mint: params.mint, part, source: 'Data by CoinGecko', fetchedAt: 123, stale: part === 'concentration',
        rows: part === 'traders' ? [{ name: 'Late trader', value: '$9' }] : [] };
      if (part === 'traders') await new Promise<void>(resolve => { finish = resolve; });
      return { ok: true, json: async () => data };
    } },
  };
  mocks['./TokenChecks'] = mocks['@/features/token-detail/TokenChecks'] = load('./TokenChecks.tsx', mocks);
  mocks['@/features/token-detail/TokenOverview'] = load('./TokenOverview.tsx', mocks);
  const Route = load('../../app/token/[mint].tsx', mocks).default as React.ComponentType;
  let view!: ReactTestRenderer;
  await act(async () => { view = create(<Route />); });
  const positions = () => view.root.findAllByType('Position' as never).map(node => node.props.solana);
  const labels = () => view.root.findAllByType('Text' as never).map(node => node.children.join(''));
  const press = (label: string) => act(async () => {
    view.root.findAllByType('Pressable' as never).find(node =>
      node.findAllByType('Text' as never).some(text => text.children.join('').includes(label)))!.props.onPress();
  });
  assert.deepEqual(positions(), []);
  assert.equal(calls.length, 2);
  assert.ok(labels().includes('Unavailable · Retry'));
  await press('Verify mint');
  assert.ok(labels().includes(params.mint));
  await press('Holder trend');
  await press('Ownership concentration');
  assert.equal(labels().filter(label => label === 'No observations · Retry').length, 2);
  // Overview and the two expanded checks form two independent groups.
  assert.equal(labels().filter(label => label === 'Powered by Coingecko API').length, 2);
  await press('Stale data');
  assert.equal(calls.length, 5);
  assert.ok(calls.at(-1)?.endsWith('part=concentration'));
  await press('Top traders');
  assert.ok(labels().includes('Loading…'));
  wallet.connected = true;
  await act(async () => view.update(<Route />));
  assert.deepEqual(positions(), ['private-A']);
  wallet.address = 'private-B';
  params.mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  await act(async () => view.update(<Route />));
  await act(async () => finish());
  assert.deepEqual(positions(), ['private-B']);
  assert.ok(!labels().includes('Late trader'));
  assert.equal(calls.length, 8);
  assert.ok(calls.every(path => !path.includes('private-')));
  wallet.connected = false;
  await act(async () => view.update(<Route />));
  assert.deepEqual(positions(), []);
  params.mint = 'A'.repeat(32);
  await act(async () => view.update(<Route />));
  assert.ok(labels().includes('Invalid mint'));
  assert.equal(calls.length, 8);
  await press('Back');
  assert.equal(back, 1);
  await act(async () => view.unmount());
});
