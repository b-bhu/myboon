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
  Host.displayName = 'Stub' + name;
  return Host;
};
function loadRolling() {
  const sharedValues: { value: number }[] = [];
  const code = ts.transpileModule(
    readFileSync(new URL('./RollingNumber/index.tsx', import.meta.url), 'utf8'),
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
  const native = { View: host('View'), Text: host('Text'), StyleSheet: { create: (v: unknown) => v } };
  const animation = {
    __esModule: true,
    default: { Text: host('Text'), View: host('AnimatedView') },
    useReducedMotion: () => false,
    useSharedValue: (value: number) => {
      const item = React.useRef({ value }).current;
      sharedValues.push(item);
      return item;
    },
    useAnimatedStyle: (fn: () => unknown) => fn(),
    withTiming: (value: number) => value,
  };
  const theme = { semantic: { text: { primary: '#fff' } }, tokens: { fontSize: { xl: 24 } } };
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
    { filename: 'RollingNumber.fixture.js' },
  );
  return {
    Component: exports.default as React.ComponentType<{
      value: string;
      masked?: boolean;
      accessibilityLabel?: string;
    }>,
    sharedValues,
  };
}
function textContent(node: ReturnType<typeof create>) {
  return node.root
    .findAllByType('Text' as never)
    .map((item) => item.props.children)
    .join('');
}

test('RollingNumber renders exact formatted strings and masks visible text and accessibility', async () => {
  const { Component: RollingNumber, sharedValues } = loadRolling();
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(React.createElement(RollingNumber, { value: '-$1,000.125' }));
  });
  await act(async () => {
    renderer.update(React.createElement(RollingNumber, { value: '-$2,000.125' }));
    renderer.update(React.createElement(RollingNumber, { value: '-$3,000.125' }));
  });
  assert.ok(
    sharedValues.some((item) => item.value === 3),
    'the latest interrupted digit settles at its exact target',
  );
  await act(async () => {
    renderer.update(
      React.createElement(RollingNumber, {
        value: '-$3,000.125',
        masked: true,
        accessibilityLabel: 'Portfolio balance $3,000.125',
      }),
    );
  });
  assert.equal(textContent(renderer), '-$•,•••.•••');
  const wrapper = renderer.root.findByType('View' as never);
  assert.equal(wrapper.props.accessibilityLabel, 'Hidden value');
  assert.equal(wrapper.props.accessible, true);
});

test('deposit quotes keep unique character keys as the amount and currency change', async () => {
  const { Component } = loadRolling();
  let renderer!: ReturnType<typeof create>;
  for (const value of ['7.7135 USDC', '10.5 SOL', '0.0001 USDC']) {
    await act(async () => {
      const element = React.createElement(Component, { value });
      if (renderer) renderer.update(element);
      else renderer = create(element);
    });
    const children: React.ReactElement[] = renderer.root.findByType('View' as never).props.children;
    assert.equal(new Set(children.map((child) => child.key)).size, children.length);
    assert.equal(textContent(renderer).replaceAll('0123456789', '#'), value.replace(/\d/g, '#'));
  }
  await act(async () => renderer.unmount());
});
