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

async function mount(read: (path: string) => Destinations | Promise<Destinations>, comparing = false, story?: { asset?: number },
  origin?: { returnStorySlug: string; onReturnStory: () => void }) {
  const routes: unknown[] = [];
  const paths: string[] = [];
  let paused = 0;
  const mocks: Record<string, unknown> = {
    'react/jsx-runtime': jsx, react: React,
    'react-native': { Pressable: 'Pressable', ScrollView: 'ScrollView', Text: 'Text', View: 'View', StyleSheet: { create: Object } },
    'expo-router': { useRouter: () => ({ push: (route: unknown) => routes.push(route) }) },
    'react-native-svg': { SvgXml: 'Svg' }, '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    '../../home/marketBrandAssets': {}, '../feed-design': { FEED_TOKENS: { colors: {} } },
    '../feed-stories': { storyHref: (slug: string) => '/story/' + slug }, '../timeline': { sampleTimeline: !!story || !!origin },
    '../latest-destination-model': model, './feed-section-state': { FeedSectionState: 'State' },
    '../use-replay': { readFeed: (path: string) => { paths.push(path); return read(path); } },
  };
  const exports: Record<string, React.ComponentType<Record<string, unknown>>> = {};
  runInNewContext(compiled, { exports, AbortController, setTimeout, clearTimeout, require: (key: string) => {
    assert.ok(key in mocks, 'Unexpected dependency ' + key);
    return mocks[key];
  } });
  const Component = story ? exports.StoryDestinations! : exports.LatestDestinations!;
  function Detail({ active, index = story?.asset }: { active: boolean; index?: number }) {
    const [expanded, onExpand] = React.useState<string | null>(null);
    if (story) return React.createElement(Component, { active, name: post.entityName, slug: post.entitySlug,
      asset: index === undefined ? undefined : assets[index] });
    return React.createElement(Component, { ...origin, post, active, comparing, expanded, onExpand, assets, pause: () => paused++ });
  }
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(React.createElement(Detail, { active: true })); });
  const find = (accessibilityLabel: string) => renderer.root.findByProps({ accessibilityLabel });
  return {
    routes, paths, find,
    panel: () => renderer.root.find(node => typeof node.props.onLayout === 'function'),
    select: (index: number) => act(async () => { renderer.update(React.createElement(Detail, { active: true, index })); }),
    pauses: () => paused,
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

test('Activity keeps the exact event and rejects a replaced target at tap', async () => {
  let activityEventId = 'trade-123';
  const view = await mount(() => ({ ...empty, related: [{ kind: 'activity', id: SOL_MINT, activityEventId }] }));
  await view.press('Solana · Activity');
  assert.deepEqual(JSON.parse(JSON.stringify(view.routes)), [
    { pathname: '/feed', params: { tab: 'Activity', mint: SOL_MINT, activityEventId } },
  ]);
  activityEventId = 'trade-124';
  await view.press('Solana · Activity');
  assert.equal(view.routes.length, 1);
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

test('story checks run in Latest sample mode, omit absent assets and exclude self-links', async () => {
  const view = await mount(() => ({ ...phoenix, related: [
    { kind: 'story', id: 'solana' }, { kind: 'activity', id: SOL_MINT },
  ] }), false, {});
  assert.deepEqual(view.paths, ['/feed/destinations?subjectType=story&subjectId=solana']);
  assert.equal(view.labels().length, catalog.length);
  assert.equal(view.labels()[0], 'Open Phoenix');
  await view.press('Open Phoenix');
  assert.deepEqual(view.routes, ['/markets/phoenix']);
  await view.close();
});

test('story rechecks the selected asset, retries a failed group and never redirects an expired shortcut', async () => {
  let result: Destinations = { ...phoenix, partial: true, failed: ['phoenix'] };
  const view = await mount(() => result, false, { asset: 0 });
  const path = '/feed/destinations?subjectType=story&subjectId=solana&assetId=solana';
  assert.deepEqual(view.paths, [path]);
  assert.equal(view.labels()[0], 'Open Phoenix');
  result = phoenix;
  await view.retry();
  assert.equal(view.labels()[0], 'SOL perpetual · Phoenix');
  result = empty;
  await view.press('SOL perpetual · Phoenix');
  assert.deepEqual(view.paths, [path, path + '&retry=phoenix', path + '&retry=phoenix']);
  assert.deepEqual(view.routes, []);
  await view.close();
});

test('pending story rechecks cannot navigate after blur or a change of asset', async () => {
  for (const blur of [true, false]) {
    let complete!: (data: Destinations) => void;
    const pending = new Promise<Destinations>(resolve => { complete = resolve; });
    const view = await mount(path => path.includes('retry=') ? pending : phoenix, false, { asset: 0 });
    let tap!: Promise<void>;
    await act(async () => { tap = view.find('SOL perpetual · Phoenix').props.onPress(); });
    if (blur) await view.active(false);
    else await view.select(1);
    await act(async () => { complete(phoenix); await tap; });
    assert.deepEqual(view.routes, []);
    assert.equal(view.labels()[0], 'Open Phoenix');
    if (!blur) assert.match(view.paths.at(-1)!, /assetId=bitcoin$/);
    await view.close();
  }
});

test('returning to a story keeps measured height and hides stale targets until refresh', async () => {
  let complete!: (data: Destinations) => void;
  const pending = new Promise<Destinations>(resolve => { complete = resolve; });
  let refresh = false;
  const view = await mount(() => refresh ? pending : phoenix, false, { asset: 0 });
  await act(async () => { view.panel().props.onLayout({ nativeEvent: { layout: { height: 180 } } }); });
  await view.active(false);
  refresh = true;
  await view.active(true);
  assert.equal(view.panel().props.style[1].minHeight, 180);
  assert.equal(view.labels()[0], 'Open Phoenix');
  await act(async () => { complete(phoenix); });
  assert.equal(view.labels()[0], 'SOL perpetual · Phoenix');
  await view.press('SOL perpetual · Phoenix');
  assert.equal(view.routes.length, 1);
  await view.close();
});

test('an original update returns to its source story only after revalidation', async () => {
  let returned = 0;
  const current: Destinations = { ...empty, related: [{ kind: 'story', id: 'solana' }] };
  let result = current;
  const view = await mount(() => result, false, undefined, {
    returnStorySlug: 'solana', onReturnStory: () => { returned++; },
  });
  await view.press('Solana · Developing story');
  assert.equal(returned, 1);
  assert.match(view.paths.at(-1)!, /subjectType=update&subjectId=update&assetId=solana&retry=story$/);
  result = empty;
  await view.press('Solana · Developing story');
  assert.equal(returned, 1);
  assert.deepEqual(view.routes, []);
  await view.close();
});

test('Jupiter, pool and question taps recheck their own groups and only open the reviewed target', async () => {
  const pool = { kind: 'pool' as const, label: 'SOL/USDC', mint: SOL_MINT, id: '11111111111111111111111111111111',
    pairMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' };
  const question = { kind: 'prediction' as const, label: 'Question?', id: 'question', conditionId: '0x' + 'a'.repeat(64),
    endDate: '2099-01-01T00:00:00Z' };
  const jupiter = [{ kind: 'swap' as const, label: 'Swap SOL', mint: SOL_MINT },
    { kind: 'spot' as const, label: 'Spot SOL', mint: SOL_MINT }];
  let result: Destinations = { ...empty, actions: [...jupiter, pool, question] };
  const view = await mount(() => result);
  const predictionLabel = view.labels().find(text => text.startsWith('Question?'));
  await view.press('Swap SOL · Wallet Swap');
  await view.press('Spot SOL · Spot');
  await view.press('SOL/USDC · Meteora');
  await view.press(predictionLabel);
  assert.deepEqual(view.paths.slice(1).map(path => path.split('&retry=')[1]), ['jupiter', 'jupiter', 'pool', 'prediction']);
  assert.deepEqual(JSON.parse(JSON.stringify(view.routes)), [
    { pathname: '/swap', params: { mode: 'buy', token: SOL_MINT, caller: 'feed' } },
    { pathname: '/spot', params: { token: SOL_MINT } },
    { pathname: '/markets/meteora/[poolAddress]', params: { poolAddress: pool.id } },
    { pathname: '/markets/polymarket/market/[slug]', params: { slug: question.id } },
  ]);
  const oldSpot = view.find('Spot SOL · Spot');
  result = { ...empty, actions: [{ ...pool, pairMint: '11111111111111111111111111111112' }] };
  await view.press('SOL/USDC · Meteora');
  await view.press('Spot SOL · Spot');
  await view.press(predictionLabel);
  assert.equal(view.routes.length, 4);
  assert.notEqual(view.find('Open Spot'), oldSpot);
  await view.close();
});

test('legacy Latest parser accepts mapped, legacy-only and unavailable, and rejects malformed payloads', async () => {
  const { parseLatestDestination } = await import('./legacy-latest');
  const itemId = '2574cd2a-d252-47a9-9416-7ac204a48182';
  assert.deepEqual(parseLatestDestination({ status: 'mapped', storySlug: 'solana', itemId }),
    { status: 'mapped', storySlug: 'solana', itemId });
  assert.deepEqual(parseLatestDestination({ status: 'legacy-only' }), { status: 'legacy-only' });
  assert.deepEqual(parseLatestDestination({ status: 'unavailable' }), { status: 'unavailable' });
  assert.deepEqual(parseLatestDestination({ status: 'mapped', storySlug: 'Solana', itemId }), { status: 'unavailable' });
  assert.deepEqual(parseLatestDestination({ status: 'mapped', storySlug: 'solana', itemId: 'not-a-uuid' }), { status: 'unavailable' });
  assert.deepEqual(parseLatestDestination({ status: 'legacy-only', storySlug: 'solana' }), { status: 'unavailable' });
  assert.deepEqual(parseLatestDestination({ status: 'unavailable', itemId }), { status: 'unavailable' });
  assert.deepEqual(parseLatestDestination({ status: 'mapped' }), { status: 'unavailable' });
  assert.deepEqual(parseLatestDestination(null), { status: 'unavailable' });
});

test('legacy Latest machine holds one target, ignores a duplicate session, and keeps hydration', async () => {
  const {
    arriveLatest, hydrateLatest, idleLatest, resolveLatest, retryLatest, settleLatest, clearLatest,
  } = await import('./legacy-latest');
  const latestId = 'b62a4dd9-7934-42d6-bd2c-1ff614a54100';
  const itemId = '2574cd2a-d252-47a9-9416-7ac204a48182';
  const session = JSON.stringify([undefined, { tab: 'Latest', updateId: latestId }]);
  const guest = 'feed.visit.v1:live::guest';
  const signed = 'feed.visit.v1:live:wallet:guest';
  let pending = arriveLatest(idleLatest, { feedV5: true, owner: guest, latestId, session });
  assert.equal(pending.phase, 'held');
  pending = resolveLatest(pending);
  assert.equal(arriveLatest(pending, { feedV5: true, owner: guest, latestId, session }), pending);
  assert.equal(arriveLatest(pending, { feedV5: true, owner: guest, latestId, session: 'other-shape' }), pending);
  pending = hydrateLatest(pending, guest, signed);
  assert.equal(pending.phase, 'resolving');
  assert.equal(pending.phase === 'resolving' && pending.owner, signed);
  pending = settleLatest(pending, { owner: guest, latestId, session },
    { status: 'mapped', storySlug: 'solana', itemId });
  assert.equal(pending.phase, 'opened');
  assert.equal(pending.phase === 'opened' && pending.href, '/story/solana?itemId=' + itemId);
  assert.equal(arriveLatest(pending, { feedV5: true, owner: signed, latestId, session }), pending);
  pending = arriveLatest(idleLatest, { feedV5: true, owner: signed, latestId, session });
  pending = resolveLatest(pending);
  pending = settleLatest(pending, { owner: signed, latestId, session }, { status: 'legacy-only' });
  assert.equal(pending.phase, 'legacy');
  pending = arriveLatest(idleLatest, { feedV5: true, owner: signed, latestId, session });
  pending = resolveLatest(pending);
  pending = settleLatest(pending, { owner: signed, latestId, session }, { status: 'unavailable' });
  assert.equal(pending.phase, 'unavailable');
  pending = arriveLatest(idleLatest, { feedV5: true, owner: signed, latestId, session });
  pending = resolveLatest(pending);
  pending = settleLatest(pending, { owner: signed, latestId, session }, { status: 'retry' });
  assert.equal(pending.phase, 'retry');
  pending = retryLatest(pending);
  assert.equal(pending.phase, 'held');
  pending = resolveLatest(pending);
  const other = 'feed.visit.v1:live:other:reader';
  const late = settleLatest(clearLatest(), { owner: signed, latestId, session },
    { status: 'mapped', storySlug: 'solana', itemId });
  assert.equal(late.phase, 'idle');
  pending = arriveLatest(clearLatest(), { feedV5: true, owner: other, latestId, session });
  assert.equal(pending.phase, 'held');
  assert.equal(pending.phase === 'held' && pending.owner, other);
  assert.equal(arriveLatest(idleLatest, { feedV5: false, owner: signed, latestId, session }).phase, 'idle');
  const { latestFailure } = await import('./legacy-latest');
  assert.equal(latestFailure(403), 'unavailable');
  assert.equal(latestFailure(503), 'retry');
  assert.equal(latestFailure(undefined), 'retry');
  const { cancelLatest, claimLatest, releaseLatest, resetLatestClaim } = await import('./legacy-latest');
  pending = cancelLatest(arriveLatest(idleLatest, { feedV5: true, owner: signed, latestId, session }));
  assert.equal(pending.phase, 'cancelled');
  assert.equal(arriveLatest(pending, { feedV5: true, owner: signed, latestId, session }).phase, 'cancelled');
  resetLatestClaim();
  const first = {};
  const second = {};
  assert.equal(claimLatest({ owner: signed, latestId, holder: first }), 'owner');
  assert.equal(claimLatest({ owner: signed, latestId, holder: second }), 'duplicate');
  releaseLatest(first);
  assert.equal(claimLatest({ owner: signed, latestId, holder: second }), 'owner');
  resetLatestClaim();
});

test('multiple valid events cannot silently select the first Activity or Calendar target', () => {
  const data: Destinations = { ...empty, related: [
    { kind: 'activity', id: SOL_MINT, activityEventId: 'first' },
    { kind: 'activity', id: SOL_MINT, activityEventId: 'second' },
    { kind: 'calendar', id: 'backpack:economic:' + 'a'.repeat(24), date: '2026-12-14' },
    { kind: 'calendar', id: 'backpack:economic:' + 'b'.repeat(24), date: '2026-12-14' },
    { kind: 'story', id: 'solana' },
  ] };
  assert.deepEqual(model.exploring('solana', assets[0], data), [{ kind: 'story', id: 'solana' }]);
});
