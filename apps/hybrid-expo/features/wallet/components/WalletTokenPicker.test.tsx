import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { SwapToken } from '@/features/swap/swap.types';
import { buildPickerView } from '@/features/swap/swap.picker';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const A: SwapToken = {
  address: 'mint-a',
  symbol: 'AAA',
  name: 'Alpha Asset',
  decimals: 6,
  balanceAtomic: '1000000',
  verified: true,
};
const B: SwapToken = {
  address: 'mint-b',
  symbol: 'AAA',
  name: 'Beta Asset',
  decimals: 9,
  balanceAtomic: '2000000000',
  verified: false,
};
const OTHER: SwapToken = { address: 'mint-c', symbol: 'CCC', name: 'Gamma Asset', decimals: 6 };

function load(handled = false) {
  const outputText = ts.transpileModule(
    readFileSync(new URL('./WalletTokenPicker.tsx', import.meta.url), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const backHandlers = new Set<() => boolean>();
  let keyboardVisible = false;
  let dismissed = 0;
  const previews: string[] = [];
  const selected: string[] = [];
  let cancelled = 0;
  const presses = (name: string) => {
    const Component = React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({
        measureInWindow(callback: (x: number, y: number, width: number, height: number) => void) {
          const label = String(props.accessibilityLabel ?? '');
          const x = label.includes('Beta Asset') ? 100 : label.includes('Alpha Asset') ? 0 : 500;
          callback(x, 0, 80, 60);
        },
      }));
      return React.createElement(name, props, props.children as React.ReactNode);
    });
    Component.displayName = name;
    return Component;
  };
  const Pressable = presses('Pressable');
  const View = presses('View');
  const Text = presses('Text');
  const TextInput = presses('TextInput');
  const ScrollView = presses('ScrollView');
  const AnimatedView = presses('AnimatedView');
  const fade: object = new Proxy({}, { get: () => () => fade });
  const mocks: Record<string, unknown> = {
    react: React,
    '@/components/ui/ActionTray': { TrayBackHandledByParent: React.createContext(handled) },
    'react-native': {
      useWindowDimensions: () => ({ width: 390, height: 844 }),
      BackHandler: {
        addEventListener: (_name: string, handler: () => boolean) => {
          backHandlers.add(handler);
          return { remove: () => backHandlers.delete(handler) };
        },
      },
      Keyboard: {
        isVisible: () => keyboardVisible,
        dismiss: () => {
          dismissed++;
          keyboardVisible = false;
        },
      },
      Pressable,
      ScrollView,
      StyleSheet: { create: (value: unknown) => value },
      Text,
      TextInput,
      View,
    },
    'react-native-reanimated': {
      __esModule: true,
      default: { View: AnimatedView },
      FadeIn: fade,
      FadeInUp: fade,
      Easing: { bezier: () => null },
      ReduceMotion: { System: 'system' },
    },
    '@/features/swap/swap.theme': {
      swapTheme: {
        navy: '#001',
        card: '#112',
        border: '#223',
        text: '#fff',
        dim: '#999',
        gold: '#fc0',
        positive: '#0f0',
        composerRadius: 12,
      },
    },
    '@/features/swap/swap.picker': { buildPickerView },
    '@/features/swap/components/AssetSwap': { SwapTokenAvatar: () => null },
    '@/features/swap/swap.format': { formatTokenAtomic: (raw: string) => raw },
  };
  const loaded = {} as { WalletTokenPicker: React.ComponentType<Record<string, unknown>> };
  runInNewContext(outputText, {
    exports: loaded,
    React,
    require: (name: string) => mocks[name],
    setTimeout: (callback: () => void) => {
      const id = ++timerId;
      timers.set(id, callback);
      return id;
    },
    clearTimeout: (id: number) => timers.delete(id),
  });
  const controller = {
    pickerSide: 'output',
    inputToken: OTHER,
    outputToken: A,
    heldTokens: [A, B, OTHER],
    tokenQuery: '',
    tokenResults: [B],
    tokenResultsFor: '',
    tokenError: null,
    tokenLoading: false,
    balancesError: null,
    balancesResolved: true,
    setTokenQuery: () => {},
    selectToken: (token: SwapToken) => selected.push(token.address),
    cancelPicker: () => cancelled++,
    retryBalances: async () => {},
    retryTokenSearch: () => {},
  };
  let tree!: ReactTestRenderer;
  const mount = (chartToken: SwapToken = A) =>
    act(() => {
      tree = create(
        React.createElement(loaded.WalletTokenPicker, {
          controller,
          chartToken,
          onPreview: (token: SwapToken) => previews.push(token.address),
        }),
      );
    });
  const rerender = (chartToken: SwapToken = A, hidden = false) =>
    act(() => {
      tree.update(
        React.createElement(loaded.WalletTokenPicker, {
          controller,
          hidden,
          chartToken,
          onPreview: (token: SwapToken) => previews.push(token.address),
        }),
      );
    });
  const advanceTimers = () =>
    act(() => {
      const ready = [...timers.values()];
      timers.clear();
      ready.forEach((callback) => callback());
    });
  return {
    mount,
    rerender,
    tree: () => tree,
    controller,
    previews,
    selected,
    timers,
    advanceTimers,
    cancelCount: () => cancelled,
    showKeyboard: () => {
      keyboardVisible = true;
    },
    dismissed: () => dismissed,
    back: () => [...backHandlers].some((handler) => handler()),
    token: (mint: string) =>
      tree.root.findByProps({
        accessibilityLabel:
          mint === A.address ? 'AAA, Alpha Asset, mint mint-a' : 'AAA, Beta Asset, mint mint-b, unverified',
      }),
    grid: () =>
      tree.root.find((node) => String(node.type) === 'View' && typeof node.props.onTouchMove === 'function'),
    scroll: () => tree.root.findByType('ScrollView' as never),
  };
}

for(const side of ['input','output'])for(const end of ['onTouchEnd','onTouchCancel'])test(side+' glide '+end+' suppresses selection until a separate tap', () => {
  const picker = load();
  if (side === 'input') {
    picker.controller.pickerSide = 'input';
    picker.controller.inputToken = A;
    picker.controller.outputToken = OTHER;
  }
  picker.mount();
  assert.equal(picker.selected.length, 0);
  act(() => picker.token(A.address).props.onLongPress());
  act(() => picker.grid().props.onTouchMove({ nativeEvent: { pageX: 20, pageY: 25 } }));
  act(() => picker.grid().props.onTouchMove({ nativeEvent: { pageX: 120, pageY: 25 } }));
  picker.advanceTimers();
  assert.equal(picker.previews.at(-1), B.address);
  assert.equal(picker.selected.length, 0);
  act(() => picker.grid().props[end]({ nativeEvent: { pageX: 120, pageY: 25 } }));
  act(() => picker.token(A.address).props.onPress());
  assert.deepEqual(picker.selected, []);
  act(() => picker.grid().props.onTouchStart({ nativeEvent: { pageX: 120, pageY: 25 } }));
  act(() => picker.token(B.address).props.onPress());
  assert.deepEqual(picker.selected, [B.address]);
  assert.equal(picker.cancelCount(), 0);
  assert.equal(picker.previews.at(-1), A.address);
  assert.equal(picker.scroll().props.scrollEnabled, true);
});

test('cancel and release outside restore the prior chart without changing the draft', () => {
  const picker = load();
  picker.mount();
  act(() => picker.token(A.address).props.onLongPress());
  act(() => picker.grid().props.onTouchMove({ nativeEvent: { pageX: 120, pageY: 25 } }));
  picker.advanceTimers();
  act(() => picker.grid().props.onTouchEnd({ nativeEvent: { pageX: 480, pageY: 25 } }));
  assert.deepEqual(picker.selected, []);
  assert.equal(picker.previews.at(-1), A.address);
  assert.equal(picker.scroll().props.scrollEnabled, true);
});

test('a Wallet-owned picker leaves hardware Back with the controller', () => {
  const picker = load(true);
  picker.mount();
  assert.equal(picker.back(), false);
  assert.equal(picker.cancelCount(), 0);
  act(() => picker.tree().unmount());
});

test('Back dismisses search keyboard first, then closes the picker without changing the draft', () => {
  const picker = load();
  picker.mount();
  picker.showKeyboard();
  assert.equal(picker.back(), true);
  assert.equal(picker.dismissed(), 1);
  assert.equal(picker.cancelCount(), 0);
  assert.equal(picker.back(), true);
  assert.equal(picker.cancelCount(), 1);
  assert.deepEqual(picker.selected, []);
  assert.equal(picker.previews.at(-1), A.address);
});

test('picker keeps stable bounded height and distinct mint labels for same-symbol assets', () => {
  const picker = load();
  picker.mount();
  const buttons = picker.tree().root.findAllByType('Pressable' as never);
  const tokenLabels = buttons
    .map((node) => node.props.accessibilityLabel)
    .filter((label) => String(label).includes('mint '));
  assert.ok(tokenLabels.includes('AAA, Alpha Asset, mint mint-a'));
  assert.ok(tokenLabels.includes('AAA, Beta Asset, mint mint-b, unverified'));
  assert.equal(picker.tree().root.findAllByType('TextInput' as never).length, 1);
  assert.equal(picker.scroll().props.nestedScrollEnabled, true);
  const frame = picker.tree().root.findByType('AnimatedView' as never);
  assert.equal((frame.props.style as { height: number }).height, 227);
  assert.equal(
    tokenLabels.some((label) => String(label).includes('Gamma Asset')),
    false,
  );
  act(() => picker.token(B.address).props.onPress());
  assert.deepEqual(picker.selected, [B.address]);
});

test('Pay and Receive pills expose their own eligible sets', () => {
  const picker = load();
  picker.mount();
  assert.ok(picker.tree().root.findByProps({ accessibilityLabel: 'AAA, Alpha Asset, mint mint-a' }));
  picker.controller.pickerSide = 'input';
  picker.rerender();
  assert.equal(
    picker.tree().root.findAllByProps({ accessibilityLabel: 'AAA, Alpha Asset, mint mint-a' }).length,
    0,
  );
  assert.ok(
    picker.tree().root.findByProps({ accessibilityLabel: 'AAA, Beta Asset, mint mint-b, unverified' }),
  );
  assert.equal(
    picker.tree().root.findAllByProps({ accessibilityLabel: 'CCC, Gamma Asset, mint mint-c' }).length,
    0,
  );
});

test('picker conceals held amounts in both searches and pages, preserving mint identity and flags', () => {
  const p = load();
  const c = p.controller;
  const output = () => JSON.stringify(p.tree().toJSON());
  p.mount();
  assert.match(output(), /2000000000/);
  c.tokenQuery = c.tokenResultsFor = 'AAA';
  p.rerender(A, true);
  assert.doesNotMatch(output(), /1000000|2000000000/);
  assert.match(output(), /••••/);
  assert.match(output(), /⚠/);
  assert.ok(p.token(A.address));
  assert.ok(p.token(B.address));
  c.tokenResults = [{ ...B, address: 'remote', name: 'Public name', balanceAtomic: undefined }];
  p.rerender(A, true);
  assert.match(output(), /Public name/);
  assert.doesNotMatch(output(), /1000000|2000000000/);
  c.pickerSide = 'input';
  c.inputToken = A;
  c.outputToken = OTHER;
  c.heldTokens = [...c.heldTokens, ...Array.from({ length: 22 }, (_, i) =>
    ({ ...A, address: 'more-' + i, balanceAtomic: '7777777' }))];
  p.rerender(A, true);
  const more = p.tree().root.findAllByType('Pressable' as never)
    .find((n) => n.findAllByType('Text' as never).some((t) => t.children.includes('More tokens')));
  assert.ok(more);
  act(() => more.props.onPress());
  assert.match(output(), /more-21/);
  assert.doesNotMatch(output(), /1000000|2000000000|7777777/);
  p.rerender(A, false);
  assert.match(output(), /7777777/);
  assert.equal(p.tree().root.findByType('TextInput' as never).props.value, 'AAA');
  act(() => p.tree().unmount());
});
