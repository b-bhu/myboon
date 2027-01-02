import assert from 'node:assert/strict';
import { URL } from 'node:url';
import * as comparison from '../shortcuts/pool-comparison';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as catalog from '../apps-catalog';
import * as preferences from '../shortcuts/preferences';
import * as reference from '../shortcuts/reference';
import * as pools from '../shortcuts/meteora-pools';
import * as chart from '@/features/perps/phoenix.chart-adapter';
import { availability } from '@/lib/app-availability';
import * as format from '@/lib/format';
import { tokens } from '@/theme/tokens';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const source = new Map<string, string>();
function compile(file: string) {
  if (!source.has(file)) source.set(file, ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText);
  return source.get(file)!;
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function clock() {
  let now = 1800000000000, serial = 0;
  const jobs = new Map<number, { at: number; repeat: number; fn: () => void }>();
  function schedule(fn: () => void, delay: number, repeat = 0) {
    jobs.set(++serial, { at: now + delay, repeat, fn }); return serial;
  }
  const clear = (id: number) => { jobs.delete(id); };
  return {
    globals: { Date: class extends Date { static now() { return now; } },
      setTimeout: schedule, clearTimeout: clear, clearInterval: clear,
      setInterval: (fn: () => void, ms: number) => schedule(fn, ms, ms) },
    now: () => now, size: () => jobs.size,
    async tick(ms: number) {
      const end = now + ms;
      for (let i = 0; ; i++) {
        assert.ok(i < 100, 'timer loop');
        const next = [...jobs].sort((a,b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) break;
        const [id, job] = next; now = job.at;
        if (job.repeat) job.at += job.repeat; else jobs.delete(id);
        await act(async () => { job.fn(); });
      }
      now = end;
    },
  };
}
const pin = (label: string) => ({ id: 'phoenix:' + label, label });
const sol = { symbol: 'SOL-PERP', markPrice: 83.84, change24h: -1.46 };
const btc = { symbol: 'BTC-PERP', markPrice: 81000, change24h: 2.1 };
const prediction = { id: 'polymarket:rain', slug: 'rain', label: 'Rain tomorrow?', end: 1800086400000, yes: 0.6, no: 0.4, volume24h: 12000 };
const poolAddress = '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6';
const pool = { id: 'meteora:' + poolAddress, label: 'SOL / USDC', pool: { address: poolAddress },
  x: { symbol: 'SOL', address: 'sol' }, y: { symbol: 'USDC', address: 'usdc' }, liquidity: '$25', volume: '$12', fee: '0.04%' };
const poolPin = { id: pool.id, label: pool.label };
const empty = { phoenix: [], meteora: [], polymarket: [], swap: [] };

async function mount(fontScale = 1, release = false) {
  const time = clock(), storage = deferred<string | null>();
  const reads: string[] = [], writes: string[] = [], routes: string[] = [];
  const listeners = new Set<(state: string) => void>();
  const calls: { kind: string; args: any[]; answer: ReturnType<typeof deferred<any>> }[] = [];
  function request(kind: string, ...args: any[]) {
    const answer = deferred<any>(); calls.push({ kind, args, answer }); return answer.promise;
  }
  const state = { currentState: 'active', addEventListener: (_: string, fn: (s: string) => void) => {
    listeners.add(fn); return { remove: () => listeners.delete(fn) };
  } };
  const mocks: Record<string, unknown> = {
    '../components/LauncherMark': { LauncherMark: 'Mark' }, './pool-comparison': comparison,
    './preferences': preferences,
    react: React, '../apps-catalog': catalog, '../shortcuts/preferences': preferences, './reference': reference,
    '@expo/vector-icons/MaterialIcons': 'Icon', './LauncherMark': { LauncherMark: 'Mark' },
    '@react-native-async-storage/async-storage': {
      getItem: (key: string) => { reads.push(key); return storage.promise; },
      setItem: async (key: string, value: string) => { writes.push(value); assert.equal(key, 'apps.shortcuts.v1'); },
    },
    'react-native': { AppState: state, Platform: { OS: 'ios' }, Pressable: 'Button', ScrollView: 'Scroll',
      Text: 'Text', View: 'View', TextInput: 'Input', StyleSheet: { create: (v: unknown) => v, hairlineWidth: 1 },
      useWindowDimensions: () => ({ width: 390, height: 844, fontScale, scale: 2 }) },
    'react-native-svg': { __esModule: true, default: 'Svg', Rect: 'Rect', Path: 'Path', Defs: 'Defs',
      LinearGradient: 'Gradient', Stop: 'Stop', Polygon: 'Polygon', Polyline: 'Line' },
    'expo-router': { useRouter: () => ({ push: (r: any) => routes.push(r.pathname) }) },
    '@/features/wallet/WalletSecondarySheet': {
      WalletSecondarySheet: ({ visible, headingAside, children, footer }: {
        visible: boolean; headingAside?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode;
      }) => React.createElement('Sheet', { visible }, visible && headingAside, visible && children, visible && footer),
    },
    '@/theme': { tokens }, '@/lib/format': format, '@/components/TokenIcon': { TokenIcon: 'Token' },
    '@/components/MarketCredit': { MarketCredit: 'Credit' }, '@/features/perps/phoenix.chart-adapter': chart,
    '@/features/perps/phoenix.api': { fetchPhoenixMarkets: (...a: any[]) => request('markets', ...a),
      fetchPhoenixCandles: (...a: any[]) => request('candles', ...a) },
    './polymarket-markets': { loadPredictions: (...a: any[]) => request('predictions', ...a) },
    './meteora-pools': { ...pools, loadPools: (...a: any[]) => request('pools', ...a) },
    '@/features/meteora/meteora.client': { meteoraClient: {} },
    '@/features/meteora/meteora.config': { METEORA_RPC_URL: '', METEORA_RPC_WS_URL: '' },
    '@/lib/token-identity': { mintRef: (s: string) => s, useTokenIdentities: () => new Map() },
    '@myboon/shared/meteora': { MeteoraSdkClient: class { getBinsAroundActiveBin(...a: any[]) { return request('depth', ...a); } } },
    '@/features/swap/swap.api': { createSwapOrder: (...a: any[]) => request('quote', ...a) },
    '@/features/feed/stories.api': { fetchStoryQuotes: (...a: any[]) => request('spot', ...a) },
    '@/lib/api': { resolveApiBaseUrl: () => '', fetchWithTimeout: (...a: any[]) => request('earn', ...a) },
  };
  function load(file: string) {
    const exports: Record<string, any> = {};
    runInNewContext(compile(file), { exports, React, AbortController, ...time.globals,
      require: (id: string) => { assert.ok(Object.hasOwn(mocks, id), 'Unexpected import ' + id); return mocks[id]; } });
    return exports;
  }
  if (release) {
    mocks['@/lib/app-availability'] = { visibleApp: (id: string) => availability(id, true) !== 'hidden' };
    mocks['./preferences'] = mocks['../shortcuts/preferences'] = load('../shortcuts/preferences.ts');
  }
  mocks['../shortcuts/PoolComparison'] = load('../shortcuts/PoolComparison.tsx');
  for (const name of ['phoenix','meteora','polymarket','reference-cards']) {
    mocks['../shortcuts/' + name] = load('../shortcuts/' + name + '.tsx');
  }
  const { AppsLanding } = load('./AppsLanding.tsx');
  let active = true, search = false, tree!: ReactTestRenderer;
  const element = () => React.createElement(AppsLanding, { active, search, closeSearch: () => { search = false; },
    navigate: (r: string) => routes.push(r) });
  await act(async () => { tree = create(element()); });
  const nodes = (type: string) => tree.root.findAllByType(type as never);
  const text = (node: ReactTestInstance) => node.findAllByType('Text' as never).map(n => n.props.children).flat().join(' ');
  function one(list: ReactTestInstance[], hint: string) { assert.equal(list.length, 1, hint); return list[0]; }
  const label = (name: string) => one(nodes('Button').filter(n => n.props.accessibilityLabel === name), name);
  const button = (name: string, scope = tree.root) => one(scope.findAllByType('Button' as never).filter(n => text(n).includes(name)), name);
  const press = async (node: ReactTestInstance) => { await act(async () => { if (!node.props.disabled) node.props.onPress(); }); };
  const scroll = () => one(nodes('Scroll'), 'launcher scroll view');
  const card = (action: string) => {
    if (action === 'Open swap') return scroll().findByProps({ testID: 'shortcut-swap' });
    return button(action === 'Perps' ? '24h change' : action, scroll()).parent!;
  };
  async function event(node: ReactTestInstance, key: string, nativeEvent: object) {
    assert.equal(typeof node.props[key], 'function', key + ' handler');
    await act(async () => { node.props[key]({ nativeEvent }); });
  }
  const layout = (node: ReactTestInstance, y: number, height: number) => event(node, 'onLayout', { layout: { x: 0, y, width: 390, height } });
  const go = (y: number) => event(scroll(), 'onScroll', { contentOffset: { x: 0, y }, layoutMeasurement: { width: 390, height: 400 }, contentSize: { width: 390, height: 1800 } });
  const update = async (focus: boolean, searching = false) => { active = focus; search = searching; await act(async () => tree.update(element())); };
  const app = async (s: string) => { await act(async () => { state.currentState = s; listeners.forEach(fn => fn(s)); }); };
  const restore = async (value: unknown) => { await act(async () => storage.resolve(JSON.stringify(value))); };
  const kinds = () => calls.map(c => c.kind);
  const of = (kind: string) => calls.filter(c => c.kind === kind);
  const reply = async (kind: string, value: unknown, index = 0) => {
    const call = of(kind)[index]; assert.ok(call, kind + ' request ' + index);
    await act(async () => call.answer.resolve(value));
  };
  const close = async () => { await act(async () => tree.unmount()); assert.equal(listeners.size, 0); assert.equal(time.size(), 0); };
  return { time, storage, reads, writes, routes, nodes, text, label, button, press, scroll, card, layout, go, update, app,
    restore, kinds, of, reply, close, viewport: () => layout(scroll(), 0, 400), body: () => text(scroll()) };
}

test('a visible comparison shares reads with pinned venues and never triggers hidden depth', async () => {
  const ui = await mount();
  try {
    await ui.restore({ comparePools: true, pins: { ...empty, meteora: [poolPin],
      orca: [{ id: 'orca:sol-usdc', label: 'SOL / USDC' }] } });
    await ui.viewport();
    const compare = () => ui.scroll().findByProps({ testID: 'shortcut-comparison' });
    await ui.layout(compare(), 400, 260);
    await ui.layout(ui.card('All pools'), 680, 140);
    await ui.layout(ui.scroll().findByProps({ testID: 'shortcut-orca' }), 840, 80);
    assert.deepEqual(ui.kinds(), []);
    await ui.go(50);
    assert.deepEqual(ui.kinds(), ['pools', 'earn', 'earn']);
    assert.deepEqual(ui.of('earn').map(call => call.args[0]), ['/orca/pools', '/raydium/pools']);
    let lookups = 0;
    await ui.reply('pools', { rows: [], defaults: [], completeSaved: async () => {
      lookups++;
      return { rows: [pool], defaults: [pool.id] };
    },
      comparison: { venue: 'meteora', liquidity: 25, volume: 12, address: poolAddress, asOf: ui.time.now() } });
    assert.match(ui.text(compare()), /\$25/);
    await ui.press(ui.button('Volume / $1', compare()));
    assert.match(ui.text(compare()), /\$0\.48/);
    assert.deepEqual(ui.kinds(), ['pools', 'earn', 'earn']);
    assert.equal(lookups, 0);
    await ui.go(500);
    assert.equal(lookups, 1);
    assert.equal(ui.of('pools').length, 1);
    assert.equal(ui.of('depth').length, 1);
    assert.equal(ui.of('earn').length, 2);
    await ui.go(0);
    for (const call of ui.of('earn')) assert.ok(call.args[1].signal.aborted);
    const before = ui.kinds();
    await ui.time.tick(180000);
    assert.deepEqual(ui.kinds(), before);
  } finally { await ui.close(); }
});

test('Pending storage permits public navigation and search while restored choices defeat an early toggle', async () => {
  const ui = await mount();
  try {
    assert.deepEqual(ui.reads, ['apps.shortcuts.v1']);
    assert.equal(ui.label('Edit shortcuts').props.disabled, true);
    assert.equal(ui.label('Grid view').props.accessibilityState.selected, true);
    await ui.press(ui.label('Orca')); await ui.update(true, true);
    const input = ui.nodes('Input'); assert.equal(input.length, 1);
    await act(async () => input[0].props.onChangeText('  PERPETUAL  '));
    const sheet = ui.nodes('Sheet')[0]; assert.ok(sheet.props.visible);
    assert.equal(sheet.findAllByType('Button' as never).length, 1);
    await ui.press(ui.button('Phoenix', sheet)); await ui.update(true);
    assert.deepEqual(ui.routes, ['/markets/orca', '/markets/phoenix']);
    await ui.viewport(); await ui.press(ui.label('List view'));
    assert.deepEqual(ui.writes, []); assert.deepEqual(ui.kinds(), []);
    const pins = { ...empty, phoenix: [pin('BTC-PERP')] };
    await ui.restore({ list: false, pins });
    assert.equal(ui.label('Grid view').props.accessibilityState.selected, true);
    assert.doesNotMatch(ui.body(), /All pools|All markets|Open swap/);
    await ui.layout(ui.card('Perps'), 450, 150); await ui.go(350); await ui.reply('markets', [sol, btc]);
    assert.match(ui.body(), /BTC-PERP/); assert.doesNotMatch(ui.body(), /SOL-PERP/);
    assert.deepEqual(ui.writes, []);
    await ui.press(ui.label('List view')); await ui.update(false); await ui.update(true);
    assert.equal(ui.label('List view').props.accessibilityState.selected, true);
    assert.equal(ui.reads.length, 1); assert.equal(ui.writes.length, 1);
    assert.deepEqual(JSON.parse(ui.writes[0]), { list: true, pins });
  } finally { await ui.close(); }
  for (const mode of ['list', 'reject', 'malformed']) {
    const fallback = await mount();
    try {
      await act(async () => {
        if (mode === 'reject') fallback.storage.reject(Error('offline'));
        else fallback.storage.resolve(mode === 'list' ? JSON.stringify({ list: true, pins: {} }) : 'not json');
      });
      assert.equal(fallback.label(mode === 'list' ? 'List view' : 'Grid view').props.accessibilityState.selected, true);
      for (const action of ['Perps','All markets','Open swap']) assert.ok(fallback.card(action));
      assert.ok(fallback.scroll().findByProps({ testID: 'shortcut-comparison' }));
      await fallback.press(fallback.button('Spot', fallback.scroll())); assert.deepEqual(fallback.routes, ['/spot']);
      assert.deepEqual(fallback.writes, []); assert.deepEqual(fallback.kinds(), []);
    } finally { await fallback.close(); }
  }
});

test('the release picker shows market values, saves only pins and restores defaults without touching hidden venues', async () => {
  const ui = await mount(1, true);
  const sheet = () => ui.nodes('Sheet')[0];
  const hidden = { orca: [{ id: 'orca:sol-usdc', label: 'SOL / USDC' }] };
  try {
    await ui.restore({ pins: { ...empty, ...hidden }, comparePools: true });
    assert.doesNotMatch(ui.body(), /Market shortcuts|Orca|Raydium|Kamino/);
    assert.match(ui.body(), /Choose your first market/);
    assert.deepEqual(ui.scroll().findAllByType('Button' as never).slice(0, 8).map(n => n.props.accessibilityLabel),
      ['Grid view', 'List view', 'Edit shortcuts', 'Spot', 'Wallet Swap', 'Phoenix', 'Meteora', 'Polymarket']);
    await ui.press(ui.label('Edit shortcuts'));
    await ui.reply('pools', { rows: [pool], defaults: [pool.id] });
    await ui.reply('predictions', { markets: [prediction] });
    assert.doesNotMatch(ui.text(sheet()), /Orca|Raydium|Kamino|Compare pools/);
    assert.match(ui.text(sheet()), /0 pinned/);
    assert.match(ui.text(sheet()), /24h volume/);
    assert.match(ui.text(sheet()), /Yes price/);
    const choices = ['Phoenix SOL-PERP', 'Meteora SOL / USDC, $12 24h volume', 'Polymarket Rain tomorrow?, Yes 60¢'];
    assert.match(ui.text(ui.label(choices[1])), /\$12/);
    assert.match(ui.text(ui.label(choices[2])), /60¢/);
    for (const label of choices) {
      assert.equal(ui.label(label).props.accessibilityRole, 'checkbox');
      assert.equal(ui.label(label).props.accessibilityState.checked, false);
      await ui.press(ui.label(label));
      assert.equal(ui.label(label).props.accessibilityState.checked, true);
    }
    assert.match(ui.text(sheet()), /3 pinned/);
    await ui.press(ui.button('Done', sheet()));
    assert.equal(sheet().props.visible, false);
    assert.deepEqual(JSON.parse(ui.writes.at(-1)!), { list: false, comparePools: true, pins: {
      ...empty, ...hidden, phoenix: [pin('SOL-PERP')], meteora: [poolPin], polymarket: [{ id: prediction.id, label: prediction.label }],
    } });
    assert.doesNotMatch(ui.body(), /Choose your first market/);
    await ui.press(ui.label('Edit shortcuts'));
    await ui.press(ui.button('Restore defaults', sheet()));
    assert.deepEqual(JSON.parse(ui.writes.at(-1)!), { list: false, comparePools: true, pins: hidden });
    assert.match(ui.text(sheet()), /6 pinned/);
    assert.equal(ui.button('Restore defaults', sheet()).props.disabled, true);
    await ui.press(ui.button('Done', sheet()));
    assert.ok(ui.card('All pools'));
    assert.ok(ui.card('Open swap'));
    assert.deepEqual([...new Set(ui.kinds())].sort(), ['pools', 'predictions']);
  } finally { await ui.close(); }
});

test('Large text intersections share primary reads and editor options never activate hidden pool depth', async () => {
  const ui = await mount(1.5);
  try {
    await ui.restore({ pins: { ...empty, phoenix: [pin('SOL-PERP')], meteora: [poolPin] } });
    assert.deepEqual(ui.kinds(), []);
    await ui.layout(ui.card('Perps'), 600, 180); await ui.layout(ui.card('All pools'), 1000, 220);
    assert.deepEqual(ui.kinds(), []); await ui.viewport(); await ui.go(200);
    assert.deepEqual(ui.kinds(), []); await ui.go(210);
    assert.deepEqual(ui.kinds(), ['markets']);
    assert.ok(ui.nodes('View').some(n => n.props.accessibilityLabel === 'Loading Phoenix' && n.props.accessibilityState.busy));
    await ui.go(210); await ui.layout(ui.card('Perps'), 600, 180); await ui.viewport();
    assert.deepEqual(ui.kinds(), ['markets']); await ui.go(500);
    assert.deepEqual(ui.kinds(), ['markets']); await ui.reply('markets', [btc, sol]);
    assert.deepEqual(ui.kinds(), ['markets','candles']); assert.equal(ui.of('candles')[0].args[0], 'SOL-PERP');
    await ui.go(500); await ui.layout(ui.card('Perps'), 600, 180);
    assert.deepEqual(ui.kinds(), ['markets','candles']);
    await ui.go(900); assert.ok(ui.of('candles')[0].args[3].signal.aborted);
    assert.deepEqual(ui.kinds(), ['markets','candles','pools']);
    assert.deepEqual([...ui.of('pools')[0].args[1]], [pool.id]);
    await ui.go(900); await ui.layout(ui.card('All pools'), 1000, 220);
    await ui.reply('pools', { rows: [pool], defaults: [pool.id] });
    assert.deepEqual(ui.kinds(), ['markets','candles','pools','depth']);
    assert.equal(ui.of('depth')[0].args[0], poolAddress);
    await ui.go(1300); await ui.time.tick(180000);
    assert.deepEqual(ui.kinds(), ['markets','candles','pools','depth']);
    assert.doesNotMatch(ui.body(), /Open swap|All markets/);
  } finally { await ui.close(); }
  const editor = await mount(1.5);
  try {
    await editor.restore({ pins: { ...empty, meteora: [poolPin] } });
    await editor.viewport(); await editor.layout(editor.card('All pools'), 600, 220);
    assert.deepEqual(editor.kinds(), []); await editor.press(editor.label('Edit shortcuts'));
    assert.equal(editor.of('pools').length, 1);
    await editor.reply('pools', { rows: [pool], defaults: [pool.id] });
    const choices = editor.nodes('Sheet')[0].findAllByType('Button' as never).filter(n =>
      n.props.accessibilityRole === 'checkbox' && n.props.accessibilityLabel?.includes('Meteora') && editor.text(n).includes(pool.label));
    assert.equal(choices.length, 1); assert.equal(choices[0].props.accessibilityState.checked, true);
    assert.equal(editor.of('depth').length, 0); assert.equal(editor.of('candles').length, 0);
    await editor.press(editor.button('Done', editor.nodes('Sheet')[0])); await editor.time.tick(180000);
    assert.equal(editor.of('depth').length, 0); assert.equal(editor.of('pools').length, 1);
  } finally { await editor.close(); }
});

test('Immediate return and editor changes isolate late answers and retire disabled refresh work', async () => {
  const ui = await mount();
  const measure = async () => {
    await ui.viewport(); await ui.layout(ui.card('Perps'), 500, 130); await ui.go(480);
  };
  try {
    await ui.restore({ pins: { ...empty, phoenix: [pin('SOL-PERP')], polymarket: [{ id: prediction.id, label: prediction.label }] } });
    assert.deepEqual(ui.kinds(), []); await measure();
    assert.doesNotMatch(ui.body(), /All pools/); await ui.layout(ui.card('All markets'), 650, 200);
    assert.deepEqual(ui.kinds(), ['markets','predictions']);
    await ui.update(false); assert.ok(ui.of('predictions')[0].args[1].aborted); assert.equal(ui.time.size(), 0);
    await ui.update(true); await measure(); await ui.layout(ui.card('All markets'), 650, 200);
    assert.equal(ui.of('markets').length, 2); assert.equal(ui.of('predictions').length, 2);
    await ui.reply('markets', [sol, btc], 1); await ui.reply('predictions', { markets: [prediction] }, 1);
    assert.match(ui.body(), /Rain tomorrow/); assert.equal(ui.of('candles').length, 1);
    await ui.press(ui.label('Edit shortcuts')); assert.ok(ui.of('candles')[0].args[3].signal.aborted);
    const check = (s: string) => ui.button(s, ui.nodes('Sheet')[0]);
    await ui.press(ui.label('Phoenix SOL-PERP')); await ui.press(ui.label('Phoenix BTC-PERP')); await ui.press(check('Rain tomorrow'));
    assert.equal(ui.of('candles').length, 1); assert.equal(ui.of('depth').length, 0);
    const predictions = ui.of('predictions').length;
    await ui.press(check('Done')); await measure();
    const saved = JSON.parse(ui.writes.at(-1)!); assert.deepEqual(saved.pins.phoenix, [pin('BTC-PERP')]);
    assert.deepEqual(saved.pins.polymarket, []); assert.deepEqual(saved.pins.meteora, []);
    assert.equal(ui.of('predictions').length, predictions);
    await ui.reply('markets', [btc], ui.of('markets').length - 1);
    await ui.reply('markets', [{ ...sol, markPrice: 11 }, { ...btc, markPrice: 99 }]);
    await ui.reply('predictions', { markets: [{ ...prediction, label: 'Obsolete question' }] });
    assert.match(ui.body(), /BTC-PERP/); assert.match(ui.body(), /\$81,000/);
    assert.doesNotMatch(ui.body(), /SOL-PERP|\$99|Rain tomorrow|Obsolete question|All markets/);
    assert.equal(ui.of('candles').at(-1)!.args[0], 'BTC-PERP'); assert.equal(ui.of('depth').length, 0);
    const before = ui.of('markets').length; await ui.time.tick(90000);
    assert.equal(ui.of('markets').length, before + 1); assert.equal(ui.of('predictions').length, predictions);
    await ui.update(false); assert.equal(ui.time.size(), 0);
    const blurred = ui.kinds(); await ui.time.tick(180000); assert.deepEqual(ui.kinds(), blurred);
    await ui.update(true); await measure();
    assert.ok(ui.of('markets').length > before + 1); assert.equal(ui.of('predictions').length, predictions);
    await ui.app('background'); assert.equal(ui.time.size(), 0);
    const stopped = ui.kinds(); await ui.time.tick(360000); assert.deepEqual(ui.kinds(), stopped);
    await ui.app('active'); await measure();
    assert.ok(ui.kinds().length > stopped.length); assert.equal(ui.of('predictions').length, predictions);
    await ui.update(true, true); const covered = ui.kinds(); await ui.time.tick(360000);
    assert.deepEqual(ui.kinds(), covered); assert.equal(ui.time.size(), 0);
    await ui.update(true); await measure();
    assert.equal(ui.of('predictions').length, predictions); assert.doesNotMatch(ui.body(), /All markets|Obsolete question/);
  } finally { await ui.close(); }
  const disposed = ui.kinds(); await ui.reply('markets', [sol], ui.of('markets').length - 1);
  await ui.time.tick(360000); assert.deepEqual(ui.kinds(), disposed); assert.equal(ui.time.size(), 0);
});

test('a compact Swap row keeps its measured height after leaving the viewport', async () => {
  const ui = await mount();
  try {
    await ui.restore({ pins: { meteora: [], polymarket: [], phoenix: [] } });
    await ui.viewport();
    const card = () => ui.card('Open swap');
    await ui.layout(card(), 610, 104);
    await ui.go(680);
    const request = ui.of('quote')[0].args[0];
    await ui.reply('quote', { ...request, kind: 'quote', taker: null, transaction: null,
      inAmountAtomic: request.amountAtomic, outAmountAtomic: '55440000', expiresAt: null });
    await ui.layout(card(), 610, 58);
    for (let i = 0; i < 3; i++) {
      const height = Object.assign({}, ...card().props.style).height;
      assert.equal(height, 58);
      await ui.layout(card(), 610, height);
      assert.equal(ui.of('quote').length, 1);
    }
  } finally { await ui.close(); }
});

test('Venue retry leaves unsigned estimates independent and blur cancels an outstanding quote', async () => {
  const ui = await mount();
  try {
    await ui.restore({ pins: { meteora: [], polymarket: [], phoenix: [pin('SOL-PERP')] } });
    assert.deepEqual(ui.kinds(), []); await ui.viewport();
    await ui.layout(ui.card('Perps'), 450, 140); await ui.layout(ui.card('Open swap'), 610, 140); await ui.go(400);
    assert.deepEqual(ui.kinds(), ['markets','quote']);
    const request = ui.of('quote')[0].args[0];
    assert.equal('taker' in request, false); assert.equal('transaction' in request, false);
    assert.equal(request.inputMint, 'So11111111111111111111111111111111111111112');
    assert.equal(request.outputMint, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
    assert.equal(String(request.amountAtomic), '1000000000'); assert.deepEqual(request, reference.swapPreview);
    const quote = { ...request, kind: 'quote', taker: null, transaction: null,
      inAmountAtomic: request.amountAtomic, outAmountAtomic: '55440000', expiresAt: new Date(ui.time.now() + 5000).toISOString() };
    await ui.reply('quote', quote); await act(async () => ui.of('markets')[0].answer.reject(Error('unavailable')));
    assert.match(ui.body(), /55\.44 USDC/); assert.match(ui.body(), /Phoenix markets unavailable/);
    await ui.press(ui.label('Orca')); await ui.press(ui.button('55.44 USDC', ui.card('Open swap')));
    assert.deepEqual(ui.routes, ['/markets/orca','swap']);
    await ui.press(ui.button('Retry', ui.card('Perps'))); assert.deepEqual(ui.kinds(), ['markets','quote','markets']);
    await ui.reply('markets', [sol], 1); assert.match(ui.body(), /\$83\.84/); assert.doesNotMatch(ui.body(), /Phoenix markets unavailable/);
    await ui.time.tick(5000); assert.doesNotMatch(ui.body(), /55\.44 USDC/);
    assert.equal(ui.of('quote').length, 1); await ui.time.tick(25000); assert.equal(ui.of('quote').length, 2);
    await ui.reply('quote', { ...quote, kind: 'signable', transaction: 'invalid', taker: 'invalid', outAmountAtomic: '77770000', expiresAt: null }, 1);
    assert.doesNotMatch(ui.body(), /77\.77 USDC/); assert.deepEqual(ui.routes, ['/markets/orca','swap']);
    await ui.time.tick(30000); assert.equal(ui.of('quote').length, 3);
    for (const call of ui.of('quote')) {
      assert.equal('taker' in call.args[0], false); assert.equal('transaction' in call.args[0], false);
      assert.deepEqual(call.args[0], reference.swapPreview);
    }
    const pending = ui.of('quote')[2]; assert.equal(pending.args[1].aborted, false);
    await ui.update(false); assert.equal(pending.args[1].aborted, true);
    const stopped = ui.kinds(); await ui.reply('quote', { ...quote, outAmountAtomic: '88880000', expiresAt: null }, 2);
    await ui.time.tick(180000); assert.deepEqual(ui.kinds(), stopped); assert.equal(ui.time.size(), 0);
    await ui.update(true); await ui.viewport(); await ui.layout(ui.card('Open swap'), 610, 140); await ui.go(400);
    assert.doesNotMatch(ui.body(), /88\.88 USDC/);
  } finally { await ui.close(); }
});
