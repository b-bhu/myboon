import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as local from '../../meteora/meteora.manage-local';
import { positionFocus } from '../../meteora/meteora.position-focus';
import * as manage from './meteora-manage';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const compile = (path: string) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
}).outputText;
const outputText = compile('./MeteoraManageSheet.tsx');
const routeText = compile('../../../app/markets/meteora/positions.tsx');
const swipeText = compile('../../markets/action/SwipeToConfirm.tsx');

async function mount(waitForPrices?: Promise<void>, options: {
  activeBinId?: number; shares?: number; count?: number; rent?: string;
  route?: 'manage' | 'add' | 'portfolio'; reserveX?: (read: number) => number; feeX?: (read: number) => number;
  verification?: { blocked: boolean; syncingPositions: string[] }; reserveY?: number; reward?: string;
} = {}) {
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
  const wallet = { connected: true, address: 'wallet' };
  const position = { address: 'position', poolAddress: 'pool', lowerBinId: 1, upperBinId: 1,
    balances: { totalUsd: 20 }, poolUnclaimedFeesUsd: 99, syncing: false };
  const sibling = { ...position, address: 'sibling', balances: { ...position.balances, totalUsd: 400 } };
  let rows = [sibling, position];
  const loadManageSnapshot = async (_wallet: string, row: typeof position, force: boolean) => {
    assert.equal(row.address, position.address);
    reads.push(force);
    await pauseRead;
    if (offline) throw new Error('Offline');
    return {
      asOf: new Date(now).toISOString(), wallet: 'wallet', poolAddress: 'pool', positionAddress: 'position',
      activeBinId: options.activeBinId ?? 1, mintX: 'A', mintY: 'B',
      mintDecimals: { A: 1, B: 1, ...(options.reward ? { [options.reward]: 1 } : {}) },
      rewardMints: options.reward ? [options.reward] : [], lamports: 20_000_001,
      data: { owner, feeOwner: owner, lowerBinId: 1, upperBinId: 1, feeX: options.feeX?.(reads.length) ?? 10, feeY: 0,
        rewardOne: options.reward ? 5 : 0, rewardTwo: 0,
        positionBinData: [{ binId: 1, binLiquidity: 100, positionLiquidity: options.shares ?? 100,
          binXAmount: options.reserveX?.(reads.length) ?? 40 * reads.length, binYAmount: options.reserveY ?? 0 }] },
    };
  };
  const reviewForSwipe = async ({ displayed, costsKnown }: { displayed: manage.ManageReview; costsKnown: boolean }) => {
    checks++;
    await hold;
    const estimate = { ...displayed.estimate, asOf: new Date(now).toISOString(), networkLamports: '10000000',
      transactionCount: options.count ?? 1,
      rentReturnedLamports: options.rent ?? displayed.estimate.rentReturnedLamports,
      ...(!options.rent && { tokenDeltas: { A: '60' }, principal: { A: '45' }, fees: { A: '15' } }),
      displayOnly: false };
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
  const animations: (() => void)[] = [];
  const swipe = {} as typeof import('../../markets/action/SwipeToConfirm');
  const mocks: Record<string, unknown> = {
    react: React,
    '@/features/meteora/use-positions-recovery': { usePositionsRecovery: () => options.verification ?? { blocked: false, syncingPositions: [] } },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    'expo-haptics': { ImpactFeedbackStyle: {}, impactAsync: async () => {} },
    '@/theme/tokens': { tokens: { colors: {} } },
    'react-native': { View: 'View', Text: 'Text', FlatList: 'List', TextInput: 'Input', Pressable: 'Button', Modal: 'Modal', ScrollView: 'Scroll',
      PanResponder: { create: (panHandlers: object) => ({ panHandlers }) },
      Animated: {
        View: 'AnimatedView', Value: class { setValue() {} stopAnimation() {} }, add: () => 0,
        // Deliver native completion even after cancellation to exercise the actual component guard.
        timing: () => ({ start: (done: (state: { finished: boolean }) => void) => animations.push(() => done({ finished: true })) }),
      },
      KeyboardAvoidingView: 'Keyboard', ActivityIndicator: 'Spinner', Platform: {}, StyleSheet: { create: (s: unknown) => s } },
    'react-native-safe-area-context': { SafeAreaView: 'Safe' },
    '@/theme': { tokens: { colors: {} }, semantic: { background: {}, sentiment: {}, text: {} } },
    '@/hooks/useWallet': { useWallet: () => wallet },
    '@/features/meteora/components/MeteoraBack': { MeteoraBack: 'Back' },
    '@/features/meteora/components/position-icons': { PairIcons: 'Pair', PositionTokenIcon: 'Icon' },
    '@/features/markets/action/SwipeToConfirm': swipe,
    '@/features/meteora/components/MeteoraTransactionProgress': { MeteoraTransactionProgress: 'Progress' },
    '@/features/meteora/meteora.form-execution': { meteoraPhaseTwoAdapter: {} },
    '@/features/meteora/meteora.position-actions': { meteoraPositionActionsAdapter: {} },
    '@/features/meteora/use-meteora-sheet': { useMeteoraSheet: () => ({ visible }) },
    '@/features/meteora/meteora.manage-local': local,
    '@/features/meteora/meteora.manage-snapshot': { loadManageSnapshot, invalidateManageSnapshot: () => invalidated++ },
    '@/features/meteora/meteora.position-sync': { meteoraPositionSync: {
      managed: () => changed++, wasClosed: () => false, subscribe: () => () => {},
    } },
    '@/features/wallet/wallet.refresh': { notifyWalletDataChanged() {} },
    '@/features/swap/swap.api': { fetchTokenPrices: async () => {
      await waitForPrices;
      return { prices: [
      { mint: 'A', usdPrice: 5 }, { mint: 'B', usdPrice: 2 }, { mint: manage.wrappedSol, usdPrice: 100 },
      ] };
    } },
    '@myboon/shared/meteora': { meteoraPreparationErrorMessage: (e: Error) => e.message },
    './meteora-positions-view': { rangeLabel: () => '', shortPosition: () => '' },
    './MeteoraPositionDetail': { dollars: (n?: number | null) => n == null ? '—' : '$' + n.toFixed(2) },
    './useMeteoraPool': { useMeteoraPool: () => ({ pool, freshness }) },
    './meteora-manage': { ...manage, buildMeteoraPrepareContext: () => ({}), reviewForSwipe },
  };
  let storageOffline = true;
  if (options.route === 'portfolio') {
    // Exercise the actual card, screen and recovery hook together. A failed
    // read must block signing while leaving Manage available for inspection.
    for (const row of rows) Object.assign(row.balances, { x: { amount: '1' }, y: { amount: '2' } });
    Object.assign(mocks['react-native'] as object, {
      FlatList: ({ data, renderItem }: { data: typeof rows; renderItem: (args: { item: typeof position }) => React.ReactNode }) =>
        <>{data.map(item => <React.Fragment key={item.address}>{renderItem({ item })}</React.Fragment>)}</>,
    });
    Object.assign(mocks, {
      './meteora.pending': { isPositionSyncOnly: () => false },
      './meteora.execution': {
        createMeteoraPendingStorage: () => ({}),
        createMeteoraPendingStore: () => ({ list: async () => { if (storageOffline) throw Error('Storage unavailable'); return []; } }),
        createMeteoraExecutionController: () => ({}),
      },
      './use-meteora-sheet': mocks['@/features/meteora/use-meteora-sheet'],
      './meteora.position-sdk.native': { positionSdk: {} },
      '@/features/meteora/meteora.all-positions': { needsPositionDetails: () => false },
      './meteora-top': { usd: String },
    });
    Object.assign(mocks['./meteora-positions-view'] as object, { positionFacts: () => ({ status: 'In range' }) });
    const recovery = {};
    runInNewContext(compile('../../meteora/use-positions-recovery.tsx'), {
      React, exports: recovery, require: (id: string) => mocks[id],
      setTimeout: () => 1, clearTimeout() {},
    });
    mocks['@/features/meteora/use-positions-recovery'] = recovery;
    runInNewContext(compile('./MeteoraPositionDetail.tsx'), {
      React, exports: mocks['./MeteoraPositionDetail'], require: (id: string) => mocks[id],
    });
  }
  const loaded = {} as typeof import('./MeteoraManageSheet');
  runInNewContext(swipeText, { React, exports: swipe, require: (id: string) => mocks[id] });
  runInNewContext(outputText, { React, exports: loaded, require: (id: string) => mocks[id],
    Date: class extends Date { static now() { return now; } },
    setTimeout(callback: () => void, ms: number) { timers.set(ms, callback); return ms; },
    clearTimeout(ms: number) { timers.delete(ms); },
  });
  let tree!: ReactTestRenderer;
  const props = { position: position as never, walletAddress: 'wallet',
    onChanged() {}, onClose() {}, stale: false };
  const route = {} as typeof import('../../../app/markets/meteora/positions');
  if (options.route) {
    Object.assign(mocks, {
      'expo-router': { useRouter: () => ({}), useLocalSearchParams: () => ({
        positionAddress: position.address, poolAddress: position.poolAddress, action: options.route,
      }) },
      '@/features/meteora/meteora.position-focus': { positionFocus },
      '@/features/wallet/app-view/MeteoraManageSheet': loaded,
      '@/features/wallet/app-view/useMeteoraPositions': { useMeteoraPositions: () => ({ positions: wallet.connected ? rows : [] }) },
      '@/features/wallet/app-view/meteora-positions-view': { portfolioTotal: () => null },
      '@/features/wallet/app-view/MeteoraPositionDetail': mocks['./MeteoraPositionDetail'],
    });
    runInNewContext(routeText, { React, exports: route, require: (id: string) => mocks[id] });
  }
  const Route = route.default;
  const screen = () => options.route ? <Route /> : <loaded.MeteoraManageSheet {...props} />;
  await act(() => { tree = create(screen()); });
  const next = () => act(async () => {
    const [ms, fire] = [...timers.entries()].sort(([a], [b]) => a - b)[0];
    now += ms;
    timers.delete(ms);
    fire();
  });
  return { restoreStorage: () => { storageOffline = false; }, tree, next, timers, props, Sheet: loaded.MeteoraManageSheet,
    focus: (active: boolean) => act(() => { visible = active; tree.update(screen()); }),
    position, sibling, wallet,
    refresh: (...nextRows: typeof rows) => act(() => { rows = nextRows; tree.update(screen()); }),
    labels: () => tree.root.findAll(node => !!node.props.accessibilityLabel).map(node => node.props.accessibilityLabel),
    waitForPrices: (pending: Promise<void>) => { waitForPrices = pending; },
    pauseRead: () => { pauseRead = new Promise(resolve => { releaseRead = resolve; }); },
    resumeRead: () => releaseRead(),
    confirmed: () => progress({ state: 'syncing', confirmedMutation: { signature: 'sig' } }),
    pauseCheck: () => { hold = new Promise(resolve => { release = resolve; }); },
    resumeCheck: () => release(),
    offline: (value = true) => { offline = value; },
    finish: (state = 'confirmed') => finish({ state, message: 'Check position.' }),
    counts: () => ({ reads, sent, changed, checks, invalidated }),
    swipe: () => tree.root.findByType(swipe.SwipeToConfirm),
    activation: (kind: 'tap' | 'action') => {
      const props = tree.root.find(node => !!node.props.onAccessibilityTap).props;
      props.onLayout({ nativeEvent: { layout: { width: 300 } } });
      return kind === 'tap' ? props.onAccessibilityTap :
        () => props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
    },
    finishAnimation: () => act(async () => { animations.splice(0).forEach(done => done()); }),
    press: (label: string) => act(() => tree.root.findAllByType('Button' as never)
      .find(node => node.findByType('Text' as never).children.join('') === label)!.props.onPress()),
    text: () => tree.root.findAllByType('Text' as never).map(node => node.children.join('')).join(' '),
  };
}

test('a pending fiat price does not block the token preview or flash an error', async () => {
  let resolve!: () => void;
  const ui = await mount(new Promise<void>(done => { resolve = done; }));
  assert.doesNotMatch(ui.text(), /USD unavailable/);
  assert.match(ui.text(), /Liquidity — 4 A\n0 B Unclaimed fees — 1 A/);
  assert.ok(ui.labels().includes('Position liquidity, USD unavailable'));
  assert.match(ui.text(), /Rent back 0.020000001 SOL/);
  assert.equal(ui.swipe().props.disabled, false);
  await act(async () => resolve());
  assert.match(ui.text(), /≈ \$27.00/);
  await act(() => ui.tree.unmount());
});

test('Wallet handoff follows the selected row and keeps the Close header tied to the review', async () => {
  const ui = await mount(undefined, { route: 'manage' });
  const selected = { ...ui.position, balances: { totalUsd: 40 } };
  assert.equal(ui.swipe().props.label, 'Swipe to claim and close');
  assert.ok(ui.labels().includes('Position liquidity, $20.00'));
  assert.match(ui.text(), /Liquidity \$20.00 4 A\n0 B Unclaimed fees \$5.00 1 A\n0 B YOU RECEIVE 5 A \$25.00/);
  await ui.refresh(selected, ui.sibling);
  assert.equal(ui.tree.root.findByType(ui.Sheet).props.position.balances.totalUsd, 40);
  assert.ok(ui.labels().includes('Position liquidity, $20.00'));
  assert.deepEqual(ui.counts().reads, [false]);
  await ui.next();
  assert.ok(ui.labels().includes('Position liquidity, $40.00'));
  assert.ok(ui.labels().includes('Liquidity, 8 A\n0 B, $40.00'));
  assert.match(ui.text(), /Unclaimed fees \$5.00 1 A\n0 B YOU RECEIVE 9 A \$45.00.*Position \+ fees \$45.00.*≈ \$47.00/);
  await ui.press('Claim');
  assert.match(ui.text(), /Unclaimed fees \$5.00 1 A\n0 B YOU RECEIVE 1 A \$5.00/);
  assert.doesNotMatch(ui.text(), /Liquidity|\$99.00|\$400.00|Rent back/);
  await ui.refresh(ui.sibling, { ...selected, balances: { totalUsd: 32 } });
  assert.ok(ui.labels().includes('Position liquidity, $32.00'));
  await act(() => ui.tree.root.findByType('Modal' as never).props.onRequestClose());
  assert.equal(ui.tree.root.findByType('List' as never).props.extraData, 'position');
  await ui.refresh(selected, ui.sibling);
  assert.equal(ui.tree.root.findAllByType(ui.Sheet).length, 0);
  await act(() => ui.tree.unmount());
});

test('Add keeps the input across row replacement and loses approval on missing, provisional or changed identity', async () => {
  const ui = await mount(undefined, { route: 'add' });
  const input = () => ui.tree.root.findAllByType('Input' as never)[0];
  await act(() => input().props.onChangeText('1.2'));
  await ui.refresh({ ...ui.position, balances: { totalUsd: 42 } }, ui.sibling);
  assert.equal(input().props.value, '1.2');
  assert.ok(ui.labels().includes('Position liquidity, $42.00'));
  assert.equal(ui.swipe().props.disabled, false);
  const old = ui.swipe().props.onComplete;
  for (const invalid of [ui.sibling, { ...ui.position, syncing: true }, { ...ui.position, upperBinId: 2 },
    { ...ui.position, poolAddress: 'other' }]) {
    await ui.refresh(invalid);
    assert.equal(ui.swipe().props.disabled, true);
    assert.ok(ui.labels().includes('Position liquidity, USD unavailable'));
    assert.match(ui.text(), /Previous estimate/);
  }
  ui.pauseRead();
  await ui.refresh(ui.position);
  assert.equal(ui.swipe().props.disabled, true);
  await act(async () => ui.resumeRead());
  assert.equal(ui.swipe().props.disabled, false);
  assert.equal(input().props.value, '1.2');
  await act(async () => old());
  assert.equal(ui.counts().checks, 0);
  ui.wallet.connected = false;
  await ui.refresh();
  assert.equal(ui.tree.root.findAllByType(ui.Sheet).length, 0);
  ui.wallet.connected = true;
  ui.wallet.address = 'another';
  await ui.refresh(ui.position);
  assert.equal(ui.tree.root.findAllByType(ui.Sheet).length, 0);
  await act(() => ui.tree.unmount());
});

test('an equal payout with a different split cancels consent, equivalent rows and timestamps do not', async () => {
  const ui = await mount(undefined, { route: 'manage', reserveX: n => n < 3 ? 40 : 30, feeX: n => n < 3 ? 10 : 20 });
  const original = ui.swipe().props;
  await ui.refresh({ ...ui.position }, { ...ui.sibling, balances: { totalUsd: 25 } });
  assert.equal(ui.counts().reads.length, 1);
  await ui.next();
  assert.equal(ui.swipe().props.consentKey, original.consentKey);
  assert.match(ui.text(), /Liquidity \$20.00 4 A\n0 B Unclaimed fees \$5.00 1 A\n0 B YOU RECEIVE 5 A/);
  await ui.next();
  assert.notEqual(ui.swipe().props.consentKey, original.consentKey);
  assert.match(ui.text(), /Liquidity \$15.00 3 A\n0 B Unclaimed fees \$10.00 2 A\n0 B YOU RECEIVE 5 A \$25.00/);
  await act(async () => original.onComplete());
  assert.equal(ui.counts().checks, 0);
  await act(() => ui.tree.unmount());
});

for (const kind of ['tap', 'action'] as const) {
  test('an old accessibility ' + kind + ' cannot approve a new split or survive blur', async () => {
    const ui = await mount(undefined, {
      route: 'manage', reserveX: n => n === 1 ? 40 : 30, feeX: n => n === 1 ? 10 : 20,
    });
    const old = ui.activation(kind);
    await ui.next();
    old();
    await ui.finishAnimation();
    assert.equal(ui.counts().checks, 0);
    const beforeBlur = ui.activation(kind);
    await ui.focus(false);
    await ui.focus(true);
    beforeBlur();
    await ui.finishAnimation();
    assert.equal(ui.counts().checks, 0);
    const current = ui.activation(kind);
    await ui.next();
    current();
    await ui.finishAnimation();
    assert.equal(ui.counts().checks, 1);
    assert.equal(ui.counts().sent, 0);
    await act(() => ui.tree.unmount());
  });
}

test('an in-flight swipe completes through an equivalent read but never through a changed split', async () => {
  for (const changed of [true, false]) {
    const ui = await mount(undefined, {
      route: 'manage', reserveX: n => changed && n > 1 ? 30 : 40, feeX: n => changed && n > 1 ? 20 : 10,
    });
    ui.activation('tap')();
    await ui.refresh({ ...ui.position }, { ...ui.sibling });
    await ui.next();
    await ui.finishAnimation();
    assert.equal(ui.counts().checks, changed ? 0 : 1);
    assert.equal(ui.counts().sent, 0);
    await act(() => ui.tree.unmount());
  }
});

test('same-mint rewards and a second token reconcile once, including zero fees', async () => {
  const ui = await mount(undefined, { reserveY: 30, reward: 'A', feeX: () => 0 });
  assert.match(ui.text(), /Liquidity \$26.00 4 A\n3 B Unclaimed fees \$0.00 0 A\n0 B Rewards \$2.50 0.5 A/);
  assert.match(ui.text(), /YOU RECEIVE 4.5 A \$22.50 3 B \$6.00 Position \+ fees \+ rewards \$28.50.*≈ \$30.50/);
  await ui.press('Claim');
  assert.match(ui.text(), /Rewards \$2.50 0.5 A YOU RECEIVE 0.5 A \$2.50/);
  assert.doesNotMatch(ui.text(), /Liquidity|3 B/);
  await act(() => ui.tree.unmount());
});

test('unpriced reward keeps its units and only affects dependent USD, including delayed prices on refresh', async () => {
  const ui = await mount(undefined, { reward: 'REWARDMINT99' });
  assert.match(ui.text(), /Liquidity \$20.00 4 A\n0 B Unclaimed fees \$5.00/);
  assert.match(ui.text(), /Rewards — 0.5 REWAR…INT99 YOU RECEIVE 5 A \$25.00 0.5 REWAR…INT99 — Position \+ fees \+ rewards —/);
  assert.match(ui.text(), /USD unavailable/);
  let resolve!: () => void;
  ui.waitForPrices(new Promise(done => { resolve = done; }));
  await ui.next();
  assert.match(ui.text(), /Liquidity — 8 A\n0 B Unclaimed fees — 1 A/);
  assert.ok(ui.labels().includes('Position liquidity, USD unavailable'));
  await act(async () => resolve());
  assert.match(ui.text(), /Liquidity \$40.00 8 A\n0 B Unclaimed fees \$5.00/);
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
  const staleComplete = ui.swipe().props.onComplete;
  assert.ok(ui.timers.has(30_000));
  await ui.next();
  assert.equal(ui.swipe().props.disabled, false);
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

test('refresh failure immediately locks the previous estimate through expiry until retry succeeds', async () => {
  const ui = await mount();
  const old = ui.swipe().props.onComplete;
  ui.offline();
  await ui.next();
  assert.equal(ui.swipe().props.disabled, true);
  assert.match(ui.text(), /Offline.*Retry.*Previous estimate/s);
  await ui.next();
  assert.equal(ui.swipe().props.disabled, true);
  assert.match(ui.text(), /Offline.*Retry.*Previous estimate/s);
  ui.offline(false);
  await ui.press('Retry');
  assert.doesNotMatch(ui.text(), /Previous estimate/);
  assert.equal(ui.swipe().props.disabled, false);
  await act(async () => old());
  assert.equal(ui.counts().checks, 0);
  await act(() => ui.tree.unmount());
});

test('expiry also blocks a delayed snapshot with no read error until it returns', async () => {
  const ui = await mount();
  ui.pauseRead();
  await ui.next();
  assert.equal(ui.swipe().props.disabled, false);
  await ui.next();
  assert.equal(ui.swipe().props.disabled, true);
  assert.match(ui.text(), /Estimate expired.*Previous estimate/s);
  await act(async () => ui.resumeRead());
  assert.equal(ui.swipe().props.disabled, false);
  assert.doesNotMatch(ui.text(), /Previous estimate/);
  await act(() => ui.tree.unmount());
});

test('a changed review requires another swipe and uses only its own freshly prepared execution', async () => {
  const ui = await mount();
  await act(async () => ui.swipe().props.onComplete());
  assert.ok(ui.labels().includes('Position liquidity, $22.50'));
  assert.match(ui.text(), /Liquidity \$22.50 4.5 A Unclaimed fees \$7.50 1.5 A YOU RECEIVE 6 A/);
  assert.match(ui.text(), /Amounts updated.*Fee 0.01 SOL.*≈ \$31.00/);
  assert.equal(ui.counts().sent, 0);
  const confirm = ui.swipe().props.onComplete;
  await act(async () => { confirm(); confirm(); });
  assert.equal(ui.tree.root.findByType('Progress' as never).props.completed, false);
  assert.equal(ui.swipe().props.disabled, true);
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

test('Manage opens read-only during verification and allows an unrelated position to proceed', async () => {
  const verification = { blocked: true, syncingPositions: [] as string[] };
  const ui = await mount(undefined, { route: 'manage', verification });
  assert.match(ui.text(), /Manage position/);
  assert.equal(ui.swipe().props.disabled, true);
  verification.blocked = false;
  verification.syncingPositions = ['position'];
  await ui.refresh(ui.position);
  assert.equal(ui.swipe().props.disabled, true);
  verification.syncingPositions = ['sibling'];
  await ui.refresh(ui.position);
  assert.equal(ui.swipe().props.disabled, false);
  assert.equal(ui.counts().sent, 0);
  await act(() => ui.tree.unmount());
});

test('a verification exception leaves the card actionable and the real recovery notice controls the swipe', async () => {
  const ui = await mount(undefined, { route: 'portfolio' });
  assert.match(ui.text(), /Could not verify/);
  assert.doesNotMatch(ui.text(), /Refresh position/);
  const manage = ui.tree.root.findAllByType('Button' as never).find(node =>
    node.findAllByType('Text' as never).some(label => label.children.join('') === 'Manage position'))!;
  assert.equal(manage.props.disabled, false);
  await act(async () => manage.props.onPress());
  assert.equal(ui.swipe().props.disabled, true);
  ui.restoreStorage();
  const retry = ui.tree.root.findAllByType('Button' as never).find(node =>
    node.findAllByType('Text' as never).some(label => label.children.join('') === 'Check again'))!;
  await act(async () => retry.props.onPress());
  assert.doesNotMatch(ui.text(), /Could not verify/);
  assert.equal(ui.swipe().props.disabled, false);
  assert.equal(ui.counts().sent, 0);
  await act(() => ui.tree.unmount());
});
