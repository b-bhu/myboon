import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as depth from './meteora.pool-depth';
import type { MeteoraPhaseTwoAdapter } from './meteora.form';

function sample(activeBinId: number) {
  return {
    activeBinId,
    bins: Array.from({ length: 69 }, (_, i) => ({
      binId: activeBinId - 34 + i, xAtomic: '9007199254740993', yAtomic: '10', price: '4.23',
    })),
  };
}

test('one SDK call supplies canonical centered depth and rejects a shifted or truncated window', async () => {
  const expected = sample(-400);
  const calls: unknown[][] = [];
  const result = await depth.readPoolDepth({
    getBinsAroundActiveBin: async (...args) => { calls.push(args); return expected; },
  }, 'pool');
  assert.deepEqual(calls, [['pool', 33, 33]]);
  assert.deepEqual(result, expected);
  for (const bad of [{ ...expected, activeBinId: -401 }, { ...expected, bins: expected.bins.slice(1) }]) {
    await assert.rejects(depth.readPoolDepth({ getBinsAroundActiveBin: async () => bad }, 'pool'), /incomplete/);
  }
});

test('warm and active reads coalesce, expire per pool, and keep stale data only within the retention limit', async () => {
  let time = 0;
  const cache = depth.createPoolDepthCache(() => time);
  let reads = 0;
  const load = async () => sample(++reads);
  await Promise.all([cache.load('a', load), cache.load('a', load), cache.load('b', load)]);
  assert.equal(reads, 2);
  assert.equal(cache.snapshot('a').data?.activeBinId, 1);
  assert.equal(cache.snapshot('b').data?.activeBinId, 2);
  time = 29_999;
  await cache.load('a', load);
  assert.equal(reads, 2);
  time = 30_000;
  const refresh = cache.load('a', async () => { throw Error('provider detail'); });
  assert.equal(cache.snapshot('a').stale, false);
  assert.equal(cache.snapshot('a').loading, false);
  await refresh;
  assert.ok(cache.snapshot('a').error && cache.snapshot('a').stale);
  assert.equal(cache.snapshot('a').data?.activeBinId, 1);
  await cache.load('a', load);
  assert.equal(reads, 2);
  await cache.load('a', load, true);
  assert.equal(cache.snapshot('a').data?.activeBinId, 3);
  assert.equal(cache.snapshot('a').error, null);
  time = 120_000;
  assert.equal(cache.snapshot('b').data, null);
  assert.equal(cache.snapshot('a').refreshIn, 0);
  assert.equal(cache.snapshot('a').data?.activeBinId, 3);
  for (let i = 0; i < 32; i++) await cache.load(String(i), load);
  assert.equal(cache.snapshot('a').data, null);
});

test('hook warms once, ignores late pool reads and refreshes only a visible foreground chart', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let change!: (state: string) => void;
  let removed = false;
  const mocks: Record<string, unknown> = {
    react: React, './meteora.pool-depth': depth,
    '@react-navigation/native': { useIsFocused: () => true },
    'react-native': { AppState: {
      currentState: 'active',
      addEventListener: (_: string, listener: typeof change) => {
        change = listener;
        return { remove: () => { removed = true; } };
      },
    } },
  };
  const exports = {} as typeof import('./use-pool-depth');
  const code = ts.transpileModule(readFileSync(new URL('./use-pool-depth.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  runInNewContext(code, { exports, setTimeout, clearTimeout, require: (name: string) => mocks[name] });
  const calls: string[] = [];
  let resolve!: (value: depth.PoolDepth) => void;
  let offline = false;
  const adapter = {
    getPoolDepth: (address: string) => {
      calls.push(address);
      if (offline) return Promise.reject(new Error('unavailable'));
      return address === 'first' ? new Promise<depth.PoolDepth>(done => { resolve = done; })
        : Promise.resolve(sample(calls.length));
    },
  } as MeteoraPhaseTwoAdapter;
  let current!: ReturnType<typeof exports.usePoolDepth>;
  function Probe({ address, visible }: { address: string; visible: boolean }) {
    current = exports.usePoolDepth({ address }, address === 'unsupported' ? unsupported : adapter, visible);
    return null;
  }
  const unsupported = {} as MeteoraPhaseTwoAdapter;
  let tree!: ReactTestRenderer;
  const render = (address: string, visible: boolean) => act(async () => {
    const view = React.createElement(Probe, { address, visible });
    if (tree) tree.update(view);
    else tree = create(view);
  });
  await render('first', false);
  assert.ok(current.loading);
  await render('first', true);
  await render('second', false);
  await act(async () => { resolve(sample(1)); });
  assert.equal(current.data?.activeBinId, 2);
  await render('second', true);
  await render('second', false);
  await act(async () => { t.mock.timers.tick(31_000); });
  assert.deepEqual(calls, ['first', 'second']);
  await render('second', true);
  assert.equal(current.data?.activeBinId, 3);
  await act(async () => { t.mock.timers.tick(30_000); });
  assert.equal(current.data?.activeBinId, 4);
  await act(async () => { change('background'); });
  await act(async () => { t.mock.timers.tick(90_000); });
  assert.equal(calls.length, 4);
  await act(async () => { change('active'); });
  assert.equal(current.data?.activeBinId, 5);
  offline = true;
  await act(async () => { t.mock.timers.tick(30_000); });
  assert.ok(current.error && current.stale);
  assert.equal(current.data?.activeBinId, 5);
  offline = false;
  await act(async () => { current.retry(); });
  assert.equal(current.data?.activeBinId, 7);
  assert.equal(current.stale, false);
  await render('unsupported', true);
  assert.equal(current.data, null);
  assert.equal(current.loading, false);
  assert.equal(current.error, null);
  assert.equal(calls.length, 7);
  await act(async () => { tree.unmount(); });
  assert.ok(removed);
});
