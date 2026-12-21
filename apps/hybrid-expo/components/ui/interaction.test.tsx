import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { URL } from 'node:url';
import test from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
function load(file: string, dependencies: Record<string, unknown>) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: Record<string, unknown> = {};
  runInNewContext(
    code,
    { exports, React, require: (name: string) => dependencies[name] ?? React },
    { filename: file },
  );
  return exports;
}
const host = (name: string) => {
  const Host = (props: Record<string, unknown>) =>
    React.createElement(name, props, props.children as React.ReactNode);
  Host.displayName = 'Stub' + name;
  return Host;
};

test('interaction haptics deduplicate a threshold and reset allows it again', () => {
  const calls: string[] = [];
  const haptics = {
    selectionAsync: async () => {
      calls.push('selection');
    },
    impactAsync: async () => {
      calls.push('threshold');
    },
    notificationAsync: async () => {
      calls.push('complete');
    },
    ImpactFeedbackStyle: { Medium: 'medium' },
    NotificationFeedbackType: { Success: 'success' },
  };
  const hooks = { useCallback: (fn: unknown) => fn, useRef: (current: unknown) => ({ current }) };
  const module = load('./haptics.ts', { react: hooks, 'expo-haptics': haptics });
  const result = (
    module.useInteractionHaptics as () => {
      selection: () => void;
      threshold: (key: string) => void;
      reset: () => void;
    }
  )();
  result.selection();
  result.threshold('mid');
  result.threshold('mid');
  assert.deepEqual(calls, ['selection', 'threshold']);
  result.reset();
  result.threshold('mid');
  assert.deepEqual(calls, ['selection', 'threshold', 'threshold']);
});

test('gallery mounts, switches examples and the synthetic interaction resets', async () => {
  let count = 0;
  const Example = () =>
    React.createElement(
      'View',
      null,
      React.createElement('Text', null, `Count ${count}`),
      React.createElement(
        'Pressable',
        {
          onPress: () => {
            count += 1;
          },
        },
        React.createElement('Text', null, 'Advance sample'),
      ),
      React.createElement(
        'Pressable',
        {
          onPress: () => {
            count = 0;
          },
        },
        React.createElement('Text', null, 'Reset'),
      ),
    );
  const components = {
    ScrollView: host('ScrollView'),
    Pressable: host('Pressable'),
    Text: host('Text'),
    View: host('View'),
    StyleSheet: { create: (v: unknown) => v },
  };
  const theme = {
    semantic: { background: { screen: 'x', surface: 'x' }, text: { primary: 'x' } },
    tokens: { spacing: { lg: 1, sm: 1, xs: 1 }, radius: { sm: 1 } },
  };
  const galleryModule = load('./examples/Gallery.tsx', {
    'react-native': components,
    '@/theme': theme,
    './Interaction.example': Example,
  });
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(React.createElement(galleryModule.default as React.ComponentType));
  });
  const advance = renderer.root
    .findAllByType('Pressable' as never)
    .find((node) => node.props.children?.props?.children === 'Advance sample');
  assert.ok(advance);
  await act(async () => {
    advance.props.onPress();
  });
  assert.equal(count, 1);
  const reset = renderer.root
    .findAllByType('Pressable' as never)
    .find((node) => node.props.children?.props?.children === 'Reset');
  assert.ok(reset);
  await act(async () => {
    reset.props.onPress();
  });
  assert.equal(count, 0);
});
