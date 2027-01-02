import { URL } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';
import React, { createElement, act } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import * as navigation from './navigationSession';
import { useNavigationSession, resetNavigationSession } from './navigationSession';
import { getPolymarketInspectionHref, type PolymarketInspectionTarget as Target } from './polymarket.navigation';
import { loadAlerts } from './watchAlerts';

const moduleUrl = new URL('./updatesDigest.ts', import.meta.url);
const A = '0x' + 'a'.repeat(40), B = '0x' + 'b'.repeat(40);
const now = 1800000000000, day = 86400000;
const pick: Target = { rootEventId: '10', eventId: '11', marketId: '12', conditionId: '0x' + 'c'.repeat(64), assetId: '101', side: 'no', version: 'v2' };
const opposite: Target = { ...pick, assetId: '102', side: 'yes' };
const other: Target = { ...pick, rootEventId: '20', eventId: '21', marketId: '22', conditionId: '0x' + 'd'.repeat(64), assetId: '201' };
const fast: Target = { rootEventId: '301', eventId: '301', marketId: '302', conditionId: '0x' + 'e'.repeat(64), assetId: '303', side: 'yes', version: 'v2', roundSlug: 'btc-updown-5m-1799999700' };
const next: Target = { ...fast, rootEventId: '311', eventId: '311', roundSlug: 'btc-updown-5m-1800000000', marketId: '312', assetId: '313', conditionId: '0x' + 'f'.repeat(64) };
type Kind = 'fill' | 'settlement' | 'claim' | 'move' | 'result' | 'closing' | 'alert';
type Fact = { id: string; kind: Kind; at: number; title: string; target: Target; verified: boolean;
  orderId?: string; receiptId?: string; settlementId?: string; claimId?: string; pnl?: string; size?: string;
  savedTarget?: Target; savedAt?: number; savePrice?: number; price?: number };
type Source = 'activity' | 'watching' | 'alerts';
type Filter = 'All' | 'Activity' | 'Watching';
type Prefs = { results: boolean; closing: boolean; moves: boolean; threshold: 3 | 5 | 10 | 20 };
type Row = { key: string; kind: Kind; at: number; title: string; target: Target; unread: boolean;
  orderId?: string; receiptIds: string[]; fillIds: string[]; claimId?: string; pnl?: string;
  savePrice?: number; baseline?: number; price?: number; earlier: boolean };
type Link = { href: ReturnType<typeof getPolymarketInspectionHref>; orderId?: string; receiptId?: string; claimId?: string };
type Model = { phase: 'signedOut' | 'loading' | 'empty' | 'ready' | 'failed' | 'stale'; rows: Row[];
  unread: number; sinceVisit: number; filter: Filter; prefs: Prefs; failedSources: Source[];
  select(f: Filter): void; markRead(): void; visit(): void; configure(p: Partial<Prefs>): void;
  open(key: string, receiptId?: string): void; retry(): void; back(): boolean; manageAlerts(): void;
  missing: { key: string; title: string; target: Target; receiptId?: string } | null };
type Ports = { now(): number; store: ReturnType<typeof memory>; read(owner: string, source: Source, signal: AbortSignal): Promise<Fact[]>;
  listen(owner: string, notify: (event: unknown) => void): () => void;
  resolve(target: Target, signal: AbortSignal): Promise<Target | null>; navigate(link: Link): void;
  focus(key: string): void; manageAlerts(): void };
type Hook = (owner: string | null, active: boolean, ports: Ports) => Model;
function fact(kind: Kind, id: string, patch: Partial<Fact> = {}): Fact {
  return { kind, id, at: now - 1000, title: 'Same question', target: pick, verified: true, ...patch };
}
const fill = (id: string, orderId: string, size: string, patch: Partial<Fact> = {}) =>
  fact('fill', id, { orderId, size, receiptId: 'receipt-' + id, ...patch });
const move = (id: string, price: number, patch: Partial<Fact> = {}) =>
  fact('move', id, { savedTarget: pick, savedAt: now - day, savePrice: .40, price, ...patch });
const settled = fact('settlement', 's1', { settlementId: 'award-1', receiptId: 'settled-1', pnl: '2.75', at: now - 30 * day });
const claimed = fact('claim', 'c1', { settlementId: 'award-1', claimId: 'claim-1', receiptId: 'paid-1', pnl: '2.75', at: now - 29 * day });
function memory(data = new Map<string, string>()) {
  return { getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => { data.set(key, value); } };
}
function deferred<T>() {
  let yes!: (v: T) => void, no!: (e: Error) => void, done = false;
  const promise = new Promise<T>((resolve, reject) => { yes = resolve; no = reject; });
  return { promise, get done() { return done; }, resolve(v: T) { assert.equal(done, false); done = true; yes(v); },
    reject(e: Error) { assert.equal(done, false); done = true; no(e); } };
}
const step = async (fn: () => void) => { await act(async () => { fn(); }); };
function browseShell() {
  const url = new URL('./PolymarketBrowseShell.tsx', import.meta.url);
  const js = ts.transpileModule(readFileSync(url, 'utf8'), { fileName: 'PolymarketBrowseShell.tsx', compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const focus: number[] = [], exits: string[] = [];
  let hardware: (() => boolean) | undefined, focused = true;
  const router = { canGoBack: () => true, back: () => exits.push('back'), replace: (s: string) => exits.push(s) };
  const native = { StyleSheet: { create: Object }, View: 'View', Text: 'Text', ScrollView: 'ScrollView', Pressable: 'Pressable', RefreshControl: 'RefreshControl',
    findNodeHandle: (node: { tag: number } | null) => node?.tag, useWindowDimensions: () => ({ width: 320, fontScale: 1.4 }),
    AccessibilityInfo: { setAccessibilityFocus: (tag: number) => focus.push(tag) },
    BackHandler: { addEventListener(_name: string, cb: () => boolean) { hardware = cb; return { remove() { if (hardware === cb) hardware = undefined; } }; } } };
  const modules: Record<string, unknown> = { react: React, 'react-native': native, './navigationSession': navigation,
    'expo-router': { useRouter: () => router, useFocusEffect: (cb: React.EffectCallback) => React.useEffect(() => focused ? cb() : undefined, [cb, focused]) },
    '@expo/vector-icons/MaterialIcons': 'Icon', '@/components/AppProfileButton': { AppProfileButton: 'Profile' }, '@/components/AppTopBar': { AppTopBarLogo: 'Logo' },
    '@/theme': { semantic: { text: {}, background: {} }, tokens: { colors: {} } } };
  return import('react/jsx-runtime').then(runtime => {
    modules['react/jsx-runtime'] = runtime;
    const out: Record<string, unknown> = {};
    runInThisContext('(function(exports,require,requestAnimationFrame){' + js + '\n})')(out, (id: string) => {
      assert.ok(Object.hasOwn(modules, id), 'Unexpected browse dependency ' + id); return modules[id];
    }, (cb: () => void) => cb());
    return { useBack: out.useBrowseBack as (enabled: boolean, session: ReturnType<typeof useNavigationSession>, dismiss: () => boolean, updates?: Pick<Model, 'back'>) =>
      { remember(ref: React.RefObject<{ tag: number } | null>): void; onBack(): boolean }, focus, exits,
      setFocus(value: boolean) { focused = value; }, press() { assert.ok(hardware); return hardware(); } };
  });
}
async function mount(useUpdatesDigest: Hook, owner: string | null = A, data = new Map<string, string>(), shell?: Awaited<ReturnType<typeof browseShell>>) {
  const calls: { owner: string; source: Source; signal: AbortSignal; answer: ReturnType<typeof deferred<Fact[]>> }[] = [];
  const targets: { target: Target; signal: AbortSignal; answer: ReturnType<typeof deferred<Target | null>> }[] = [];
  const listeners = new Map<(event: unknown) => void, string>();
  const links: Link[] = [], focus: string[] = [], renders: { owner: string | null; unread: number; keys: string[] }[] = [];
  let clock = now, active = true, managed = 0, root!: ReactTestRenderer, model!: Model, stopped = false;
  let nav!: ReturnType<typeof useNavigationSession>, back!: ReturnType<Awaited<ReturnType<typeof browseShell>>['useBack']>;
  const ports: Ports = { now: () => clock, store: memory(data),
    read(wallet, source, signal) { const answer = deferred<Fact[]>(); calls.push({ owner: wallet, source, signal, answer }); return answer.promise; },
    listen(wallet, cb) { listeners.set(cb, wallet); return () => { listeners.delete(cb); }; },
    resolve(target, signal) { const answer = deferred<Target | null>(); targets.push({ target, signal, answer }); return answer.promise; },
    navigate(link) { links.push(link); }, focus(key) { focus.push(key); }, manageAlerts() { managed++; } };
  function Probe({ wallet, foreground }: { wallet: string | null; foreground: boolean }) {
    nav = useNavigationSession(wallet); model = useUpdatesDigest(wallet, foreground, ports);
    renders.push({ owner: wallet, unread: model.unread, keys: model.rows.map(r => r.key) });
    return shell ? createElement(BackProbe) : null;
  }
  function BackProbe() { back = shell!.useBack(true, nav, () => false, model); return null; }
  const element = () => createElement(Probe, { wallet: owner, foreground: active });
  await step(() => { root = create(element()); });
  function pending(source: Source) {
    const request = calls.filter(c => c.owner === owner && c.source === source && !c.signal.aborted && !c.answer.done).at(-1);
    assert.ok(request, 'expected an unresolved current ' + source + ' read'); return request;
  }
  return { get m() { return model; }, get nav() { return nav; }, get back() { return back; }, get managed() { return managed; },
    calls, targets, listeners, links, focus, renders, ports, pending, data,
    advance(ms: number) { clock += ms; },
    async update(wallet: string | null, foreground = true) { owner = wallet; active = foreground; await step(() => root.update(element())); },
    async answer(activity: Fact[] = [], watching: Fact[] = [], alerts: Fact[] = []) {
      await step(() => { pending('activity').answer.resolve(activity); pending('watching').answer.resolve(watching); pending('alerts').answer.resolve(alerts); });
    },
    async resume() { await this.update(owner, false); const start = calls.length; await this.update(owner, true);
      for (const s of ['activity', 'watching', 'alerts'] as const) assert.ok(calls.slice(start).includes(pending(s))); },
    async stop() { if (!stopped) { stopped = true; await step(() => root.unmount()); } } };
}
function row(m: Model, kind: Kind, orderId?: string) {
  const found = m.rows.find(r => r.kind === kind && (orderId === undefined || r.orderId === orderId));
  assert.ok(found, 'missing ' + kind + ' ' + (orderId ?? '')); return found;
}
const kinds = (m: Model) => m.rows.map(r => r.kind).sort();
const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const prior = environment.IS_REACT_ACT_ENVIRONMENT;
test.before(() => { environment.IS_REACT_ACT_ENVIRONMENT = true; });
test.after(() => { environment.IS_REACT_ACT_ENVIRONMENT = prior; });
test.afterEach(() => resetNavigationSession());

test('Separate orders retain partial receipts and a later collection enriches one dated award', async () => {
  assert.ok(existsSync(moduleUrl), 'production updates digest is required');
  const { useUpdatesDigest } = await import(moduleUrl.href) as { useUpdatesDigest: Hook };
  const h = await mount(useUpdatesDigest);
  try {
    const one = fill('f1', 'o1', '3', { at: now - 32 * day });
    const two = fill('f2', 'o1', '4', { at: now - 31 * day, title: 'Corrected question' });
    const three = fill('f3', 'o2', '2', { at: now - 31 * day + 500 });
    await h.answer([one, three, settled, two, one]);
    assert.deepEqual(kinds(h.m), ['fill', 'fill', 'settlement']);
    const first = row(h.m, 'fill', 'o1'), award = row(h.m, 'settlement');
    assert.deepEqual([...first.fillIds].sort(), ['f1', 'f2']);
    assert.deepEqual([...first.receiptIds].sort(), ['receipt-f1', 'receipt-f2']);
    assert.deepEqual(row(h.m, 'fill', 'o2').receiptIds, ['receipt-f3']);
    assert.equal(first.earlier, true); assert.equal(award.earlier, true);
    const originalKey = award.key;
    await h.resume(); await h.answer([claimed, three, two, settled, one, claimed]);
    assert.equal(h.m.rows.length, 3);
    const paid = row(h.m, 'settlement');
    assert.deepEqual([paid.key, paid.at, paid.pnl, paid.claimId], [originalKey, settled.at, '2.75', 'claim-1']);
    assert.deepEqual([...paid.receiptIds].sort(), ['paid-1', 'settled-1']);
    assert.equal(h.m.rows.filter(r => r.pnl != null).length, 1);
    for (const [key, receipt, identity] of [[first.key, 'receipt-f1', { orderId: 'o1' }], [first.key, 'receipt-f2', { orderId: 'o1' }],
      [row(h.m, 'fill', 'o2').key, 'receipt-f3', { orderId: 'o2' }], [paid.key, 'settled-1', {}], [paid.key, 'paid-1', { claimId: 'claim-1' }]] as const) {
      const n = h.links.length; await step(() => h.m.open(key, receipt));
      const request = h.targets.at(-1); assert.ok(request); assert.deepEqual(request.target, pick); await step(() => request.answer.resolve(pick));
      assert.equal(h.links.length, n + 1); const link = h.links.at(-1); assert.ok(link); assert.equal(link.receiptId, receipt);
      assert.deepEqual(link.href, getPolymarketInspectionHref(pick));
      assert.deepEqual(link, { href: getPolymarketInspectionHref(pick), receiptId: receipt, ...identity });
    }
  } finally { await h.stop(); }
});

test('Reading a filtered list advances only its comparisons and survives a fresh mount', async () => {
  assert.ok(existsSync(moduleUrl), 'production updates digest is required');
  const { useUpdatesDigest } = await import(moduleUrl.href) as { useUpdatesDigest: Hook };
  const disk = new Map<string, string>(); let h = await mount(useUpdatesDigest, A, disk);
  const order = fill('f4', 'o4', '2'), quotes = [move('q1', .46, { at: now - 3000 }), move('q2', .53)];
  try {
    await step(() => h.m.configure({ moves: true })); await h.answer([order], quotes);
    assert.equal(h.m.unread, 2); assert.equal(h.m.rows.length, 2);
    assert.equal(h.m.rows[0].kind, 'fill');
    await step(() => h.m.select('Watching')); assert.deepEqual(kinds(h.m), ['move']);
    const quote = row(h.m, 'move'); assert.deepEqual([quote.baseline, quote.price, quote.savePrice], [.40, .53, .40]);
    await step(() => h.m.markRead()); assert.equal(h.m.unread, 1);
    assert.equal(row(h.m, 'move').unread, false);
    await step(() => h.m.select('Activity')); assert.deepEqual(kinds(h.m), ['fill']); assert.equal(h.m.rows[0].unread, true);
    await h.stop(); h = await mount(useUpdatesDigest, A, new Map(disk));
    await h.answer([order], [...quotes, move('q3', .57, { at: now - 500 })]);
    assert.equal(h.m.unread, 1); assert.equal(row(h.m, 'fill').unread, true);
    assert.deepEqual([row(h.m, 'move').baseline, row(h.m, 'move').savePrice], [.53, .40]);
    await h.resume(); await h.answer([order], [move('q4', .48, { at: now })]);
    assert.equal(h.m.unread, 2); assert.equal(row(h.m, 'move').price, .48);
    await step(() => h.m.select('Activity')); await step(() => h.m.markRead());
    await step(() => h.m.select('All')); assert.equal(h.m.unread, 1);
    assert.equal(row(h.m, 'move').unread, true); assert.equal(row(h.m, 'move').baseline, .53);
    await step(() => h.m.open(row(h.m, 'move').key)); assert.equal(h.m.unread, 0);
    assert.deepEqual([row(h.m, 'move').baseline, row(h.m, 'move').savePrice], [.48, .40]);
  } finally { await h.stop(); }
});

test('Independent watch settings reject wrong sides and fast noise while preserving trades payouts and alerts', async () => {
  assert.ok(existsSync(moduleUrl), 'production updates digest is required');
  const { useUpdatesDigest } = await import(moduleUrl.href) as { useUpdatesDigest: Hook };
  const cases: [boolean, boolean, boolean, Prefs['threshold'], Kind[]][] = [
    [false, false, false, 5, []], [true, false, false, 3, ['result']], [false, true, false, 10, ['closing']],
    [false, false, true, 20, ['move']], [true, true, true, 5, ['closing', 'move', 'result']],
    [false, false, true, 3, ['move']], [false, false, true, 10, ['move']]];
  for (const [results, closing, moves, threshold, extra] of cases) {
    const h = await mount(useUpdatesDigest);
    try {
      assert.equal(h.m.prefs.threshold, 5);
      await step(() => h.m.configure({ results, closing, moves, threshold }));
      assert.equal((await loadAlerts(h.ports.store, A)).closing, closing);
      const watch = (kind: 'result' | 'closing', id: string, target: Target) => fact(kind, id, { target, savedTarget: target, at: kind === 'closing' ? now - 60000 : now });
      const money = [fill('fast-fill', 'fast-order', '5', { target: fast, at: now - 120000 }),
        { ...settled, id: 'fast-paid', settlementId: 'fast-award', receiptId: 'fast-receipt', target: fast, at: now }];
      const alerts = [fact('alert', 'explicit', { target: fast, at: now - 90000 }), watch('closing', 'close', other), watch('closing', 'fast-close', fast)];
      await h.answer(money, [move('small', (40 + threshold - 1) / 100), move('wrong', .91, { target: opposite }),
        move('unconfirmed', .95, { verified: false }), move('fast', .90, { target: fast, savedTarget: fast, savedAt: now - 240000, at: now - 10000 }),
        watch('result', 'fast-result', fast), watch('result', 'result', other)], alerts);
      assert.deepEqual(kinds(h.m), ['alert', 'fill', 'settlement', ...extra.filter(k => k !== 'move')].sort());
      for (const kind of extra.filter(k => k !== 'move')) assert.deepEqual(row(h.m, kind).target, other);
      await h.resume(); await h.answer(money, [move('edge', (40 + threshold) / 100, { at: now }), watch('result', 'result', other)], alerts);
      assert.deepEqual(kinds(h.m), ['alert', 'fill', 'settlement', ...extra].sort());
      assert.deepEqual(row(h.m, 'alert').target, fast);
      for (const kind of extra) assert.deepEqual(row(h.m, kind).target, kind === 'move' ? pick : other);
      assert.deepEqual(row(h.m, 'fill', 'fast-order').target, fast); assert.deepEqual(row(h.m, 'settlement').target, fast);
      if (moves) assert.equal(row(h.m, 'move').price, (40 + threshold) / 100);
      await step(() => h.m.manageAlerts()); assert.equal(h.managed, 1);
    } finally { await h.stop(); }
  }
});

test('Replay and late account reads cannot change private badges or redirect an earlier round', async () => {
  assert.ok(existsSync(moduleUrl), 'production updates digest is required');
  const { useUpdatesDigest } = await import(moduleUrl.href) as { useUpdatesDigest: Hook };
  const h = await mount(useUpdatesDigest, null);
  try {
    assert.equal(h.m.phase, 'signedOut'); assert.equal(h.calls.length, 0); assert.equal(h.listeners.size, 0);
    await h.update(A); await h.answer(); assert.equal(h.listeners.size, 1); assert.deepEqual([...h.listeners.values()], [A]);
    const notify = [...h.listeners.keys()][0]; const raw = { topic: 'user', type: 'trade', payload: { id: 't7', takerOrderId: 'o7', size: '2', status: 'TRADE_STATUS_CONFIRMED' } };
    const count = h.calls.length; await step(() => { notify(raw); notify(raw); });
    assert.equal(h.m.unread, 0); assert.ok(h.calls.slice(count).some(c => c.source === 'activity'));
    const trade = fill('t7', 'o7', '2', { target: fast }), newer = fill('t8', 'o8', '1', { target: next, at: now + 500 });
    await step(() => h.pending('activity').answer.resolve([trade, trade]));
    assert.equal(h.m.unread, 1); assert.deepEqual(row(h.m, 'fill').fillIds, ['t7']);
    await step(() => h.m.visit()); await h.update(A, false); assert.equal(h.listeners.size, 0);
    h.advance(day); await h.update(A); await h.answer([trade, trade, newer]);
    assert.equal(h.m.unread, 2); assert.equal(h.m.sinceVisit, 1);
    const old = row(h.m, 'fill', 'o7'); await step(() => h.m.open(old.key, 'receipt-t7'));
    assert.equal(h.m.unread, 1); const target = h.targets.at(-1); assert.ok(target); assert.deepEqual(target.target, fast);
    await step(() => target.answer.resolve(fast)); assert.deepEqual(h.links[0], { href: getPolymarketInspectionHref(fast), orderId: 'o7', receiptId: 'receipt-t7' });
    await h.resume(); await h.answer([trade, newer, settled, claimed]); const award = row(h.m, 'settlement');
    assert.equal(award.unread, true); assert.equal(award.earlier, true); assert.equal(h.m.unread, 2);
    await step(() => h.m.open(award.key, 'paid-1')); await step(() => h.targets.at(-1)!.answer.resolve(pick));
    assert.deepEqual(h.links.pop(), { href: getPolymarketInspectionHref(pick), receiptId: 'paid-1', claimId: 'claim-1' });
    assert.equal(h.m.unread, 1); assert.equal(row(h.m, 'fill', 'o8').unread, true);
    await h.resume(); const late = h.pending('activity'), retiredNotify = [...h.listeners.keys()][0]; const before = h.renders.length;
    await h.update(B); assert.equal(late.signal.aborted, true); assert.deepEqual([...h.listeners.values()], [B]);
    assert.ok(h.renders.slice(before).every(r => r.owner === B && !r.keys.length && !r.unread));
    await h.answer([trade]); assert.equal(h.m.unread, 1); assert.equal(row(h.m, 'fill').unread, true);
    const reads = h.calls.length; await step(() => { late.answer.resolve([settled, claimed]); notify(raw); retiredNotify(raw); });
    assert.equal(h.calls.length, reads); assert.deepEqual(kinds(h.m), ['fill']); assert.equal(h.m.unread, 1);
    await h.resume(); await h.answer([trade, settled, claimed]); assert.equal(row(h.m, 'settlement').unread, true); assert.equal(h.m.unread, 2);
    await step(() => h.m.open(row(h.m, 'fill').key)); const retired = h.targets.at(-1); assert.ok(retired);
    await h.update(null); await step(() => retired.answer.resolve(fast));
    assert.equal(h.links.length, 1); assert.equal(h.m.unread, 0); assert.deepEqual(h.m.rows, []); assert.equal(h.listeners.size, 0);
    await h.update(A); assert.deepEqual([...h.listeners.values()], [A]); await h.answer([trade, newer, claimed, settled, claimed]);
    assert.equal(h.m.unread, 1); assert.equal(row(h.m, 'fill', 'o7').unread, false);
    assert.deepEqual(row(h.m, 'fill', 'o7').receiptIds, ['receipt-t7']); assert.equal(row(h.m, 'fill', 'o8').unread, true);
    const restored = row(h.m, 'settlement'); assert.deepEqual(kinds(h.m), ['fill', 'fill', 'settlement']);
    assert.deepEqual([restored.key, restored.at, restored.claimId, restored.pnl, restored.earlier, restored.unread], [award.key, settled.at, 'claim-1', '2.75', true, false]);
    assert.deepEqual([...restored.receiptIds].sort(), ['paid-1', 'settled-1']);
  } finally { await h.stop(); }
  assert.equal(h.listeners.size, 0);
});

test('Read recovery keeps earlier context and Back restores the invoking item after a missing destination', async () => {
  assert.ok(existsSync(moduleUrl), 'production updates digest is required');
  const { useUpdatesDigest } = await import(moduleUrl.href) as { useUpdatesDigest: Hook };
  const shell = await browseShell(), h = await mount(useUpdatesDigest, A, new Map(), shell);
  try {
    assert.equal(h.m.phase, 'loading');
    await step(() => { for (const c of h.calls) c.answer.reject(Error('offline')); });
    assert.equal(h.m.phase, 'failed'); assert.deepEqual([...h.m.failedSources].sort(), ['activity', 'alerts', 'watching']);
    await step(() => h.m.retry()); await h.answer(); assert.equal(h.m.phase, 'empty');
    await h.resume(); await h.answer([settled, claimed]); assert.equal(h.m.phase, 'ready');
    const origin = { anchorId: 'featured', anchorIndex: 1, anchorOffset: 7, scrollY: 94 };
    await step(() => { h.nav.update({ personal: { origin }, anchorId: 'activity', anchorIndex: 2, anchorOffset: 13, scrollY: 215 }); h.m.select('Activity'); });
    const key = row(h.m, 'settlement').key;
    await h.resume(); await step(() => { h.pending('activity').answer.reject(Error('offline'));
      h.pending('watching').answer.resolve([]); h.pending('alerts').answer.resolve([fact('alert', 'a2', { target: other })]); });
    assert.equal(h.m.phase, 'stale'); assert.deepEqual(h.m.failedSources, ['activity']);
    assert.equal(row(h.m, 'settlement').key, key); assert.equal(h.m.unread, 2);
    const start = h.calls.length; await step(() => h.m.retry());
    assert.deepEqual(h.calls.slice(start).map(c => c.source), ['activity']); assert.equal(row(h.m, 'settlement').key, key);
    await step(() => h.pending('activity').answer.resolve([settled, claimed]));
    assert.equal(h.m.phase, 'ready'); assert.equal(h.m.filter, 'Activity');
    await step(() => h.m.open(key, 'paid-1')); const gone = h.targets.at(-1); assert.ok(gone);
    await step(() => gone.answer.resolve(null)); assert.deepEqual(h.links, []);
    assert.deepEqual(h.m.missing, { key, title: settled.title, target: pick, receiptId: 'paid-1' });
    await step(() => h.m.retry()); const retry = h.targets.at(-1); assert.ok(retry); assert.notEqual(retry, gone);
    assert.deepEqual(retry.target, pick); await step(() => retry.answer.resolve(opposite));
    assert.deepEqual(h.links, []); assert.ok(h.m.missing);
    await step(() => { assert.equal(shell.press(), true); }); assert.equal(h.m.missing, null);
    assert.deepEqual(h.focus, [key]); assert.equal(h.m.filter, 'Activity'); assert.equal(h.nav.state.anchorOffset, 13);
    assert.equal(h.nav.state.anchorId, 'activity'); assert.equal(h.nav.state.scrollY, 215); assert.ok(h.nav.state.personal);
    const ref = { current: { tag: 41 } }; h.back.remember(ref); shell.setFocus(false); await h.update(A);
    ref.current = { tag: 72 }; shell.setFocus(true); await h.update(A); await h.update(A);
    assert.deepEqual(shell.focus, [72]); assert.deepEqual(shell.exits, []);
    await step(() => { assert.equal(shell.press(), true); }); assert.equal(h.nav.state.personal, undefined);
    assert.deepEqual([h.nav.state.anchorId, h.nav.state.anchorOffset, h.nav.state.scrollY], ['featured', 7, 94]);
    await step(() => h.m.open(key, 'paid-1')); const final = h.targets.at(-1); assert.ok(final);
    await h.stop(); assert.equal(final.signal.aborted, true); await step(() => final.answer.resolve(pick));
    assert.deepEqual(h.links, []); assert.deepEqual(h.focus, [key]);
  } finally { await h.stop(); }
});