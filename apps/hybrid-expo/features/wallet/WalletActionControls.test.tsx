import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { URL } from 'node:url';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import { parseUiAmountToAtomic } from '@/features/swap/swap.math';
import {
  eligibleSwapBalanceAtomic,
  swapConfirmIntentKey,
  type SwapConfirmIntent,
} from '@/features/swap/swap.confirm-intent';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const intent: SwapConfirmIntent = {
  walletSession: 'session-a',
  walletAddress: 'wallet-a',
  inputMint: 'mint-pay',
  outputMint: 'mint-receive',
  amount: '1000000',
  draft: '1',
  quoteId: 'quote-a',
  quotedInput: '1000000',
  quotedOutput: '2000000',
  minimumOutput: '1990000',
  expiresAt: '2026-12-21T00:01:00.000Z',
  slippageBps: 50,
  route: [{ label: 'route-a', percent: 100 }],
};

test('Swap confirmation identity changes with wallet, assets, typed or Max amount, and refreshed quote', () => {
  const key = swapConfirmIntentKey(intent);
  assert.notEqual(swapConfirmIntentKey({ ...intent, walletSession: 'session-b' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, walletAddress: 'wallet-b' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, inputMint: 'mint-other' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, outputMint: 'mint-other' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, amount: '2000000', draft: '2' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, quoteId: 'quote-b' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, minimumOutput: '1800000' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, slippageBps: 100 }), key);
});

test('Swap sizing uses the spendable balance after the native SOL fee reserve', () => {
  assert.equal(eligibleSwapBalanceAtomic('3000000000', 'sol', 'sol', 5000000n), '2995000000');
  assert.equal(eligibleSwapBalanceAtomic('3000000000', 'usdc', 'sol', 5000000n), '3000000000');
  assert.equal(eligibleSwapBalanceAtomic('4000000', 'sol', 'sol', 5000000n), '0');
  assert.equal(eligibleSwapBalanceAtomic(undefined, 'sol', 'sol', 5000000n), undefined);
  assert.equal(eligibleSwapBalanceAtomic('1.1', 'sol', 'sol', 5000000n), undefined);
});

function host(name: string) {
  const Component = (props: Record<string, unknown>) =>
    React.createElement(name, props, props.children as React.ReactNode);
  Component.displayName = name;
  return Component;
}

function loadAssetSwap() {
  const window = { width: 390, height: 844, scale: 3, fontScale: 1 };
  const insets = { top: 20, bottom: 14 };
  const source = ts.transpileModule(
    readFileSync(new URL('../swap/components/AssetSwap.tsx', import.meta.url), 'utf8'),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    },
  ).outputText;
  const exports: Record<string, unknown> = {};

  const RollingNumber = host('RollingNumber');

  const View = host('View');
  const Text = host('Text');
  const Pressable = host('Pressable');
  const BackHandler = { addEventListener: () => ({ remove() {} }) };
  const gesture: object = new Proxy({}, { get: () => () => gesture });
  const mocks: Record<string, unknown> = {
    react: React,
    '@expo/vector-icons/MaterialIcons': host('MaterialIcons'),
    'react-native': {
      useWindowDimensions: () => window,
      PanResponder: { create: () => ({ panHandlers: {} }) },
      findNodeHandle: () => null,
      Animated: {
        View: host('AnimatedView'),
        Value: class {
          stopAnimation() {}
        },
        timing: () => ({ start() {}, stop() {} }),
      },
      BackHandler,
      Keyboard: { dismiss() {}, addListener: () => ({ remove() {} }) },
      Platform: { OS: 'ios' },
      Pressable,
      StyleSheet: { create: (styles: unknown) => styles },
      Text,
      TextInput: host('TextInput'),
      View,
    },
    'expo-image': { Image: host('Image') },
    '@/features/swap/swap.math': {
      parseUiAmountToAtomic,
      sanitizeAmountInput: (draft: string) => draft,
    },
    '@/features/swap/swap.display': {
      amountFontSize: () => 24,
      formatBalance: (atomic: string) => atomic,
    },
    '@/features/swap/swap.format': { formatUsd: (value: number) => `$${value}` },
    '@/features/swap/swap.motion': { useSwapValueAnimation: () => ({}) },
    '@/features/swap/swap.theme': {
      swapTheme: {
        navy: '#000',
        gold: '#fff',
        dim: '#777',
        border: '#333',
        text: '#111',
        card: '#eee',
        composerRadius: 12,
      },
    },
    '../RollingNumber': { __esModule: true, default: RollingNumber },
    '@/components/ui/RollingNumber': { __esModule: true, default: RollingNumber },
    'react-native-safe-area-context': { useSafeAreaInsets: () => insets },
    'react-native-reanimated': {
      __esModule: true,
      default: { View, Text },
      FadeIn: gesture,
      FadeInRight: gesture,
      Easing: { bezier: () => null, out: () => null },
      ReduceMotion: { System: 1 },
      FadeInUp: gesture,
      LinearTransition: gesture,
      useReducedMotion: () => false,
      runOnJS: (fn: unknown) => fn,
      useSharedValue: (value: number) => React.useRef({ value }).current,
      useAnimatedStyle: (fn: () => unknown) => fn(),
      withTiming: (v: number) => v,
    },
    '../haptics': { useInteractionHaptics: () => ({ reset() {}, threshold() {} }) },
    '@/theme': {
      semantic: { text: {}, background: {} },
      tokens: { colors: {}, spacing: {}, radius: {}, fontSize: {} },
    },
  };

  mocks['react-native-gesture-handler'] = { Gesture: gesture, GestureDetector: host('GestureDetector') };
  function control(name: string) {
    const source = ts.transpileModule(
      readFileSync(new URL('../../components/ui/' + name + '/index.tsx', import.meta.url), 'utf8'),
      {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.React,
          esModuleInterop: true,
        },
      },
    ).outputText;
    const exports: Record<string, React.ComponentType<any>> = {};
    runInNewContext(source, {
      exports,
      React,
      require: (name: string) => mocks[name],
      setTimeout,
      clearTimeout,
      requestAnimationFrame: (fn: () => void) => fn(),
    });
    mocks['@/components/ui/' + name] = exports;
    return exports;
  }
  const { AmountInput, AmountKeypad } = control('AmountInput');
  const { default: StretchSlider } = control('StretchSlider');
  const { ActionTray } = control('ActionTray');
  runInNewContext(
    source,
    {
      exports,
      setTimeout,
      clearTimeout,
      React,
      require: (name: string) => {
        if (name === 'react') return React;
        return mocks[name];
      },
    },
    { filename: 'AssetSwap.controls.fixture.js' },
  );
  return {
    Component: exports.AssetSwap as React.ComponentType<Record<string, unknown>>,
    AmountInput,
    AmountKeypad,
    RollingNumber,
    StretchSlider,
    ActionTray,
    window,
    insets,
    View,
  };
}

test('Swap connects the custom keypad and sizing slider to the exact controlled draft; stale receive does not roll', async () => {
  const loaded = loadAssetSwap();
  const calls: { amount?: string; percent?: number } = {};
  const payToken = { address: 'sol', symbol: 'SOL', decimals: 9 };
  const receiveToken = { address: 'usdc', symbol: 'USDC', decimals: 6 };
  const props = {
    inputToken: payToken,
    outputToken: receiveToken,
    amount: '0.75',
    outputAmount: '112.5',
    inputUsd: 112.5,
    outputUsd: 112.5,
    inputBalance: '3000000000',
    eligibleBalanceAtomic: '2995000000',
    outputBalance: '0',
    projected: { pay: '750000000', receive: '112500000' },
    connected: true,
    balancesResolved: true,
    busy: false,
    fixed: true,
    payInputRef: { current: null },
    onAmount: (value: string) => {
      calls.amount = value;
    },
    onAmountFocus() {},
    onAmountBlur() {},
    onPicker() {},
    onReverse() {},
    onBalancePercent: (percent: number) => {
      calls.percent = percent;
    },
  };
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      <loaded.ActionTray swap visible title="Swap" onDismiss={() => {}}>
        <loaded.Component {...props} />
      </loaded.ActionTray>,
    );
  });
  const amountInput = renderer.root.findByType(loaded.AmountInput);
  assert.equal(amountInput.props.customKeypad, true);
  // Measured Home tabs at zero bottom inset (63) and Wallet dock (74 + 8 gap).
  const openViews = renderer.root.findAllByType(loaded.View);
  const openTray = openViews.find((v) => v.props.style?.borderTopLeftRadius === 25)!.props.style;
  const openRows = openViews.filter((v) => v.props.style?.gap === 12);
  const openTrack = renderer.root.findByType(loaded.StretchSlider).findAllByType(loaded.View)[0].props.style;
  assert.equal(
    844 -
      63 -
      82 -
      openTray.paddingBottom -
      58 -
      39 -
      openTrack.height -
      5 -
      openRows.reduce((n, v) => n + v.props.style.minHeight, 0),
    373,
  );
  assert.equal(renderer.root.findAllByType(loaded.AmountKeypad).length, 0);
  await act(async () => amountInput.props.onFocus());
  assert.equal(renderer.root.findAllByType(loaded.AmountKeypad).length, 1);
  assert.equal(amountInput.findAllByType(loaded.AmountKeypad).length, 0, 'nested keypad cannot span both columns');
  assert.equal(renderer.root.findByType(loaded.AmountKeypad).findAllByType('Pressable' as never).length, 12);
  for (const [width, height, scale, fontScale, bottom, payTop] of [
    [390, 844, 3, 1, 14, 321],
    [360, 640, 2, 1, 14, 196],
    [320, 568, 2, 1, 18],
    [382, 790, 1, 1, 24],
    [430, 932, 3, 1, 34],
    [390, 844, 1, 1, 14, 321],
    [390, 730, 2, 1.6, 22],
  ]) {
    Object.assign(loaded.window, { width, height, scale, fontScale });
    loaded.insets.bottom = bottom;
    await act(async () =>
      renderer.update(
        <loaded.ActionTray swap visible entering title="Swap" onDismiss={() => {}}>
          <loaded.Component {...props} />
        </loaded.ActionTray>,
      ),
    );
    const views = renderer.root.findAllByType(loaded.View);
    const tray = views.find((v) => v.props.style?.borderTopLeftRadius === 25)!.props.style;
    const rows = views.filter((v) => v.props.style?.gap === 12);
    assert.equal(rows.length, 2);
    const pad = renderer.root.findByType(loaded.AmountKeypad);
    const padStyle = pad.findByProps({ accessibilityLabel: 'Amount keypad' }).props.style;
    const key = pad
      .findAllByType('Pressable' as never)[0]
      .props.style({ pressed: false })
      .at(-1);
    const keypad = 4 * key.minHeight + 3 * padStyle.gap + padStyle.paddingBottom;
    const track = renderer.root.findByType(loaded.StretchSlider).findAllByType(loaded.View)[0].props.style;
    const primary = height <= 720 ? 54 : 58;
    const facts = height <= 610 ? 0 : height <= 760 ? 32 : 39;
    const y =
      height -
      tray.paddingBottom -
      primary -
      keypad -
      facts -
      track.height -
      (height <= 760 ? 3 : 5) -
      rows.reduce((n, v) => n + v.props.style.minHeight, 0);
    assert.ok(y > loaded.insets.top + 30);
    assert.equal(width - 2 * tray.paddingHorizontal, width - (width <= 355 ? 22 : 34));
    if (payTop) assert.ok(Math.abs(payTop - y) < 1);
  }
  assert.equal(renderer.root.findByType(loaded.AmountInput).props.value, '0.75');
  await act(async () => amountInput.props.onChangeText('0.751'));
  assert.equal(calls.amount, '0.751');

  const slider = renderer.root.findByType(loaded.StretchSlider);
  assert.equal(slider.props.max, 100);
  assert.deepEqual(
    Array.from(slider.props.shortcuts as { value: number }[], (item) => item.value),
    [25, 50, 75, 100],
  );
  await act(async () => slider.props.onChange(75));
  assert.equal(calls.percent, 75);
  assert.ok(renderer.root.findByProps({ accessibilityLabel: 'You receive 112.5 USDC' }));

  await act(async () => {
    renderer.update(React.createElement(loaded.Component, { ...props, receiveDimmed: true }));
  });
  assert.ok(renderer.root.findByProps({ accessibilityLabel: 'You receive 0.00 USDC' }));
  await act(async () => renderer.unmount());
});

test('hidden Wallet balances and slider geometry stay private through edits, reveal and refresh', async () => {
  const loaded = loadAssetSwap();
  const props = {
    hidden: true,
    sizingSession: 'wallet-1',
    inputToken: { address: 'sol', symbol: 'SOL', decimals: 9 },
    outputToken: { address: 'usdc', symbol: 'USDC', decimals: 6 },
    amount: '0.75',
    outputAmount: '112.5',
    inputBalance: '3000000000',
    eligibleBalanceAtomic: '2995000000',
    outputBalance: '0',
    projected: { pay: '750000000', receive: '112500000' },
    connected: true, balancesResolved: true, busy: false, fixed: true,
    payInputRef: { current: null },
    onAmount: (amount: string) => { props.amount = amount; render(); },
    onBalancePercent: (percent: number) => {
      props.amount = String(Number(BigInt(props.eligibleBalanceAtomic) * BigInt(percent) / 100n) / 1e9);
      render();
    },
  };
  let tree!: ReturnType<typeof create>;
  const render = () => tree.update(<loaded.Component {...props} />);
  act(() => { tree = create(<loaded.Component {...props} />); });
  const slider = () => tree.root.findByType(loaded.StretchSlider);
  const adjustable = () => slider().findByProps({ accessibilityRole: 'adjustable' }).props;
  const output = () => JSON.stringify(tree.toJSON(), (key, value) => key === 'style' ? undefined : value);
  const fill = () => slider().findAllByType(loaded.View)
    .find((v) => v.props.pointerEvents === 'none')!.props.style.flat().at(-1).width;
  const privateTrack = () => {
    assert.equal(fill(), 96);
    assert.match(adjustable().accessibilityValue.text, /hidden/i);
    assert.equal(adjustable().accessibilityValue.now, undefined);
    assert.doesNotMatch(output(), /3000000000|6000000000|2250000000|5250000000|112500000|25\.04|12\.51|0 balance|→/);
  };
  act(() => slider().findAllByType(loaded.View)[0].props.onLayout({ nativeEvent: { layout: { width: 356 } } }));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 390)); });
  privateTrack();
  for (const label of ['Pay balance hidden', 'Receive balance hidden', 'You receive 112.5 USDC']) {
    assert.ok(tree.root.findByProps({ accessibilityLabel: label }));
  }
  assert.equal(tree.root.findByType(loaded.AmountInput).props.value, '0.75');
  props.hidden = false;
  act(render);
  act(render); // the fixture evaluates animated styles on render after the effect
  assert.match(output(), /3000000000 → 2250000000/);
  assert.match(output(), /0 → 112500000/);
  assert.equal(adjustable().accessibilityValue.now, 25.04);
  assert.ok(fill() > 150);
  props.hidden = true;
  act(render);
  privateTrack();
  act(() => adjustable().onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
  assert.equal(adjustable().accessibilityValue.now, 1);
  act(() => adjustable().onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
  assert.equal(adjustable().accessibilityValue.now, 2);
  assert.equal(props.amount, '0.0599');
  const half = () => act(() => { slider().findByProps({ accessibilityLabel: '50%' }).props.onPress(); });
  half();
  assert.equal(props.amount, '1.4975');
  props.outputAmount = '223.9';
  act(render);
  assert.equal(adjustable().accessibilityValue.now, 50);
  act(() => slider().props.onStart());
  act(() => slider().props.onChange(75));
  act(() => slider().props.onCancel());
  assert.equal(props.amount, '1.4975');
  assert.equal(adjustable().accessibilityValue.now, 50);
  act(() => tree.root.findByType(loaded.AmountInput).props.onChangeText('0.75'));
  privateTrack();
  half();
  props.inputBalance = '6000000000';
  props.eligibleBalanceAtomic = '5995000000';
  act(render);
  privateTrack();
  props.amount = '0.75';
  act(render);
  privateTrack();
  half();
  props.amount = '0.75'; // external draft replacement, bypassing the input callback
  act(render);
  privateTrack();
  half();
  props.sizingSession = 'wallet-2';
  act(render);
  privateTrack();
  half();
  props.outputToken.address = 'new-asset';
  act(render);
  privateTrack();
  half();
  props.hidden = false;
  act(render);
  props.hidden = true;
  act(render);
  privateTrack();
  props.amount = '0.75';
  props.hidden = false;
  act(render);
  assert.match(output(), /6000000000/);
  assert.equal(adjustable().accessibilityValue.now, 12.51);
  act(() => tree.unmount());
});
