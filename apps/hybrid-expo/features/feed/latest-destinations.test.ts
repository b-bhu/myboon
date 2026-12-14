import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { URL } from 'node:url';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { SOL_MINT, editorialIdentities, eligibleActionKinds } from '@myboon/shared/latest-updates';
import { catalog } from '../home/apps-catalog';
import * as model from './latest-destination-model';
import type { Destinations } from './latest-destination-model';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const source = readFileSync(new URL('./components/latest-destinations.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;
const empty: Destinations = { actions: [], related: [], failed: [], partial: false };
const phoenix: Destinations = { ...empty, actions: [{ kind: 'perps', label: 'SOL perpetual', symbol: 'SOL-PERP' }] };
const assets = ['solana', 'bitcoin'].map(key => ({
  ...editorialIdentities.find(row => row.assetKey === key)!, actions: eligibleActionKinds(key), chart: null,
}));
const post = { id: 'update', entityName: 'Solana', entitySlug: 'solana' };

async function mount(read: (path: string) => Destinations | Promise<Destinations>, comparing = false) {
  const routes: unknown[] = [];
  const paths: string[] = [];
  let paused = 0;
  const mocks: Record<string, unknown> = {
    'react/jsx-runtime': jsx, react: React,
    'react-native': { Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View', StyleSheet: { create: Object } },
    'expo-router': { useRouter: () => ({ push: (route: unknown) => routes.push(route) }) },
    'react-native-svg': { SvgXml: 'Svg' }, '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    '../../home/marketBrandAssets': {}, '../feed-design': { FEED_TOKENS: { colors: {} } },
    '../feed-stories': { storyHref: (slug: string) => '/story/' + slug }, '../timeline': { sampleTimeline: false },
    '../latest-destination-model': model, './feed-section-state': { FeedSectionState: 'State' },
    '../use-replay': { readFeed: (path: string) => { paths.push(path); return read(path); } },
  };
  const exports: { LatestDestinations?: React.ComponentType<Record<string, unknown>> } = {};
  runInNewContext(compiled, { exports, AbortController, setTimeout, clearTimeout, require: (key: string) => {
    assert.ok(key in mocks, 'Unexpected dependency ' + key);
    return mocks[key];
  } });
  const Component = exports.LatestDestinations!;
  function Detail({ active }: { active: boolean }) {
    const [expanded, onExpand] = React.useState<string | null>(null);
    return React.createElement(Component, { post, active, comparing, expanded, onExpand, assets, pause: () => paused++ });
  }
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(React.createElement(Detail, { active: true })); });
  const find = (accessibilityLabel: string) => renderer.root.findByProps({ accessibilityLabel });
  return {
    routes, paths, find, pauses: () => paused,
    labels: () => renderer.root.findAllByType('Pressable' as never).map(row => row.props.accessibilityLabel),
    press: (label: string) => act(async () => { await find(label).props.onPress(); }),
    retry: () => act(async () => { renderer.root.findByType('State' as never).props.onRetry(); }),
    active: (active: boolean) => act(async () => { renderer.update(React.createElement(Detail, { active })); }),
    close: () => act(async () => { renderer.unmount(); }),
  };
}

test('one enabled strip, exact unselected-side contract, generic and read-only app navigation', async () => {
  const view = await mount(() => phoenix);
  assert.deepEqual(view.routes, []);
  assert.equal(view.pauses(), 0);
  assert.equal(view.labels().length, catalog.length);
  assert.equal(view.labels()[0], 'SOL perpetual · Phoenix');
  assert.equal(model.orderedApps(catalog.filter(item => item.id === 'orca')).length, 1);
  await view.press('SOL perpetual · Phoenix');
  assert.equal(view.pauses(), 1);
  assert.match(view.paths.at(-1)!, /assetId=solana&retry=phoenix$/);
  await view.press('Open Orca · Read only');
  await view.press('Open Wallet Swap');
  assert.deepEqual(JSON.parse(JSON.stringify(view.routes)), [
    { pathname: '/markets/phoenix/[symbol]', params: { symbol: 'SOL-PERP' } }, '/markets/orca', '/swap',
  ]);
  await view.close();
});

test('expired exact shortcut cannot fall back, generic app is a separate tap, return refreshes', async () => {
  let result = phoenix;
  const view = await mount(() => result);
  result = empty;
  await view.press('SOL perpetual · Phoenix');
  assert.deepEqual(view.routes, []);
  await view.press('Open Phoenix');
  assert.deepEqual(view.routes, ['/markets/phoenix']);
  await view.active(false);
  result = phoenix;
  await view.active(true);
  assert.equal(view.labels()[0], 'SOL perpetual · Phoenix');
  await view.close();
});

test('one expanded asset, ignore late replies and drop stale targets on return', async () => {
  let complete!: (data: Destinations) => void;
  const pending = new Promise<Destinations>(resolve => { complete = resolve; });
  let valid = true;
  const view = await mount(path => path.includes('bitcoin') ? pending : path.includes('solana') && valid ? phoenix : empty, true);
  assert.equal(view.labels().length, catalog.length + 2);
  assert.equal(view.find('Act on Bitcoin').props.accessibilityState.expanded, false);
  await view.press('Act on Bitcoin');
  await view.press('Act on Solana');
  await act(async () => { complete(empty); });
  assert.equal(view.find('Act on Bitcoin').props.accessibilityState.expanded, false);
  assert.equal(view.find('Act on Solana').props.accessibilityState.expanded, true);
  assert.equal(view.labels()[2], 'SOL perpetual · Phoenix');
  await view.active(false);
  valid = false;
  await view.active(true);
  assert.equal(view.labels()[2], 'Open Phoenix');
  await view.close();
});

test('partial failures retry only failed groups and preserve exact related links', async () => {
  const id = 'backpack:economic:' + 'a'.repeat(24);
  const view = await mount(path => {
    if (path.endsWith('retry=calendar')) return { ...empty, related: [{ kind: 'calendar', id, date: '2026-12-14' }] };
    return { ...phoenix, failed: ['calendar'], partial: true, related: [
      { kind: 'story', id: 'other' }, { kind: 'story', id: 'solana' },
      { kind: 'activity', id: 'unverified' }, { kind: 'activity', id: SOL_MINT },
    ] };
  });
  await view.retry();
  assert.match(view.paths[1], /&retry=calendar$/);
  assert.equal(view.labels().length, catalog.length + 3);
  await view.press('Calendar · 2026-12-14');
  await view.press('Solana · Developing story');
  await view.press('Solana · Activity');
  assert.deepEqual(JSON.parse(JSON.stringify(view.routes)), [
    { pathname: '/feed', params: { tab: 'Calendar', eventId: id, day: '2026-12-14' } },
    '/story/solana', { pathname: '/feed', params: { tab: 'Activity', mint: SOL_MINT } },
  ]);
  await view.close();
});

test('same slug with different condition is not the same prediction, ambiguous targets are hidden', async () => {
  const prediction = {
    kind: 'prediction' as const, label: 'Question?', id: 'question', conditionId: '0x' + 'a'.repeat(64),
    endDate: '2099-01-01T00:00:00Z',
  };
  let data = { ...empty, actions: [prediction] };
  const view = await mount(() => data);
  const label = view.labels().find(text => text.startsWith('Question?'));
  data = { ...empty, actions: [{ ...prediction, conditionId: '0x' + 'b'.repeat(64) }] };
  await view.press(label);
  assert.deepEqual(view.routes, []);
  assert.deepEqual(model.shortcuts(undefined, { ...empty, actions: [prediction, ...data.actions] }), []);
  await view.close();
});

test('failed recheck preserves working groups and retries that group alone', async () => {
  let fail = false;
  const view = await mount(() => {
    if (fail) throw Error('offline');
    return { ...phoenix, related: [{ kind: 'story', id: 'solana' }] };
  });
  fail = true;
  await view.press('SOL perpetual · Phoenix');
  assert.deepEqual(view.routes, []);
  assert.ok(view.find('Solana · Developing story'));
  fail = false;
  await view.retry();
  assert.match(view.paths.at(-1)!, /&retry=phoenix$/);
  assert.ok(view.find('SOL perpetual · Phoenix'));
  assert.ok(view.find('Solana · Developing story'));
  await view.close();
});
