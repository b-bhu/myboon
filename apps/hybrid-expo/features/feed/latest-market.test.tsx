import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as market from './latest-market';
import * as time from './latest-time';
import { timeMs } from './inline-replay';
import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { coinIdentity, type TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketHistory } from '@myboon/shared/market-data';
import { completeSeries, firstClose, latestInstrument, latestPath, nearestReport, useLatestHistory } from './latest-market';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const when = (h: number) => new Date(Date.UTC(2025, 0, 1, h)).toISOString();
const end = Date.parse(when(48));
const btc = 'coin:bitcoin';
const chart = { kind: 'market', interval: '1h', currency: 'USD', from: when(12), to: when(36) } as const;
const asset = { ...coinIdentity('bitcoin')!, actions: [], chart };
const post: TimelineUpdate = {
  id: 'a', entityName: 'Bitcoin', entityType: 'asset', entitySlug: 'bitcoin', headline: 'First', body: 'Text',
  imageUrl: null, publishedAt: when(36), asset: null, chart: null, assets: [asset], actions: [],
};
const data: MarketHistory = {
  instrument: btc, currency: 'USD', interval: '1h', coverage: 'complete', attribution: 'Data by Coingecko API',
  asOf: when(48), from: when(-1), to: when(48),
  points: Array.from({ length: 49 }, (_, i) => ({ time: when(i), close: i + 1, volume: null })),
};

test('only matching attached subject coins qualify, including on reader switches', () => {
  const unrelated = { ...post, id: 'b', assets: [] };
  assert.equal(latestInstrument([post, unrelated])?.instrument, btc);
  assert.equal(latestInstrument([post, unrelated], unrelated), null);
  assert.equal(latestInstrument([{ ...post, entitySlug: 'nvidia' }]), null);
  const malformed = { ...post, assets: [{ ...asset, instrumentId: 'coin:ethereum' }] };
  assert.equal(latestInstrument([post, malformed])?.instrument, btc);
  assert.equal(latestInstrument([post, malformed], malformed), null);
  assert.equal(latestInstrument([{ ...post, assets: [asset, asset] }]), null);
  assert.equal(latestInstrument([{ ...post, assets: [{ ...asset, chart: { ...chart, kind: 'evidence' } }] }])?.instrument, btc);
  assert.equal(latestInstrument([{ ...post, assets: [{ ...asset, chart: { ...chart, currency: 'quote' } } as never] }]), null);
});

test('requires 49 genuine consecutive USD closes ending on the requested UTC hour', () => {
  const params = new URL(latestPath(btc, end), 'https://example.org').searchParams;
  assert.equal(params.get('from'), when(-1));
  assert.equal(params.get('to'), when(48));
  assert.ok(completeSeries(data, btc, end, end));
  for (const change of [
    { coverage: 'partial' }, { instrument: 'coin:solana' }, { currency: 'quote' }, { interval: '1d' },
    { asOf: when(47) }, { asOf: when(49) }, { from: when(0) }, { to: when(47) },
    { points: data.points.slice(1) }, { points: [data.points[1], ...data.points.slice(1)] },
    ...[0, -1, Infinity, NaN].map(close => ({ points: [{ ...data.points[0], close }, ...data.points.slice(1)] })),
  ]) assert.equal(completeSeries({ ...data, ...change } as MarketHistory, btc, end, end), false);
});

test('nearest publication and first actual close are independent, including the open hour', () => {
  const when36 = Date.parse(when(36));
  assert.equal(nearestReport([post, { ...post, publishedAt: when(24) }], Date.parse(when(25))), 1);
  assert.equal(firstClose(data, when36)?.close, 37);
  assert.equal(firstClose(data, when36 + 1)?.close, 38);
  assert.equal(firstClose(data, end + 1), undefined);
});

test('focused list and reader share one pending read, isolate late responses and retry a gap independently', async () => {
  const original = globalThis.fetch;
  const calls: ((data: MarketHistory) => void)[] = [];
  globalThis.fetch = async () => new Promise<Response>(resolve => calls.push(value => resolve(Response.json(value))));
  const current: ReturnType<typeof useLatestHistory>[] = [];
  function Probe({ id, instrument, active }: { id: number; instrument: string; active: boolean }) {
    current[id] = useLatestHistory(instrument, end, active);
    return null;
  }
  let view!: ReactTestRenderer;
  const screen = (instrument: string, active = true) => <>
    <Probe id={0} instrument={btc} active={active} />
    <Probe id={1} instrument={instrument} active={active} />
  </>;
  try {
    await act(async () => { view = create(screen(btc, false)); });
    assert.equal(calls.length, 0);
    await act(async () => { view.update(screen(btc)); });
    assert.equal(calls.length, 1);
    const sol = 'coin:solana';
    await act(async () => { view.update(screen(sol)); });
    await act(async () => { calls[0]!(data); });
    assert.equal(current[0]!.history?.instrument, btc);
    assert.equal(typeof current[1]!.history, 'undefined');
    await act(async () => { calls[1]!({ ...data, instrument: sol, coverage: 'partial' }); });
    assert.ok(current[1]!.history === null);
    await act(async () => { current[1]!.retry(); });
    await act(async () => { calls[2]!({ ...data, instrument: sol }); });
    assert.equal(calls.length, 3);
    const recovered: MarketHistory | null | undefined = current.at(1)?.history;
    assert.equal(recovered?.instrument, sol);
    assert.equal(current[0]!.history?.instrument, btc);
  } finally {
    await act(async () => view?.unmount());
    globalThis.fetch = original;
  }
});


test('horizontal inspection separates publication and quote, releases cleanly, and reader movement follows inspection', async () => {
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': { View: 'View', Pressable: 'Pressable', Text: 'Text', StyleSheet: { create: (s: unknown) => s } },
    'react-native-svg': { default: 'Svg', Circle: 'Circle', Path: 'Path', Rect: 'Rect', Stop: 'Stop',
      Defs: 'Defs', ClipPath: 'ClipPath', LinearGradient: 'LinearGradient' },
    '../latest-time': time,
    '../feed-format': { formatFeedUsd: (v: number) => '$' + v },
    '../inline-replay': { timeMs },
    '../latest-market': { ...market, useLatestHistory: () => ({ history: data }) },
  };
  const source = readFileSync(new URL('./components/LatestMarket.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } });
  const loaded = {} as typeof import('./components/LatestMarket');
  runInNewContext(outputText, { React, exports: loaded, require: (id: string) => mocks[id] });
  const items = [post, { ...post, id: 'old', publishedAt: when(24) }];
  let selected = 0;
  let view!: ReactTestRenderer;
  const props = { items, index: 0, endMs: end, active: true, onSelect: (i: number) => { selected = i; } };
  const slider = () => view.root.findByProps({ accessibilityRole: 'adjustable' }).props;
  const event = (x: number, y = 0) => ({ nativeEvent: { locationX: x, pageX: x, pageY: y } });
  const text = () => view.root.findAllByType('Text' as never)
    .flatMap(node => node.children.filter(c => typeof c === 'string')).join('');
  await act(async () => { view = create(<loaded.LatestMarket {...props} />); });
  assert.match(text(), /\$49.*4800.00%/);
  assert.match(text(), /48h/);
  assert.doesNotMatch(text(), /Powered by/i);
  slider().onTouchStart(event(290));
  assert.equal(slider().onMoveShouldSetResponder(event(290, 40)), false);
  slider().onTouchStart(event(290));
  assert.equal(slider().onMoveShouldSetResponder(event(160)), true);
  await act(async () => slider().onResponderGrant(event(160)));
  assert.equal(selected, 1);
  assert.match(text(), /\$25/);
  assert.doesNotMatch(text(), /%/);
  await act(async () => slider().onResponderTerminate());
  assert.match(text(), /\$49.*4800.00%/);
  await act(async () => view.update(<loaded.LatestMarket {...props} detail />));
  assert.match(text(), /\+32.43%/);
  assert.match(text(), /48h/);
  assert.doesNotMatch(text(), /Powered by/i);
  await act(async () => slider().onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }));
  assert.match(text(), /\+29.73%/);
  slider().onTouchStart(event(160));
  await act(async () => slider().onTouchEnd(event(160)));
  assert.match(text(), /\$25.*predates/);
  assert.doesNotMatch(text(), /%/);
  // Android ScrollView may deliver only raw touches, with no responder grant.
  slider().onTouchStart(event(160));
  await act(async () => slider().onTouchMove(event(236)));
  assert.match(text(), /\$37.*First hourly close/);
  await act(async () => slider().onTouchEnd(event(312)));
  assert.match(text(), /\$49.*\+32.43%/);
  slider().onTouchStart(event(312));
  await act(async () => slider().onTouchMove(event(310, 30)));
  await act(async () => slider().onTouchEnd(event(160, 50)));
  assert.match(text(), /\$49.*\+32.43%/);
  slider().onTouchStart(event(312));
  await act(async () => slider().onResponderGrant(event(236)));
  await act(async () => slider().onResponderRelease(event(160)));
  await act(async () => slider().onTouchEnd(event(160)));
  assert.match(text(), /\$25.*predates/);
  await act(async () => view.unmount());
});
