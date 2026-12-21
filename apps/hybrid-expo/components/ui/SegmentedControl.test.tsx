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
  const code = ts.transpileModule(
    readFileSync(new URL('./SegmentedControl/index.tsx', import.meta.url), 'utf8'),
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
  const sharedValues: { value: number }[] = [];
  const native = {
    View: host('View'),
    Pressable: host('Pressable'),
    Text: host('Text'),
    StyleSheet: { create: (v: unknown) => v },
  };
  const animation = {
    __esModule: true,
    default: { View: host('AnimatedView') },
    useReducedMotion: () => false,
    useSharedValue: (value: number) => {
      const item = React.useRef({ value }).current;
      sharedValues.push(item);
      return item;
    },
    useAnimatedStyle: (fn: () => unknown) => fn(),
    withTiming: (value: number) => value,
  };
  const theme = {
    semantic: { background: { surface: '#111', lift: '#222' }, text: { dim: '#aaa', primary: '#fff' } },
    tokens: { spacing: { md: 12 }, radius: { full: 999 }, fontSize: { sm: 12 } },
  };
  runInNewContext(
    code,
    {
      exports,
      React,
      require: (name: string) =>
        name === 'react'
          ? React
          : name === 'react-native'
            ? native
            : name === 'react-native-reanimated'
              ? animation
              : theme,
    },
    { filename: 'SegmentedControl.fixture.js' },
  );
  return {
    Component: exports.default as React.ComponentType<{
      options: { key: string; label: string; disabled?: boolean }[];
      selectedKey: string;
      onValueChange: (key: string) => void;
    }>,
    sharedValues,
  };
}

test('segments keep controlled selection, ignore disabled and repeated keys, and move to resized keyed layout', async () => {
  const { Component: SegmentedControl, sharedValues } = load();
  const changes: string[] = [];
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(SegmentedControl, {
        selectedKey: 'a',
        options: [
          { key: 'a', label: 'A' },
          { key: 'b', label: 'A longer label' },
          { key: 'c', label: 'Disabled', disabled: true },
        ],
        onValueChange: (key) => changes.push(key),
      }),
    );
  });
  const buttons = renderer.root.findAllByType('Pressable' as never);
  await act(async () => {
    buttons[0].props.onPress();
    buttons[2].props.onPress();
    buttons[1].props.onPress();
  });
  assert.deepEqual(changes, ['b']);
  await act(async () => {
    buttons[0].props.onLayout({ nativeEvent: { layout: { x: 3, width: 50 } } });
    buttons[1].props.onLayout({ nativeEvent: { layout: { x: 55, width: 120 } } });
  });
  await act(async () => {
    renderer.update(
      React.createElement(SegmentedControl, {
        selectedKey: 'b',
        options: [
          { key: 'a', label: 'A' },
          { key: 'b', label: 'A longer label' },
          { key: 'c', label: 'Disabled', disabled: true },
        ],
        onValueChange: (key) => changes.push(key),
      }),
    );
  });
  assert.ok(
    sharedValues.some((item) => item.value === 55),
    'the measured keyed option controls the indicator position',
  );
});
