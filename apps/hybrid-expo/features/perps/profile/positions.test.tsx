import { URL } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { phoenixWithdrawalMicros } from '@myboon/shared/wallet-summary';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { protectedFixture as fixture, precision } from './fixtures';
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
    AbortController,
    exports,
    require: (id: string) => (id === 'react' ? React : id === 'react-native' ? native : mocks[id]),
  });
  return exports;
}
test('position rows show live P&L, link the market and gate closing on fresh account data', () => {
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
    let tree!: ReactTestRenderer;
    const listing = markets.get(p.symbol);
    const view = test.mock.fn();
    const close = test.mock.fn(),
      edit = test.mock.fn();
    const render = (now: number, stale = false) =>
      React.createElement(PositionRow, {
        p,
        markets,
        now,
        stale,
        expanded: true,
        view,
        close,
        edit,
        blocked: stale,
      });
    act(() => {
      tree = create(render(1));
    });
    const pnl = p.long ? '+$15.00' : '+$10.00';
    const editButton = () => tree.root.findByProps({ children: 'Edit TP/SL' }).parent!;
    assert.equal(editButton().props.disabled, false);
    editButton().props.onPress();
    assert.equal(edit.mock.callCount(), 1);
    const closeButton = () => tree.root.findByProps({ children: 'Close position' }).parent!;
    assert.equal(tree.root.findAllByProps({ children: pnl }).length, 1);
    assert.equal(tree.root.findAllByProps({ accessibilityRole: 'adjustable' }).length, 0);
    tree.root.findByProps({ accessibilityLabel: 'View ' + p.symbol + ' market' }).props.onPress();
    assert.equal(view.mock.calls[0].arguments[0], listing);
    assert.equal(closeButton().props.disabled, false);
    closeButton().props.onPress();
    assert.equal(close.mock.calls[0].arguments[0], listing);
    act(() => tree.update(render(30002)));
    assert.equal(tree.root.findAllByProps({ children: pnl }).length, 0);
    act(() => tree.update(render(1, true)));
    assert.equal(closeButton().props.disabled, true);
    assert.equal(editButton().props.disabled, true);
    assert.equal(tree.root.findAllByProps({ children: pnl }).length, 0);
    act(() => tree.unmount());
  }
});

test('profile applies the verified close before dismissal and ignores an older refresh', async () => {
  const { useRead } = load('reads.ts', { '@myboon/shared/wallet-summary': { phoenixWithdrawalMicros } }) as unknown as typeof import('./reads');
  const old = fixture('A');
  const closed = fixture('A');
  closed.slot = 110;
  closed.slotIndex = 5;
  const child = closed.accounts![0];
  child.positions = [];
  child.triggers = [];
  child.orders = [];
  const snapshot = { ...closed, confirmation: 'finalized' } as import('../trade/review').Snapshot;
  let next = old;
  const read = async () => next;
  let state!: ReturnType<typeof useRead>;
  function Probe({ enabled }: { enabled: boolean }) {
    state = useRead(enabled, 0, read);
    return null;
  }
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(<Probe enabled />);
  });
  act(() => root.update(<Probe enabled={false} />));
  act(() => state.applyClose('B', snapshot));
  assert.equal(state.value, old);
  act(() => state.applyClose('A', snapshot));
  assert.equal(state.value, snapshot);
  await act(async () => {
    root.update(<Probe enabled />);
  });
  assert.equal(state.value, snapshot);
  next = { ...old, slot: 110, slotIndex: 4 };
  await act(async () => state.renew());
  assert.equal(state.value, snapshot);
  next = { ...old, slot: 111 };
  await act(async () => state.renew());
  assert.equal(state.value, next);
  act(() => state.applyClose('A', snapshot));
  assert.equal(state.value, next);
  act(() => root.unmount());
});
