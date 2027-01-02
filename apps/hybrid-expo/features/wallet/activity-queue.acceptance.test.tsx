import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { URL, fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import * as history from './wallet-history';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
type Props = { solana?: string; evm?: string; hidden: boolean; onClose: () => void; activityConcurrency?: number };
type Addresses = Pick<Props, 'solana' | 'evm'>;
type Call = { source: string; address: string; chain: string; from: string; to: string; cursor: string; key: string;
  signal: AbortSignal; start: number; due: number; done: boolean; answer: (value: unknown) => void };
const both = { solana: 'sol-a', evm: 'evm-a' };
const replacement = { solana: 'sol-b', evm: 'evm-b' };
function contractProviders() {
  const probe = fileURLToPath(new URL('./provider-contract-probe.ts', import.meta.url));
  const options: ts.CompilerOptions = { noEmit: true, noLib: true, types: [], skipLibCheck: true,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: { '@myboon/shared/*': [fileURLToPath(new URL('../../../../packages/shared/src/*', import.meta.url))] } };
  const host = ts.createCompilerHost(options), original = host.getSourceFile.bind(host);
  const declaration = "import type { WalletHistorySource } from '@myboon/shared/wallet-summary';";
  host.getSourceFile = (name, version, ...args) => name.replaceAll('\\', '/') === probe.replaceAll('\\', '/')
    ? ts.createSourceFile(name, declaration, version) : original(name, version, ...args);
  const program = ts.createProgram([probe], options, host), checker = program.getTypeChecker();
  const unit = program.getSourceFile(probe); assert.ok(unit);
  const alias = checker.getSymbolsInScope(unit, ts.SymbolFlags.Alias).find(s => s.name === 'WalletHistorySource');
  assert.ok(alias, 'shared provider type import');
  const type = checker.getDeclaredTypeOfSymbol(checker.getAliasedSymbol(alias));
  assert.ok(type.isUnion(), 'resolve the public WalletHistorySource union from the local shared package');
  const providers = type.types.map(member => { assert.ok(member.isStringLiteral()); return member.value; });
  assert.equal(new Set(providers).size, 5);
  for (const name of ['spot', 'phoenix', 'meteora', 'polymarket']) assert.ok(providers.includes(name));
  return providers.filter(name => name !== 'polymarket');
}
const solanaSources = contractProviders();
const january = new Date(2026, 0, 31, 12).getTime(), february = new Date(2026, 1, 28, 12).getTime();
const decemberEnd = new Date(2026, 0, 1).getTime();
const iso = (n: number) => new Date(n).toISOString();
const code = new Map<string, string>();
function compile(file: string) {
  if (!code.has(file)) code.set(file, ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText);
  return code.get(file)!;
}
function event(c: Call, id: string) {
  return { id, at: iso(Date.parse(c.to) - 60000), kind: 'transfer', action: id, status: 'confirmed',
    tx: 'tx-' + id, venue: c.source, sources: [c.source === 'spot' ? 'Helius' : c.source],
    legs: [{ assetKey: 'solana:native:So11111111111111111111111111111111111111112', deltaRaw: '1000000000', decimals: 9 }] };
}
async function mount(epoch: number, addresses: Addresses, limit?: number) {
  let elapsed = 0, peak = 0, closed = 0;
  const calls: Call[] = [], violations: string[] = [];
  const pending = () => calls.filter(c => !c.done);
  const listeners = new Set<(state: string) => void>();
  const AppState = { currentState: 'active', addEventListener(name: string, fn: (state: string) => void) {
    assert.equal(name, 'change'); listeners.add(fn); return { remove: () => listeners.delete(fn) };
  } };
  const Clock = new Proxy(Date, {
    construct: (target, args) => Reflect.construct(target, args.length ? args : [epoch + elapsed]),
    get: (target, key) => key === 'now' ? () => epoch + elapsed : Reflect.get(target, key),
  });
  function fetchWithTimeout(url: string, options: { signal: AbortSignal }) {
    const [path, query] = url.split('?');
    const q = new URLSearchParams(query), source = q.get('source') ?? '';
    const chain = q.has('evm') ? 'evm' : 'solana';
    const address = q.get(chain) ?? '', from = q.get('from') ?? '', to = q.get('to') ?? '', cursor = q.get('cursor') ?? '';
    const key = JSON.stringify([address, source, from, to, cursor]);
    if (path !== '/wallet/activity' || !address || !source || !from || !to || q.has(chain === 'evm' ? 'solana' : 'evm')) violations.push(url);
    if (pending().some(c => c.key === key)) violations.push('duplicate ' + key);
    return new Promise(resolve => {
      calls.push({ source, address, chain, from, to, cursor, key, signal: options.signal, start: elapsed,
        due: elapsed + (to === iso(epoch) ? 700 : 1100), done: false, answer: resolve });
      peak = Math.max(peak, pending().length);
    });
  }
  const native = { AppState, StyleSheet: { create: (styles: unknown) => styles }, Modal: 'Modal',
    Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', TextInput: 'TextInput', View: 'View' };
  const mocks: Record<string, unknown> = {
    react: React, 'react-native': native, '@expo/vector-icons/MaterialIcons': { __esModule: true, default: 'Icon' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '@/features/swap/swap.theme': { swapTheme: {} }, '@/components/MarketCredit': { MarketCredit: 'MarketCredit' },
    '@/components/ui/ActionTray': { ActionTray: (p: { visible: boolean; children: React.ReactNode }) => p.visible ? p.children : null },
    '@/lib/api': { fetchWithTimeout, resolveApiBaseUrl: () => '' },
    '@/lib/api-client-session': { apiClientSessionHeaders: () => ({}) },
    '../wallet-history': { ...history, monthWindows: (month: Date) => history.monthWindows(month, epoch) },
    './wallet-history': history,
  };
  function run(file: string) {
    const exports: Record<string, unknown> = {};
    runInNewContext(compile(file), { exports, React, Date: Clock, URLSearchParams, AbortController, queueMicrotask,
      require(name: string) {
        if (name === '../activity-read-queue' && !(name in mocks)) mocks[name] = run('./activity-read-queue.ts');
        if (!Object.hasOwn(mocks, name)) throw new Error('Unexpected import ' + name);
        return mocks[name];
      } });
    return exports;
  }
  mocks['./WalletRead'] = run('./components/WalletRead.tsx');
  const Component = run('./components/WalletActivity.tsx').WalletActivity as React.ComponentType<Props>;
  let renderer!: ReturnType<typeof create>, disposed = false;
  const element = (a: Addresses) => React.createElement(Component, { ...a, hidden: false,
    activityConcurrency: limit, onClose: () => { closed++; renderer.update(React.createElement(React.Fragment)); } });
  await act(async () => { renderer = create(element(addresses)); });
  const texts = () => renderer.root.findAllByType('Text' as never).map(n => n.children.join(''));
  const text = () => texts().join('|');
  const rows = (id: string) => renderer.root.findAllByType('Pressable' as never)
    .filter(n => String(n.props.accessibilityLabel ?? '').startsWith(id + ' · '));
  const controls = (label: string) => renderer.root.findAllByType('Pressable' as never).filter(n => n.props.accessibilityLabel === label ||
    n.findAllByType('Text' as never).some(t => t.children.join('') === label));
  const press = async (label: string, twice = false) => {
    const buttons = controls(label); assert.equal(buttons.length, 1, 'one available control for ' + label);
    assert.ok(!buttons[0].props.disabled); const fn = buttons[0].props.onPress;
    await act(async () => { fn(); if (twice) fn(); });
  };
  const reply = async (c: Call, ids: string[] = [], patch: Record<string, unknown> = {}, fail = false) => {
    assert.ok(c && !c.done, 'a distinct outstanding transport is required');
    await act(async () => {
      c.done = true;
      c.answer({ ok: !fail, status: fail ? 503 : 200, json: async () => fail ? { code: 'OFFLINE' } : {
        source: c.source, from: c.from, to: c.to, coverage: 'complete', gaps: [], nextCursor: null,
        attribution: 'fixture', asOf: iso(epoch), events: ids.map(id => event(c, id)), ...patch } });
    });
  };
  const state = async (value: string) => { await act(async () => {
    AppState.currentState = value; for (const fn of listeners) fn(value);
  }); };
  const dispose = async () => {
    if (!disposed) { disposed = true; await act(async () => renderer.unmount()); }
    assert.equal(listeners.size, 0); assert.deepEqual(violations, []);
  };
  return { calls, pending, reply, text, texts, rows, controls, press, state, dispose, peak: () => peak, closed: () => closed,
    advance: (ms: number) => { assert.ok(ms >= elapsed); elapsed = ms; },
    update: async (a: Addresses) => { await act(async () => renderer.update(element(a))); },
    close: async () => { await act(async () => renderer.root.findByType('Modal' as never).props.onRequestClose()); } };
}
type Screen = Awaited<ReturnType<typeof mount>>;
async function drain(s: Screen) {
  while (s.pending().length) { assert.ok(s.calls.length <= 30, 'bounded page count'); await s.reply(s.pending()[0]); }
}
function checkOwner(c: Call, a: Addresses) {
  const chain = c.source === 'polymarket' ? 'evm' : 'solana';
  assert.equal(c.chain, chain); assert.ok(a[chain]); assert.equal(c.address, a[chain]);
}
function checkReplacement(calls: Call[], end: number) {
  for (const c of calls) {
    checkOwner(c, replacement); assert.ok([...solanaSources, 'polymarket'].includes(c.source));
    assert.equal(c.cursor, ''); assert.equal(c.from, iso(end - 30 * 86400000)); assert.equal(c.to, iso(end));
  }
}
async function benchmark(limit?: number) {
  const s = await mount(january, both, limit);
  let first = -1, complete = -1, count = 0;
  try {
    assert.match(s.text(), /History may be incomplete/);
    while (s.pending().length) {
      assert.ok(count < 10); const c = s.pending().sort((a, b) => a.due - b.due)[0];
      s.advance(c.due); const id = 'Observed' + (++count); await s.reply(c, [id]);
      assert.equal(s.rows(id).length, 1);
      if (first < 0) first = c.due;
      if (!s.text().includes('History may be incomplete')) { assert.equal(count, 10); complete = c.due; }
    }
    assert.equal(count, 10); assert.ok(complete >= first);
    const expected = new Set([...solanaSources, 'polymarket']);
    for (const end of [january, january - 30 * 86400000]) {
      const group = s.calls.filter(c => c.to === iso(end)); assert.equal(group.length, 5);
      assert.deepEqual(new Set(group.map(c => c.source)), expected);
      for (const c of group) { checkOwner(c, both); assert.equal(c.cursor, ''); }
    }
    return { peak: s.peak(), firstRowMs: first, completeMs: complete, keys: s.calls.map(c => c.key).sort() };
  } finally { await s.dispose(); }
}

test('local month reads prioritize recent sources and measure the cost of three slots', async t => {
  const eager = await benchmark(10);
  t.diagnostic('Verified eager provider eligibility ' + JSON.stringify([...solanaSources, 'polymarket']));
  const queued = await benchmark();
  const metrics = ({ peak, firstRowMs, completeMs }: typeof eager) => ({ peak, firstRowMs, completeMs });
  t.diagnostic(JSON.stringify({ eager: metrics(eager), queued: metrics(queued) }));
  assert.deepEqual(queued.keys, eager.keys);
  assert.deepEqual(metrics(eager), { peak: 10, firstRowMs: 700, completeMs: 1100 });
  assert.deepEqual(metrics(queued), { peak: 3, firstRowMs: 700, completeMs: 3600 });
  for (const epoch of [february, january]) for (const a of [both, { solana: 'sol-a' }, { evm: 'evm-a' }, {}] as Addresses[]) {
    const s = await mount(epoch, a);
    try {
      const expected = new Set([...(a.solana ? solanaSources : []), ...(a.evm ? ['polymarket'] : [])]);
      const n = expected.size, total = n * (epoch === january ? 2 : 1);
      assert.equal(s.pending().length, Math.min(3, total));
      if (!n) assert.match(s.text(), /Connect a wallet/);
      await drain(s); assert.equal(s.calls.length, total); assert.equal(s.peak(), Math.min(3, total));
      const sources = new Set(s.calls.slice(0, n).map(c => c.source));
      assert.equal(sources.size, n); assert.equal(sources.has('polymarket'), !!a.evm); assert.deepEqual(sources, expected);
      for (const name of solanaSources) assert.equal(sources.has(name), !!a.solana);
      const start = new Date(2026, new Date(epoch).getMonth(), 1).getTime(), split = Math.max(start, epoch - 30 * 86400000);
      for (const [i, c] of s.calls.entries()) {
        checkOwner(c, a); assert.equal(c.cursor, '');
        assert.equal(c.from, iso(i < n ? split : start)); assert.equal(c.to, iso(i < n ? epoch : split));
      }
      if (epoch === january) assert.deepEqual(new Set(s.calls.slice(n).map(c => c.source)), expected);
      if (n) { assert.match(s.text(), /No activity this month/); assert.doesNotMatch(s.text(), /History may be incomplete/); }
    } finally { await s.dispose(); }
  }
});

test('a verified row opens before sibling answers and unresolved coverage stays explicit', async () => {
  const s = await mount(january, both);
  try {
    assert.doesNotMatch(s.text(), /No activity this month/); assert.match(s.text(), /History may be incomplete/);
    await s.reply(s.pending()[0], ['Early']); assert.ok(s.pending().length > 0);
    assert.equal(s.rows('Early').length, 1); await act(async () => s.rows('Early')[0].props.onPress());
    assert.match(s.text(), /tx-Early/); await s.press('Done');
    await s.reply(s.pending()[0], [], {}, true); await drain(s);
    assert.equal(s.rows('Early').length, 1); assert.match(s.text(), /Unavailable/); assert.match(s.text(), /Retry/);
    assert.match(s.text(), /History may be incomplete/); assert.doesNotMatch(s.text(), /No activity this month/);
    assert.equal(s.calls.length, 10); assert.ok(s.peak() <= 3);
  } finally { await s.dispose(); }
  for (const outcome of ['failure', 'partial', 'unavailable', 'wrong source']) {
    const empty = await mount(february, { evm: 'evm-a' });
    try {
      await empty.reply(empty.pending()[0], [], outcome === 'wrong source' ? { source: 'spot' } : { coverage: outcome }, outcome === 'failure');
      assert.match(empty.text(), /No verified records loaded/); assert.match(empty.text(), /History may be incomplete/);
      assert.doesNotMatch(empty.text(), /No activity this month/); assert.match(empty.text(), /Retry/);
    } finally { await empty.dispose(); }
  }
});

test('replayed page actions share capacity and retain overlapping rows and fee evidence', async () => {
  const s = await mount(january, both);
  try {
    while (!s.pending().some(c => c.source === 'spot')) { assert.ok(s.calls.length <= 5); await s.reply(s.pending()[0]); }
    const spot = s.pending().find(c => c.source === 'spot')!;
    await s.reply(spot, ['Prefix', 'Shared'], { coverage: 'partial', gaps: [history.feeUnavailable], nextCursor: 'second' });
    assert.equal(s.pending().length, 3); const before = s.calls.length;
    await s.press('Load more', true); assert.equal(s.calls.length, before);
    while (!s.pending().some(c => c.cursor)) { assert.ok(s.calls.length <= 10); await s.reply(s.pending()[0]); }
    const page = s.pending().find(c => c.cursor)!;
    assert.deepEqual([page.address, page.source, page.from, page.to, page.cursor], [spot.address, 'spot', spot.from, spot.to, 'second']);
    await s.reply(page, [], {}, true); assert.equal(s.rows('Prefix').length, 1); assert.match(s.text(), /Retry/);
    const prior = s.calls.length; await s.press('Retry', true);
    assert.ok(s.calls.length <= prior + 1); assert.ok(s.pending().length <= 3);
    while (!s.pending().some(c => c.key === page.key)) { assert.ok(s.calls.length <= 11); await s.reply(s.pending()[0]); }
    await s.reply(s.pending().find(c => c.key === page.key)!, ['Shared', 'Tail']); await drain(s);
    assert.equal(s.calls.length, 12); assert.equal(s.calls.filter(c => c.key === page.key).length, 2);
    assert.equal(new Set(s.calls.filter(c => !c.cursor).map(c => c.key)).size, 10); assert.equal(s.peak(), 3);
    for (const id of ['Prefix', 'Shared', 'Tail']) assert.equal(s.rows(id).length, 1);
    assert.match(s.text(), /Network fee unavailable/); assert.match(s.text(), /History may be incomplete/);
    assert.match(s.text(), /Restart history/); await act(async () => s.rows('Prefix')[0].props.onPress());
    assert.ok(s.texts().includes(history.feeUnavailable));
  } finally { await s.dispose(); }
  const busy = await mount(february, { solana: 'sol-a' });
  try {
    for (let i = 0; i < 4; i++) {
      const c = busy.pending()[0]; assert.ok(c);
      await busy.reply(c, ['Kept' + i], { coverage: 'partial', nextCursor: 'next-' + c.source });
    }
    assert.equal(busy.pending().length, 0); const buttons = busy.controls('Load more'); assert.equal(buttons.length, 4);
    await act(async () => { for (const button of buttons) button.props.onPress(); });
    assert.equal(busy.pending().length, 3); assert.equal(busy.calls.length, 7);
    const failed = busy.pending()[0]; assert.equal(failed.cursor, 'next-' + failed.source);
    await busy.reply(failed, [], {}, true);
    const others = busy.pending(); assert.equal(others.length, 3); assert.equal(busy.calls.length, 8);
    assert.ok(others.every(c => c.key !== failed.key && c.cursor === 'next-' + c.source));
    await busy.press('Retry', true); assert.equal(busy.calls.length, 8); assert.deepEqual(busy.pending(), others);
    assert.ok(others.every(c => !c.signal.aborted)); assert.equal(busy.peak(), 3);
    await busy.reply(others[0]); assert.equal(busy.calls.length, 9); assert.equal(busy.pending().length, 3);
    const retry = busy.calls[8]; assert.equal(retry.key, failed.key); assert.equal(retry.chain, failed.chain);
    await busy.reply(retry, ['Recovered']); await drain(busy);
    assert.equal(busy.calls.length, 9); assert.equal(busy.calls.filter(c => c.key === failed.key).length, 2);
    assert.equal(busy.peak(), 3); assert.equal(busy.rows('Recovered').length, 1);
    for (let i = 0; i < 4; i++) assert.equal(busy.rows('Kept' + i).length, 1);
  } finally { await busy.dispose(); }
});

test('unsettled cancellations retain slots across selection changes and disposal', async () => {
  const s = await mount(january, both);
  const absent = (...ids: string[]) => { for (const id of ids) { assert.equal(s.rows(id).length, 0); assert.ok(!s.text().includes(id)); } };
  try {
    await s.reply(s.pending()[0], ['OldOwner']); assert.equal(s.rows('OldOwner').length, 1);
    const old = s.pending(), mark = s.calls.length;
    await s.update(replacement); absent('OldOwner'); assert.ok(old.every(c => c.signal.aborted));
    assert.equal(s.calls.length, mark, 'aborting is not transport settlement');
    await s.reply(old[0], ['LateOwner']); absent('OldOwner', 'LateOwner'); assert.equal(s.calls.length, mark + 1);
    checkReplacement(s.calls.slice(mark), january); const current = s.calls[mark];
    await s.reply(current, ['Current']); assert.equal(s.rows('Current').length, 1); absent('OldOwner', 'LateOwner');
    checkReplacement(s.calls.slice(mark), january);
    await s.reply(old[1], ['LateOwner']); absent('OldOwner', 'LateOwner'); assert.equal(s.rows('Current').length, 1);
    checkReplacement(s.calls.slice(mark), january);
    const stale = s.pending(), switched = s.calls.length; await s.press('Previous month');
    absent('Current', 'OldOwner', 'LateOwner'); assert.ok(stale.every(c => c.signal.aborted)); assert.equal(s.calls.length, switched);
    const januaryB = s.pending().find(c => c.to === iso(january) && [replacement.solana, replacement.evm].includes(c.address));
    const januaryA = s.pending().find(c => old.includes(c));
    assert.ok(januaryB && januaryA && januaryB !== januaryA); checkReplacement([januaryB], january); checkOwner(januaryA, both);
    await s.reply(januaryB, ['LateMonth']); absent('LateMonth', 'Current', 'OldOwner', 'LateOwner');
    assert.equal(s.calls.length, switched + 1); checkReplacement(s.calls.slice(switched), decemberEnd);
    const december = s.calls[switched]; assert.equal(december.to, iso(decemberEnd));
    await s.reply(januaryA, ['LateOwner']); absent('LateMonth', 'Current', 'OldOwner', 'LateOwner');
    assert.equal(s.calls.length, switched + 2); checkReplacement(s.calls.slice(switched), decemberEnd);
    await s.state('background'); assert.ok(december.signal.aborted); const paused = s.calls.length;
    assert.equal(paused, switched + 2); assert.ok(s.pending().every(c => c.signal.aborted));
    for (const c of s.pending()) {
      await s.reply(c, ['Background']); absent('LateOwner', 'LateMonth', 'Background', 'OldOwner', 'Current');
      assert.equal(s.calls.length, paused);
    }
    assert.doesNotMatch(s.text(), /LateOwner|LateMonth|Background|OldOwner|Current/);
    await s.state('active'); assert.equal(s.pending().length, 3); checkReplacement(s.calls.slice(paused), decemberEnd);
    await s.reply(s.pending()[0], ['Resumed']); assert.equal(s.rows('Resumed').length, 1);
    checkReplacement(s.calls.slice(paused), decemberEnd); absent('LateOwner', 'LateMonth', 'Background', 'OldOwner', 'Current');
    const closing = s.pending(), last = s.calls.length; await s.close(); assert.equal(s.closed(), 1);
    assert.ok(closing.every(c => c.signal.aborted));
    for (const c of closing) { await s.reply(c, ['AfterClose']); assert.equal(s.calls.length, last); }
    await s.state('active'); assert.equal(s.calls.length, last); assert.equal(s.peak(), 3);
  } finally { await s.dispose(); }
});