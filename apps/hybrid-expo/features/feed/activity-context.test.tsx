import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as identities from '@myboon/shared/latest-updates';
import * as validation from '@myboon/shared/meteora/data-validation';
import { storyHref } from './feed-stories';
import { tokenTradeRoutes } from './takeAction.routes';
import { orderedApps } from './latest-destination-model';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mint = identities.SOL_MINT;
const other = identities.SOL_POOL;
const event = { id: 'orca-1', mint, symbol: 'SOL' };
const update = {
  id: 'c66df123-f2d5-4567-b123-111111111111', entitySlug: 'solana', headline: 'SOL report',
  assets: [{ assetKey: 'solana', mint, symbol: 'SOL' }],
};
const sample = {
  eventId: event.id, mint, partial: false, update, story: { slug: 'solana', name: 'Solana' },
  actions: [
    { kind: 'perps', symbol: 'SOL-PERP', label: 'SOL perp' },
    { kind: 'spot', mint, label: 'Trade spot' },
    { kind: 'swap', mint, label: 'Swap on Jupiter' },
  ],
};

const source = readFileSync(new URL('./components/activity-context.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
} });

async function render(initial: unknown, input = event) {
  const routes: unknown[] = [];
  const requests: { path: string; signal: AbortSignal; reply: (value: unknown) => void }[] = [];
  const router = { push: (route: unknown) => routes.push(JSON.parse(JSON.stringify(route))) };
  const mocks: Record<string, unknown> = {
    react: React, 'expo-router': { useRouter: () => router },
    'react-native': { View: 'View', Pressable: 'Button', Text: 'Text', ScrollView: 'Scroll', StyleSheet: { create: (s: unknown) => s } },
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' }, 'react-native-svg': { SvgXml: 'Mark' },
    '@myboon/shared/latest-updates': identities, '@myboon/shared/meteora/data-validation': validation,
    '../../home/marketBrandAssets': {}, '../feed-stories': { storyHref }, '../latest-destination-model': { orderedApps },
    '../takeAction.routes': { tokenTradeRoutes }, '../feed-design': { FEED_TOKENS: { colors: {} } },
    '../use-replay': { readFeed: (path: string, signal: AbortSignal) =>
      new Promise(reply => requests.push({ path, signal, reply })) },
  };
  const exports: Record<string, unknown> = {};
  runInNewContext(outputText, { React, AbortController, exports, require: (id: string) => mocks[id] });
  const Context = exports.ActivityContext as React.ComponentType<{ event: typeof event }>;
  let view!: ReactTestRenderer;
  await act(async () => { view = create(<Context event={input} />); });
  const reply = (value: unknown) => act(async () => requests.at(-1)!.reply(value));
  if (requests.length) await reply(initial);
  const buttons = () => view.root.findAllByType('Button' as never);
  const names = () => buttons().map(b => b.props.accessibilityLabel);
  const tap = async (name: string) => {
    const button = buttons().find(b => b.props.accessibilityLabel === name ||
      b.findAllByType('Text' as never).some(t => t.children.join('').includes(name)));
    assert.ok(button, name);
    assert.ok(!button.props.disabled);
    await act(async () => { button.props.onPress(); });
  };
  return { tap, names, requests, reply, routes, close: () => act(() => view.unmount()) };
}

test('Activity context rechecks exact Phoenix, spot, swap and attached publication routes on tap', async () => {
  const { tap, names, requests, reply, routes, close } = await render(sample);
  assert.equal(names()[0], 'SOL perp · Phoenix');
  for (const label of ['Phoenix', 'Spot', 'Wallet Swap', 'Related update', 'Developing story']) {
    await tap(label);
    assert.equal(requests.length, routes.length + 2);
    await reply(sample);
  }
  assert.ok(requests.every(r => r.path === '/market/activity/events/orca-1/context'));
  assert.deepEqual(routes, [
    { pathname: '/markets/phoenix/[symbol]', params: { symbol: 'SOL-PERP' } },
    { pathname: '/spot', params: { token: mint } },
    { pathname: '/swap', params: { mode: 'buy', token: mint, caller: 'feed' } },
    { pathname: '/feed', params: { tab: 'Latest', updateId: update.id } }, '/story/solana',
  ]);
  await close();
});

test('Activity context drops changed venues and attachments, retries, and ignores a late response', async () => {
  const { tap, names, requests, reply, routes, close } = await render(sample);
  await tap('Phoenix');
  await reply({ ...sample, actions: [], partial: true });
  assert.equal(names()[0], 'Open Phoenix');
  await tap('Related update');
  await reply({ ...sample, update: { ...update, assets: [] } });
  await tap('Retry');
  await reply(sample);
  await tap('Developing story');
  await reply({ ...sample, mint: other });
  await tap('Retry');
  await reply(sample);
  await tap('Spot');
  await close();
  assert.ok(requests.at(-1)!.signal.aborted);
  await reply(sample);
  assert.deepEqual(routes, []);
});

test('Activity context never infers a market from a ticker or opens ambiguous and mismatched targets', async () => {
  const { tap, names, requests, routes, close } = await render({ ...sample, mint: other, actions: [
    ...sample.actions, { kind: 'swap', label: 'Swap', mint: other }, { kind: 'spot', label: 'Spot', mint: other },
  ] }, { ...event, mint: other });
  assert.deepEqual(names().slice(0, 3), ['Open Phoenix', 'Open Spot', 'Open Wallet Swap']);
  assert.equal(names().length, orderedApps().length);
  await tap('Phoenix');
  await tap('Wallet Swap');
  assert.equal(requests.length, 1);
  assert.deepEqual(routes, ['/markets/phoenix', '/swap']);
  await close();
  const wrong = await render({ ...sample, eventId: 'other' });
  assert.equal(wrong.names()[0], 'Open Phoenix');
  await wrong.close();
  const bad = await render(sample, { ...event, mint: 'A'.repeat(32) });
  assert.equal(bad.requests.length, 0);
  await bad.close();
});
