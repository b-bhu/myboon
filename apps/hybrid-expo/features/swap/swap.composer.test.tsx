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

function loadComposer(access?: { kind: string; label: string }) {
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
  runInNewContext(
    source,
    {
      exports,
      React,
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
  await act(async () => refreshed.props.onConfirm());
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
  assert.match(visible(), /6 SOL available/);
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
