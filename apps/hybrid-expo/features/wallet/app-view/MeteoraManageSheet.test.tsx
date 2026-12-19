import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as local from '../../meteora/meteora.manage-local';
import * as manage from './meteora-manage';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { outputText } = ts.transpileModule(readFileSync(new URL('./MeteoraManageSheet.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
});

async function mount(waitForPrices?: Promise<void>, options: { activeBinId?: number; shares?: number; count?: number; rent?: string } = {}) {
  const timers = new Map<number, () => void>();
  const pool = { address: 'pool', pair: 'A/B', approvedByMeteora: true,
    tokenX: { address: 'A', symbol: 'A', decimals: 1 }, tokenY: { address: 'B', symbol: 'B', decimals: 1 } };
  const freshness = { state: 'fresh' };
  const reads: boolean[] = [];
  let visible = true;
  let sent = 0;
  let changed = 0;
  let invalidated = 0;
  let checks = 0;
  let now = Date.now();
  let offline = false;
  let finish!: (result: object) => void;
  let progress!: (step: object) => void;
  let pauseRead: Promise<void> | undefined;
  let releaseRead!: () => void;
  let hold: Promise<void> | undefined;
  let release!: () => void;
  const owner = { toBase58: () => 'wallet' };
  const loadManageSnapshot = async (_wallet: string, _position: object, force: boolean) => {
    reads.push(force);
    await pauseRead;
    if (offline) throw new Error('Offline');
    return {
      asOf: new Date(now).toISOString(), wallet: 'wallet', poolAddress: 'pool', positionAddress: 'position',
      activeBinId: options.activeBinId ?? 1, mintX: 'A', mintY: 'B', mintDecimals: { A: 1, B: 1 }, rewardMints: [], lamports: 20_000_001,
      data: { owner, feeOwner: owner, lowerBinId: 1, upperBinId: 1, feeX: 10, feeY: 0, rewardOne: 0, rewardTwo: 0,
        positionBinData: [{ binId: 1, binLiquidity: 100, positionLiquidity: options.shares ?? 100,
          binXAmount: 40 * reads.length, binYAmount: 0 }] },
    };
  };
  const reviewForSwipe = async ({ displayed, costsKnown }: { displayed: manage.ManageReview; costsKnown: boolean }) => {
    checks++;
    await hold;
    const estimate = { ...displayed.estimate, asOf: new Date(now).toISOString(), networkLamports: '10000000',
      transactionCount: options.count ?? 1,
      rentReturnedLamports: options.rent ?? displayed.estimate.rentReturnedLamports,
      tokenDeltas: options.rent ? displayed.estimate.tokenDeltas : { A: '60' }, displayOnly: false };
    const review = { preview: { ...displayed.preview, estimate }, estimate };
    return { review, changed: !costsKnown, actions: {
      executeRemove: async (_context: object, preview: object, update: typeof progress) => {
        progress = update;
        assert.equal(preview, review.preview);
        sent++;
        return new Promise(resolve => { finish = resolve; });
      },
    } };
  };
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': { View: 'View', Text: 'Text', TextInput: 'Input', Pressable: 'Button', Modal: 'Modal', ScrollView: 'Scroll',
      KeyboardAvoidingView: 'Keyboard', ActivityIndicator: 'Spinner', Platform: {}, StyleSheet: { create: (s: unknown) => s } },
    'react-native-safe-area-context': { SafeAreaView: 'Safe' },
    '@/theme': { tokens: { colors: {} }, semantic: { background: {}, sentiment: {}, text: {} } },
    '@/hooks/useWallet': { useWallet: () => ({ connected: true, address: 'wallet' }) },
    '@/features/meteora/components/MeteoraBack': { MeteoraBack: 'Back' },
    '@/features/meteora/components/position-icons': { PairIcons: 'Pair', PositionTokenIcon: 'Icon' },
    '@/features/markets/action/SwipeToConfirm': { SwipeToConfirm: 'Swipe' },
    '@/features/meteora/components/MeteoraTransactionProgress': { MeteoraTransactionProgress: 'Progress' },
    '@/features/meteora/meteora.form-execution': { meteoraPhaseTwoAdapter: {} },
    '@/features/meteora/meteora.position-actions': { meteoraPositionActionsAdapter: {} },
    '@/features/meteora/use-meteora-sheet': { useMeteoraSheet: () => ({ visible }) },
    '@/features/meteora/meteora.manage-local': local,
    '@/features/meteora/meteora.manage-snapshot': { loadManageSnapshot, invalidateManageSnapshot: () => invalidated++ },
    '@/features/meteora/meteora.position-sync': { meteoraPositionSync: { managed: () => changed++ } },
    '@/features/wallet/wallet.refresh': { notifyWalletDataChanged() {} },
    '@/features/swap/swap.api': { fetchTokenPrices: async () => {
      await waitForPrices;
      return { prices: [
      { mint: 'A', usdPrice: 5 }, { mint: manage.wrappedSol, usdPrice: 100 },
      ] };
    } },
    '@myboon/shared/meteora': { meteoraPreparationErrorMessage: (e: Error) => e.message },
    './meteora-positions-view': { rangeLabel: () => '', shortPosition: () => '' },
    './MeteoraPositionDetail': { dollars: (n: number) => '$' + n.toFixed(2) },
    './useMeteoraPool': { useMeteoraPool: () => ({ pool, freshness }) },
    './meteora-manage': { ...manage, buildMeteoraPrepareContext: () => ({}), reviewForSwipe },
  };
  const loaded = {} as typeof import('./MeteoraManageSheet');
  runInNewContext(outputText, { React, exports: loaded, require: (id: string) => mocks[id],
    Date: class extends Date { static now() { return now; } },
    setTimeout(callback: () => void, ms: number) { timers.set(ms, callback); return ms; },
    clearTimeout(ms: number) { timers.delete(ms); },
  });
  let tree!: ReactTestRenderer;
  const props = { position: { address: 'position', poolAddress: 'pool', lowerBinId: 1, upperBinId: 1 } as never, walletAddress: 'wallet',
    onChanged() {}, onClose() {}, stale: false };
  await act(() => { tree = create(<loaded.MeteoraManageSheet {...props} />); });
  const next = () => act(async () => {
    const [ms, fire] = [...timers.entries()].sort(([a], [b]) => a - b)[0];
    now += ms;
    timers.delete(ms);
    fire();
  });
  return { tree, next, timers, props, Sheet: loaded.MeteoraManageSheet,
    focus: (active: boolean) => act(() => { visible = active; tree.update(<loaded.MeteoraManageSheet {...props} />); }),
    pauseRead: () => { pauseRead = new Promise(resolve => { releaseRead = resolve; }); },
    resumeRead: () => releaseRead(),
    confirmed: () => progress({ state: 'syncing', confirmedMutation: { signature: 'sig' } }),
    pauseCheck: () => { hold = new Promise(resolve => { release = resolve; }); },
    resumeCheck: () => release(),
    offline: () => { offline = true; },
    finish: (state = 'confirmed') => finish({ state, message: 'Check position.' }),
    counts: () => ({ reads, sent, changed, checks, invalidated }),
    swipe: () => tree.root.findByType('Swipe' as never),
    press: (label: string) => act(() => tree.root.findAllByType('Button' as never)
      .find(node => node.findByType('Text' as never).children.join('') === label)!.props.onPress()),
    text: () => tree.root.findAllByType('Text' as never).map(node => node.children.join('')).join(' '),
  };
}

test('a pending fiat price does not block the token preview or flash an error', async () => {
  let resolve!: () => void;
  const ui = await mount(new Promise<void>(done => { resolve = done; }));
  assert.doesNotMatch(ui.text(), /USD unavailable/);
  assert.match(ui.text(), /Rent back 0.020000001 SOL/);
  assert.equal(ui.swipe().props.disabled, false);
  await act(async () => resolve());
  assert.match(ui.text(), /≈ \$27.00/);
  await act(() => ui.tree.unmount());
});

test('Close displays exact SOL rent, every tab and input uses the same snapshot until swipe', async () => {
  const ui = await mount();
  assert.equal(ui.swipe().props.label, 'Swipe to claim and close');
  assert.match(ui.text(), /Position \+ fees \$25.00.*Rent back 0.020000001 SOL.*Fee up to 0.00001 SOL.*≈ \$27.00/);
  await ui.press('Claim');
  assert.match(ui.text(), /1 A/);
  await ui.press('Remove');
  assert.match(ui.text(), /2 A/);
  await ui.press('75%');
  assert.match(ui.text(), /3 A/);
  await ui.press('Add');
  const input = ui.tree.root.findAllByType('Input' as never)[0];
  await act(() => input.props.onChangeText('1.2'));
  assert.match(ui.text(), /You pay.*≈ \$6.00/);
  await act(() => input.props.onChangeText('2.5'));
  assert.match(ui.text(), /You pay.*≈ \$12.50/);
  assert.deepEqual(ui.counts(), { reads: [false], sent: 0, changed: 0, checks: 0, invalidated: 0 });
  await act(() => ui.tree.unmount());
});

test('silent refresh runs only in foreground, resumes immediately, and invalidates old swipes', async () => {
  const ui = await mount();
  const swipe = ui.swipe();
  const staleComplete = swipe.props.onComplete;
  assert.ok(ui.timers.has(30_000));
  await ui.next();
  assert.equal(ui.swipe(), swipe);
  assert.equal(swipe.props.disabled, false);
  assert.match(ui.text(), /9 A/);
  await act(async () => staleComplete());
  await ui.focus(false);
  assert.equal(ui.timers.size, 0);
  await ui.focus(true);
  assert.deepEqual(ui.counts().reads, [false, true, true]);
  assert.equal(ui.counts().checks, 0);
  await act(() => ui.tree.unmount());
});

test('changing tabs during a refresh is local and unchanged claim amounts keep gesture consent', async () => {
  const ui = await mount();
  ui.pauseRead();
  const closeKey = ui.swipe().props.consentKey;
  await ui.next();
  await ui.press('Claim');
  assert.match(ui.text(), /1 A/);
  assert.equal(ui.swipe().props.disabled, false);
  const claimKey = ui.swipe().props.consentKey;
  assert.notEqual(claimKey, closeKey);
  await act(async () => ui.resumeRead());
  assert.equal(ui.swipe().props.consentKey, claimKey);
  assert.deepEqual(ui.counts().reads, [false, true]);
  await ui.press('Close');
  assert.notEqual(ui.swipe().props.consentKey, closeKey);
  assert.match(ui.text(), /9 A/);
  await act(() => ui.tree.unmount());
});

test('refresh failure keeps the last estimate until its 60s expiry, then blocks signing', async () => {
  const ui = await mount();
  ui.offline();
  await ui.next();
  assert.equal(ui.swipe().props.disabled, false);
  await ui.next();
  assert.equal(ui.swipe().props.disabled, true);
  assert.match(ui.text(), /Offline.*Retry.*Previous estimate/);
  await act(() => ui.tree.unmount());
});

test('a changed review requires another swipe and uses only its own freshly prepared execution', async () => {
  const ui = await mount();
  const swipe = ui.swipe();
  await act(async () => swipe.props.onComplete());
  assert.match(ui.text(), /Amounts updated.*Fee 0.01 SOL.*≈ \$31.00/);
  assert.equal(ui.counts().sent, 0);
  await act(async () => { swipe.props.onComplete(); swipe.props.onComplete(); });
  assert.equal(ui.tree.root.findByType('Progress' as never).props.completed, false);
  assert.equal(ui.swipe(), swipe);
  assert.match(ui.text(), /6 A/);
  await act(async () => ui.confirmed());
  assert.equal(ui.counts().changed, 1);
  assert.equal(ui.tree.root.findByType('Progress' as never).props.completed, false);
  await act(async () => ui.finish());
  await act(() => ui.tree.update(<ui.Sheet {...ui.props} stale />));
  assert.equal(ui.tree.root.findByType('Progress' as never).props.completed, true);
  assert.match(ui.text(), /≈ \$31.00/);
  assert.equal(ui.counts().sent, 1);
  assert.equal(ui.counts().checks, 2);
  assert.equal(ui.counts().changed, 1);
  assert.equal(ui.counts().invalidated, 1);
  await act(() => ui.tree.unmount());
});

test('losing visibility while checking prevents execution', async () => {
  const ui = await mount();
  await act(async () => ui.swipe().props.onComplete());
  ui.pauseCheck();
  await act(async () => ui.swipe().props.onComplete());
  await ui.focus(false);
  await ui.focus(true);
  await act(async () => ui.resumeCheck());
  assert.equal(ui.counts().checks, 2);
  assert.equal(ui.counts().sent, 0);
  await act(() => ui.tree.unmount());
});

for (const state of ['submitted', 'partial', 'syncing']) {
  test(state + ' keeps the swipe locked without claiming completion', async () => {
    const ui = await mount();
    await act(async () => ui.swipe().props.onComplete());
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

test('a split plan discloses the approval count before sending', async () => {
  const ui = await mount(undefined, { count: 2 });
  await act(async () => ui.swipe().props.onComplete());
  assert.equal(ui.counts().sent, 0);
  assert.match(ui.text(), /2 transactions to approve/);
  await act(() => ui.tree.unmount());
});

test('empty positions disable Remove with no percentage or retry controls', async () => {
  const ui = await mount(undefined, { shares: 0 });
  await ui.press('Remove');
  assert.match(ui.text(), /No liquidity to remove/);
  assert.doesNotMatch(ui.text(), /25%|Retry|YOU RECEIVE/);
  assert.equal(ui.swipe().props.disabled, true);
  await act(() => ui.tree.unmount());
});

test('one-sided Add shows the eligible token and labels returned rent by net direction', async () => {
  const ui = await mount(undefined, { activeBinId: 0, rent: '20000000' });
  await ui.press('Add');
  const inputs = ui.tree.root.findAllByType('Input' as never);
  assert.equal(inputs.length, 1);
  assert.equal(inputs[0].props.accessibilityLabel, 'Add A');
  await act(() => inputs[0].props.onChangeText('0.1'));
  assert.match(ui.text(), /You pay/);
  await act(async () => ui.swipe().props.onComplete());
  assert.match(ui.text(), /To your wallet.*≈ \$0.50.*0.02 SOL returned/);
  assert.doesNotMatch(ui.text(), /You pay/);
  await act(() => ui.tree.unmount());
});
