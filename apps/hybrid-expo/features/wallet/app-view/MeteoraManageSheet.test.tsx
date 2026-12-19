import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as manage from './meteora-manage';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { outputText } = ts.transpileModule(readFileSync(new URL('./MeteoraManageSheet.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
});

async function mount() {
  const timers = new Map<number, () => void>();
  const pool = { address: 'pool', pair: 'A/B', approvedByMeteora: true,
    tokenX: { address: 'A', symbol: 'A' }, tokenY: { address: 'B', symbol: 'B' } };
  const freshness = { state: 'fresh' };
  let reads = 0;
  let sent = 0;
  let changed = 0;
  let expired = false;
  let finish!: (result: object) => void;
  const review = async () => ({
    preview: { removeBps: 10000 },
    estimate: { asOf: new Date(expired ? 0 : Date.now()).toISOString(), tokenDeltas: { A: String(++reads) },
      mintDecimals: { A: 0 }, networkLamports: '10000000', rentReturnedLamports: '20000000', rentRequiredLamports: '0' },
  });
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Button', Modal: 'Modal', ScrollView: 'Scroll',
      KeyboardAvoidingView: 'Keyboard', ActivityIndicator: 'Spinner', Platform: {}, StyleSheet: { create: (s: unknown) => s } },
    'react-native-safe-area-context': { SafeAreaView: 'Safe' },
    '@/theme': { tokens: { colors: {} }, semantic: { background: {}, sentiment: {}, text: {} } },
    '@/hooks/useWallet': { useWallet: () => ({ connected: true, address: 'wallet' }) },
    '@/features/meteora/components/MeteoraBack': { MeteoraBack: 'Back' },
    '@/features/meteora/components/position-icons': { PairIcons: 'Pair', PositionTokenIcon: 'Icon' },
    '@/features/markets/action/SwipeToConfirm': { SwipeToConfirm: 'Swipe' },
    '@/features/meteora/components/MeteoraTransactionProgress': { MeteoraTransactionProgress: 'Progress' },
    '@/features/meteora/meteora.form-execution': { meteoraPhaseTwoAdapter: {} },
    '@/features/meteora/meteora.position-actions': { meteoraPositionActionsAdapter: {
      executeRemove: async () => {
        if (++sent === 1) throw new Error('Position estimate changed or expired. Review the updated amounts.');
        return new Promise(resolve => { finish = resolve; });
      },
    } },
    '@/features/meteora/meteora.position-sync': { meteoraPositionSync: { managed: () => changed++ } },
    '@/features/wallet/wallet.refresh': { notifyWalletDataChanged() {} },
    '@/features/swap/swap.api': { fetchTokenPrices: async () => ({ prices: [
      { mint: 'A', usdPrice: 5 }, { mint: manage.wrappedSol, usdPrice: 100 },
    ] }) },
    '@myboon/shared/meteora': { meteoraPreparationErrorMessage: (e: Error) => e.message },
    './meteora-positions-view': { rangeLabel: () => '', shortPosition: () => '' },
    './MeteoraPositionDetail': { dollars: (n: number) => '$' + n.toFixed(2) },
    './useMeteoraPool': { useMeteoraPool: () => ({ pool, freshness }) },
    './meteora-manage': { ...manage, buildMeteoraPrepareContext: () => ({}), reviewManage: review },
  };
  const loaded = {} as typeof import('./MeteoraManageSheet');
  runInNewContext(outputText, { React, exports: loaded, require: (id: string) => mocks[id],
    setTimeout(callback: () => void, ms: number) { timers.set(ms, callback); return ms; },
    clearTimeout(ms: number) { timers.delete(ms); },
  });
  let tree!: ReactTestRenderer;
  const props = { position: { address: 'position', poolAddress: 'pool' } as never, walletAddress: 'wallet',
    onChanged() {}, onClose() {}, stale: false };
  await act(() => { tree = create(<loaded.MeteoraManageSheet {...props} />); });
  const next = () => act(async () => {
    const [ms, fire] = [...timers.entries()][0];
    timers.delete(ms);
    fire();
  });
  await next();
  return { tree, next, timers, props, Sheet: loaded.MeteoraManageSheet,
    expireResponses: () => { expired = true; }, finish: (state = 'confirmed') => finish({ state, message: 'Check position.' }),
    counts: () => ({ reads, sent, changed }),
    swipe: () => tree.root.findByType('Swipe' as never),
    text: () => tree.root.findAllByType('Text' as never).map(node => node.children.join('')).join(' '),
  };
}

test('Close separates rent, keeps the review mounted and requires a fresh swipe after expiry and changed amounts', async () => {
  const ui = await mount();
  const swipe = ui.swipe();
  assert.equal(swipe.props.label, 'Swipe to claim and close');
  assert.match(ui.text(), /Position \+ fees \$5.00.*Rent back \$2.00.*To your wallet.*≈ \$6.00/);
  const staleComplete = swipe.props.onComplete;
  await ui.next();
  assert.equal(ui.swipe(), swipe);
  assert.equal(swipe.props.disabled, true);
  assert.equal(swipe.props.label, 'Updating estimate…');
  assert.match(ui.text(), /≈ \$6.00/);
  await act(async () => staleComplete());
  assert.equal(ui.counts().sent, 0);
  await ui.next();
  assert.equal(swipe.props.disabled, false);
  await act(async () => swipe.props.onComplete());
  assert.equal(swipe.props.disabled, true);
  assert.match(ui.text(), /≈ \$11.00/);
  await ui.next();
  assert.match(ui.text(), /Amounts updated.*≈ \$16.00/);
  assert.deepEqual(ui.counts(), { reads: 3, sent: 1, changed: 0 });
  await act(async () => { swipe.props.onComplete(); swipe.props.onComplete(); });
  assert.equal(ui.tree.root.findByType('Progress' as never).props.completed, false);
  assert.equal(ui.swipe(), swipe);
  assert.match(ui.text(), /3 A/);
  await act(async () => ui.finish());
  await act(() => ui.tree.update(<ui.Sheet {...ui.props} stale />));
  assert.equal(ui.tree.root.findByType('Progress' as never).props.completed, true);
  assert.match(ui.text(), /≈ \$16.00/);
  assert.deepEqual(ui.counts(), { reads: 3, sent: 2, changed: 1 });
  await act(() => ui.tree.unmount());
});

test('an already expired replacement stops with a manual retry and no signing', async () => {
  const ui = await mount();
  ui.expireResponses();
  await ui.next();
  await ui.next();
  assert.equal(ui.timers.size, 0);
  assert.equal(ui.swipe().props.disabled, true);
  assert.match(ui.text(), /Estimate expired.*Retry.*≈ \$6.00/);
  assert.deepEqual(ui.counts(), { reads: 2, sent: 0, changed: 0 });
  await act(() => ui.tree.unmount());
});

for (const state of ['submitted', 'partial', 'syncing']) {
  test(state + ' keeps the swipe locked without claiming completion', async () => {
    const ui = await mount();
    await act(async () => ui.swipe().props.onComplete());
    await ui.next();
    await act(async () => ui.swipe().props.onComplete());
    await act(async () => ui.finish(state));
    assert.equal(ui.swipe().props.disabled, true);
    assert.equal(ui.timers.size, 0);
    assert.match(ui.text(), /Close and check position/);
    assert.equal(ui.tree.root.findAllByType('Progress' as never).length, 0);
    assert.equal(ui.counts().changed, state === 'syncing' ? 1 : 0);
    await act(() => ui.tree.unmount());
  });
}
