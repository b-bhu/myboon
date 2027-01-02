import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { URL } from 'node:url';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const A = 'A'.repeat(32), B = 'B'.repeat(32), C = 'C'.repeat(32), D = 'D'.repeat(32);
const E = 'E'.repeat(32), F = 'F'.repeat(32), G = 'G'.repeat(32);
const alice = 'H'.repeat(32), bob = 'J'.repeat(32);
const early = '2026-12-14T01:00:00Z', middle = '2026-12-14T02:00:00Z', late = '2026-12-14T03:00:00Z';
function token(mint: string, price: number | null, updatedAt = early) {
  return { identity: { mint, key: mint, symbol: 'TWIN', name: `Token ${mint[0]}` }, usdPrice: price, updatedAt,
    momentumPct: { m5: null, h1: null, h6: null, h24: 4 },
    market: { liquidityUsd: 1200, marketCapUsd: 4100, volume24hUsd: 300 },
    warnings: { verification: 'verified', organicActivity: 'high', suspicious: null } };
}
function list(items: ReturnType<typeof token>[], partial = false, query = '') {
  return { items, partial, query, ranking: 'toptrending_1h', asOf: early };
}
function quote(assetKey: string, priceUsd: number | null, asOf = middle, stale = false) {
  return { assetKey, priceUsd, asOf, stale };
}
function holdings(owner: string, amount: number) {
  return { data: { wallet: owner, tokens: [{ mint: A, amount: String(amount), decimals: 0, uiAmount: amount, symbol: 'TWIN' }] }, freshness: { state: 'fresh' } };
}
function deferred() {
  let resolve!: (value: any) => void, reject!: (reason: Error) => void;
  const promise = new Promise<any>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
type Read = ReturnType<typeof deferred> & { kind: string; key: string; signal?: AbortSignal };
async function mount(owner: string | null = null, linked?: string) {
  let address = owner, focused = true, params: { token?: string } = { token: linked };
  const calls: Read[] = [], routes: any[] = [], scrolls: any[] = [], commits: string[] = [];
  let now = 0, serial = 0, tree!: ReactTestRenderer, disposed = false;
  const timers = new Map<number, { due: number; fn: () => void }>();
  function schedule(fn: () => void, delay = 0) { const id = ++serial; timers.set(id, { due: now + delay, fn }); return id; }
  function cancel(id: number) { timers.delete(id); }
  async function step(fn: () => void = () => {}) { await act(async () => { fn(); }); }
  async function flush() {
    let remaining = 100;
    while (timers.size) {
      assert.ok(remaining-- > 0, 'Scheduled work must settle');
      const [id, timer] = [...timers].sort((a, b) => a[1].due - b[1].due)[0]!;
      timers.delete(id); now = timer.due; await step(timer.fn);
    }
  }
  function read(kind: string, key: string, signal?: AbortSignal) {
    const call = { ...deferred(), kind, key, signal }; calls.push(call); return call.promise;
  }
  async function fetchWithTimeout(path: string, init?: RequestInit) {
    const url = new URL(path, 'https://fixture.invalid');
    const signal = init?.signal ?? undefined;
    let payload: any;
    if (url.pathname === '/swap/tokens') payload = await read('list', '', signal);
    else if (url.pathname === '/swap/tokens/search') payload = await read('search', url.searchParams.get('query')!, signal);
    else if (url.pathname === '/market/snapshots') payload = await read('quote', url.searchParams.get('assets')!, signal);
    else throw Error(`Unexpected request ${path}`);
    return { ok: true, status: 200, json: async () => payload };
  }
  const router = { setParams: (value: any) => { params = { ...params, ...value }; },
    push: (value: any) => routes.push(value), navigate: (value: any) => routes.push(value), back: () => routes.push('back') };
  const theme: any = new Proxy({}, { get: () => theme });
  function FlatList(props: any) {
    const { ref, data, renderItem, keyExtractor, ListEmptyComponent, refreshControl } = props;
    React.useImperativeHandle(ref, () => ({ scrollToIndex: (arg: any) => scrolls.push(arg), scrollToOffset: (arg: any) => scrolls.push(arg) }), []);
    return React.createElement('List', { data, keys: data.map(keyExtractor) }, refreshControl,
      data.length ? data.map((item: any, index: number) => React.createElement(React.Fragment, { key: keyExtractor(item, index) }, renderItem({ item, index }))) : ListEmptyComponent);
  }
  const native = { FlatList, StyleSheet: { create: (styles: any) => styles, hairlineWidth: 1 },
    Text: 'Text', View: 'View', Pressable: 'Pressable', TextInput: 'TextInput', RefreshControl: 'RefreshControl', ScrollView: 'ScrollView', ActivityIndicator: 'ActivityIndicator' };
  const modules: Record<string, any> = {
    react: React, 'react/jsx-runtime': jsx, 'react-native': native,
    '@/lib/api': { fetchWithTimeout, resolveApiBaseUrl: () => '' }, '@/lib/api-client-session': { apiClientSessionHeaders: () => ({}) },
    'expo-router': { useRouter: () => router, useLocalSearchParams: () => params,
      useFocusEffect: (callback: () => any) => React.useEffect(() => focused ? callback() : undefined, [callback, focused]) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' }, '@/theme': { semantic: theme, tokens: theme },
    '@/components/MarketCredit': { MarketCredit: 'Credit' }, '@/components/TokenIcon': { TokenIcon: 'TokenIcon' },
    '@/components/AppTopBar': { AppTopBar: 'Bar', AppTopBarIconButton: 'BarButton', AppTopBarTitle: 'BarTitle' },
    '@/features/discovery/DiscoveryStateCard': { DiscoveryStateCard: 'Card' },
    '@/features/wallet/WalletSheetProvider': { useWalletSheet: () => ({ open: () => routes.push('wallet') }) },
    '@/features/wallet/wallet.refresh': { subscribeWalletDataChanged: () => () => {} },
    '@/hooks/useWallet': { useWallet: () => ({ address, shortAddress: address?.slice(0, 5) }) },
    '@/features/wallet/wallet.balance-client': { walletBalanceClient: { clearCache() {}, getWalletBalances: (key: string) => read('balance', key) } },
    '@/features/token-detail/state': { tokenRoute: (mint: string) => ({ pathname: '/token', params: { mint } }) },
    './spot-status': { spotStatus: () => ({ verification: 'Verified', risk: null }) },
    './spot-swap-params': { spotSwapRoute: (mint: string) => ({ pathname: '/swap', params: { mint } }) },
  };
  function load(file: string) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, { fileName: file, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: false,
    } });
    const exports: any = {};
    runInNewContext(outputText, { exports, Error, AbortController, AbortSignal, console,
      setTimeout: schedule, clearTimeout: cancel, requestAnimationFrame: (fn: () => void) => schedule(fn, 16), cancelAnimationFrame: cancel,
      require: (name: string) => { assert.ok(Object.hasOwn(modules, name), `Unexpected import ${name}`); return modules[name]; } }, { filename: file });
    return exports;
  }
  modules['./spot.api'] = load('./spot.api.ts');
  const { SpotScreen } = load('./SpotScreen.tsx');
  const all = (type: string) => tree.root.findAllByType(type as any);
  const one = (type: string) => { const nodes = all(type); assert.equal(nodes.length, 1, type); return nodes[0]!; };
  const text = () => all('Text').map(n => n.children.filter(c => typeof c === 'string').join('')).join('|');
  const rows = () => Array.from(one('List').props.data as any[], r => [r.identity.mint, r.usdPrice, r.priceSource, r.priceAsOf, r.updatedAt]);
  const buttons = () => all('Pressable').filter(n => n.props.accessibilityLabel?.startsWith('Open '));
  const reads = (kind: string) => calls.filter(c => c.kind === kind);
  function get(kind: string, index = 0) { const entry = reads(kind)[index]; assert.ok(entry, `Expected ${kind} request ${index + 1}`); return entry; }
  const element = () => React.createElement(React.Profiler, { id: 'spot', onRender: () => { if (tree && !disposed) commits.push(text()); } }, React.createElement(SpotScreen));
  await step(() => { tree = create(element()); }); await flush();
  return { calls, routes, scrolls, commits, rows, buttons, all, one, text, reads, get, flush, step,
    target: () => params.token, answer: (call: Read, value: any) => step(() => call.resolve(value)),
    fail: (call: Read) => step(() => call.reject(Error('Read unavailable'))),
    change: (value: string) => step(() => one('TextInput').props.onChangeText(value)),
    refresh: () => step(() => one('RefreshControl').props.onRefresh()),
    session: async (next: string | null, active = true) => { await step(() => { address = next; focused = active; tree.update(element()); }); await flush(); },
    close: async () => { if (!disposed) { disposed = true; await step(() => tree.unmount()); } } };
}

test('Jupiter rows are interactive before optional prices settle on browse and search', async t => {
  const h = await mount(); t.after(h.close);
  assert.deepEqual(h.calls.map(c => c.kind), ['list']); assert.equal(h.all('Card').length, 0);
  await h.answer(h.get('list'), list([token(B, null), token(A, 7)], true));
  assert.deepEqual(h.calls.map(c => c.kind), ['list', 'quote']);
  assert.equal(h.get('quote').key, `${B},${A}`);
  const base = [[B, null, null, null, early], [A, 7, 'jupiter', early, early]];
  assert.deepEqual(h.rows(), base); assert.match(h.text(), /Some token data is unavailable/); assert.match(h.text(), /—/);
  assert.equal(h.one('Credit').props.detail, 'Prices by Jupiter');
  assert.match(h.buttons()[1]!.props.accessibilityLabel, /\$7 via jupiter/);
  await h.step(() => h.buttons()[1]!.props.onPress());
  assert.match(h.text(), /\$4,100/); assert.match(h.text(), /\+4\.0%/);
  await h.fail(h.get('quote'));
  assert.deepEqual(h.rows(), base); assert.equal(h.buttons()[1]!.props.accessibilityState.expanded, true);
  assert.equal(h.all('Card').length, 0); assert.doesNotMatch(h.text(), /Showing stale|Read unavailable/);
  await h.change(' twin '); await h.flush(); assert.equal(h.get('search').key, 'twin');
  await h.answer(h.get('search'), list([token(C, 5)], false, 'twin'));
  assert.equal(h.get('quote', 1).key, C); assert.deepEqual(h.rows(), [[C, 5, 'jupiter', early, early]]);
  await h.fail(h.get('quote', 1)); assert.equal(h.buttons().length, 1); assert.deepEqual(h.routes, []);
});

test('Mint specific prices preserve the expanded row and a pending linked lookup', async t => {
  const h = await mount(); t.after(h.close);
  const order = [B, A, C, D, E, F, G];
  await h.answer(h.get('list'), list([token(B, 12, late), token(A, 3), token(C, 8), token(D, 6), token(E, 4), token(F, 9), token(G, 11)]));
  assert.equal(h.buttons().length, 7);
  await h.step(() => h.buttons()[1]!.props.onPress()); await h.flush();
  assert.equal(h.target(), A); assert.equal(h.scrolls.at(-1)?.index, 1);
  const before = h.scrolls.length, row = h.buttons()[1], listNode = h.one('List');
  assert.deepEqual(Array.from(listNode.props.keys), order);
  await h.answer(h.get('quote'), { items: [quote(C, 99, middle, true), quote(A, 17), quote(B, 91),
    quote(D, -2), quote(E, 55, 'invalid'), quote(F, null), quote('Z'.repeat(32), 70)] });
  await h.flush();
  assert.deepEqual(h.rows(), [[B, 12, 'jupiter', late, late], [A, 17, 'coingecko', middle, early],
    [C, 8, 'jupiter', early, early], [D, 6, 'jupiter', early, early], [E, 4, 'jupiter', early, early],
    [F, 9, 'jupiter', early, early], [G, 11, 'jupiter', early, early]]);
  assert.equal(h.one('List'), listNode); assert.equal(h.buttons()[1], row);
  assert.deepEqual(Array.from(h.one('List').props.keys), order);
  assert.equal(h.buttons()[1]!.props.accessibilityState.expanded, true); assert.equal(h.target(), A);
  assert.equal(h.scrolls.length, before); assert.equal(h.one('Credit').props.sources, 'coingecko');
  assert.match(h.one('Credit').props.detail, /Jupiter/);
  assert.equal(h.all('Pressable').find(n => n.props.accessibilityLabel === 'Sell TWIN')?.props.disabled, true);
  assert.deepEqual(h.routes, []); await h.close();
  const link = await mount(null, C); t.after(link.close);
  await link.answer(link.get('list'), list([token(A, 1)]));
  assert.equal(link.get('search').key, C);
  await link.answer(link.get('quote'), { items: [quote(A, 9)] }); await link.flush();
  assert.equal(link.reads('search').length, 1); assert.equal(link.target(), C);
  await link.answer(link.get('search'), list([token(B, 4), token(C, 2)], false, C)); await link.flush();
  assert.deepEqual(link.rows().map(r => r[0]), [C, A]); assert.equal(link.rows()[1]![1], 9);
  assert.equal(link.buttons()[0]!.props.accessibilityState.expanded, true); assert.equal(link.scrolls.at(-1)?.index, 0);
  const count = link.scrolls.length;
  await link.answer(link.get('quote', 1), { items: [quote(C, 14)] }); await link.flush();
  assert.equal(link.rows()[0]![1], 14); assert.equal(link.target(), C); assert.equal(link.scrolls.length, count);
  assert.deepEqual(link.routes, []);
});

test('Spot ignores holdings returned for a different wallet on the current request', async t => {
  const h = await mount(alice); t.after(h.close);
  await h.answer(h.get('list'), list([token(A, 7)]));
  await h.answer(h.get('quote'), { items: [quote(A, 13)] });
  await h.answer(h.get('balance'), holdings(bob, 77));
  assert.equal(h.rows().length, 1);
  assert.doesNotMatch(h.text(), /77 held/);
});

test('Spot Profile rejects holdings belonging to another wallet', async t => {
  const h = await mount(alice); t.after(h.close);
  const profile = h.all('Pressable').find(n => n.props.accessibilityRole === 'tab' && n.findAllByType('Text' as any).some(v => v.children.includes('profile')));
  assert.ok(profile);
  await h.step(() => profile.props.onPress());
  await h.answer(h.get('balance', 1), holdings(bob, 77));
  assert.equal(h.one('Card').props.title, 'Spot profile unavailable');
  assert.doesNotMatch(h.text(), /TWIN/);
});

test('Query replacement owner changes and focus loss retire outstanding market and wallet reads', async t => {
  const h = await mount(); t.after(h.close);
  const initial = h.get('list'); assert.equal(h.reads('balance').length, 0);
  await h.change('a'); await h.flush(); const old = h.get('search');
  await h.change('ab'); await h.change('abc'); await h.flush();
  const current = h.reads('search').at(-1)!; assert.equal(current.key, 'abc');
  await h.answer(current, list([token(A, 2)], false, 'abc')); const obsoleteQuote = h.get('quote');
  await h.change('abcd'); await h.flush(); const latest = h.reads('search').at(-1)!;
  assert.equal(latest.key, 'abcd'); await h.answer(latest, list([token(A, 6)], false, 'abcd'));
  await h.answer(h.get('quote', 1), { items: [quote(A, 10)] });
  await h.answer(initial, list([token(D, 1)])); await h.answer(old, list([token(B, 2)], false, 'a'));
  await h.answer(obsoleteQuote, { items: [quote(A, 88, late)] }); await h.flush();
  assert.deepEqual(h.rows(), [[A, 10, 'coingecko', middle, early]]); assert.equal(h.reads('balance').length, 0);
  assert.equal(h.reads('quote').length, 2);
  for (const request of [initial, old, obsoleteQuote]) assert.equal(request.signal?.aborted, true);
  await h.close();
  const w = await mount(alice); t.after(w.close);
  await w.answer(w.get('list'), list([token(A, 7)])); await w.answer(w.get('quote'), { items: [quote(A, 13)] });
  await w.answer(w.get('balance'), holdings(alice, 17)); assert.match(w.text(), /17 held/);
  await w.refresh(); const retiredBase = w.get('list', 1); const mark = w.commits.length;
  await w.session(bob); assert.equal(w.get('balance', 1).key, bob); assert.doesNotMatch(w.text(), /17 held/);
  assert.ok(w.commits.slice(mark).every(value => !value.includes('17 held')));
  await w.answer(w.get('balance', 1), holdings(bob, 3));
  for (const read of w.reads('list').slice(2)) await w.answer(read, list([token(A, 13, middle)]));
  for (const read of w.reads('quote').slice(1)) await w.answer(read, { items: [quote(A, 14, late)] });
  await w.flush(); assert.match(w.text(), /3 held/); assert.deepEqual(w.rows().map(r => r[0]), [A]);
  const active = w.rows(), quoteCount = w.reads('quote').length;
  await w.answer(retiredBase, list([token(D, 99)], true)); await w.flush();
  assert.deepEqual(w.rows(), active); assert.equal(w.reads('quote').length, quoteCount);
  assert.equal(retiredBase.signal?.aborted, true); assert.match(w.text(), /3 held/);
  assert.doesNotMatch(w.text(), /Some token data is unavailable|Showing stale/);
  await w.session(alice); const pastWallet = w.reads('balance').at(-1)!;
  await w.session(bob); const newWallet = w.reads('balance').at(-1)!;
  await w.answer(newWallet, holdings(bob, 5)); await w.answer(pastWallet, holdings(alice, 88));
  await w.change('next'); await w.flush(); const pending = w.reads('search').at(-1)!;
  await w.answer(pending, list([token(A, 5)], false, 'next')); const delayed = w.reads('quote').at(-1)!;
  assert.match(w.text(), /5 held/); assert.doesNotMatch(w.text(), /88 held/);
  await w.session(bob, false); const frozen = w.rows();
  await w.answer(delayed, { items: [quote(A, 77, late)] }); assert.deepEqual(w.rows(), frozen); assert.equal(delayed.signal?.aborted, true);
  await w.session(bob); const wallet = w.reads('balance').at(-1)!;
  await w.change('dispose'); await w.flush(); const last = w.reads('search').at(-1)!;
  await w.close(); const count = w.calls.length;
  await w.answer(last, list([token(D, 4)], false, 'dispose')); await w.answer(wallet, holdings(bob, 99)); await w.flush();
  assert.equal(last.signal?.aborted, true); assert.equal(w.calls.length, count); assert.deepEqual(w.routes, []);
});

test('Empty success and cold recovery stay distinct from a failed pull with wallet pending', async t => {
  const h = await mount(alice); t.after(h.close);
  assert.equal(h.get('balance').key, alice); assert.equal(h.reads('list').length, 1);
  assert.equal(h.all('Card').length, 0); await h.fail(h.get('list')); const card = h.one('Card').props;
  assert.equal(card.title, 'Spot terminal unavailable'); assert.equal(h.reads('quote').length, 0);
  const retry = card.onRetry ?? card.onPress ?? card.onAction ?? card.retry?.onPress ?? card.action?.onPress;
  assert.equal(typeof retry, 'function', 'The unavailable card must expose its recovery action');
  await h.step(() => { void retry(); }); await h.flush();
  assert.equal(h.all('Card').length, 0); assert.equal(h.reads('list').length, 2);
  await h.answer(h.get('list', 1), list([token(A, 11)], true));
  assert.deepEqual(h.rows(), [[A, 11, 'jupiter', early, early]]); assert.equal(h.one('RefreshControl').props.refreshing, false);
  await h.answer(h.get('quote'), { items: [] }); assert.equal(h.rows()[0]![1], 11);
  await h.refresh(); assert.equal(h.one('RefreshControl').props.refreshing, true); assert.equal(h.buttons().length, 1);
  await h.fail(h.get('list', 2)); assert.equal(h.one('RefreshControl').props.refreshing, false);
  assert.match(h.text(), /Showing stale data/); assert.match(h.text(), /Some token data is unavailable/);
  assert.equal(h.all('Card').length, 0); assert.deepEqual(h.rows(), [[A, 11, 'jupiter', early, early]]);
  await h.answer(h.get('balance'), holdings(alice, 4)); assert.match(h.text(), /4 held/);
  assert.equal(h.reads('quote').length, 1); assert.deepEqual(h.routes, []); await h.close();
  const empty = await mount(); t.after(empty.close);
  assert.equal(empty.all('Card').length, 0); await empty.answer(empty.get('list'), list([]));
  assert.equal(empty.one('Card').props.title, 'No Spot tokens'); assert.equal(empty.reads('quote').length, 0);
  await empty.change('none'); await empty.flush(); await empty.answer(empty.get('search'), list([], false, 'none'));
  assert.equal(empty.one('Card').props.title, 'No matching tokens'); assert.equal(empty.reads('quote').length, 0);
});
