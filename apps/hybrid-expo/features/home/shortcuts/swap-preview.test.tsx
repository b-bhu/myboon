import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as reference from './reference';
import * as preferences from './preferences';
import * as catalog from '../apps-catalog';
import type { useReference as ReferenceHook } from './reference-cards';
import type { AppsLanding as Landing } from '../components/AppsLanding';

const start = Date.parse('2026-03-10T12:00:00.000Z');
const request = {
  inputMint: 'So11111111111111111111111111111111111111112',
  outputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  amountAtomic: '1000000000',
};
const iso = (ms: number) => new Date(start + ms).toISOString();
function quote(expiresAt: string | null, outAmountAtomic = '73125000') {
  return { ...request, inAmountAtomic: '1000000000', outAmountAtomic,
    kind: 'quote', transaction: null, taker: null, expiresAt };
}
function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<unknown>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function clock() {
  let now = start;
  let sequence = 0;
  const tasks = new Map<number, { at: number; run: () => void; period: number }>();
  class FakeDate extends Date {
    constructor(value?: string | number) { super(value === undefined ? now : value); }
    static now() { return now; }
  }
  function schedule(run: () => void, delay = 0, period = 0) {
    const id = ++sequence;
    tasks.set(id, { at: now + Math.max(0, delay), run, period });
    return id;
  }
  const clear = (id: number) => { tasks.delete(id); };
  async function advance(ms: number) {
    const end = now + ms;
    let runs = 0;
    for (;;) {
      const next = [...tasks.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      assert.ok(++runs < 100, 'timer loop');
      const [id, task] = next;
      now = task.at;
      if (task.period) task.at += task.period;
      else tasks.delete(id);
      await act(async () => { task.run(); });
    }
    now = end;
  }
  return { advance, deadlines: () => [...tasks.values()].map(v => v.at - start).sort((a, b) => a - b),
    globals: { Date: FakeDate, setTimeout: schedule, clearTimeout: clear, clearInterval: clear,
      setInterval: (run: () => void, ms: number) => schedule(run, ms, ms) } };
}
function compile(file: string) {
  return ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React, jsxFactory: 'React.createElement', jsxFragmentFactory: 'React.Fragment',
      esModuleInterop: true },
  }).outputText;
}
const cardsCode = compile('./reference-cards.tsx');
const landingCode = compile('../components/AppsLanding.tsx');
const unavailableState = { error: '1 SOL → USDC unavailable', loading: false, retry: true };
const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
environment.IS_REACT_ACT_ENVIRONMENT = true;

async function mount(t: TestContext, hidden = false) {
  const time = clock();
  const storage = deferred();
  const reads: (ReturnType<typeof deferred> & { input: unknown; signal: AbortSignal; at: number })[] = [];
  const forbidden: string[] = [];
  const routes: string[] = [];
  const commits: string[] = [];
  const states: { error: unknown; loading: boolean; retry: boolean }[] = [];
  const listeners = new Set<(state: string) => void>();
  const appState = { currentState: 'active', addEventListener(event: string, fn: (s: string) => void) {
    assert.equal(event, 'change'); listeners.add(fn);
    return { remove: () => { listeners.delete(fn); } };
  } };
  const blocked = (name: string) => (..._args: unknown[]) => { forbidden.push(name); };
  function Text(props: { children?: React.ReactNode }) {
    React.useLayoutEffect(() => { commits.push(String(props.children)); });
    return React.createElement('span', null, props.children);
  }
  const other = () => ({ options: [], defaults: [], loading: false, render: () => null, retry: () => {} });
  const imports: Record<string, unknown> = {
    '../components/LauncherMark': { LauncherMark: 'i' }, './preferences': preferences,
    '../shortcuts/PoolComparison': { PoolComparison: () => null }, './pool-comparison': {},
    react: React, './reference': reference, '../apps-catalog': catalog, '../shortcuts/preferences': preferences,
    'react-native': { AppState: appState, Text, View: 'div', Pressable: 'button', ScrollView: 'main',
      TextInput: 'input', useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
      StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 } },
    '@expo/vector-icons/MaterialIcons': 'i', './LauncherMark': { LauncherMark: 'i' },
    '@react-native-async-storage/async-storage': { getItem: () => storage.promise, setItem: blocked('storage write') },
    '@/features/wallet/WalletSecondarySheet': { WalletSecondarySheet: () => null },
    '@/components/TokenIcon': { TokenIcon: 'Token' },
    '../shortcuts/phoenix': { usePhoenixShortcuts: other },
    '../shortcuts/meteora': { useMeteoraShortcuts: other },
    '../shortcuts/polymarket': { usePolymarketShortcuts: other },
    '@/components/MarketCredit': { MarketCredit: 'small' },
    '@/features/feed/stories.api': { fetchStoryQuotes: blocked('stories') },
    '@/lib/api': { fetchWithTimeout: blocked('fetch'), resolveApiBaseUrl: blocked('base') },
    '@/theme': { tokens: { colors: {} } },
    '@/features/swap/swap.api': {
      createSwapOrder(input: unknown, signal: AbortSignal) {
        const pending = deferred();
        reads.push({ ...pending, input: structuredClone(input), signal, at: time.globals.Date.now() - start });
        return pending.promise;
      },
      executeSwapOrder: blocked('execute'), signTransaction: blocked('sign'), sendTransaction: blocked('send'),
      approve: blocked('approve'), buildTransaction: blocked('build'), connectWallet: blocked('connect'),
    },
  };
  function load(code: string, filename: string) {
    const exports: Record<string, unknown> = {};
    runInNewContext(code, { exports, React, AbortController, ...time.globals,
      require(name: string) {
        if (!Object.hasOwn(imports, name)) throw new Error('Unexpected dependency ' + name);
        return imports[name];
      },
    }, { filename });
    return exports;
  }
  const useReference = load(cardsCode, 'reference-cards.tsx').useReference as typeof ReferenceHook;
  imports['../shortcuts/reference-cards'] = {
    useReference(...args: Parameters<typeof ReferenceHook>) {
      const section = useReference(...args);
      React.useLayoutEffect(() => {
        if (args[0] === 'swap' && args[1]) states.push({ error: section.error,
          loading: section.loading, retry: typeof section.retry === 'function' });
      });
      return section;
    },
  };
  const AppsLanding = load(landingCode, 'AppsLanding.tsx').AppsLanding as typeof Landing;
  const element = (active: boolean) => React.createElement(AppsLanding, { active, search: false,
    closeSearch: () => {}, navigate: (route: string) => { routes.push(route); } });
  let tree!: ReactTestRenderer;
  let disposed = false;
  const focus = async (active: boolean) => { await act(async () => { tree.update(element(active)); }); };
  async function foreground(state: string) {
    await act(async () => { appState.currentState = state; for (const fn of listeners) fn(state); });
  }
  function boundaries() {
    assert.deepEqual(forbidden, []);
    for (const [i, read] of reads.entries()) {
      assert.deepEqual(read.input, request, 'public quote request ' + i);
      assert.ok(read.signal instanceof AbortSignal);
    }
  }
  async function dispose() {
    if (!disposed) { disposed = true; await act(async () => { tree.unmount(); }); }
  }
  await act(async () => { tree = create(element(false)); });
  t.after(async () => {
    await dispose(); boundaries();
    assert.deepEqual(time.deadlines(), []);
    assert.equal(listeners.size, 0);
  });
  assert.equal(reads.length, 0);
  await focus(true);
  assert.equal(reads.length, 0, 'preferences still pending');
  await act(async () => { storage.resolve(JSON.stringify({ ...preferences.initial, comparePools: false,
    pins: hidden ? { swap: [] } : {} })); });
  // Only measure the quote section. The remaining shortcuts are outside this viewport.
  await act(async () => {
    tree.root.findByType('main').props.onLayout({ nativeEvent: { layout: { height: 640 } } });
    if (!hidden) tree.root.findByProps({ testID: 'shortcut-swap' }).props.onLayout({
      nativeEvent: { layout: { y: 460, height: 90 } },
    });
  });
  function texts() { return tree.root.findAllByType(Text).map(n => String(n.props.children)); }
  function amounts() { return texts().filter(s => s.endsWith(' USDC') && !s.includes('→')); }
  function button(label: string) {
    const matches = tree.root.findAllByType('button').filter(n =>
      n.findAllByType(Text).some(child => child.props.children === label));
    assert.equal(matches.length, 1, 'unique button containing ' + label);
    return matches[0];
  }
  async function press(label: string) { await act(async () => { button(label).props.onPress(); }); }
  function unavailable() {
    assert.deepEqual(amounts(), []);
    assert.deepEqual(states.at(-1), unavailableState);
    assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'Loading Wallet Swap' }).length, 0);
    const retry = button(unavailableState.error);
    assert.ok(retry.findAllByType(Text).some(n => n.props.children === 'Retry'));
    assert.equal(typeof retry.props.onPress, 'function');
    assert.equal(typeof button('Open swap').props.onPress, 'function');
  }
  return { time, reads, routes, commits, states, amounts, unavailable, dispose, boundaries, focus, foreground,
    press, retry: () => press(unavailableState.error),
    answer: async (i: number, value: unknown) => {
      assert.ok(reads[i], 'expected read ' + i); await act(async () => { reads[i].resolve(value); });
    },
    fail: async (i: number) => {
      assert.ok(reads[i], 'expected read ' + i); await act(async () => { reads[i].reject(new Error('offline')); });
    },
  };
}

test('A slow replacement leaves the expired card recoverable through the real Apps controls', async t => {
  const h = await mount(t);
  assert.equal(h.reads.length, 1);
  await h.answer(0, quote(iso(35_000)));
  assert.deepEqual(h.amounts(), ['73.125 USDC']);
  await h.press('1 SOL → USDC');
  assert.deepEqual(h.routes, ['swap']);
  await h.time.advance(30_000);
  assert.equal(h.reads.length, 2);
  await h.time.advance(4_999);
  assert.deepEqual(h.amounts(), ['73.125 USDC']);
  await h.time.advance(1);
  h.unavailable();
  await h.press('Open swap');
  assert.deepEqual(h.routes, ['swap', 'swap']);
  assert.equal(h.reads.length, 2);
  await h.time.advance(8_000);
  h.unavailable();
  await h.answer(1, quote(iso(55_000), '81567891'));
  assert.deepEqual(h.amounts(), ['81.5679 USDC']);
  assert.equal(h.states.at(-1)?.error, undefined);
  await h.time.advance(12_000);
  h.unavailable();
  await h.retry();
  assert.equal(h.reads.length, 3);
  await h.fail(2);
  h.unavailable();
  await h.retry();
  await h.answer(3, quote(null, '82000000'));
  assert.deepEqual(h.amounts(), ['82.00 USDC']);
  h.boundaries();
});

test('Apps foreground eligibility prevents expired commits and retires outstanding work', async t => {
  const hidden = await mount(t, true);
  await hidden.time.advance(35_000);
  assert.equal(hidden.reads.length, 0);
  await hidden.dispose();
  const h = await mount(t);
  await h.answer(0, quote(iso(6_000)));
  assert.deepEqual(h.amounts(), ['73.125 USDC']);
  await h.time.advance(2_000);
  await h.foreground('background');
  assert.deepEqual(h.time.deadlines(), []);
  await h.time.advance(40_000);
  assert.equal(h.reads.length, 1);
  h.commits.length = 0; h.states.length = 0;
  await h.foreground('active');
  assert.equal(h.reads.length, 2);
  assert.deepEqual(h.states[0], unavailableState);
  assert.equal(h.commits.includes('73.125 USDC'), false);
  h.unavailable();
  await h.press('Open swap');
  assert.deepEqual(h.routes, ['swap']);
  await h.retry();
  assert.equal(h.reads.length, 3);
  assert.equal(h.reads[1].signal.aborted, true);
  await h.focus(false);
  assert.equal(h.reads[2].signal.aborted, true);
  assert.deepEqual(h.time.deadlines(), []);
  await h.foreground('background');
  await h.focus(true);
  assert.equal(h.reads.length, 3);
  await h.foreground('active');
  await h.foreground('inactive');
  assert.deepEqual(h.time.deadlines(), []);
  await h.foreground('active');
  assert.equal(h.reads.length, 5);
  assert.equal(h.reads[3].signal.aborted, true);
  await h.answer(4, quote(iso(90_000), '94000000'));
  await h.answer(1, quote(iso(100_000), '99000000'));
  await h.fail(2);
  await h.answer(3, quote(iso(110_000), '97000000'));
  assert.deepEqual(h.amounts(), ['94.00 USDC']);
  for (const stale of ['99.00 USDC', '97.00 USDC', '73.125 USDC']) assert.equal(h.commits.includes(stale), false);
  const timers = h.time.deadlines();
  assert.equal(new Set(timers).size, timers.length);
  assert.ok(timers.length <= 3);
  await h.time.advance(29_999);
  assert.equal(h.reads.length, 5);
  await h.time.advance(1);
  assert.equal(h.reads.length, 6);
  await h.dispose();
  assert.equal(h.reads[5].signal.aborted, true);
  assert.deepEqual(h.time.deadlines(), []);
  const count = h.commits.length;
  await h.answer(5, quote(iso(120_000)));
  await h.time.advance(120_000);
  assert.equal(h.commits.length, count);
  assert.equal(h.reads.length, 6);
  h.boundaries();
});

test('Invalid and superseded quotes stay invisible while null expiry preserves formatted value', async t => {
  const h = await mount(t);
  const invalid = [
    { expiresAt: 'bad timestamp' }, { expiresAt: iso(-1) }, { expiresAt: iso(0) },
    { kind: 'signable' }, { transaction: 'payload' }, { taker: 'synthetic' },
    { inputMint: request.outputMint }, { outputMint: request.inputMint },
    { inAmountAtomic: '999999999' }, { outAmountAtomic: '0' }, { outAmountAtomic: '1.5' },
    { outAmountAtomic: '-1000000' }, { outAmountAtomic: '9007199254740992' },
  ];
  for (const patch of invalid) {
    const row = { ...quote(iso(120_000)), ...patch };
    assert.equal(reference.quotedUsdc(row as unknown as Parameters<typeof reference.quotedUsdc>[0], start), null);
    await h.answer(h.reads.length - 1, row);
    h.unavailable();
    const before = h.reads.length;
    await h.retry();
    assert.equal(h.reads.length, before + 1);
  }
  await h.time.advance(5_000);
  await h.answer(h.reads.length - 1, quote(iso(4_000)));
  h.unavailable();
  await h.retry();
  const retired = h.reads.length - 1;
  await h.focus(false);
  await h.focus(true);
  assert.equal(h.reads[retired].signal.aborted, true);
  await h.answer(retired + 1, quote(null, '1234567890'));
  assert.deepEqual(h.amounts(), ['1,234.5679 USDC']);
  await h.answer(retired, quote(iso(100_000), '88000000'));
  assert.equal(h.commits.includes('88.00 USDC'), false);
  await h.time.advance(30_000);
  assert.deepEqual(h.amounts(), ['1,234.5679 USDC']);
  assert.equal(h.reads.length, retired + 3);
  await h.fail(h.reads.length - 1);
  h.unavailable();
  assert.equal(h.commits.includes('73.125 USDC'), false);
  h.boundaries();
});

test('Early expiry changes only the display and preserves public read cadence', async t => {
  const h = await mount(t);
  await h.answer(0, quote(iso(2_500)));
  await h.time.advance(2_499);
  assert.deepEqual(h.amounts(), ['73.125 USDC']);
  await h.time.advance(1);
  h.unavailable();
  assert.equal(h.reads.length, 1);
  await h.time.advance(27_499);
  h.unavailable();
  assert.equal(h.reads.length, 1);
  await h.time.advance(1);
  assert.equal(h.reads.length, 2);
  await h.time.advance(45_000);
  h.unavailable();
  assert.equal(h.reads.length, 2);
  await h.answer(1, quote(iso(76_000), '65000000'));
  assert.deepEqual(h.amounts(), ['65.00 USDC']);
  await h.time.advance(1_000);
  h.unavailable();
  assert.equal(h.reads.length, 2);
  await h.time.advance(28_999);
  assert.equal(h.reads.length, 2);
  await h.time.advance(1);
  assert.deepEqual(h.reads.map(r => r.at), [0, 30_000, 105_000]);
  await h.fail(2);
  await h.time.advance(30_000);
  assert.deepEqual(h.reads.map(r => r.at), [0, 30_000, 105_000, 135_000]);
  assert.deepEqual(h.routes, []);
  await h.focus(false);
  assert.equal(h.reads[3].signal.aborted, true);
  await h.time.advance(90_000);
  assert.equal(h.reads.length, 4);
  assert.deepEqual(h.time.deadlines(), []);
  h.boundaries();
});
