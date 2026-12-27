import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

import * as format from '@/lib/format';
import { tokens } from '@/theme/tokens';
import type { ShortcutSection } from './types';

const end = Date.now() + 24 * 60 * 60_000;
const bitcoin = {
  id: 'polymarket:bitcoin-above-44k', slug: 'bitcoin-above-44k', label: 'Bitcoin above $44,000?',
  end, yes: 0.66, no: 0.345, volume24h: 12000,
};
const solana = {
  ...bitcoin, id: 'polymarket:solana-above-55', slug: 'solana-above-55', label: 'Solana above $55?', volume24h: 15000,
};

test('fetches only when active, defaults to one and all three taps open the exact binary detail', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const code = ts.transpileModule(readFileSync(new URL('./polymarket.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  const routes: { pathname: string; params: { slug: string } }[] = [];
  const signals: AbortSignal[] = [];
  const mocks: Record<string, unknown> = {
    react: React,
    'expo-router': { useRouter: () => ({ push: (route: typeof routes[number]) => routes.push(route) }) },
    'react-native': {
      Platform: { OS: 'ios' }, Pressable: 'Button', Text: 'Text', View: 'View', StyleSheet: { create: (v: unknown) => v },
      useWindowDimensions: () => ({ width: 340 }),
    },
    'react-native-svg': { __esModule: true, default: 'Svg', Path: 'Path' },
    '@/theme': { tokens },
    '@/lib/format': format,
    './polymarket-markets': {
      loadPredictions(ids: string[], signal: AbortSignal) {
        signals.push(signal);
        return Promise.resolve({ markets: [solana, bitcoin] });
      },
    },
  };
  const exports = {} as typeof import('./polymarket');
  runInNewContext(code, { exports, React, AbortController, setTimeout, clearTimeout, require: (id: string) => mocks[id] });
  function Screen({ active, all }: { active: boolean; all?: boolean }) {
    const section: ShortcutSection = exports.usePolymarketShortcuts(active);
    return section.render(all ? section.options.map(item => item.id) : section.defaults);
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Screen, { active: false })); });
  try {
    assert.equal(signals.length, 0);
    await act(async () => tree.update(React.createElement(Screen, { active: true })));
    const buttons = () => tree.root.findAllByType('Button' as never);
    assert.equal(buttons().length, 3);
    assert.match(buttons()[0].props.accessibilityLabel, /Solana.*66%.*\$15\.0K 24h volume/);
    await act(async () => tree.update(React.createElement(Screen, { active: true, all: true })));
    assert.equal(buttons().length, 6);
    assert.match(buttons()[5].props.accessibilityLabel, /No at 34.5 cents/);
    for (const button of buttons().slice(3)) button.props.onPress();
    assert.equal(routes.length, 3);
    for (const route of routes) {
      assert.equal(route.pathname, '/markets/polymarket/market/[slug]');
      assert.equal(route.params.slug, bitcoin.slug);
    }
  } finally {
    await act(async () => tree.unmount());
  }
  assert(signals[0].aborted);
});
