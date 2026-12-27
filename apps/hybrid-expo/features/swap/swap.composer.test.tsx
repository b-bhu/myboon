import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { URL } from 'node:url';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { walletFormFixture } from '../wallet/wallet-form.fixture';
import { createControllerFixture, deferred, fixtureSol, fixtureUsdc } from './swap.controller.fixture';
import * as math from './swap.math';
import * as confirmIntent from './swap.confirm-intent';

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const require = createRequire(import.meta.url);
const sol: Record<string, unknown> = {
  address: 'So11111111111111111111111111111111111111112',
  symbol: 'SOL',
  name: 'Solana',
  decimals: 9,
};
const usdc: Record<string, unknown> = {
  address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  symbol: 'USDC',
  name: 'USD Coin',
  decimals: 6,
};

function order(requestId: string, kind: 'quote' | 'signable' = 'quote') {
  return {
    kind,
    requestId,
    inputMint: sol.address,
    outputMint: usdc.address,
    inAmountAtomic: '1000000000',
    outAmountAtomic: '150000000',
    minimumOutAmountAtomic: '149250000',
    inUsdValue: 150,
    outUsdValue: 150,
    priceImpactPct: 0.02,
    slippageBps: 50,
    router: 'metis' as const,
    route: [{ label: 'Fixture route', percent: 100 }],
    fees: {
      providerFeeBps: 0,
      providerFeeAtomic: '0',
      providerFeeMint: sol.address,
      signatureFeeLamports: '5000',
      priorityFeeLamports: '0',
      rentFeeLamports: '0',
      myboonFeeAtomic: '0' as const,
      gasless: false,
    },
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    taker: kind === 'signable' ? 'fixture-wallet' : null,
    transaction: kind === 'signable' ? 'fixture-transaction' : null,
    lastValidBlockHeight: kind === 'signable' ? '1000' : null,
  };
}

function loadComposer(access?: { kind: string; label: string }, frame?: ReturnType<typeof walletFormFixture>) {
  const source = ts.transpileModule(
    readFileSync(new URL('./components/SwapComposer.tsx', import.meta.url), 'utf8'),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    },
  ).outputText;
  const exports: { SwapComposer?: React.ComponentType<Record<string, unknown>> } = {};
  const AssetSwap = (props: Record<string, unknown>) =>
    React.createElement('AssetSwap', props, props.children as React.ReactNode, props.footer as React.ReactNode);
  const SwapTokenAvatar = () => React.createElement('SwapTokenAvatar');
  const SwipeToConfirm = (props: Record<string, unknown>) =>
    React.createElement('SwipeToConfirm', props);
  const HoldToConfirm = (props: Record<string, unknown>) =>
    React.createElement('HoldToConfirm', props);
  const WalletSecondarySheet = (props: Record<string, unknown>) =>
    React.createElement('WalletSecondarySheet', props, props.children as React.ReactNode);
  const host = (name: string) => {
    const Component = React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) =>
      React.createElement(name, { ...props, ref }, props.children as React.ReactNode),
    );
    Component.displayName = name;
    return Component;
  };
  const mocks: Record<string, unknown> = {
    react: React,
    '@expo/vector-icons/MaterialIcons': () => React.createElement('MaterialIcons'),
    'react-native': {
      ScrollView:host('ScrollView'),useWindowDimensions:()=>({width:390,height:844}),AccessibilityInfo: {
        announceForAccessibility: async () => {},
        setAccessibilityFocus: () => {},
      },
      ActivityIndicator: host('ActivityIndicator'),
      Animated: { View: host('AnimatedView') },
      findNodeHandle: () => null,
      Platform: { OS: 'ios' },
      Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
      Pressable: host('Pressable'),
      StyleSheet: { create: (styles: unknown) => styles, absoluteFillObject: {} },
      Text: host('Text'),
      TextInput: host('TextInput'),
      View: host('View'),
    },
    '@/features/swap/components/SwapChecks': { SwapChecks: () => null },
    '@/features/swap/components/AssetSwap': { AssetSwap, SwapTokenAvatar },
    '@/features/wallet/components/WalletTokenPicker': { WalletTokenPicker: host('InlineTokenPicker') },
    '@/features/swap/components/SwapTokenPicker': { SwapTokenPicker: host('RoutedTokenPicker') },
    '@/features/swap/components/SwipeToConfirm': { SwipeToConfirm },
    '@/components/ui/HoldToConfirm': { __esModule: true, default: HoldToConfirm },
    '@/features/swap/swap.math': math,
    '@/features/swap/swap.confirm-intent': confirmIntent,
    '@/features/swap/swap.format': require('./swap.format'),
    '@/features/swap/swap.motion': {
      useSwapValueAnimation: () => ({ opacity: 1, transform: [] }),
    },
    // The real display helpers run: they are what put numbers on screen.
    '@/features/swap/swap.display': require('./swap.display'),
    '@/features/swap/swap.theme': {
      swapTheme: {
        navy: '#000', gold: '#fff', dim: '#777', border: '#333', text: '#111',
        positive: '#0a0', error: '#a00', card: '#eee',
      },
    },
    '@/features/swap/useSwapController': {
      SOL: sol,
      SOL_FEE_RESERVE_LAMPORTS: 5000000n,
      sumAtomicStrings: (...values: (string | null)[]) =>
        values.reduce((sum, value) => sum + BigInt(value ?? '0'), 0n).toString(),
    },
    '@/features/wallet/WalletSheetProvider': { useWalletSheet: () => ({ access, isOpen: false, open: () => {}, close: () => {} }) },
    '@/features/wallet/WalletSecondarySheet': { WalletSecondarySheet },
    '@/features/wallet/wallet-action-gesture': {
      WALLET_ACTION_MENU: [
        { id: 'swap', label: 'Swap' },
        { id: 'send', label: 'Send' },
        { id: 'receive', label: 'Receive' },
        { id: 'transfer', label: 'Transfer' },
      ],
      createReverseGesture: () => ({ handleTap: () => {}, cancel: () => {}, dispose: () => {}, update: () => {} }),
    },
  };
  const form = frame ?? walletFormFixture(390, 844);
  const layout = form.load('./WalletAmountForm');
  mocks['@/features/wallet/components/WalletAmountForm'] = layout;
  if (frame) {
    for (const name of ['swap.format', 'swap.motion', 'swap.math', 'swap.display', 'swap.theme']) {
      frame.mocks['@/features/swap/' + name] = mocks['@/features/swap/' + name];
    }
    frame.mocks['@/features/swap/swap.picker'] = require('./swap.picker');
    frame.mocks['@/features/wallet/components/WalletAmountForm'] = layout;
    mocks['react-native'] = frame.host;
    const sheet = frame.mocks['@/features/wallet/WalletSecondarySheet'];
    if (sheet) mocks['@/features/wallet/WalletSecondarySheet'] = sheet;
    mocks['@/features/swap/components/AssetSwap'] = frame.mocks['@/features/swap/components/AssetSwap'] =
      frame.load('Swap');
    mocks['@/features/wallet/components/WalletTokenPicker'] = frame.load('./WalletTokenPicker');
    mocks['@/components/ui/HoldToConfirm'] = frame.load('@/components/ui/HoldToConfirm');
  }
  runInNewContext(
    source,
    {
      exports,
      React,
      Date,
      require: (name: string) => (name in mocks ? mocks[name] : require(name)),
      setTimeout,
      clearTimeout,
      requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(callback, 0),
    },
    { filename: 'SwapComposer.fixture.js' },
  );
  return { SwapComposer: exports.SwapComposer!, AssetSwap, SwipeToConfirm, HoldToConfirm };
}


function controller(overrides: Record<string, unknown> = {}) {
  const calls = { swap: 0, retry: 0, invalidate: 0, reverse: 0, openPicker: 0 };
  const c: Record<string, unknown> = {
    mode: 'swap', wallet: { connected: true, address: 'fixture-wallet', sessionKey: 'fixture-session' }, walletName: null,
    inputToken: sol, outputToken: usdc, selectedToken: null, amount: '1', phase: 'compose',
    pickerSide: 'input', tokenQuery: '', tokenResults: [], tokenResultsFor: '', tokenLoading: false, tokenError: false,
    heldTokens: [], balances: { [sol.address as string]: '3000000000' }, balancesResolved: true, balancesError: null,
    pendingReady: true, pendingError: null, prices: {}, quote: order('quote-1'), quoteCurrent: true, quoteRefreshing: false,
    quoteError: null, activeOrder: null,
    slippageMode: 'auto', customSlippage: '0.5', customSlippageError: null, slippageBps: undefined,
    extremeConfirmation: '', failure: null, unknownRequestId: null, resultMessage: null, receivedAtomic: null,
    amountAtomic: '1000000000', inputUsd: 150, outputUi: '150', outputUsd: 150,
    balanceError: null, receiveAtLeast: '149.25', inputBalanceAtomic: '3000000000',
    outputBalanceAtomic: '1000000000', isDangerousSlippage: false, isExtremeSlippage: false,
    interactionBusy: false, tradeInteractionBusy: false,
    swap: async () => { calls.swap += 1; },
    invalidatePreparedTrade: () => { calls.invalidate += 1; return true; },
    setManualAmount: () => {}, openPicker: () => { calls.openPicker += 1; }, selectToken: () => {}, cancelPicker: () => {},
    setTokenQuery: () => {}, retryTokenSearch: () => {}, reversePair: () => { calls.reverse += 1; },
    retry: () => { calls.retry += 1; }, retryBalances: async () => {},
    setSlippageMode: () => {}, setCustomSlippage: () => {}, setExtremeConfirmation: () => {},
    balancePercent: () => {}, setBalancePercent: () => {}, reconcilePending: async () => {},
    ...overrides,
  };
  return { c, calls };
}

async function renderComposer(
  c: Record<string, unknown>,
  options: { access?: { kind: string; label: string }; active?: boolean; surfaceKey?: string; walletActions?: boolean; inWallet?: boolean; hidden?: boolean; onAmountEntryChange?: (active: boolean) => void } = {},
) {
  const loaded = loadComposer(options.access);
  const composer = loaded.SwapComposer;
  let renderer!: ReactTestRenderer;
  const walletSheet = { isOpen: false, open: () => { walletSheetCalls.open += 1; }, close: () => {} };
  const walletSheetCalls = { open: 0 };
  const props = {
    active: options.active ?? true,
    surfaceKey: options.surfaceKey ?? 'swap',
    onBusyChange: () => {},
    walletSheet,
    walletActions: options.walletActions ?? false,
    inWallet: options.inWallet,
    hidden: options.hidden,
    onAmountEntryChange: options.onAmountEntryChange,
  };
  await act(async () => {
    renderer = create(React.createElement(composer, { ...props, controller: c }));
  });
  return {
    renderer,
    walletSheetCalls,
    AssetSwap: loaded.AssetSwap,
    SwipeToConfirm: loaded.SwipeToConfirm,
    HoldToConfirm: loaded.HoldToConfirm,
    async update(next: Record<string, unknown>, hidden = options.hidden) {
      await act(async () => {
        renderer.update(React.createElement(composer, { ...props, hidden, controller: next }));
      });
    },
    async settle(ms = 0) {
      await act(async () => {
        if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
        else await Promise.resolve();
      });
    },
    async dispose() {
      await act(async () => renderer.unmount());
    },
  };
}

/** Every string drawn on screen (children text and accessibility labels). */
function screenText(renderer: ReactTestRenderer): string {
  const seen: string[] = [];
  const walk = (node: unknown) => {
    if (typeof node === 'string') seen.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') {
      const item = node as { props?: Record<string, unknown>; children?: unknown };
      if (typeof item.props?.accessibilityLabel === 'string') seen.push(item.props.accessibilityLabel);
      walk(item.children);
    }
  };
  walk(renderer.toJSON());
  return seen.join(' | ');
}

const plain = (reason: string, action: string, retryable: boolean, kind = 'other') => ({ kind, reason, action, retryable });

test('the slider is live while typing and a press runs Swap once; nothing builds on its own', async () => {
  const state = controller();
  const h = await renderComposer(state.c);
  await h.settle(450);
  assert.equal(state.calls.swap, 0);
  const swipe = h.renderer.root.findByType(h.SwipeToConfirm);
  assert.equal(swipe.props.disabled, false);
  assert.equal(swipe.props.slider.action, '1 SOL for 150 USDC');
  await act(async () => swipe.props.onComplete());
  await h.settle();
  assert.equal(state.calls.swap, 1);
  assert.doesNotMatch(screenText(h.renderer), /Finish entering amount/);
  await h.dispose();
});

test('a quote for an older amount stays on screen, dimmed, and cannot be swiped', async () => {
  const state = controller({ quoteCurrent: false, quoteRefreshing: true });
  const h = await renderComposer(state.c);
  const swipe = h.renderer.root.findByType(h.SwipeToConfirm);
  assert.equal(swipe.props.disabled, true);
  assert.equal(swipe.props.slider.action, '1 SOL for 150 USDC');
  assert.equal(h.renderer.root.findByType(h.AssetSwap).props.receiveDimmed, true);
  assert.doesNotMatch(screenText(h.renderer), /loading|Searching|Getting the latest price/i);
  await h.dispose();
});

test('the facts row is always there, with dashes until a quote exists', async () => {
  const state = controller({ amount: '', amountAtomic: null, quote: null, outputUi: '—' });
  const h = await renderComposer(state.c, { inWallet: true });
  const text = screenText(h.renderer);
  assert.match(text, /Details ›/);
  const details = h.renderer.root.findAll(
    (node) => String(node.props.accessibilityLabel).includes('Swap details') && !!node.props.onPress,
  )[0];
  await act(async () => details.props.onPress());
  assert.ok(h.renderer.root.findAllByProps({ accessibilityLabel: 'Slippage settings' }).length > 0);
  assert.match(text, /Rate unavailable/);
  assert.equal(h.renderer.root.findAllByType(h.HoldToConfirm).length, 0);
  assert.match(text, /Enter an amount/);
  await h.dispose();
});

test('the Wallet panel is the fixed layout and a failure adds no row', async () => {
  const state = controller({ phase: 'failed', failure: plain('Swaps are unavailable right now.', 'Try again in a minute.', true, 'unavailable') });
  const h = await renderComposer(state.c, { inWallet: true });
  assert.equal(h.renderer.root.findByType(h.AssetSwap).props.fixed, true);
  assert.equal(h.renderer.root.findAllByProps({ accessibilityRole: 'alert' }).length, 0);
  const routed = await renderComposer(controller().c, { inWallet: false });
  assert.equal(routed.renderer.root.findByType(routed.AssetSwap).props.fixed, false);
  await routed.dispose();
  await h.dispose();
});

// Run the real picker, pair, keypad and hold in their actual Wallet parents.
function mountedWallet(overrides: Record<string, unknown> = {}) {
  const frame = walletFormFixture(390, 844);
  const { SwapComposer } = loadComposer(undefined, frame);
  const { ActionTray } = frame.load('@/components/ui/ActionTray') as typeof import('@/components/ui/ActionTray');
  const { default: StretchSlider } = frame.load('@/components/ui/StretchSlider') as typeof import('@/components/ui/StretchSlider');
  const { c, calls } = controller(overrides);
  const entry: boolean[] = [];
  let dismissEntry: (() => void) | undefined;
  const report = (value: boolean, dismiss?: () => void) => {
    entry.push(value);
    dismissEntry = dismiss;
  };
  const nativePay = { focuses: 0, focus() { nativePay.focuses++; }, blur() {}, isFocused: () => false };
  let tree!: ReactTestRenderer;
  function update(props: Record<string, unknown> = {}) {
    Object.assign(c, props);
    const node = (
      <ActionTray swap visible entering={entry.at(-1)} dismissEntry={() => dismissEntry?.()} title="Swap" onDismiss={() => {}}>
        <SwapComposer active inWallet surfaceKey="swap" controller={{ ...c }}
          onBusyChange={() => {}} onAmountEntryChange={report} />
      </ActionTray>
    );
    act(() => {
      if (tree) tree.update(node);
      else tree = create(node, { createNodeMock: ({ type, props }) => {
        const { accessibilityLabel } = props as { accessibilityLabel?: string };
        return type === 'TextInput' && accessibilityLabel?.startsWith('You pay amount') ? nativePay : null;
      } });
    });
  }
  update();
  const find = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityLabel });
  const pay = () => tree.root.findAllByType('TextInput' as never)
    .find((node) => node.props.accessibilityLabel.startsWith('You pay amount'))!;
  const pads = () => tree.root.findAllByProps({ accessibilityLabel: 'Amount keypad' }).length;
  const track = () => tree.root.findByType(StretchSlider);
  return { ...frame, c, calls, tree, entry, nativePay, update, pay, find, pads, track, close: () => act(() => tree.unmount()) };
}

test('Wallet search keeps its native editor, then Pay waits for hide and survives quote refresh only', () => {
  const drafts: string[] = [];
  const s = mountedWallet({
    phase: 'picker', pickerSide: 'output', amount: '1.00',
    selectToken: () => s.update({ phase: 'compose' }),
    setManualAmount: (amount: string) => drafts.push(amount),
  });
  const search = () => s.find('Search tokens by name, symbol or mint');
  act(() => { search().props.onFocus(); s.ime.show(true); });
  assert.deepEqual(s.ime.dismissals, []);
  assert.equal(s.pads(), 0);
  const covered = s.tree.root.findAllByType('View' as never).filter(n =>
    n.props.pointerEvents === 'none' && n.props.importantForAccessibility === 'no-hide-descendants');
  assert.equal(covered.length, 2);
  assert.equal(s.find('Hold to swap').props.disabled, true);
  act(() => s.find('USDC, USD Coin, mint ' + usdc.address).props.onPress());
  assert.equal(s.pads(), 0);
  act(() => s.pay().props.onFocus());
  assert.deepEqual(s.ime.dismissals, [true]);
  assert.equal(s.pads(), 0);
  s.update({ quote: order('refreshed') });
  assert.deepEqual(s.entry, [true]);
  assert.equal(s.pay().props.value, '1.00');
  act(() => s.ime.show(false));
  assert.equal(s.pads(), 1);
  act(() => s.find('2').props.onPress());
  assert.deepEqual(drafts, ['1.002']);
  act(() => s.ime.show(true));
  s.update({ wallet: { connected: true, address: 'other', sessionKey: 'new-session' } });
  act(() => s.ime.show(false));
  assert.equal(s.pads(), 0);
  assert.equal(s.entry.at(-1), false);
  act(() => { s.ime.show(true); s.pay().props.onFocus(); });
  act(() => s.find('Choose Receive asset, USDC').props.onPress());
  s.update({ phase: 'picker' });
  act(() => s.ime.show(false));
  assert.ok(search());
  s.update({ phase: 'compose' });
  assert.equal(s.pads(), 0);
  assert.equal(s.calls.swap, 0);
  s.close();
});

test('Wallet amount keys replace the reverse draft once and respect busy, unavailable and USD edits', () => {
  const drafts: string[] = [];
  const dollars: string[] = [];
  const s = mountedWallet({
    setManualAmount: (amount: string) => drafts.push(amount),
    editDollars: (amount: string) => dollars.push(amount),
  });
  act(() => s.pay().props.onFocus());
  act(() => s.find('Reverse pair').props.onPress());
  assert.equal(s.calls.reverse, 1);
  s.update({ inputToken: usdc, outputToken: sol, amount: '150' });
  act(() => s.find('2').props.onPress());
  s.update({ amount: '2' });
  act(() => s.find('3').props.onPress());
  assert.deepEqual(drafts, ['2', '23']);
  s.update({ interactionBusy: true });
  assert.equal(s.find('2').props.disabled, true);
  assert.equal(s.track().props.disabled, true);
  s.update({ interactionBusy: false, inputBalanceAtomic: undefined, balancesResolved: false });
  assert.equal(s.track().props.disabled, true);
  assert.equal(s.find('Checking balance…').props.disabled, true);
  s.update({ inputToken: sol, outputToken: usdc, toggleDollars: () => s.update({ solDollars: '1.0', amount: '0.006666666' }) });
  act(() => s.find('Change Pay currency').props.onPress());
  act(() => s.find('7').props.onPress());
  assert.deepEqual(dollars, ['1.07']);
  assert.equal(s.calls.swap, 0);
  s.close();
});

test('Wallet hold cancels on a new quote and double activation only confirms the current intent once', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = mountedWallet();
  const hold = () => s.find('Hold to swap');
  const activate = (label: string) => act(() =>
    s.find(label).props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }));
  act(() => hold().props.onPressIn());
  s.update({ quote: order('replacement') });
  act(() => t.mock.timers.tick(1400));
  assert.equal(s.calls.swap, 0);
  activate('Hold to swap');
  assert.ok(s.find('Confirm swap'));
  s.update({ quote: order('newer') });
  activate('Hold to swap');
  assert.equal(s.calls.swap, 0);
  activate('Confirm swap');
  assert.equal(s.calls.swap, 1);
  s.update({ quote: order('ready-again') });
  act(() => hold().props.onPressIn());
  act(() => t.mock.timers.tick(1400));
  assert.equal(s.calls.swap, 2);
  s.close();
});

test('Wallet discards delayed accessible confirmations after replacement, interruption or unmount', () => {
  const activate = { nativeEvent: { actionName: 'activate' } };
  for (const [reason, change] of Object.entries({
    quote: { quote: order('replaced') },
    picker: { phase: 'picker' },
    session: { wallet: { connected: true, address: 'fixture-wallet', sessionKey: 'replacement' } },
    busy: { interactionBusy: true },
    unavailable: { balancesResolved: false },
    refresh: { quoteRefreshing: true },
    unmount: null,
  })) {
    const s = mountedWallet();
    const original = { ...s.c };
    const arm = () => {
      act(() => s.find('Hold to swap').props.onAccessibilityAction(activate));
      return s.find('Confirm swap').props.onAccessibilityAction;
    };
    const delayed = arm();
    if (change) s.update(change);
    else s.close();
    act(() => delayed(activate));
    assert.equal(s.calls.swap, 0, reason);
    if (!change) continue;

    // Hold a second event until after the original state has returned. The
    // first event's latch would otherwise mask an identity-only guard.
    s.update(original);
    const interrupted = arm();
    s.update(change);
    s.update(original);
    const current = arm();
    act(() => interrupted(activate));
    assert.equal(s.calls.swap, 0, reason);
    act(() => { current(activate); current(activate); });
    assert.equal(s.calls.swap, 1, reason);
    s.close();
  }
});

test('Wallet ignores delayed screen reader activation after blur, background and expiration', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const activate = { nativeEvent: { actionName: 'activate' } };
  const s = mountedWallet();
  const arm = () => {
    act(() => s.find('Hold to swap').props.onAccessibilityAction(activate));
    return s.find('Confirm swap').props.onAccessibilityAction;
  };
  const blurred = arm();
  act(() => s.find('Confirm swap').props.onBlur());
  assert.ok(s.find('Hold to swap'));
  act(() => blurred(activate));
  assert.equal(s.calls.swap, 0);

  const backgrounded = arm();
  act(() => s.host.AppState.change('background'));
  act(() => backgrounded(activate));
  act(() => s.find('Hold to swap').props.onAccessibilityAction(activate));
  assert.ok(s.find('Hold to swap'));
  assert.equal(s.calls.swap, 0);
  act(() => s.host.AppState.change('active'));

  const expired = arm();
  act(() => { blurred(activate); backgrounded(activate); });
  assert.equal(s.calls.swap, 0);
  t.mock.timers.tick(60_000);
  act(() => expired(activate));
  assert.equal(s.calls.swap, 0);
  s.update({ quote: order('fresh') });
  const current = arm();
  act(() => { current(activate); current(activate); });
  assert.equal(s.calls.swap, 1);
  s.close();
});

test('Wallet measures the actual rows, keys, disclosures and primary outside the scrolling pair', () => {
  const s = mountedWallet();
  const tray = () => s.tree.root.findAllByType('MotionView' as never)
    .find((n) => n.props.style?.borderTopLeftRadius === 25)!.props.style;
  const payTop = () => {
    const rows = s.tree.root.findAllByType('View' as never).filter(n => n.props.style?.gap === 12);
    assert.equal(rows.length, 2);
    const facts = s.tree.root.findAllByType('Pressable' as never)
      .find(n => n.props.accessibilityLabel?.includes('Swap details and slippage settings'));
    const pad = s.pads() ? s.find('Amount keypad') : null;
    const keys = pad?.findAllByType('Pressable' as never);
    if (keys) assert.equal(keys.length, 12);
    const keypad = pad && keys ? 4 * keys[0].props.style({ pressed: false }).at(-1).minHeight +
      3 * pad.props.style.gap + pad.props.style.paddingBottom : 0;
    const primary = s.find('Hold to swap').props.style.minHeight;
    const scroll = s.tree.root.findByType('ScrollView' as never);
    assert.equal(scroll.findAllByProps({ accessibilityLabel: 'Hold to swap' }).length, 0);
    assert.equal(scroll.props.keyboardShouldPersistTaps, 'handled');
    assert.equal(primary, s.window.height <= 720 ? 54 : 58);
    const track = s.track();
    return s.window.height - tray().paddingBottom - primary - keypad -
      (facts?.props.style.minHeight ?? 0) - track.findAllByType('View' as never)[0].props.style.height -
      track.parent!.props.style.marginTop - rows.reduce((n, row) => n + row.props.style.minHeight, 0);
  };
  // Measured Home tabs at zero bottom inset (63) and Wallet dock (74 + 8 gap).
  assert.equal(payTop() - 63 - 82, 373);
  act(() => s.pay().props.onFocus());
  for (const [width, height, scale, fontScale, bottom, expected] of [
    [390, 844, 3, 1, 14, 321], [360, 640, 2, 1, 14, 196], [320, 568, 2, 1, 18],
    [382, 790, 1, 1, 24], [430, 932, 3, 1, 34], [390, 844, 1, 1, 14, 321], [390, 730, 2, 1.6, 22],
  ]) {
    Object.assign(s.window, { width, height, scale, fontScale });
    s.insets.bottom = bottom;
    s.update();
    assert.equal(s.pads(), 1);
    const y = payTop();
    assert.ok(y > s.insets.top + s.find('Dismiss keypad').props.style.minHeight);
    assert.equal(width - 2 * tray().paddingHorizontal, width - (width <= 355 ? 22 : 34));
    if (expected) assert.ok(Math.abs(expected - y) < 1);
  }
  s.close();
});

test('Wallet sizing retires buttons, controller aliases and adjustments without touching the new draft', async (t) => {
  const h = await createControllerFixture({ walletTray: true });
  t.after(() => h.dispose());
  h.fixture.balances = { [fixtureUsdc]: '4000000', [fixtureSol]: '3000000000' };
  await h.run((c) => c.retryBalances());
  const s = mountedWallet({ ...h.current });
  t.after(() => s.close());
  const sync = () => s.update({ ...h.current });
  act(() => s.track().findAllByType('View' as never)[0].props.onLayout({ nativeEvent: { layout: { width: 356 } } }));
  const button = (label: string) => s.track().findByProps({ accessibilityLabel: label }).props.onPress;
  const half = button('50%');
  const usdc = h.current;
  await h.run((c) => c.reversePair());
  sync();
  await h.run(() => { half(); usdc.balancePercent(50); usdc.setBalancePercent(50); });
  assert.equal(h.current.inputToken.address, fixtureSol);
  assert.equal(h.current.amount, '');
  await h.run((c) => c.reversePair());
  sync();
  await h.run(() => { half(); usdc.setBalancePercent(50); });
  assert.equal(h.current.amount, '');
  await h.run((c) => c.reversePair());
  sync();
  const sol = h.current;
  const old = s.track().props;
  const spoken = s.track().findByProps({ accessibilityRole: 'adjustable' }).props.onAccessibilityAction;
  h.fixture.balances[fixtureSol] = '1000000000';
  await h.run((c) => c.retryBalances());
  sync();
  await h.run(() => { old.onChange(25); sol.balancePercent(25); });
  assert.equal(h.current.amount, '');
  await h.run((c) => c.setManualAmount('0.14230000'));
  sync();
  await h.run(() => {
    old.onStart(); old.onChange(25); old.onCancel();
    spoken({ nativeEvent: { actionName: 'increment' } });
    sol.setBalancePercent(25);
  });
  assert.equal(h.current.amount, '0.14230000');
  const quarter = button('25%');
  await h.settle(400);
  sync();
  assert.equal(h.current.quoteCurrent, true);
  await h.run(() => quarter());
  sync();
  assert.equal(h.current.amount, '0.24875');
  const currentQuote = () => h.current.quote;
  assert.equal(currentQuote(), null);
  assert.doesNotMatch(screenText(s.tree), /\u2192/);
  await h.settle(400);
  sync();
  const quote = currentQuote();
  assert.equal(quote?.inAmountAtomic, '248750000');
  assert.equal(quote?.inputMint, fixtureSol);
  assert.match(screenText(s.tree), /\u2192/);
  await h.run(() => { quarter(); old.onChange(25); sol.balancePercent(25); });
  assert.equal(h.current.quote, quote);
  assert.equal(h.current.amount, '0.24875');
  assert.equal(h.fixture.calls.sign, 0);
  assert.equal(h.fixture.calls.execute, 0);
});

test('Wallet sizing claims the draft before the first preview and releases an untouched drag once', async (t) => {
  const h = await createControllerFixture({ walletTray: true });
  t.after(() => h.dispose());
  const s = mountedWallet({ ...h.current });
  t.after(() => s.close());
  const sync = () => s.update({ ...h.current });
  for (const finish of ['onEnd', 'onCancel']) {
    const stale = h.current;
    const drag = s.track().props;
    await h.run(() => drag.onStart());
    sync();
    await h.run((c) => {
      stale.setBalancePercent(50);
      stale.balancePercent(75);
      assert.equal(stale.sizing!.begin().current(), false);
      assert.equal(c.sizing!.begin().current(), false);
      c.setBalancePercent(25);
    });
    sync();
    assert.equal(h.current.amount, '');
    assert.equal(s.find('Reverse pair').props.disabled, true);
    await h.run(() => { drag[finish](); drag.onChange(75); });
    sync();
    assert.equal(h.current.sizing!.canStart(), true);
    await h.run(() => stale.setBalancePercent(50));
    assert.equal(h.current.amount, '');
  }
  const drag = s.track().props;
  const old = h.current;
  await h.run(() => drag.onStart());
  sync();
  await h.run(() => old.setBalancePercent(50));
  await h.run(() => { drag.onChange(25); drag.onEnd(); });
  sync();
  assert.equal(h.current.amount, '250');
  assert.equal(h.current.sizing!.canStart(), true);
  assert.equal(h.fixture.calls.sign, 0);
  assert.equal(h.fixture.calls.execute, 0);
});

test('Wallet sizing cancellation keeps the first keypad key replacing a focused reverse quote', async (t) => {
  const h = await createControllerFixture({ walletTray: true });
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1.23000'));
  await h.settle(400);
  const s = mountedWallet({ ...h.current });
  t.after(() => s.close());
  const sync = () => s.update({ ...h.current });
  act(() => s.pay().props.onFocus());
  await h.run(() => s.find('Reverse pair').props.onPress());
  sync();
  assert.equal(h.current.amount, '0.15');
  const drag = s.track().props;
  await h.run(() => { drag.onStart(); drag.onChange(75); });
  sync();
  assert.equal(h.current.amount, '2.24625');
  await h.run(() => drag.onCancel());
  sync();
  assert.equal(h.current.amount, '0.15');
  await h.run(() => s.find('2').props.onPress());
  assert.equal(h.current.amount, '2');
  assert.equal(h.fixture.calls.sign, 0);
  assert.equal(h.fixture.calls.execute, 0);
});

test('Wallet sizing owns one drag across previews and abandons it on any competing edit', async (t) => {
  const h = await createControllerFixture({ walletTray: true });
  t.after(() => h.dispose());
  const s = mountedWallet({ ...h.current });
  t.after(() => s.close());
  const sync = () => s.update({ ...h.current });
  const start = async () => {
    const track = s.track().props;
    await h.run(() => { track.onStart(); track.onChange(25); });
    sync();
    return track;
  };
  const stale = await start();
  assert.equal(h.current.amount, '250');
  await h.run((c) => c.setManualAmount('1.23000'));
  sync();
  assert.equal(s.find('Reverse pair').props.disabled, false);
  const drag = await start();
  await h.run(() => {
    stale.onCancel(); stale.onEnd(); stale.onChange(75);
    drag.onChange(50);
  });
  sync();
  assert.equal(h.current.amount, '500');
  assert.equal(s.find('Reverse pair').props.disabled, true);
  await h.settle(400);
  sync();
  assert.doesNotMatch(screenText(s.tree), /\u2192/);
  await h.run(() => drag.onCancel());
  sync();
  assert.equal(h.current.amount, '1.23000');
  const final = await start();
  await h.run(() => { final.onChange(75); final.onEnd(); final.onCancel(); final.onChange(50); });
  sync();
  assert.equal(h.current.amount, '750');
  assert.equal(s.find('Reverse pair').props.disabled, false);
  assert.equal(h.fixture.calls.sign, 0);
  assert.equal(h.fixture.calls.execute, 0);
});

test('Wallet sizing cannot resume across a picker, unavailable balance, blur or account replacement', async (t) => {
  const h = await createControllerFixture({ walletTray: true });
  t.after(() => h.dispose());
  await h.run((c) => c.setManualAmount('1'));
  const s = mountedWallet({ ...h.current });
  const sync = () => s.update({ ...h.current });
  const retain = () => {
    const track = s.track().props;
    const old = h.current;
    return () => h.run(() => {
      track.onStart(); track.onChange(50); track.onEnd();
      old.setBalancePercent(25); old.restoreSizing?.('3');
    });
  };
  const picker = retain();
  await h.run((c) => c.openPicker('output'));
  sync();
  assert.equal(s.tree.root.findAllByProps({ accessibilityLabel: '50%' }).length, 0);
  await picker();
  assert.equal(h.current.phase, 'picker');
  await h.run((c) => c.cancelPicker());
  sync();
  await picker();
  assert.equal(h.current.amount, '1');
  const blur = retain();
  await h.appState('blur');
  sync();
  assert.equal(s.track().props.disabled, true);
  await h.appState('focus');
  sync();
  await blur();
  assert.equal(h.current.amount, '1');
  const unavailable = retain();
  h.fixture.balances[fixtureUsdc] = '0';
  await h.run((c) => c.retryBalances());
  sync();
  assert.equal(s.track().props.disabled, true);
  h.fixture.balances[fixtureUsdc] = '1000000000';
  await h.run((c) => c.retryBalances());
  sync();
  await unavailable();
  assert.equal(h.current.amount, '1');
  const account = retain();
  h.fixture.wallet.sessionKey = 'replacement';
  await h.update();
  sync();
  await account();
  assert.equal(h.current.amount, '');
  act(() => s.track().findAllByType('View' as never)[0].props.onLayout({ nativeEvent: { layout: { width: 356 } } }));
  const dismissed = s.track().findByProps({ accessibilityLabel: 'Max' }).props.onPress;
  s.close();
  await h.run(() => dismissed());
  assert.equal(h.current.amount, '');
  assert.equal(h.fixture.calls.sign, 0);
  assert.equal(h.fixture.calls.execute, 0);
});

test('Wallet Swap uses reserve-aware sizing and binds HoldToConfirm to the exact quote', async () => {
  const state = controller();
  const entry: boolean[] = [];
  const h = await renderComposer(state.c, {
    inWallet: true,
    onAmountEntryChange: (active) => entry.push(active),
  });
  const asset = h.renderer.root.findByType(h.AssetSwap);
  assert.equal(asset.props.eligibleBalanceAtomic, '2995000000');
  const hold = h.renderer.root.findByType(h.HoldToConfirm);
  assert.equal(hold.props.label, 'Hold to swap');
  assert.equal(hold.props.eligible, true);
  assert.match(hold.props.secondaryText, /Min .* USDC · Network fee /);
  const oldIntent = hold.props.intentKey;
  await act(async () => {
    asset.props.onAmountFocus();
    asset.props.onAmountBlur();
  });
  assert.deepEqual(entry, [true, false]);

  await h.update({ ...state.c, quote: order('quote-new') });
  const refreshed = h.renderer.root.findByType(h.HoldToConfirm);
  assert.notEqual(refreshed.props.intentKey, oldIntent);
  assert.equal(refreshed.props.eligible, true);
  const submit = refreshed.props.onConfirm;
  await act(async () => { submit(); submit(); });
  await h.settle();
  assert.equal(state.calls.swap, 1);
  await h.dispose();
});

test('Wallet Swap disables hold confirmation while the visible quote is stale', async () => {
  const state = controller({ quoteCurrent: false, quoteRefreshing: true });
  const h = await renderComposer(state.c, { inWallet: true });
  assert.equal(h.renderer.root.findAllByType(h.HoldToConfirm).length, 0);
  assert.match(screenText(h.renderer), /Getting quote…/);
  assert.equal(h.renderer.root.findByType(h.AssetSwap).props.receiveDimmed, true);
  await h.dispose();
});

test('routed Swap retains the existing swipe control', async () => {
  const state = controller();
  const h = await renderComposer(state.c, { inWallet: false });
  assert.equal(h.renderer.root.findAllByType(h.SwipeToConfirm).length, 1);
  assert.equal(h.renderer.root.findAllByType(h.HoldToConfirm).length, 0);
  await h.dispose();
});

test('rate and minimum received use the shared number format', async () => {
  const quote = { ...order('quote-small'), inAmountAtomic: '300000', outAmountAtomic: '4518249', minimumOutAmountAtomic: '4495000' };
  const state = controller({ inputToken: usdc, outputToken: sol, quote: { ...quote, inputMint: usdc.address, outputMint: sol.address }, amount: '0.3', amountAtomic: '300000', outputUi: '0.004518' });
  const h = await renderComposer(state.c);
  const text = screenText(h.renderer);
  assert.match(text, /1 USDC = 0\.01506 SOL/);
  assert.match(text, /0\.004495 SOL/);
  assert.equal(h.renderer.root.findByType(h.SwipeToConfirm).props.slider.action, '0.3 USDC for 0.004518 SOL');
  await h.dispose();
});

test('each step of a swap has its own slider copy and nothing else on screen changes', async () => {
  const steps: [string, Record<string, unknown>, RegExp][] = [
    ['preparing', {}, /Step 1 of 3.*Preparing…/],
    ['awaiting_signature', {}, /Step 2 of 3.*Confirming/],
    ['awaiting_signature', { walletName: 'Solflare' }, /Confirming/],
    ['executing', {}, /Step 3 of 3.*Swapping…/],
    ['unknown', {}, /Checking your swap…/],
  ];
  for (const [phase, extra, expected] of steps) {
    const state = controller({ phase, interactionBusy: true, tradeInteractionBusy: true, ...extra });
    const h = await renderComposer(state.c);
    assert.match(screenText(h.renderer), expected, `${phase}`);
    assert.equal(h.renderer.root.findAllByType(h.SwipeToConfirm).length, 0);
    await h.dispose();
  }
});

test('a failure puts the plain reason in the slider small line; a retryable one taps to try again', async () => {
  const failure = plain('Price changed.', 'Tap to see the new price.', true, 'price-changed');
  const state = controller({ phase: 'failed', failure });
  const h = await renderComposer(state.c);
  const row = h.renderer.root.findAll((node) => node.props.accessibilityLabel === 'Price changed. Tap to see the new price.' && typeof node.props.onPress === 'function')[0];
  assert.ok(row);
  await act(async () => row.props.onPress());
  assert.equal(state.calls.retry, 1);
  await h.dispose();

  const noSol = controller({ phase: 'failed', failure: plain('Add a little SOL for network fees.', 'Not enough SOL for fees', false, 'no-sol') });
  const dim = await renderComposer(noSol.c);
  assert.match(screenText(dim.renderer), /Add a little SOL for network fees\./);
  assert.equal(dim.renderer.root.findAll((node) => typeof node.props.onPress === 'function' && /SOL for fees/.test(String(node.props.accessibilityLabel))).length, 0);
  await dim.dispose();
});

test('a closed wallet popup leaves the ready slider and no error text', async () => {
  const state = controller({ phase: 'compose', failure: null });
  const h = await renderComposer(state.c);
  assert.equal(h.renderer.root.findAllByType(h.SwipeToConfirm).length, 1);
  assert.doesNotMatch(screenText(h.renderer), /reject|cancel|declin|failed/i);
  await h.dispose();
});

test('a quote that failed is plain words and one tap to try again; no route turns the slider off and says why', async () => {
  const unavailable = controller({ quote: null, outputUi: '—', quoteError: plain('Swaps are unavailable right now.', 'Try again in a minute.', true, 'unavailable') });
  const h = await renderComposer(unavailable.c);
  const row = h.renderer.root.findAll((node) => node.props.accessibilityLabel === 'Swaps are unavailable right now. Try again in a minute.' && typeof node.props.onPress === 'function')[0];
  await act(async () => row.props.onPress());
  assert.equal(unavailable.calls.retry, 1);
  await h.dispose();

  const none = controller({ quote: null, outputUi: '—', amount: '2', quoteError: plain('No route', 'Try a different amount', false, 'no-route') });
  const g = await renderComposer(none.c, { inWallet: true });
  const text = screenText(g.renderer);
  assert.match(text, /No route for 2 SOL\. Try a smaller amount\./);
  assert.match(text, /No route Try a different amount/);
  assert.equal(g.renderer.root.findAllByType(g.SwipeToConfirm).length, 0);
  await g.dispose();
});

test('validation says so in the slider, dim and not tappable', async () => {
  const cases: [Record<string, unknown>, string][] = [
    [{ amount: '', amountAtomic: null, quote: null }, 'Enter an amount'],
    [{ balanceError: 'Not enough SOL' }, 'Not enough SOL'],
    [{ balanceError: 'Keep 0.005 SOL for fees' }, 'Keep 0.005 SOL for fees'],
    [{ amount: '99999999999999999999999', amountAtomic: null, quote: null }, 'Amount too large'],
  ];
  for (const [override, label] of cases) {
    const state = controller(override);
    const h = await renderComposer(state.c);
    const row = h.renderer.root.findAll((node) => node.props.accessibilityLabel === label && node.props.accessibilityState !== undefined)[0];
    assert.ok(row, label);
    assert.equal(row.props.accessibilityState.disabled, true);
    await h.dispose();
  }
});

test('not connected: the slider slot is Connect wallet and opens the wallet sheet', async () => {
  const state = controller({ wallet: { connected: false, address: null }, quote: null, amount: '', amountAtomic: null });
  const h = await renderComposer(state.c);
  const button = h.renderer.root.findAll((node) => node.props.accessibilityLabel === 'Connect wallet' && typeof node.props.onPress === 'function')[0];
  await act(async () => button.props.onPress());
  assert.equal(h.walletSheetCalls.open, 1);
  await h.dispose();
});

test('Slippage opens on the first press while the amount is being typed', async () => {
  const state = controller();
  const h = await renderComposer(state.c);
  await act(async () => h.renderer.root.findByType(h.AssetSwap).props.onAmountFocus());
  const button = h.renderer.root.findAll((node) => node.props.accessibilityLabel === 'Slippage settings' && typeof node.props.onPress === 'function')[0];
  await act(async () => button.props.onPress());
  const sheet = h.renderer.root.findAll((node) => String(node.type) === 'WalletSecondarySheet')[0];
  assert.equal(sheet.props.visible, true);
  assert.equal(state.calls.swap, 0);
  await h.dispose();
});

test('done shows the receipt and stays until the next tap on the amount', async () => {
  const done = controller({
    phase: 'confirmed', resultMessage: 'Balances have been refreshed.', receivedAtomic: '4518249',
    inputToken: usdc, outputToken: sol, amount: '0.3', amountAtomic: '300000', outputUi: '0.004518',
    quote: { ...order('quote-done'), inputMint: usdc.address, outputMint: sol.address, inAmountAtomic: '300000', outAmountAtomic: '4518249' },
    activeOrder: { ...order('order-done', 'signable'), inputMint: usdc.address, outputMint: sol.address, inAmountAtomic: '300000', outAmountAtomic: '4518249' },
    prices: { [sol.address as string]: 150 },
  });
  const h = await renderComposer(done.c, { inWallet: true });
  await h.settle(3000);
  const text = screenText(h.renderer);
  assert.match(text, /\+0\.004518 SOL received/);
  assert.match(text, /Receipt: sent 0\.3 USDC · got 0\.004518 SOL/);
  assert.equal(done.calls.invalidate, 0, 'no timer resets the done state');
  await act(async () => h.renderer.root.findByType(h.AssetSwap).props.onAmountFocus());
  assert.equal(done.calls.invalidate, 1);
  await h.dispose();
});

async function pendingWallet(t: import('node:test').TestContext, reverse = false, draft = reverse ? '1.5' : '10') {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const h = await createControllerFixture({ walletTray: true });
  t.after(() => h.dispose());
  const f = h.fixture;
  const tick = (ms: number) => h.run(() => t.mock.timers.tick(ms));
  if (reverse) await h.run((c) => c.reversePair());
  await h.run((c) => c.setManualAmount(draft));
  await tick(350);
  const s = mountedWallet({ ...h.current });
  t.after(() => s.close());
  const render = () => s.update({ ...h.current });
  if (draft) assert.equal(s.find('Hold to swap').props.disabled, false);
  const now = new Date().toISOString();
  await f.store.save({
    version: 1, outcome: 'unknown', requestId: 'recover', walletAddress: f.wallet.address!,
    inputMint: fixtureUsdc, outputMint: fixtureSol, inAmountAtomic: '10000000',
    minimumOutAmountAtomic: '149250000', lastValidBlockHeight: '1111',
    signature: 'pending-wallet-swap', createdAt: now, updatedAt: now,
  });
  const blocked = () => {
    render();
    assert.equal(h.current.pendingReady, false);
    assert.match(screenText(s.tree), /Checking your swap/);
    assert.ok(s.tree.root.findAllByProps({ accessibilityLabel: 'Hold to swap' }).every(n => n.props.disabled));
  };
  await h.resume();
  blocked();
  const receipt = async (got: string) => {
    render();
    assert.equal(h.current.phase, 'confirmed');
    assert.equal(h.current.amount, '');
    assert.equal(h.current.inputToken.address, fixtureUsdc);
    assert.equal(h.current.outputToken.address, fixtureSol);
    assert.equal(f.calls.refresh, 1);
    assert.equal((await f.store.list()).length, 0);
    const line = 'Receipt: sent 10 USDC · got ' + got;
    const visible = (n: import('react-test-renderer').ReactTestInstance | string): string =>
      typeof n === 'string' ? n : n.children.map(visible).join('');
    assert.equal(visible(s.find(line)), line);
    if (got === 'Unavailable') assert.match(screenText(s.tree), /Swap confirmed/);
    await h.run((c) => c.setManualAmount('2'));
    render();
    assert.doesNotMatch(screenText(s.tree), /Receipt: sent/);
  };
  t.after(() => {
    assert.deepEqual([f.calls.orders.length, f.calls.validate, f.calls.sign, f.calls.execute], [0, 0, 0, 0]);
  });
  return { h, f, s, render, tick, blocked, receipt };
}

for (const overlap of [false, true]) {
  test('Wallet recovery keeps an unavailable receipt ' + (overlap ? 'across resumes' : 'without overlaps'), async (t) => {
    const { h, f, blocked, receipt } = await pendingWallet(t);
    const tx = deferred<null>();
    f.signatureStatus = { confirmationStatus: 'confirmed', err: null };
    f.settledTransaction = () => tx.promise;
    f.balanceError = new Error('Balance offline');
    await h.resume();
    if (overlap) await h.resume();
    blocked();
    tx.resolve(null);
    await h.settle();
    assert.match(h.current.resultMessage ?? '', /Refresh Wallet/);
    await h.resume();
    await receipt('Unavailable');
  });
}

test('Wallet recovery shares polls during slow status and balance reads and shows settled SOL', async (t) => {
  const { h, f, tick, blocked, receipt } = await pendingWallet(t);
  const status = deferred<{ value: { confirmationStatus: string; err: null }[] }>();
  const reads = t.mock.method(f.wallet.connection!, 'getSignatureStatuses', () => status.promise);
  const balance = deferred<typeof f.balances>();
  f.balanceRequest = () => balance.promise;
  const owner = f.wallet.address!;
  const token = (amount: string) => ({ accountIndex: 1, mint: fixtureUsdc, owner, uiTokenAmount: { amount } });
  f.settledTransaction = () => ({
    transaction: { message: { accountKeys: [{ toBase58: () => owner }] } },
    meta: {
      preBalances: [1_000_000_000], postBalances: [1_162_000_000],
      preTokenBalances: [token('1000000000')], postTokenBalances: [token('990000000')],
    },
  });
  await tick(5000);
  await tick(5000);
  await h.resume();
  blocked();
  assert.equal(reads.mock.callCount(), 1);
  status.resolve({ value: [{ confirmationStatus: 'finalized', err: null }] });
  await h.settle();
  assert.equal(f.calls.balance, 2);
  await tick(5000);
  blocked();
  assert.equal((await f.store.list()).length, 1);
  balance.resolve(f.balances);
  await h.settle();
  await receipt('0.162 SOL');
});

test('Wallet recovery after leaving mid-read belongs to the returning wallet only', async (t) => {
  const { h, f, receipt, tick } = await pendingWallet(t);
  const original = f.wallet;
  const tx = deferred<null>();
  f.signatureStatus = { confirmationStatus: 'confirmed', err: null };
  f.settledTransaction = () => tx.promise;
  await h.resume();
  await h.update({ walletTray: true, active: false });
  f.wallet = { ...original, address: 'another-owner', sessionKey: 'another-session' };
  await h.update({ walletTray: true });
  await h.run((c) => c.setManualAmount('7'));
  await tick(350);
  const quote = h.current.quote;
  tx.resolve(null);
  await h.settle();
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.amount, '7');
  assert.equal(h.current.quote, quote);
  assert.equal(f.calls.refresh, 0);
  assert.equal((await f.store.list(original.address!)).length, 1);
  await h.update({ walletTray: true, active: false });
  await h.update({ walletTray: true });
  await tick(350);
  assert.equal(h.current.amount, '7');
  assert.ok(h.current.quoteCurrent && h.current.quote !== quote);
  f.wallet = original;
  await h.update();
  await receipt('Unavailable');
});

test('Wallet recovery survives a rapid same-session return and ignores the abandoned read', async (t) => {
  const { h, f, receipt, blocked } = await pendingWallet(t);
  const old = deferred<null>();
  f.signatureStatus = { confirmationStatus: 'confirmed', err: null };
  f.settledTransaction = () => old.promise;
  await h.resume();
  await h.update({ walletTray: true, active: false });
  assert.equal((await f.store.list()).length, 1);
  const next = deferred<null>();
  f.settledTransaction = () => next.promise;
  await h.update({ walletTray: true });
  await h.resume();
  old.resolve(null);
  await h.settle();
  blocked();
  assert.equal(f.calls.refresh, 0);
  next.resolve(null);
  await h.settle();
  await receipt('Unavailable');
});

for (const [typed, kept] of [['7', '7'], ['10.000000', ''], ['', '']] as const) {
  test('Wallet recovery of 10 USDC clears only its exact spend, draft ' + (typed || 'empty'), async (t) => {
    const { h, f, s, render } = await pendingWallet(t, false, typed);
    f.signatureStatus = { confirmationStatus: 'confirmed', err: null };
    await h.resume();
    render();
    assert.equal(h.current.amount, kept);
    assert.equal(h.current.quote, null);
    assert.ok(s.find('Receipt: sent 10 USDC · got Unavailable'));
    await h.resume();
    assert.equal(h.current.amount, kept);
    assert.equal(f.calls.refresh, 1);
  });
}

test('Wallet recovery of a second receipt preserves the edit that dismissed the first', async (t) => {
  const { h, f, s, render } = await pendingWallet(t);
  const [first] = await f.store.list();
  await f.store.save({
    ...first, requestId: 'older', updatedAt: '2020-01-01T00:00:00Z',
    inAmountAtomic: '4000000', signature: 'older-wallet-swap',
  });
  f.signatureStatus = { confirmationStatus: 'confirmed', err: null };
  await h.resume();
  render();
  assert.ok(s.find('Receipt: sent 10 USDC · got Unavailable'));
  assert.equal(h.current.amount, '');
  await h.run((c) => c.setManualAmount('1'));
  render();
  assert.equal(h.current.amount, '1');
  assert.ok(s.find('Receipt: sent 4 USDC · got Unavailable'));
  assert.equal(f.calls.refresh, 2);
  assert.equal((await f.store.list()).length, 0);
});

for (const exact of [true, false]) {
  test('Wallet recovery resets reversal and clears only spent USD, match ' + exact, async (t) => {
    const h = await createControllerFixture({ walletTray: true });
    t.after(() => h.dispose());
    const f = h.fixture;
    await h.run((c) => c.setManualAmount('10'));
    await h.settle(350);
    await h.run((c) => c.reversePair());
    await h.run((c) => c.toggleDollars!());
    assert.equal(h.current.solDollars, '22.50');
    const now = new Date().toISOString();
    await f.store.save({
      version: 1, outcome: 'unknown', requestId: 'usd-recovery', walletAddress: f.wallet.address!,
      inputMint: fixtureSol, outputMint: fixtureUsdc, inAmountAtomic: exact ? '150000000' : '149999999',
      minimumOutAmountAtomic: '10000000', lastValidBlockHeight: '1111',
      signature: 'pending-usd-swap', createdAt: now, updatedAt: now,
    });
    f.signatureStatus = { confirmationStatus: 'confirmed', err: null };
    await h.resume();
    assert.equal(h.current.phase, 'confirmed');
    assert.equal(h.current.solDollars, exact ? undefined : '22.50');
    assert.equal(h.current.amount, exact ? '' : '0.15');
    await h.run((c) => c.reversePair());
    assert.equal(h.current.amount, '');
    assert.equal(f.calls.orders.length + f.calls.sign + f.calls.execute, 0);
  });
}

test('Wallet recovery retries durable cleanup without replaying the receipt or clearing the next draft', async (t) => {
  const { h, f, s, render, tick } = await pendingWallet(t);
  const write = deferred<void>();
  f.storageWriteRequest = () => write.promise;
  f.signatureStatus = { confirmationStatus: 'confirmed', err: null };
  await h.resume();
  render();
  assert.equal(h.current.pendingReady, false);
  assert.match(screenText(s.tree), /Receipt: sent 10 USDC/);
  await h.resume();
  write.reject(new Error('Cleanup offline'));
  await h.settle();
  render();
  assert.equal(s.find('Retry pending status check').props.disabled, false);
  assert.equal(f.calls.refresh, 1);
  assert.equal((await f.store.list()).length, 1);
  await h.run((c) => c.setManualAmount('2'));
  await tick(350);
  render();
  assert.equal(h.current.pendingReady, false);
  assert.equal(s.tree.root.findAllByProps({ accessibilityLabel: 'Hold to swap' }).length, 0);
  f.storageWriteRequest = null;
  await h.run(() => s.find('Retry pending status check').props.onPress());
  render();
  assert.equal(h.current.phase, 'compose');
  assert.equal(h.current.amount, '2');
  assert.equal(f.calls.refresh, 1);
  assert.equal((await f.store.list()).length, 0);
  assert.equal(s.find('Hold to swap').props.disabled, false);
});

test('Wallet recovery reports another pair without borrowing or clearing the current draft', async (t) => {
  const { h, f, s, render } = await pendingWallet(t, true);
  f.signatureStatus = { confirmationStatus: 'confirmed', err: null };
  await h.resume();
  render();
  assert.equal(h.current.amount, '1.5');
  assert.equal(h.current.inputToken.address, fixtureSol);
  assert.equal(h.current.outputToken.address, fixtureUsdc);
  assert.equal(f.calls.refresh, 1);
  assert.equal((await f.store.list()).length, 0);
  assert.doesNotMatch(screenText(s.tree), /Receipt: sent/);
  assert.ok(s.find('The previous swap is confirmed. Balances have been refreshed.'));
});

test('Wallet recovery keeps the next draft blocked until every pending row is resolved', async (t) => {
  const { h, f, s, render, blocked, tick } = await pendingWallet(t);
  const [first] = await f.store.list();
  await f.store.save({ ...first, requestId: 'older', updatedAt: '2020-01-01T00:00:00Z', signature: null });
  f.signatureStatus = { confirmationStatus: 'confirmed', err: null };
  await h.resume();
  render();
  assert.match(screenText(s.tree), /Receipt: sent 10 USDC/);
  assert.equal(h.current.pendingReady, false);
  assert.equal((await f.store.list())[0].requestId, 'older');
  await h.run((c) => c.setManualAmount('1'));
  await tick(350);
  blocked();
  assert.equal(h.current.unknownRequestId, 'older');
  f.blockHeight = 1112;
  await tick(5000);
  await tick(350);
  render();
  assert.equal(h.current.amount, '1');
  assert.equal(f.calls.refresh, 1);
  assert.equal((await f.store.list()).length, 0);
  assert.equal(s.find('Hold to swap').props.disabled, false);
});

test('Wallet recovery keeps unknown work through errors and retries a failure with a fresh quote only', async (t) => {
  const { h, f, s, render, blocked, tick } = await pendingWallet(t);
  f.statusError = new Error('Status unavailable');
  await h.resume();
  blocked();
  assert.equal((await f.store.list()).length, 1);
  f.statusError = null;
  f.signatureStatus = { confirmationStatus: 'confirmed', err: { InstructionError: [0, 1] } };
  await tick(5000);
  render();
  assert.equal(h.current.phase, 'failed');
  assert.equal(h.current.amount, '10');
  assert.equal((await f.store.list()).length, 0);
  assert.equal(f.calls.refresh, 0);
  const retry = s.find("This swap couldn't be built. Try a different amount.");
  const before = f.calls.quotes.length;
  await h.run(() => retry.props.onPress());
  await tick(350);
  render();
  assert.equal(f.calls.quotes.length, before + 1);
  assert.equal(s.find('Hold to swap').props.disabled, false);
});

test('picking a token and the wallet-sheet gate: the slider will not swipe while a surface is open', async () => {
  const state = controller();
  const h = await renderComposer(state.c, { walletActions: true });
  const slippage = h.renderer.root.findAll((node) => node.props.accessibilityLabel === 'Slippage settings' && typeof node.props.onPress === 'function')[0];
  await act(async () => slippage.props.onPress());
  assert.equal(h.renderer.root.findByType(h.SwipeToConfirm).props.disabled, true);
  await h.dispose();
});

test('Swap waits during restore and offers chain-specific recovery for signed-in accounts', async () => {
  for (const access of [
    { kind: 'restoring', label: 'Restoring account…' },
    { kind: 'setup', label: 'Finish Solana setup' },
    { kind: 'external', label: 'Reconnect Solana wallet' },
  ]) {
    const state = controller({ wallet: { connected: false, address: null }, quote: null, amount: '', amountAtomic: null });
    const h = await renderComposer(state.c, { access });
    const button = h.renderer.root.findAll((node) => node.props.accessibilityLabel === access.label && typeof node.props.onPress === 'function')[0];
    assert.ok(button);
    assert.equal(button.props.disabled, access.kind === 'restoring');
    if (!button.props.disabled) await act(async () => button.props.onPress());
    assert.equal(h.walletSheetCalls.open, access.kind === 'restoring' ? 0 : 1);
    await h.dispose();
  }
});

test('Wallet search uses one keyboard frame through the tray, panel and actual Swap composer', () => {
  const frame = walletFormFixture(390, 844);
  const state = controller({ phase: 'picker' });
  const composer = loadComposer();
  Object.assign(frame.mocks, {
    '@/features/swap/useSwapController': { SOL: sol, USDC: usdc, useSwapController: () => state.c },
    '@/features/swap/components/SwapComposer': composer,
    '@/features/wallet/swap-prefill': require('../wallet/swap-prefill'),
  });
  const { ActionTray } = frame.load('@/components/ui/ActionTray') as typeof import('@/components/ui/ActionTray');
  const { WalletActionPanel } = frame.load('WalletActionPanel') as typeof import('@/features/wallet/WalletActionPanel');
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <ActionTray visible swap searching title="Swap" onDismiss={frame.noop} keyboardHandledByParent
        walletDock={{ expanded: false, setExpanded: frame.noop }}>
        <WalletActionPanel active searching surfaceKey="draft" onBusyChange={frame.noop} />
      </ActionTray>,
    );
  });
  const show = frame.keyboard.keyboardDidShow as (event: unknown) => void;
  const holds = () => tree.root.findAllByType(composer.HoldToConfirm);
  const picker = tree.root.findByType('InlineTokenPicker' as never);
  const compact = () => tree.root.findByType(composer.SwapComposer).props.compactSearch;
  act(() => show({ endCoordinates: { screenY: 310, width: 210, height: 250 } }));
  assert.equal(compact(), false);
  assert.equal(holds().length, 1);
  assert.equal(holds()[0].props.eligible, false);
  act(() => show({ endCoordinates: { screenY: 310, width: 390, height: 534 } }));
  assert.equal(compact(), true);
  assert.equal(holds().length, 0);
  act(() => frame.keyboard.keyboardDidHide());
  assert.equal(compact(), false);
  assert.equal(holds().length, 1);
  assert.equal(picker, tree.root.findByType('InlineTokenPicker' as never));
  assert.equal(state.calls.swap, 0);
  act(() => tree.unmount());
});

test('Wallet picker replaces the pair in place while Spot keeps its sheet', async () => {
  const state = controller({ phase: 'picker', pickerSide: 'input' });
  const tray = await renderComposer(state.c, {inWallet:true});
  assert.equal(tray.renderer.root.findAllByType(tray.AssetSwap).length,0);
  assert.equal(tray.renderer.root.findAll(node => String(node.type) === 'InlineTokenPicker').length,1);
  const hold = tray.renderer.root.findByType(tray.HoldToConfirm);
  assert.equal(hold.props.eligible, false);
  await act(async () => hold.props.onConfirm());
  assert.equal(state.calls.swap, 0);
  await tray.dispose();
  const spot = await renderComposer(state.c,{inWallet:false});
  assert.equal(spot.renderer.root.findAllByType(spot.AssetSwap).length,1);
  assert.equal(spot.renderer.root.findAll(node => String(node.type) === 'RoutedTokenPicker').length,1);
  await spot.dispose();
});

test('Wallet entry, error and refresh actions do not submit a trade', async () => {
  const state = controller({ amount: '', amountAtomic: null, quote: null, quoteCurrent: false });
  const h = await renderComposer(state.c, { inWallet: true });
  let focuses = 0;
  h.renderer.root.findByType(h.AssetSwap).props.payInputRef.current = { focus: () => focuses++ };
  await act(async () => h.renderer.root.findByProps({ accessibilityLabel: 'Enter an amount' }).props.onPress());
  assert.equal(focuses, 1);
  for (const [overrides, label] of [
    [{ amount: '0' }, 'Amount too small'],
    [{ amount: '5', amountAtomic: '5000000000', balanceError: 'Not enough SOL' }, 'Insufficient SOL'],
    [{ amount: '1', amountAtomic: '1000000000' }, 'Quote unavailable'],
    [
      {
        amount: '1',
        amountAtomic: '1000000000',
        quote: { ...order('expired'), expiresAt: new Date(0).toISOString() },
      },
      'Quote expired',
    ],
  ] as const) {
    await h.update({ ...state.c, ...overrides });
    assert.match(screenText(h.renderer), new RegExp(label));
    assert.equal(h.renderer.root.findAllByType(h.HoldToConfirm).length, 0);
  }
  await act(async () =>
    h.renderer.root.findByProps({ accessibilityLabel: 'Quote expired Refresh quote' }).props.onPress(),
  );
  assert.equal(state.calls.retry, 1);
  assert.equal(state.calls.swap, 0);
  await h.dispose();
});

test('Wallet presents spendable SOL, keeps gross projection inputs and prioritizes Retry balance', async (t) => {
  let retries = 0;
  const state = controller({ amount: '', amountAtomic: null, quote: null, quoteCurrent: false,
    inputBalanceAtomic: '1000000000' });
  const h = await renderComposer(state.c, { inWallet: true });
  t.after(() => h.dispose());
  const props = h.renderer.root.findByType(h.AssetSwap).props;
  assert.equal(props.inputBalance, '1000000000');
  assert.equal(props.eligibleBalanceAtomic, '995000000');
  assert.match(screenText(h.renderer), /0\.995.*SOL.*available/);
  const failed = controller({ phase: 'failed', failure: plain('Failure', 'Retry', true),
    retryBalances: async () => { retries++; }, balancesResolved: false, balancesError: 'Unavailable' });
  await h.update(failed.c);
  const action = h.renderer.root.findByProps({ accessibilityLabel: 'Retry balance' });
  await act(async () => action.props.onPress());
  assert.equal(retries, 1);
  assert.equal(h.renderer.root.findAllByType(h.HoldToConfirm).length, 0);
});

test('Wallet masks empty balance hints, both picker sides and the pair across pending reads', async () => {
  const state = controller({ amount: '', amountAtomic: null, quote: null, quoteCurrent: false });
  const h = await renderComposer(state.c, { inWallet: true, hidden: true });
  const pair = () => h.renderer.root.findByType(h.AssetSwap).props;
  const visible = () => screenText(h.renderer).replaceAll(' | ', '');
  assert.equal(pair().hidden, true);
  assert.doesNotMatch(visible(), /SOL available/);
  await h.update({ ...state.c, balancesError: 'offline' });
  assert.match(screenText(h.renderer), /Retry balance/);
  await h.update({ ...state.c, inputBalanceAtomic: '6000000000' });
  assert.doesNotMatch(visible(), /SOL available/);
  await h.update({ ...state.c, inputBalanceAtomic: '6000000000' }, false);
  assert.match(visible(), /5\.995 SOL available/);
  for (const pickerSide of ['input', 'output']) {
    await h.update({ ...state.c, phase: 'picker', pickerSide });
    assert.equal(h.renderer.root.findByType('InlineTokenPicker' as never).props.hidden, true);
    assert.doesNotMatch(visible(), /SOL available/);
  }
  const valid = controller();
  await h.update(valid.c);
  assert.equal(pair().eligibleBalanceAtomic, '2995000000');
  const intent = () => h.renderer.root.findByType(h.HoldToConfirm).props.intentKey;
  const before = intent();
  assert.ok(before);
  await h.update(valid.c, false);
  assert.equal(intent(), before);
  await h.update({ ...valid.c, balanceError: 'Not enough SOL' });
  assert.match(screenText(h.renderer), /Insufficient SOL/);
  assert.equal(h.renderer.root.findAllByType(h.HoldToConfirm).length, 0);
  await h.update({ ...valid.c, quoteCurrent: false, quoteRefreshing: true });
  assert.equal(pair().hidden, true);
  assert.equal(pair().receiveDimmed, true);
  assert.equal(h.renderer.root.findAllByType(h.HoldToConfirm).length, 0);
  assert.equal(valid.calls.swap + state.calls.swap, 0);
  await h.dispose();
});

test('Wallet shows exact review terms in the tray, spoken hint and Details, across a repeated quote ID', () => {
  const q = order('repeated');
  const notice = 'Fees changed. Review before swapping.';
  const s = mountedWallet({ quote: q, quoteRevision: 1 });
  const announcements: string[] = [];
  Object.assign(s.host.AccessibilityInfo, {
    announceForAccessibility: (message: string) => announcements.push(message),
  });
  const event = { nativeEvent: { actionName: 'activate' } };
  const hold = () => s.find('Hold to swap');
  assert.match(hold().props.accessibilityHint, /Estimate .*Provider fee 0 \(0%\)/);
  act(() => hold().props.onAccessibilityAction(event));
  const previous = s.find('Confirm swap').props.onAccessibilityAction;
  const quote = {
    ...q,
    minimumOutAmountAtomic: '149250001',
    fees: { ...q.fees, providerFeeAtomic: '1', providerFeeBps: 1, priorityFeeLamports: '1' },
  };
  s.update({ quote, quoteRevision: 2, feeReview: { notice, prepared: true } });
  s.update();
  assert.deepEqual(announcements, [notice]);
  act(() => previous(event));
  assert.equal(s.calls.swap, 0);
  const terms = 'Prepared · Min 149.250001 USDC · Network fee 0.000005001 SOL · Provider fee 0.000000001 SOL (0.01%)';
  assert.ok(hold().props.accessibilityHint.includes(terms));
  assert.ok(screenText(s.tree).includes(terms));
  assert.ok(screenText(s.tree).includes(notice));
  const details = s.tree.root.findAllByType('Pressable' as never)
    .find((n) => n.props.accessibilityLabel?.includes('Swap details and slippage settings'))!;
  act(() => details.props.onPress());
  const sheet = s.tree.root.findByType('WalletSecondarySheet' as never);
  assert.equal(sheet.props.visible, true);
  const text = screenText(s.tree);
  for (const disclosure of ['Provider fee mint', String(sol.address), '0.000000001 SOL (0.01%)',
    '149.250001 USDC', 'Prepared network fee', '0.000005001 SOL', 'Fixture route 100%']) {
    assert.ok(text.includes(disclosure), disclosure);
  }
  act(() => sheet.props.onClose());
  assert.equal(s.calls.invalidate, 0);
  assert.deepEqual(announcements, [notice]);
  assert.ok(hold().props.accessibilityHint.includes(terms));
  act(() => hold().props.onAccessibilityAction(event));
  const preparedActivation = s.find('Confirm swap').props.onAccessibilityAction;
  s.update({ quoteRevision: 3 });
  act(() => preparedActivation(event));
  assert.equal(s.calls.swap, 0);
  assert.deepEqual(announcements, [notice, notice]);
  s.close();
});

test('unknown fees show the reserve limit and each missing component without inventing zero', () => {
  const quote = order('unavailable');
  const s = mountedWallet({ quote, quoteRevision: 1 });
  Object.assign(s.host.AccessibilityInfo, { announceForAccessibility: () => {} });
  Object.assign(s.window, { width: 320, height: 568, fontScale: 1.6 });
  act(() => s.pay().props.onFocus());
  const fees = {
    ...quote.fees, signatureFeeLamports: null, priorityFeeLamports: null, rentFeeLamports: null,
    providerFeeAtomic: null, providerFeeBps: 20,
  };
  s.update({
    quote: { ...quote, fees }, quoteRevision: 2,
    feeReview: { notice: 'Review the fee limit before swapping.', prepared: true },
  });
  const hold = s.find('Hold to swap');
  assert.equal(s.pads(), 1);
  assert.equal(hold.props.disabled, false);
  assert.match(hold.props.accessibilityHint, /Network fee unavailable · Limit 0.005 SOL · Provider fee Unavailable \(0.2%\)/);
  assert.ok(screenText(s.tree).includes('Review the fee limit before swapping.'));
  act(() => s.pay().props.onBlur());
  s.update();
  act(() => s.tree.root.findAllByType('Pressable' as never)
    .find((n) => n.props.accessibilityLabel?.includes('Swap details and slippage settings'))!.props.onPress());
  const text = screenText(s.tree);
  for (const label of ['Signature fee', 'Priority fee', 'Account creation']) {
    assert.ok(text.includes(label + ' | Unavailable'), label);
  }
  s.close();
});

test('Android Wallet Details stays in the activity window, restores focus and reuses the prepared order', async (t) => {
  const h = await createControllerFixture({ walletTray: true });
  t.after(() => h.dispose());
  const f = h.fixture;
  f.signError = Error('User rejected the request.');
  f.orderRequest = async (request) => {
    const order = h.baseOrder(request);
    return { ...order, fees: { ...order.fees, priorityFeeLamports: String(f.calls.orders.length) } };
  };
  await h.run((c) => c.setManualAmount('1'));
  await h.settle(350);

  const frame = walletFormFixture(360, 640);
  const focus: number[] = [];
  Object.assign(frame.host.AccessibilityInfo, {
    announceForAccessibility: () => {}, isReduceMotionEnabled: async () => true,
    setAccessibilityFocus: (id: number) => focus.push(id),
    addEventListener: () => ({ remove: () => {} }),
  });
  Object.assign(frame.host, { findNodeHandle: (node: { tag: number } | null) => node?.tag ?? null });
  Object.assign(frame.mocks['react-native-keyboard-controller'] as object, { KeyboardAvoidingView: 'Overlay' });
  const { WalletDialogHost } = frame.load('@/features/wallet/WalletSecondarySheet') as typeof import('../wallet/WalletSecondarySheet');
  const { SwapComposer } = loadComposer(undefined, frame);
  const { ActionTray } = frame.load('@/components/ui/ActionTray') as typeof import('@/components/ui/ActionTray');
  let tree!: ReactTestRenderer;
  const render = async (active = true) => {
    const screen = (
      <WalletDialogHost>
        <ActionTray visible swap backHandledByParent title="Swap" onDismiss={() => {}}>
          <SwapComposer inWallet active={active} surfaceKey="swap" controller={h.current} onBusyChange={() => {}} />
        </ActionTray>
      </WalletDialogHost>
    );
    await act(async () => {
      if (tree) tree.update(screen);
      else tree = create(screen, { createNodeMock: ({ props }) => {
        const p = props as Record<string, string>;
        if (p.children === 'Swap details') return { tag: 1 };
        if (p.accessibilityLabel?.includes('Swap details and slippage settings')) return { tag: 2 };
        return null;
      } });
    });
  };
  await render();
  t.after(() => act(async () => tree.unmount()));
  const button = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityLabel });
  const activate = async (label: string) => act(async () => {
    button(label).props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
  });
  const open = async () => {
    const details = tree.root.findAllByType('Pressable' as never)
      .find((node) => node.props.accessibilityLabel?.includes('Swap details and slippage settings'))!;
    await act(async () => details.props.onPress());
    // A focusable native Modal would trigger host blur and invalidate this review.
    assert.equal(tree.root.findAllByType('Modal' as never).filter((n) => n.props.visible).length, 0);
    const dialog = tree.root.findByType('Overlay' as never);
    assert.ok(dialog.findByType('ScrollView' as never));
    dialog.findByProps({ accessibilityRole: 'header' }).props.onLayout();
    assert.equal(button('Hold to swap').props.disabled, true);
    assert.ok(tree.root.findAllByProps({ pointerEvents: 'none', importantForAccessibility: 'no-hide-descendants' }).length);
  };
  await activate('Hold to swap');
  await activate('Confirm swap');
  await render();
  assert.equal(h.current.feeReview?.prepared, true);
  assert.equal(f.calls.sign, 0);
  const original = h.current.quote;
  const backCount = frame.back.size;
  await open();
  assert.ok(screenText(tree).includes('Prepared network fee'));
  assert.equal(frame.back.size, backCount + 1);
  await act(async () => {
    assert.equal([...frame.back].at(-1)!(), true);
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  assert.deepEqual(focus, [1, 2]);
  assert.equal(frame.back.size, backCount);
  assert.equal(button('Hold to swap').props.disabled, false);
  await open();
  await act(async () => button('Close Swap details').props.onPress());
  await h.settle(340);
  assert.equal(h.current.quote, original);
  assert.equal(f.calls.quotes.length, 1);
  await activate('Hold to swap');
  await activate('Confirm swap');
  assert.equal(f.calls.orders.length, 1);
  assert.equal(f.calls.sign, 1);
  assert.equal(f.calls.execute, 0);

  await h.run((c) => c.retry());
  await h.settle(50);
  await h.run((c) => c.swap());
  await render();
  await open();
  await h.appState('blur');
  await render();
  assert.equal(h.current.feeReview, undefined);
  assert.equal(h.current.quoteCurrent, false);
  assert.ok(!screenText(tree).includes('Prepared network fee'));
  await render(false);
  assert.equal(frame.back.size, backCount);
});


function priceClock(t: import('node:test').TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const original = Date.now;
  let now = original();
  Date.now = () => now;
  t.after(() => { Date.now = original; });
  return (ms: number, tick = true) => {
    now += ms;
    if (tick) t.mock.timers.tick(ms);
  };
}

const priceResult = (price: number, at = Date.now()) => ({
  asOf: new Date(at).toISOString(),
  prices: [{ mint: fixtureSol, usdPrice: price }],
});

test('USD expiry freezes the focused keypad, cancels the hold and resumes the same cents', async (t) => {
  const advance = priceClock(t);
  const h = await createControllerFixture({ walletTray: true, requestedMint: fixtureSol });
  t.after(() => h.dispose());
  await h.run((c) => c.toggleDollars!());
  await h.run((c) => c.editDollars!('1.2'));
  await h.run(() => advance(350));
  const s = mountedWallet({ ...h.current });
  t.after(() => s.close());
  const update = () => s.update({ ...h.current });
  act(() => s.pay().props.onFocus());
  assert.equal(s.pay().props.value, '1.2');
  assert.equal(s.pay().props.accessibilityLabel, 'You pay amount in USD');
  assert.equal(h.current.amount, '0.008');
  const focused = s.pay();
  const oldKey = s.find('7').props.onPress;
  const oldPaste = s.pay().props.onChangeText;
  await h.run(() => advance(14649));
  update();
  assert.equal(s.find('7').props.disabled, false);
  act(() => s.find('Hold to swap').props.onPressIn());
  await h.run(() => advance(1));
  update();
  // Android blurs an already focused native field when editable becomes false.
  act(() => s.pay().props.onBlur());
  assert.equal(s.pads(), 1);
  assert.equal(s.pay().props.value, '1.2');
  assert.equal(s.pay().props.accessibilityLabel, 'You pay amount in USD');
  assert.equal(s.find('7').props.disabled, true);
  assert.equal(s.pay(), focused);
  assert.equal(s.pay().props.editable, false);
  assert.equal(s.pay().props.caretHidden, true);
  assert.equal(s.pay().props.contextMenuHidden, true);
  assert.equal(s.pay().props.accessibilityState.disabled, true);
  assert.equal(s.pay().props.accessibilityElementsHidden, false);
  assert.equal(s.entry.at(-1), true);
  assert.match(screenText(s.tree), /SOL price expired/);
  assert.doesNotMatch(screenText(s.tree), /Hold to swap|Confirm swap|→/);
  assert.equal(h.current.quote, null);
  assert.equal(h.current.inputUsd, null);
  await h.run(() => {
    oldKey();
    oldPaste('99');
    s.pay().props.onChangeText('45');
    s.find('7').props.onPress();
    s.find('Delete previous digit').props.onPressIn();
    advance(1600);
    s.find('Delete previous digit').props.onPressOut();
  });
  assert.equal(h.current.solDollars, '1.2');
  assert.equal(s.nativePay.focuses, 0);
  await h.run(() => s.find('Refresh price').props.onPress());
  update();
  assert.equal(s.nativePay.focuses, 1);
  assert.equal(s.pay().props.caretHidden, false);
  assert.equal(s.find('7').props.disabled, false);
  assert.equal(s.pay(), focused);
  assert.equal(s.pads(), 1);
  assert.equal(s.pay().props.editable, true);
  assert.equal(s.pay().props.accessibilityState.disabled, false);
  await h.run(() => { oldKey(); oldPaste('50'); });
  assert.equal(h.current.solDollars, '1.2');
  await h.run(() => s.find('7').props.onPress());
  update();
  assert.equal(h.current.solDollars, '1.27');
  assert.equal(h.current.amount, '0.008466666');
  await h.run(() => s.pay().props.onChangeText('1.278'));
  assert.equal(h.current.solDollars, '1.27');
  await h.run(() => advance(15000));
  update();
  act(() => s.pay().props.onBlur());
  assert.equal(s.pads(), 1);
  await h.run(() => s.find('Use SOL').props.onPress());
  update();
  assert.equal(s.nativePay.focuses, 2);
  assert.equal(s.pay().props.caretHidden, false);
  assert.equal(s.pay(), focused);
  assert.equal(s.pay().props.accessibilityLabel, 'You pay amount in SOL');
  assert.equal(s.pay().props.editable, true);
  assert.equal(s.pay().props.accessibilityState.disabled, false);
  assert.equal(s.pay().props.value, '0.008466666');
  assert.equal(s.pads(), 1);
  assert.equal(s.find('Refresh price').props.disabled, false);
  act(() => s.pay().props.onBlur());
  assert.equal(s.pads(), 0);
  assert.equal(h.fixture.calls.orders.length + h.fixture.calls.sign + h.fixture.calls.execute, 0);
});

test('USD expiry still allows explicit dismissal and Android Back after native blur', async (t) => {
  const advance = priceClock(t);
  const h = await createControllerFixture({ walletTray: true, requestedMint: fixtureSol });
  t.after(() => h.dispose());
  await h.run((c) => c.toggleDollars!());
  await h.run((c) => c.editDollars!('0.10'));
  const s = mountedWallet({ ...h.current });
  t.after(() => s.close());
  for (const back of [false, true]) {
    act(() => s.pay().props.onFocus());
    await h.run(() => advance(15000));
    s.update({ ...h.current });
    act(() => s.pay().props.onBlur());
    assert.equal(s.pads(), 1);
    act(() => {
      if (back) assert.equal([...s.back].at(-1)!(), true);
      else s.find('Dismiss keypad').props.onPress();
    });
    assert.equal(s.entry.at(-1), false);
    assert.equal(s.pads(), 0);
    await h.run(() => s.find('Refresh price').props.onPress());
    s.update({ ...h.current });
    assert.equal(s.nativePay.focuses, 0);
    assert.equal(s.pads(), 0);
    assert.equal(s.pay().props.value, '0.10');
  }
});

test('USD expiry checks the clock before retained edits or accessible approval, even with a fresh quote', async (t) => {
  const advance = priceClock(t);
  const h = await createControllerFixture({ walletTray: true, requestedMint: fixtureSol });
  t.after(() => h.dispose());
  await h.run((c) => c.toggleDollars!());
  await h.run((c) => c.editDollars!('1.'));
  await h.run(() => advance(14000));
  assert.equal(h.current.quoteCurrent, true);
  const s = mountedWallet({ ...h.current });
  t.after(() => s.close());
  const activate = { nativeEvent: { actionName: 'activate' } };
  act(() => s.find('Hold to swap').props.onAccessibilityAction(activate));
  const confirm = s.find('Confirm swap').props.onAccessibilityAction;
  const retained = h.current;
  advance(1000, false);
  await h.run(async () => {
    retained.editDollars!('1.5');
    confirm(activate);
    await retained.swap();
  });
  assert.equal(h.current.solDollars, '1.');
  assert.equal(h.current.amount, '0.006666666');
  assert.equal(h.fixture.calls.orders.length + h.fixture.calls.sign + h.fixture.calls.execute, 0);
  await h.run(() => t.mock.timers.tick(1000));
  s.update({ ...h.current });
  assert.doesNotMatch(screenText(s.tree), /Confirm swap/);
  await h.run((c) => c.refreshPrice!());
  await h.run(() => advance(350));
  await h.run(async () => { await retained.swap(); confirm(activate); });
  assert.equal(h.fixture.calls.orders.length, 0);
});

test('USD expiry uses the original timestamp, retries once and reprices typed cents but not exact SOL', async (t) => {
  const advance = priceClock(t);
  let response = Promise.resolve(priceResult(150, Date.now() - 14900));
  let calls = 0;
  const h = await createControllerFixture({
    walletTray: true, requestedMint: fixtureSol,
    controllerOptions: { fetchTokenPrices: () => { calls++; return response; } },
  });
  t.after(() => h.dispose());
  await h.run((c) => c.toggleDollars!());
  await h.run((c) => c.editDollars!('1.27'));
  await h.run(() => advance(100));
  assert.equal(h.current.priceIssue, 'expired');
  const delayed = deferred<ReturnType<typeof priceResult>>();
  response = delayed.promise;
  const refresh = h.current.refreshPrice!;
  await h.run(() => { refresh(); refresh(); });
  assert.equal(calls, 2);
  assert.equal(h.current.priceIssue, 'loading');
  assert.equal(h.current.refreshPrice, undefined);
  await h.run(() => delayed.reject(new Error('offline')));
  assert.equal(h.current.priceIssue, 'unavailable');
  assert.equal(h.current.solDollars, '1.27');
  assert.equal(h.current.amount, '0.008466666');
  for (const bad of [
    priceResult(200, Date.now() + 1), priceResult(200, Date.now() - 15000),
    { ...priceResult(200), asOf: 'invalid' }, priceResult(NaN), priceResult(0),
    { ...priceResult(200), prices: [] },
    { ...priceResult(200), prices: [...priceResult(200).prices, ...priceResult(200).prices] },
  ]) {
    response = Promise.resolve(bad);
    await h.run((c) => c.refreshPrice!());
    assert.equal(h.current.priceIssue, 'unavailable');
    assert.equal(h.current.solDollars, '1.27');
    assert.equal(h.current.quote, null);
  }
  response = Promise.resolve(priceResult(200));
  await h.run((c) => c.refreshPrice!());
  assert.equal(h.current.amount, '0.00635');
  assert.equal(h.current.solDollars, '1.27');
  await h.run((c) => c.toggleDollars!());
  await h.run((c) => c.setManualAmount('0.123456789'));
  await h.run((c) => c.toggleDollars!());
  assert.equal(h.current.solDollars, '24.69');
  await h.run(() => advance(15000));
  response = Promise.resolve(priceResult(150));
  await h.run((c) => c.refreshPrice!());
  assert.equal(h.current.solDollars, '18.52');
  assert.equal(h.current.amount, '0.123456789');
  await h.run((c) => c.toggleDollars!());
  assert.equal(h.current.amount, '0.123456789');
});

test('USD expiry preserves canceled sizing and form memory but rejects superseded reads', async (t) => {
  const advance = priceClock(t);
  const memory: import('./useSwapController').SwapFormMemory = { current: null };
  let response = Promise.resolve(priceResult(150));
  const options = { walletTray: true, formMemory: memory, controllerOptions: { fetchTokenPrices: () => response } };
  const h = await createControllerFixture(options);
  t.after(() => h.dispose());
  await h.run((c) => c.reversePair());
  await h.run((c) => c.toggleDollars!());
  await h.run((c) => c.editDollars!('1.20'));
  const s = mountedWallet({ ...h.current });
  t.after(() => s.close());
  const slider = s.track().props;
  await h.run(() => { slider.onStart(); slider.onChange(25); });
  s.update({ ...h.current });
  assert.equal(h.current.solDollars, undefined);
  await h.run(() => advance(15000));
  s.update({ ...h.current });
  await h.run(() => slider.onCancel());
  assert.equal(h.current.priceIssue, 'expired');
  assert.equal(h.current.solDollars, '1.20');
  const stale = deferred<ReturnType<typeof priceResult>>();
  response = stale.promise;
  await h.run((c) => c.refreshPrice!());
  response = Promise.resolve(priceResult(200));
  await h.run((c) => c.reversePair());
  assert.equal(h.current.solDollars, undefined);
  await h.run((c) => c.reversePair());
  await h.run(() => stale.resolve(priceResult(100)));
  assert.equal(h.current.amount, '0.006');
  assert.equal(h.current.solDollars, '1.20');
  assert.deepEqual({ ...memory.current?.usd }, { text: '1.20', typed: true });
  await h.update({ ...options, active: false });
  response = Promise.resolve(priceResult(150));
  await h.update(options);
  assert.equal(h.current.solDollars, '1.20');
  assert.equal(h.current.amount, '0.008');
  const abandoned = deferred<ReturnType<typeof priceResult>>();
  response = abandoned.promise;
  await h.run(() => advance(15000));
  await h.run((c) => c.refreshPrice!());
  const old = h.current;
  h.fixture.wallet.sessionKey = 'replacement';
  response = Promise.resolve(priceResult(300));
  await h.update(options);
  await h.run(() => { abandoned.resolve(priceResult(1)); old.editDollars!('20'); old.toggleDollars!(); });
  assert.equal(h.current.solDollars, undefined);
  assert.equal(h.current.amount, '');
  assert.equal(memory.current?.usd, undefined);
  assert.equal(h.fixture.calls.orders.length, 0);
});

test('USD expiry stops repeating deletion and keeps ordinary SOL quoting independent on resume', async (t) => {
  const advance = priceClock(t);
  const h = await createControllerFixture({ walletTray: true, requestedMint: fixtureSol });
  t.after(() => h.dispose());
  await h.run((c) => c.toggleDollars!());
  await h.run((c) => c.editDollars!('1.20'));
  const s = mountedWallet({ ...h.current });
  t.after(() => s.close());
  act(() => s.pay().props.onFocus());
  await h.run(() => advance(14950));
  await h.run(() => s.find('Delete previous digit').props.onPressIn());
  assert.equal(h.current.solDollars, '1.2');
  s.update({ ...h.current });
  await h.appState('background');
  await h.run(() => advance(50));
  await h.resume();
  s.update({ ...h.current });
  await h.run(() => advance(800));
  assert.equal(s.pads(), 1);
  assert.equal(h.current.solDollars, '1.2');
  assert.equal(h.current.amount, '0.008');
  assert.equal(h.current.quote, null);
  await h.run(() => s.find('Use SOL').props.onPress());
  await h.run(() => advance(350));
  assert.equal(h.current.solDollars, undefined);
  assert.equal(h.current.inputUsd, null);
  assert.equal(h.current.quoteCurrent, true);
  assert.equal(h.fixture.calls.orders.length, 0);
});

test('USD expiry locks the unfocused edit button until retry or an explicit return to SOL', async (t) => {
  const advance = priceClock(t);
  const h = await createControllerFixture({ walletTray: true, requestedMint: fixtureSol });
  t.after(() => h.dispose());
  await h.run((c) => c.toggleDollars!());
  const s = mountedWallet({ ...h.current });
  t.after(() => s.close());
  const check = (unit: string, disabled: boolean) => {
    const button = s.find('Edit You pay amount in ' + unit);
    assert.equal(button.props.disabled, disabled);
    assert.equal(button.props.accessibilityState.disabled, disabled);
    assert.equal(s.pay().props.editable, !disabled);
    assert.equal(s.pay().props.caretHidden, disabled);
    assert.equal(s.pay().props.contextMenuHidden, disabled);
    assert.equal(s.pads(), 0);
  };
  check('USD', false);
  for (const recovery of ['Refresh price', 'Use SOL']) {
    await h.run(() => advance(15000));
    s.update({ ...h.current });
    check('USD', true);
    await h.run(() => s.find(recovery).props.onPress());
    s.update({ ...h.current });
    check(recovery === 'Use SOL' ? 'SOL' : 'USD', false);
  }
});
