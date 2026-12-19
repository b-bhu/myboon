import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

test('dragging, cancelling, changing the quote and double release cannot approve a stale deposit', async () => {
  let finish!: (result: { finished: boolean }) => void;
  let position = 0;
  let count = 0;
  const native = {
    View: 'View', Text: 'Text', StyleSheet: { create: (value: unknown) => value },
    PanResponder: { create: (handlers: unknown) => ({ panHandlers: handlers }) },
    Animated: {
      View: 'Motion', add() {},
      Value: class { setValue(x: number) { position = x; } stopAnimation() {} },
      spring: () => ({ start: () => { position = 0; } }),
      timing: () => ({ start: (cb: typeof finish) => { finish = cb; } }),
    },
  };
  const mocks: Record<string, unknown> = {
    react: React, 'react-native': native, '@/theme/tokens': { tokens: { colors: {} } },
    'expo-haptics': { impactAsync: async () => {}, ImpactFeedbackStyle: {} },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
  };
  const source = readFileSync(new URL('../markets/action/SwipeToConfirm.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } });
  const loaded = {} as typeof import('../markets/action/SwipeToConfirm');
  runInNewContext(outputText, { React, exports: loaded, require: (id: string) => mocks[id] });
  const element = (key: string, disabled = false) => <loaded.SwipeToConfirm accent="accent"
    label="Swipe to open" testID="thumb" consentKey={key} disabled={disabled} onComplete={() => { count++; }} />;
  let tree!: ReactTestRenderer;
  await act(() => { tree = create(element('A', true)); });
  const track = () => tree.root.findByType('View' as never).props;
  track().onLayout({ nativeEvent: { layout: { width: 350 } } });
  assert.equal(track().onPanResponderGrant, undefined);
  track().onAccessibilityTap();
  assert.equal(count, 0);
  await act(() => tree.update(element('A')));
  const release = (dx: number) => track().onPanResponderRelease({}, { dx });
  track().onPanResponderGrant();
  track().onPanResponderMove({}, { dx: 80 });
  assert.equal(position, 80);
  release(80);
  assert.equal(position, 0);
  assert.equal(count, 0);
  track().onPanResponderGrant();
  await act(() => tree.update(element('B')));
  release(300);
  assert.equal(finish, undefined);
  track().onPanResponderGrant();
  release(300);
  const oldCompletion = finish as (result: { finished: boolean }) => void;
  await act(() => tree.update(element('C')));
  oldCompletion({ finished: true });
  assert.equal(count, 0);
  track().onPanResponderGrant();
  release(300);
  (finish as (result: { finished: boolean }) => void)({ finished: true });
  release(300);
  track().onAccessibilityTap();
  assert.equal(count, 1);
  await act(() => tree.unmount());
});
