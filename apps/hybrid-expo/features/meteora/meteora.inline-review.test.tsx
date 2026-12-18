import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as reviewRows from './meteora.review-rows';
import * as balances from './meteora.wallet-balances';
import type { MeteoraPositionReviewStepProps } from './components/MeteoraPositionReviewStep';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mocks: Record<string, unknown> = {
  react: React,
  'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: (s: unknown) => s } },
  '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
  '@/features/markets/action/SwipeToConfirm': { SwipeToConfirm: 'Swipe' },
  '@/features/meteora/meteora.theme': { METEORA_COLORS: {} },
  '@/features/meteora/meteora.review-rows': reviewRows,
  '@/lib/format': { NO_DATA: '—' },
  '../meteora.wallet-balances': balances,
};
const source = readFileSync(new URL('./components/MeteoraPositionReviewStep.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
} });
const loaded = {} as typeof import('./components/MeteoraPositionReviewStep');
runInNewContext(outputText, { React, exports: loaded, require: (id: string) => mocks[id] });
const { MeteoraPositionReviewStep } = loaded;
const content = (view: ReactTestRenderer) => view.root.findAllByType('Text' as never)
  .flatMap(node => node.children.filter(child => typeof child === 'string')).join('');

function fixture(setup = '0') {
  return {
    pool: { tokenX: { symbol: 'SOL' }, tokenY: { symbol: 'USDC' } },
    preview: {
      currentPrice: '50', executableMinPrice: '40', executableMaxPrice: '60',
      binCount: 70, transactionCount: 1, liquiditySlippageBps: 100, warnings: [],
      reviewedCosts: { complete: true, maximumNetworkFeeLamports: '5000', tokenAccountRentLamports: '0',
        binArrayRentLamports: setup, bitmapExtensionRentLamports: '0' },
      costs: [{ label: 'Position extension rent', value: '0 SOL', refundable: true }],
    },
    amountX: '0.1', amountY: '5', strategy: 'spot', comesBack: '0.04',
    inline: true, addMode: false, confirmDisabled: false, onConfirm() {}, onBack() {},
  } as unknown as MeteoraPositionReviewStepProps;
}

test('compact footer keeps the swipe available and moves zero costs and execution terms to Details', async () => {
  let view!: ReactTestRenderer;
  await act(() => { view = create(<MeteoraPositionReviewStep {...fixture()} />); });
  assert.match(content(view), /Deposit .*10 USDC.*0.000005 SOL.*Refundable rent.*0.04 SOL.*0.1 SOL \+ 5 USDC/);
  assert.doesNotMatch(content(view), /Nonrefundable|extension rent|Slippage/);
  assert.equal(view.root.findByType('Swipe' as never).props.disabled, false);
  await act(() => view.root.findByProps({ accessibilityLabel: 'Deposit details' }).props.onPress());
  assert.match(content(view), /Range.*Spot.*70 bins.*Slippage · transactions.*1% · 1.*Position extension rent/);
  await act(() => view.unmount());
});

test('nonzero setup remains visible and add funds retains its separate review', async () => {
  let view!: ReactTestRenderer;
  await act(() => { view = create(<MeteoraPositionReviewStep {...fixture('1')} confirmDisabled />); });
  assert.match(content(view), /Nonrefundable setup · 0.000000001 SOL/);
  assert.equal(view.root.findByType('Swipe' as never).props.disabled, true);
  await act(() => view.update(<MeteoraPositionReviewStep {...fixture()} inline={false} addMode />));
  assert.match(content(view), /Review.*You put in.*Range.*Shape/);
  assert.doesNotMatch(content(view), /Details|Nonrefundable/);
  await act(() => view.unmount());
});
