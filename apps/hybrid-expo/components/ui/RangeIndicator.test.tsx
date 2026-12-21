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
    readFileSync(new URL('./RangeIndicator/index.tsx', import.meta.url), 'utf8'),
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
  const theme = {
    semantic: { background: { lift: '#222' }, text: { dim: '#aaa', primary: '#fff', accent: '#ff0' } },
    tokens: { radius: { full: 999 }, spacing: { xs: 4 }, fontSize: { xs: 10 } },
  };
  runInNewContext(
    code,
    {
      exports,
      React,
      require: (name: string) => (name === 'react' ? React : name === 'react-native' ? native : theme),
    },
    { filename: 'RangeIndicator.fixture.js' },
  );
  return exports as {
    default: React.ComponentType<Record<string, unknown>>;
    rangePosition: (v: number | null, a: number | null, b: number | null) => number | null;
  };
}

test('range indicator clamps finite marks and hides marks for invalid or equal bounds', () => {
  const { rangePosition } = load();
  assert.equal(rangePosition(-10, 0, 1), 0);
  assert.equal(rangePosition(5, 0, 1), 1);
  assert.equal(rangePosition(null, 0, 1), null);
  assert.equal(rangePosition(2, 2, 2), null);
  assert.equal(rangePosition(Number.NaN, 0, 1), null);
});

test('range indicator preserves endpoint colors and announces labels once', async () => {
  const { default: RangeIndicator } = load();
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(RangeIndicator, {
        min: 0,
        max: 1,
        mark: 2,
        entryMark: 0.5,
        fill: { from: 0, to: 0.37, color: '#f00' },
        startLabel: 'NO quote',
        endLabel: 'YES quote',
        description: 'Prediction',
        markLabel: 'Price clamped',
        startColor: '#f00',
        endColor: '#0f0',
      }),
    );
  });
  const root = renderer.root.findByType('View' as never);
  assert.equal(root.props.accessibilityLabel, 'Prediction. Price clamped');
  const labels = renderer.root.findAllByType('Text' as never);
  assert.deepEqual(
    labels.map((item) => item.props.style[1].color),
    ['#f00', '#0f0'],
  );
  const track = renderer.root.findAllByType('View' as never)[1];
  assert.equal(track.props.children.length, 3);
});
