import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as shared from '@myboon/shared/latest-updates';
import * as model from './latest-destination-model';
import * as time from './latest-time';
import { storyHref } from './feed-stories';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
function compile(path: string) {
  return ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
}
const hook = compile('./use-latest-links.ts');
const reader = compile('./components/LatestReader.tsx');
function report(id: string, entitySlug: string, keys: string[]) {
  return { id, entitySlug, entityName: entitySlug, headline: 'Full ' + id, body: 'Lead ' + id + '\n\nEnd ' + id,
    publishedAt: '2026-12-18T14:00:00Z',
    assets: keys.map(key => ({ ...shared.editorialIdentities.find(a => a.assetKey === key),
      actions: shared.eligibleActionKinds(key), chart: null })) };
}
const sol = report('one', 'solana', ['solana']);
const btc = report('two', 'bitcoin', ['bitcoin']);
const noAsset = report('three', 'solana', []);
function success(post = sol) {
  return { entitySlug: post.entitySlug, failed: [] as string[], partial: false,
    related: [{ kind: 'story', id: post.entitySlug }], actions: [
      { kind: 'swap', label: 'Swap SOL', mint: shared.SOL_MINT },
      { kind: 'spot', label: 'Trade SOL', mint: shared.SOL_MINT },
      { kind: 'perps', label: 'Perps', symbol: post === btc ? 'BTC-PERP' : 'SOL-PERP' },
    ] };
}

async function mount(items: typeof sol[], read: (path: string) => unknown) {
  const paths: string[] = [], routes: unknown[] = [], offsets: number[] = [];
  let closed = 0;
  const mocks: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': jsx, '@myboon/shared/latest-updates': shared,
    'react-native': { Modal: 'Modal', ScrollView: 'ScrollView', View: 'View', Text: 'Text', Pressable: 'Pressable',
      StyleSheet: { create: Object }, useWindowDimensions: () => ({ width: 320, fontScale: 2 }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 10, bottom: 35 }) },
    'react-native-svg': { SvgXml: 'Svg' }, '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    'expo-router': { useRouter: () => ({ push: (route: unknown) => routes.push(route) }) },
    '../../home/marketBrandAssets': {}, '../feed-design': { FEED_TOKENS: { colors: {} }, monoFontFamily: () => 'mono' },
    './LatestMarket': { LatestMarket: 'Market' }, './LatestTicks': { LatestTicks: 'Ticks' }, './update-header': { Identity: 'Identity' },
    '../latest-time': time, './latest-destination-model': model, './feed-stories': { storyHref },
    './timeline': { postAssets: (post: typeof sol) => post.assets },
    './use-replay': { readFeed: (path: string) => { paths.push(path); return read(path); } },
  };
  function load(code: string) {
    const exports: Record<string, React.ComponentType<Record<string, unknown>>> = {};
    runInNewContext(code, { exports, AbortController, require: (key: string) => {
      assert.ok(key in mocks, key);
      return mocks[key];
    } });
    return exports;
  }
  mocks['../use-latest-links'] = load(hook);
  const Component = load(reader).LatestReader!;
  const render = (active: boolean) => React.createElement(Component, { items, initialId: items[0]!.id, active,
    endMs: Date.parse(sol.publishedAt), onClose: () => closed++ });
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(render(true), { createNodeMock: () => ({
    scrollTo: ({ y }: { y: number }) => offsets.push(y),
  }) }); });
  const byType = (name: string) => tree.root.find(node => String(node.type) === name);
  const button = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityLabel }).props;
  return {
    tree, paths, routes, offsets, byType, button, closed: () => closed,
    press: (label: string) => act(async () => { await button(label).onPress(); }),
    labels: () => tree.root.findAll(n => !!n.props.accessibilityLabel).map(n => n.props.accessibilityLabel),
    focus: (active: boolean) => act(async () => tree.update(render(active))),
    unmount: () => act(async () => tree.unmount()),
  };
}

test('exact report and attachment routes recheck before opening, stay pinned and return at the same offset', async () => {
  const r = await mount([sol, noAsset], () => success());
  const targets = ['Story · solana', 'Phoenix · SOL-PERP', 'Spot · SOL spot', 'Wallet Swap · To SOL'];
  assert.deepEqual(r.labels(), ['Back', ...targets]);
  assert.ok(r.paths.includes('/feed/destinations?subjectType=update&subjectId=one&assetId=solana&retry=phoenix'));
  const scroll = r.byType('ScrollView');
  assert.equal(scroll.findAllByProps({ accessibilityLabel: targets[1] }).length, 0);
  scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 178 } } });
  for (const name of targets) {
    await r.press(name);
    await r.focus(false);
    assert.equal(r.byType('Modal').props.visible, false);
    await r.focus(true);
    r.byType('Modal').props.onShow();
    assert.equal(r.offsets.at(-1), 178);
  }
  assert.deepEqual(r.routes, ['/story/solana', { pathname: '/markets/phoenix/[symbol]', params: { symbol: 'SOL-PERP' } },
    { pathname: '/spot', params: { token: shared.SOL_MINT } },
    { pathname: '/swap', params: { mode: 'buy', token: shared.SOL_MINT, caller: 'feed' } }]);
  r.byType('Modal').props.onRequestClose();
  assert.equal(r.closed(), 1);
  await r.unmount();
});

test('reader ticks abort an in-flight double press, reset scroll and change the full article and marker', async () => {
  let complete!: (result: unknown) => void;
  let defer = false;
  const r = await mount([sol, noAsset], () => defer ? new Promise(resolve => { complete = resolve; }) : success());
  defer = true;
  const label = 'Phoenix · SOL-PERP';
  await act(async () => { void r.button(label).onPress(); void r.button(label).onPress(); });
  assert.equal(r.paths.length, 4);
  assert.ok(r.button(label).disabled);
  defer = false;
  await act(async () => r.byType('Ticks').props.onSelect(1));
  await act(async () => complete(success()));
  assert.deepEqual(r.routes, []);
  assert.deepEqual(r.labels(), ['Back', 'Story · solana']);
  assert.equal(r.offsets.at(-1), 0);
  assert.equal(r.byType('Market').props.index, 1);
  for (const text of ['Full three', 'Lead three', 'End three']) assert.ok(r.tree.root.findByProps({ children: text }));
  await r.unmount();
});

test('verified Bitcoin and text-only examples, duplicate and competing attachments, independent failure and retry', async () => {
  for (const post of [btc, report('a', 'nvidia', []), report('b', 'thorchain', []), report('c', 'other', ['solana', 'solana']),
    report('d', 'other', ['solana', 'bitcoin'])]) {
    const r = await mount([post], () => success(post));
    const expected = post === btc ? ['Phoenix · BTC-PERP'] : post.id === 'd' ? ['Spot · SOL spot', 'Wallet Swap · To SOL'] : [];
    assert.deepEqual(r.labels(), ['Back', 'Story · ' + post.entitySlug, ...expected]);
    await r.unmount();
  }
  let failing = true;
  const r = await mount([sol], path => failing && path.endsWith('jupiter') ? { ...success(), failed: ['jupiter'] } : success());
  assert.deepEqual(r.labels(), ['Back', 'Story · solana', 'Phoenix · SOL-PERP']);
  failing = false;
  await act(async () => { await r.tree.root.findByProps({ children: 'Retry Spot and Wallet Swap' }).parent!.props.onPress(); });
  assert.equal(r.paths.length, 4);
  assert.ok(r.button('Spot · SOL spot'));
  await r.unmount();
});

test('a mismatched subject, duplicate target or changed contract cannot open a different instrument', async () => {
  let result = success();
  const r = await mount([sol], () => result);
  result = { ...success(), actions: [{ kind: 'perps', label: 'Perps', symbol: 'BTC-PERP' }] };
  await r.press('Phoenix · SOL-PERP');
  assert.deepEqual(r.routes, []);
  assert.deepEqual(r.labels(), ['Back', 'Story · solana', 'Spot · SOL spot', 'Wallet Swap · To SOL']);
  result = { ...success(), entitySlug: 'other' };
  await r.press('Story · solana');
  assert.deepEqual(r.routes, []);
  result = { ...success(), actions: [...success().actions, success().actions[1]!] };
  await r.press('Spot · SOL spot');
  assert.deepEqual(r.labels(), ['Back', 'Wallet Swap · To SOL']);
  assert.deepEqual(r.routes, []);
  await r.unmount();
});

test('late checks cannot populate a different report for the same entity or trigger extra reads', async () => {
  const pending: (() => void)[] = [];
  const next = report('newer', 'solana', ['solana']);
  const r = await mount([sol, next], path => path.includes('subjectId=one&')
    ? new Promise(resolve => pending.push(() => resolve(success())))
    : { ...success(), actions: [], related: [] });
  assert.equal(pending.length, 3);
  await act(async () => { r.byType('Ticks').props.onSelect(1); });
  await act(async () => { pending.forEach(finish => finish()); });
  assert.equal(r.paths.length, 6);
  assert.deepEqual(r.labels(), ['Back']);
  await r.unmount();
});
