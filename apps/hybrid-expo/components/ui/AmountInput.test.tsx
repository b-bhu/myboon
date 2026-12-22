import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = (name: string) => {
  const Host = (props: Record<string, unknown>) =>
    React.createElement(name, props, props.children as React.ReactNode);
  Host.displayName = `Stub${name}`;
  return Host;
};
function load() {
  const code = ts.transpileModule(readFileSync(new URL('./AmountInput/index.tsx', import.meta.url), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: Record<string, unknown> = {};
  let backPress: (() => boolean) | undefined;
  const native = {
    BackHandler: {
      addEventListener: (_event: string, callback: () => boolean) => {
        backPress = callback;
        return { remove: () => { backPress = undefined; } };
      },
    },
    View: host('View'),
    Pressable: host('Pressable'),
    Text: host('Text'),
    TextInput: host('TextInput'),
    StyleSheet: { create: (v: unknown) => v },
  };
  const transition: object = new Proxy({}, { get: () => () => transition });
  const theme = {
    __esModule: true,
    default: { View: host('MotionView'), Text: host('MotionText') },
    useReducedMotion: () => false,
    Easing: { out: () => null },
    ReduceMotion: { System: 1 },
    FadeInUp: transition,
    semantic: { background: { lift: '#222', surface: '#111' }, text: { primary: '#fff', dim: '#aaa' } },
    tokens: {
      spacing: { xs: 4, sm: 8, md: 12 },
      radius: { sm: 4, full: 999 },
      fontSize: { sm: 12, md: 14, xl: 38 },
    },
  };
  const rolling = { __esModule: true, default: () => React.createElement('RollingNumber') };
  runInNewContext(
    code,
    {
      exports,
      setTimeout,
      clearTimeout,
      React,
      require: (name: string) =>
        name === 'react'
          ? React
          : name === 'react-native'
            ? native
            : name === '../RollingNumber'
              ? rolling
              : theme,
    },
    { filename: 'AmountInput.fixture.js' },
  );
  exports.getBackPress = () => backPress;
  return exports as {
    AmountKeypad: React.ComponentType<Record<string, unknown>>;
    AmountInput: React.ComponentType<Record<string, unknown>>;
    normalizeAmountDraft: (value: string, precision: number, separator?: string) => string | null;
    getBackPress: () => (() => boolean) | undefined;
  };
}

test('amount drafts preserve partial input, normalize locale and reject precision errors without rounding', () => {
  const { normalizeAmountDraft } = load();
  assert.equal(normalizeAmountDraft('', 2), '');
  assert.equal(normalizeAmountDraft('.', 2), '.');
  assert.equal(normalizeAmountDraft('.5', 2), '.5');
  assert.equal(normalizeAmountDraft('1,25', 2), '1.25');
  assert.equal(normalizeAmountDraft('1.234', 2), null);
  assert.equal(normalizeAmountDraft('1,2,3', 4), null);
});

test('keypad and paste only emit valid canonical controlled drafts', async () => {
  const { AmountInput } = load();
  const changes: string[] = [];
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(AmountInput, {
        value: '1.',
        precision: 2,
        localeSeparator: ',',
        showKeypad: true,
        onChangeText: (value: string) => changes.push(value),
      }),
    );
  });
  const input = renderer.root.findByType('TextInput' as never);
  await act(async () => {
    input.props.onChangeText('1,25');
    input.props.onChangeText('1,234');
  });
  assert.deepEqual(changes, ['1.25']);
  const five = renderer.root
    .findAllByType('Pressable' as never)
    .find((node) => node.props.accessibilityLabel === '5');
  assert.ok(five);
  await act(async () => {
    five.props.onPress();
  });
  assert.equal(changes.at(-1), '1.5');
});

test('custom keypad keeps the native keyboard disabled and Android Back dismisses without changing the draft', async () => {
  const { AmountInput, getBackPress } = load();
  let dismissals = 0;
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(React.createElement(AmountInput, {
      value: '12.5', precision: 6, customKeypad: true, showKeypad: false,
      onChangeText: () => {}, onDismiss: () => { dismissals += 1; },
    }));
  });
  const input = renderer.root.findByType('TextInput' as never);
  assert.equal(input.props.showSoftInputOnFocus, false);
  await act(async () => { input.props.onFocus?.({}); });
  assert.ok(getBackPress());
  await act(async () => { assert.equal(getBackPress()?.(), true); });
  assert.equal(dismissals, 1);
  assert.equal(renderer.root.findByType('TextInput' as never).props.value, '12.5');
  await act(async () => { renderer.unmount(); });
});

test('Wallet delete repeats only after 400ms, every 85ms and stops on cancellation or unmount', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { AmountKeypad } = load();
  let count = 0;
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(<AmountKeypad walletHeight={640} onKey={() => count++} />);
  });
  const key = tree.root.findByProps({ accessibilityLabel: 'Delete previous digit' });
  key.props.onPressIn();
  t.mock.timers.tick(399);
  assert.equal(count, 1);
  t.mock.timers.tick(1);
  assert.equal(count, 2);
  t.mock.timers.tick(85);
  assert.equal(count, 3);
  key.props.onTouchCancel();
  t.mock.timers.tick(500);
  assert.equal(count, 3);
  key.props.onPressIn();
  act(() => tree.unmount());
  t.mock.timers.tick(500);
  assert.equal(count, 4);
});

test('Wallet accepts grouped amounts and reports ambiguous or invalid paste', () => {
  const { AmountInput } = load();
  const changes: string[] = [];
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <AmountInput
        value=""
        inlineSize={24}
        precision={6}
        onChangeText={(value: string) => changes.push(value)}
      />,
    );
  });
  const input = tree.root.findByType('TextInput' as never);
  act(() => input.props.onChangeText('1,234.50'));
  act(() => input.props.onChangeText('12,34.50'));
  assert.deepEqual(changes, ['1234.50']);
  assert.ok(tree.root.findByProps({ accessibilityRole: 'alert' }));
  act(() => tree.unmount());
});
