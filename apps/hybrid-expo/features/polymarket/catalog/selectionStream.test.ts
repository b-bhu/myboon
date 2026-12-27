import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { MarketState } from './stream';

test('focus resumes only open assets and resolution does not poison the next round', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const code = ts.transpileModule(
    readFileSync(new URL('../usePolymarketMarketStream.ts', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
  ).outputText;
  const opened: string[] = [];
  let stopped = 0;
  let change: (state: string) => void;
  let push: (state: MarketState) => void;
  const empty = (): MarketState => ({ books: {}, prices: {}, closed: [], snapshots: 0, status: 'idle' });
  const mocks: Record<string, unknown> = {
    react: React,
    'expo-router': { useFocusEffect: (fn: () => () => void) => React.useEffect(fn, [fn]) },
    'react-native': { AppState: {
      currentState: 'active',
      addEventListener(_: string, listener: typeof change) {
        change = listener;
        return { remove() {} };
      },
    } },
    './catalog/stream': {
      emptyMarketState: empty,
      watchMarket(ids: string[], publish: typeof push) {
        opened.push(ids.join(','));
        push = publish;
        return () => { stopped++; };
      },
    },
  };
  const hooks = {} as typeof import('../usePolymarketMarketStream');
  runInNewContext(code, { exports: hooks, require: (id: string) => mocks[id] });
  let state = empty();
  function Consumer({ ids }: { ids: string[] }) {
    state = hooks.usePolymarketMarketStream(ids);
    return null;
  }
  const screen = (...ids: string[]) => React.createElement(Consumer, { ids });
  let root!: ReactTestRenderer;
  await act(() => { root = create(screen('a', 'b')); });
  await act(() => push({ ...empty(), closed: ['a'], prices: { b: 0.4 } }));
  await act(() => change('background'));
  assert.deepEqual(Object.keys(state.prices), []);
  assert.deepEqual([...state.closed], ['a']);
  await act(() => change('active'));
  await act(() => root.update(screen('c')));
  assert.deepEqual([...state.closed], []);
  await act(() => root.update(screen('a')));
  assert.deepEqual([...state.closed], ['a']);
  assert.deepEqual(opened, ['a,b', 'b', 'c']);
  await act(() => root.unmount());
  assert.equal(stopped, 3);
});

test('an old history response and a delayed order cannot target the next outcome', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const code = ts.transpileModule(readFileSync(new URL('./selectionHistory.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const pending = new Map<string, (price: number) => void>();
  const modules: Record<string, unknown> = {
    react: React,
    'expo-router': { useFocusEffect: (fn: () => () => void) => React.useEffect(fn, [fn]) },
    './selection': { withLivePoint: (line: unknown) => line },
    './reads': {
      fetchPriceHistory: (id: string) => new Promise(resolve => {
        pending.set(id, (p: number) => resolve({ history: [{ t: 5, p }] }));
      }),
    },
  };
  const hooks = {} as typeof import('./selectionHistory');
  runInNewContext(code, { exports: hooks, require: (id: string) => modules[id] });
  let active!: ReturnType<typeof hooks.useActiveSelection>;
  let displayed: number | undefined;
  function Consumer({ asset }: { asset: string }) {
    active = hooks.useActiveSelection(asset);
    displayed = hooks.useSelectionHistory([asset], '1h', {}).lines[0]?.[0]?.p;
    return null;
  }
  let root!: ReactTestRenderer;
  await act(() => { root = create(React.createElement(Consumer, { asset: 'a' })); });
  const beforeWallet = active;
  assert.equal(beforeWallet.current, 'a');
  await act(() => root.update(React.createElement(Consumer, { asset: 'b' })));
  assert.equal(beforeWallet.current, 'b');
  await act(async () => { pending.get('b')!(0.7); });
  assert.equal(displayed, 0.7);
  await act(async () => { pending.get('a')!(0.1); });
  assert.equal(displayed, 0.7);
  await act(() => root.unmount());
  assert.equal(beforeWallet.current, null);
});
