import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { SwapToken } from '@/features/swap/swap.types';
import { createControllerFixture } from '../../swap/swap.controller.fixture';
import { walletPickerRows } from '@/features/swap/swap.picker';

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

function load(handled = false, width = 390, fontScale = 1) {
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
  const picked: SwapToken[] = [];
  const measurements: (() => void)[] = [];
  const bounds: unknown[] = [];
  let delay = false;
  let cancelled = 0;
  const presses = (name: string) => {
    const Component = React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({
        measureInWindow(callback: (x: number, y: number, width: number, height: number) => void) {
          const label = String(props.accessibilityLabel ?? '');
          const x = label.includes('Beta Asset') ? 100 : label.includes('Alpha Asset') ? 0 : 500;
          if (delay) measurements.push(() => callback(x, 0, 80, 60));
          else callback(x, 0, 80, 60);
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
      useWindowDimensions: () => ({ width, fontScale, height: 844 }),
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
    '@/features/swap/swap.picker': { walletPickerRows },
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
    wallet: { address: 'owner', sessionKey: 'session' },
    interactionBusy: false,
    pickerActive: true,
    pickerSide: 'output',
    inputToken: OTHER,
    outputToken: A,
    heldTokens: [A, B, OTHER],
    tokenQuery: '',
    tokenResults: [B],
    tokenResultsFor: '',
    tokenError: false,
    tokenLoading: false,
    balancesError: null as string | null,
    balancesResolved: true,
    setTokenQuery: () => {},
    selectToken: (token: SwapToken) => { picked.push(token); selected.push(token.address); },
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
          onCardBounds: (rect: unknown) => bounds.push(rect),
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
          onCardBounds: (rect: unknown) => bounds.push(rect),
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
    picked,
    bounds,
    delayMeasures: () => { delay = true; },
    deliverMeasures: () => measurements.splice(0).forEach((callback) => callback()),
    buttons: () => tree.root.findAllByType('Pressable' as never)
      .filter((n) => n.props.accessibilityLabel?.includes(', mint ')),
    visible: () => tree.root.findAllByType('Text' as never).map(n => n.children.join('')),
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

const copy = (middle: string): SwapToken => ({
  address: 'B'.repeat(21) + middle + '1'.repeat(21),
  name: 'just buy 1 usdc',
  symbol: '1usdc',
  verified: false,
  decimals: middle === 'a' ? 8 : 6,
});
const first = copy('A');
const second = copy('a');

test('identical shortened mints display the full case-sensitive addresses before selection', () => {
  const p = load();
  const c = p.controller;
  const owned = { ...second, balanceAtomic: '12345678' };
  c.heldTokens = [owned, { ...owned }];
  c.tokenQuery = c.tokenResultsFor = '1USDC';
  c.tokenResults = [OTHER, first, { ...second, decimals: 1 }, first];
  p.mount();
  p.rerender(A, true);
  assert.equal(p.buttons().length, 2);
  assert.ok(!p.visible().includes('12345678'));
  assert.deepEqual(p.buttons().map((button) => button.props.accessibilityLabel),
    [second, first].map((token) => '1usdc, just buy 1 usdc, mint ' + token.address + ', unverified'));
  for (const token of [second, first]) {
    assert.ok(p.visible().includes(token.address));
    const line = p.tree().root.findAllByType('Text' as never).find(n => n.children.includes(token.address));
    assert.equal(line?.props.numberOfLines, undefined);
  }
  const stale = p.buttons()[1].props.onPress;
  c.tokenResults = [];
  p.rerender(A, true);
  p.showKeyboard();
  act(() => stale());
  assert.equal(p.dismissed(), 0);
  assert.deepEqual(p.picked, []);
  const pick = p.buttons()[0].props.onPress;
  act(() => { pick(); pick(); });
  assert.equal(p.dismissed(), 1);
  assert.deepEqual(p.picked, [owned]);
  act(() => p.tree().unmount());
});

test('full mint narrows both sources exactly, and Pay ignores discovery and zero balances', () => {
  const p = load();
  const c = p.controller;
  c.heldTokens = [{ ...first, balanceAtomic: '11' }, { ...second, balanceAtomic: '0' }];
  c.tokenResults = [first, second, { ...A, symbol: second.address }];
  c.tokenQuery = '  ' + second.address + ' ';
  c.tokenResultsFor = second.address;
  p.mount();
  assert.equal(p.buttons().length, 1);
  assert.ok(p.buttons()[0].props.accessibilityLabel.includes(second.address));
  c.pickerSide = 'input';
  p.rerender();
  assert.deepEqual(p.buttons(), []);
  c.tokenQuery = first.address.slice(1);
  p.rerender();
  assert.equal(p.buttons().length, 0);
  c.tokenQuery = first.address;
  p.rerender();
  assert.equal(p.buttons().length, 1);
  c.tokenQuery = 'JUST BUY';
  p.rerender();
  assert.equal(p.buttons().length, 1);
  c.balancesResolved = false;
  p.rerender();
  assert.equal(p.buttons().length, 0);
  assert.ok(p.visible().includes('Searching…'));
  act(() => p.tree().unmount());
});

test('later pages influence short mint labels and changing the query retires the page', () => {
  const p = load();
  const c = p.controller;
  const later = { ...first, address: 'C'.repeat(43), symbol: '1USDC' };
  c.heldTokens = [first, A, OTHER];
  c.tokenResults = [...Array.from({ length: 20 }, (_, i) =>
    ({ ...OTHER, symbol: 'token' + i, address: 'other-' + i })), later];
  p.mount();
  assert.equal(p.buttons().length, 20);
  assert.equal(p.buttons()[0].props.accessibilityState.selected, true);
  assert.ok(p.visible().includes('BBBB…1111'));
  assert.ok(!p.visible().includes('CCCC…CCCC'));
  const more = p.tree().root.findAllByType('Pressable' as never)
    .find((n) => n.findAllByType('Text' as never).some((t) => t.children.includes('More tokens')))!;
  act(() => more.props.onPress());
  assert.ok(p.visible().includes('CCCC…CCCC'));
  c.tokenLoading = true;
  c.tokenQuery = '1us';
  p.rerender();
  assert.equal(p.buttons().length, 1);
  assert.ok(p.visible().includes('Searching…'));
  c.tokenLoading = false;
  c.tokenError = true;
  p.rerender();
  assert.equal(p.buttons().length, 1);
  assert.ok(p.visible().some(text => text.includes('Retry')));
  c.tokenQuery = c.tokenResultsFor = 'new';
  c.tokenError = false;
  p.rerender();
  assert.equal(p.buttons().length, 20);
  act(() => p.tree().unmount());
});

test('fractional grid widths fit the pinned search and bounded results at normal and enlarged text', () => {
  for (const [width, measured, fontScale, count] of [[390, 333.5, 1, 3], [355, 311.5, 1, 2], [390, 326.5, 1.5, 2]]) {
    const p = load(false, width, fontScale);
    p.mount();
    act(() => p.grid().props.onLayout({ nativeEvent: { layout: { width: measured } } }));
    const cell = p.tree().root.findAllByType('AnimatedView' as never)
      .find(n => typeof n.props.style?.width === 'number')!.props.style.width;
    assert.ok(count * cell + (count - 1) * 6 <= measured);
    assert.ok((count + 1) * cell + count * 6 > measured);
    assert.equal(p.scroll().findAllByType('TextInput' as never).length, 0);
    assert.equal(p.scroll().findAllByProps({ accessibilityLabel: 'Close token picker' }).length, 0);
    act(() => p.tree().unmount());
  }
});

for (const boundary of ['query', 'side', 'account', 'session', 'close', 'back', 'busy', 'background', 'unmount']) {
  test('retired press, glide and measurement cannot change selection after ' + boundary, () => {
    const p = load();
    p.mount();
    const c = p.controller;
    p.delayMeasures();
    const old = p.token(A.address).props;
    const grid = p.grid().props;
    act(() => { old.onLayout(); old.onLongPress(); });
    act(() => grid.onTouchMove({ nativeEvent: { pageX: 120, pageY: 25 } }));
    switch (boundary) {
      case 'query': c.tokenQuery = 'no matches'; p.rerender(); break;
      case 'side': c.pickerSide = 'input'; p.rerender(); break;
      case 'account': c.wallet.address = 'other'; p.rerender(); break;
      case 'session': c.wallet.sessionKey = 'other'; p.rerender(); break;
      case 'close': act(() => p.tree().root.findByProps({ accessibilityLabel: 'Close token picker' }).props.onPress()); break;
      case 'back': act(() => { p.back(); }); break;
      case 'busy': c.interactionBusy = true; p.rerender(); break;
      case 'background': c.pickerActive = false; p.rerender(); break;
      case 'unmount': act(() => p.tree().unmount()); break;
    }
    p.showKeyboard();
    const before = p.previews.length;
    act(() => {
      grid.onTouchStart({ nativeEvent: { pageX: 0, pageY: 0 } });
      old.onLongPress();
      p.deliverMeasures();
      grid.onTouchCancel();
      old.onPress();
      old.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
    });
    assert.equal(p.previews.length, before);
    assert.deepEqual(p.bounds, []);
    assert.deepEqual(p.selected, []);
    assert.equal(p.dismissed(), 0);
    if (boundary === 'unmount') return;
    if (boundary !== 'close' && boundary !== 'back') {
      c.tokenQuery = '';
      c.pickerSide = 'output';
      c.interactionBusy = false;
      c.pickerActive = true;
      p.rerender();
      act(() => p.token(B.address).props.onPress());
      assert.deepEqual(p.selected, [B.address]);
    }
    act(() => p.tree().unmount());
  });
}

test('real Wallet handoff preserves Pay for Receive, resets it for Pay and retires quote approval', async (t) => {
  const h = await createControllerFixture({ active: false, walletTray: true });
  t.after(() => h.dispose());
  const unexpected = async (): Promise<never> => { throw new Error('unexpected transaction'); };
  h.fixture.orderRequest = unexpected;
  h.fixture.signRequest = unexpected;
  h.fixture.executeRequest = unexpected;
  h.fixture.searchRequest = async () => [first];
  h.fixture.heldTokens = [{ mint: second.address, symbol: second.symbol, name: second.name,
    icon: null, decimals: second.decimals, amount: '100000000', uiAmount: 1, priceUsd: 1, valueUsd: 1 }];
  await h.update({ walletTray: true, active: true });
  await h.run(c => c.setManualAmount('0.13'));
  await h.run(c => c.openPicker('output'));
  await h.settle(40);
  const p = load();
  Object.assign(p.controller, h.current);
  p.mount();
  await h.appState('blur');
  assert.equal(h.current.pickerActive, false);
  await h.appState('focus');
  assert.equal(h.current.pickerActive, true);
  Object.assign(p.controller, h.current);
  p.rerender();
  await h.run(() => p.buttons().find(n => n.props.accessibilityLabel.includes(first.address))!.props.onPress());
  assert.equal(h.current.outputToken.address, first.address);
  assert.equal(h.current.amount, '0.13');
  assert.equal(h.current.quote, null);
  await h.run(c => c.openPicker('input'));
  Object.assign(p.controller, h.current);
  p.rerender();
  await h.run(() => p.buttons().find(n => n.props.accessibilityLabel.includes(second.address))!.props.onPress());
  assert.equal(h.current.inputToken.address, second.address);
  assert.equal(h.current.amount, '');
  assert.equal(h.current.quote, null);
  assert.equal(h.fixture.calls.orders.length + h.fixture.calls.sign + h.fixture.calls.execute, 0);
  act(() => p.tree().unmount());
});

test('query change blocks a pending touch immediately and fresh discovery can select a held alias', () => {
  const p = load();
  p.mount();
  const press = p.token(A.address).props.onPress;
  const search = p.tree().root.findByType('TextInput' as never);
  const queries: string[] = [];
  Object.assign(p.controller, { setTokenQuery: (text: string) => queries.push(text) });
  act(() => {
    search.props.onChangeText('J');
    search.props.onChangeText('JUP');
    press();
  });
  assert.deepEqual(queries, ['J', 'JUP']);
  assert.deepEqual(p.selected, []);
  p.controller.tokenQuery = 'JUP';
  p.controller.tokenResultsFor = 'previous';
  p.controller.tokenResults = [{ ...B, symbol: 'JUP', decimals: 4 }];
  p.rerender();
  assert.equal(p.buttons().length, 0);
  p.controller.tokenResultsFor = 'JUP';
  p.rerender();
  const fresh = p.buttons()[0].props;
  act(() => fresh.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }));
  assert.equal(p.picked[0], B);
  act(() => p.tree().unmount());
});

for (const side of ['input', 'output']) {
  test(side + ' retires Retry during loading and accepts one press per failure', async () => {
    const p = load();
    const c = p.controller;
    const pay = side === 'input';
    const calls: string[] = [];
    let reject!: () => void;
    c.pickerSide = side;
    c.retryBalances = () => new Promise<void>((_, fail) => {
      calls.push('input');
      reject = () => fail(new Error('offline'));
    });
    c.retryTokenSearch = () => { calls.push('output'); };
    const fail = () => {
      c.balancesResolved = !pay;
      c.balancesError = pay ? 'offline' : null;
      c.tokenLoading = false;
      c.tokenError = !pay;
    };
    const loading = () => {
      c.balancesError = null;
      c.tokenLoading = !pay;
      c.tokenError = false;
      p.rerender();
    };
    const retry = () => p.tree().root.findAllByType('Pressable' as never)
      .find(n => n.findAllByType('Text' as never).some(t => t.children.join('').includes('Retry')))!.props.onPress;
    fail();
    p.mount();
    const old = retry();
    loading();
    assert.ok(p.visible().includes('Searching…'));
    act(() => old());
    assert.deepEqual(calls, []);
    fail();
    p.rerender();
    const current = retry();
    act(() => { old(); current(); current(); });
    assert.deepEqual(calls, [side]);
    if (pay) {
      assert.ok(p.visible().includes('Searching…'));
      await act(async () => reject());
    } else {
      loading();
      fail();
      p.rerender();
    }
    act(() => current());
    assert.deepEqual(calls, [side]);
    act(() => retry()());
    assert.deepEqual(calls, [side, side]);
    if (pay) await act(async () => reject());
    act(() => p.tree().unmount());
  });
}
