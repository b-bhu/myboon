import { URL } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { fixture, precision } from './fixtures';
import * as model from './model';
import * as draft from '../trade/draft';
import { tokens } from '../../../theme/tokens';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
function load(file: string, mocks: Record<string, unknown>) {
  const exports: Record<string, React.ComponentType<Record<string, unknown>>> = {};
  const source = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;
  const native = {
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    StyleSheet: { create: (x: unknown) => x },
    useWindowDimensions: () => ({ width: 320, fontScale: 1.5 }),
  };
  runInNewContext(source, {
    React,
    exports,
    require: (id: string) => (id === 'react' ? React : id === 'react-native' ? native : mocks[id]),
  });
  return exports;
}
test('21,23,37: adjustable increments, bounds, signs and stale suppression', () => {
  const ui = load('ui.tsx', { '@/theme': { tokens } });
  const { PositionRow } = load('Positions.tsx', {
    './ui': ui,
    './model': model,
    '../trade/draft': draft,
    './Activity': { Icon: 'Icon' },
    '@expo/vector-icons/MaterialIcons': { default: 'Glyph' },
  });
  const markets = new Map(
    ['X', 'Y'].map((name) => [name, { precision, mark: 100, stats: 1 } as model.Listing]),
  );
  for (const p of model.rows(fixture('A').accounts!, markets).positions) {
    let tree!: ReactTestRenderer,
      chosen: bigint | null = null;
    const render = (now: number) =>
      React.createElement(PositionRow, {
        p,
        markets,
        now,
        expanded: true,
        chosen,
        choose: (v: bigint) => {
          chosen = v;
        },
      });
    act(() => {
      tree = create(render(1));
    });
    const slider = () => tree.root.findByProps({ accessibilityRole: 'adjustable' });
    assert.equal(slider().props.accessibilityValue.now, 100);
    const step = (actionName: string) =>
      act(() => {
        slider().props.onAccessibilityAction({ nativeEvent: { actionName } });
        tree.update(render(1));
      });
    step('increment');
    assert.equal(slider().props.accessibilityValue.now, 100.25);
    assert.ok(slider().props.accessibilityValue.text.includes(p.long ? '+$15.75' : '+$9.50'));
    for (const [action, bound] of [
      ['increment', 'max'],
      ['decrement', 'min'],
    ]) {
      chosen = draft.units(String(slider().props.accessibilityValue[bound]));
      act(() => tree.update(render(1)));
      step(action);
      assert.equal(slider().props.accessibilityValue.now, slider().props.accessibilityValue[bound]);
    }
    act(() => tree.update(render(30002)));
    assert.equal(tree.root.findAllByProps({ accessibilityRole: 'adjustable' }).length, 0);
    act(() => tree.unmount());
  }
});
