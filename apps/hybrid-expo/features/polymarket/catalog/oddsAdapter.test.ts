import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { priceGeometry } from '@/features/charts/price-chart.geometry';
import type { MarketPoint } from '@/features/charts';
import { navigationFixture } from '../navigationSession.fixture';
import { client } from './client';
import { appendObservation, change, oddsWindow, partial, percent, type OddsRange } from './oddsAdapter';
import { mountedOdds } from './oddsAdapter.fixture';
import { fetchOddsHistory } from './reads';
import type { OddsAsset, OddsStream } from './selectionHistory';
import { emptyMarketState } from './stream';

const start = Date.UTC(2026, 11, 29, 19, 30);
const end = start + 300_000;
const sample = (timeMs: number, value: number) => ({ timeMs, value });
const asset: OddsAsset = { version: 'v2', conditionId: 'condition', assetId: '11', live: true, label: 'Liverpool', color: 'green' };
const next = { ...asset, assetId: '22', label: 'Draw' };
const clock = { Date: class extends Date { static now() { return end; } } };
const live = (): OddsStream => ({ ...emptyMarketState(), status: 'live', snapshots: 1 });

test('SDK requests use seconds for each real range and a historic 5m window, and V2 retains milliseconds', async t => {
  const read = t.mock.method(client, 'listPriceHistory', () => (async function* () {
    yield { items: [
      { timestamp: start + 60_000, price: '0.42' }, { timestamp: start, price: '0' },
      { timestamp: start - 1, price: '0.7' }, { timestamp: start + 1, price: '1.001' },
      { timestamp: end, price: '0.33' }, { timestamp: start + 3, price: ' ' },
    ] };
    yield { items: [{ timestamp: end - 1, price: '1' }, { timestamp: start + 60_000, price: '0.45' }] };
  })());
  const { signal } = new AbortController();
  const expired = oddsWindow('1D', end + 30 * 86400_000, { start, end });
  assert.deepEqual(await fetchOddsHistory('11', expired, signal), [
    sample(start, 0), sample(start + 60_000, .45), sample(end - 1, 1),
  ]);
  assert.deepEqual(read.mock.calls[0].arguments[0], { assetId: '11', start: start / 1000, end: end / 1000, bucketSeconds: 60 });
  assert.equal(read.mock.calls[0].arguments[1]?.signal, signal);
  const future = oddsWindow('1H', start - 1, { start, end });
  assert.deepEqual(await fetchOddsHistory('11', future, signal), []);
  assert.equal(read.mock.callCount(), 1);
  for (const [name, seconds, bucketSeconds] of [
    ['1H', 3600, 60], ['6H', 21600, 180], ['1D', 86400, 600], ['1W', 604800, 3600],
  ] as const) {
    await fetchOddsHistory('22', oddsWindow(name, end + 20 * 86400_000, undefined, end), signal);
    assert.deepEqual(read.mock.calls.at(-1)!.arguments[0],
      { assetId: '22', start: end / 1000 - seconds, end: end / 1000, bucketSeconds });
  }
});

test('observations are bounded, sparse intervals are partial and an older tick cannot rewrite a newer price', () => {
  const window = oddsWindow('1H', end, { start, end });
  const full = Array.from({ length: 5 }, (_, i) => sample(start + i * 60_000, i / 4));
  assert.equal(partial(full, window), false);
  assert.equal(partial([full[0], full[4]], window), true);
  const newer = appendObservation(full, sample(end - 2, .35), window);
  for (const point of [sample(start + 1, .99), sample(end - 2, 1), sample(end - 1, -1), sample(end, .8)]) {
    assert.equal(appendObservation(newer, point, window), newer);
  }
  assert.equal(newer.at(-1)?.value, .35);
  assert.deepEqual([-.1, 0, .1234, 1, 1.01].map(percent), ['', '0%', '12.34%', '100%', '']);
  assert.equal(change(.65, .78), '-13 pp');
});

async function mount(t: TestContext, read: typeof fetchOddsHistory, renderSvg = false) {
  const f = navigationFixture();
  const harness = mountedOdds(f, read, clock);
  const svg = { __esModule: true, default: 'Svg', Path: 'Path', Line: 'Line', Circle: 'Circle', Rect: 'Rect', Text: 'Label' };
  const component = renderSvg ? harness.load(f.load('components/MultiLineChart.tsx', {
    'react-native-svg': svg,
  }).MultiLineChart) : harness.component;
  const props = { assets: [asset], stream: live(), range: '1H' as OddsRange, attempt: 0,
    round: undefined as { start: number; end: number } | undefined };
  let tree!: ReactTestRenderer;
  const render = async () => act(async () => {
    const el = React.createElement(component.OddsHistory, props);
    if (tree) tree.update(el);
    else tree = create(el);
  });
  await render();
  t.after(async () => {
    await act(async () => tree.unmount());
    assert.equal(harness.handlers.size, 0);
  });
  const label = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityLabel }).props;
  const text = () => JSON.stringify(tree.toJSON());
  const chart = () => tree.root.findByType('OddsChart' as never).props;
  return { f, harness, props, tree, render, label, text, chart };
}

test('mounted shared V2 preserves endpoints, signed readout, adjustable navigation and release to latest', async t => {
  const points = [sample(end - 120_000, 1), sample(end - 60_000, .72), sample(end, 0)];
  const h = await mount(t, async () => points);
  const chart = h.chart();
  assert.equal(chart.preset, 'v2');
  assert.equal(chart.series.kind, 'points');
  assert.equal(chart.clearInspectionOnRelease, true);
  assert.deepEqual(Array.from(chart.includePrices), [0, 1]);
  const plot = priceGeometry(chart.series.data, { start: 0, end: 3 }, 300, 186, 50, 12, null,
    undefined, 1, undefined, { includePrices: chart.includePrices })!;
  assert.ok(plot.yForValue(0) > plot.yForValue(1));
  assert.equal(chart.formatAxisPrice(-.01), '');
  const value = () => h.label('Probability history').accessibilityValue.text;
  assert.match(value(), /Liverpool   0%   -100 pp/);
  await act(() => chart.onPointSelectionChange(points[1]));
  assert.match(value(), /Inspecting.*19:34:00 UTC.*72%   -28 pp/);
  await act(() => chart.onPointSelectionChange(null));
  assert.match(value(), /Latest sample.*19:35:00 UTC.*0%/);
  const adjust = (actionName: string) => act(() => h.label('Probability history').onAccessibilityAction({ nativeEvent: { actionName } }));
  await adjust('decrement');
  assert.match(value(), /72%/);
  await adjust('decrement');
  assert.match(value(), /100%/);
  await adjust('activate');
  assert.match(value(), /Latest sample.*-100 pp/);
  assert.equal(h.props.assets[0].assetId, '11');
});

test('comparison splits gaps and reports missing sides at the exact crosshair rather than a nearby price', async t => {
  const a = [sample(start, 0), sample(start + 60_000, .2), sample(start + 240_000, .7), sample(end, 1)];
  const b = [sample(start, .2), sample(start + 120_000, .4), sample(end, .1)];
  const h = await mount(t, async id => id === '11' ? a : b, true);
  h.props.assets = [asset, next];
  await h.render();
  const paths = h.tree.root.findAllByType('Path' as never);
  assert.equal(paths.length, 2);
  assert.equal(paths[0].props.d.match(/M/g).length, 2);
  const overlay = h.tree.root.find(n => !!n.props.onTouchMove);
  await act(() => overlay.props.onTouchStart({ nativeEvent: { locationX: 76 } }));
  assert.match(h.text(), /Liverpool   20%   \+20 pp/);
  assert.match(h.text(), /Draw   No sample at this time/);
  await act(() => overlay.props.onTouchMove({ nativeEvent: { locationX: 128 } }));
  assert.match(h.text(), /Liverpool   No sample at this time/);
  assert.match(h.text(), /Draw   40%/);
  await act(() => overlay.props.onTouchEnd());
  assert.match(h.text(), /Latest sample/);
  assert.match(h.text(), /Partial history/);
});

test('a late SDK reply cannot cross range, asset version, round or foreground boundaries', async t => {
  const requests: { signal: AbortSignal; resolve: (p: MarketPoint[]) => void }[] = [];
  const h = await mount(t, (_, __, signal) => new Promise(resolve => { requests.push({ signal, resolve }); }));
  assert.match(h.text(), /Loading odds history/);
  h.props.range = '1W';
  await h.render();
  h.props.assets = [{ ...asset, version: 'v1' }];
  await h.render();
  h.props.assets = [next];
  h.props.round = { start, end };
  await h.render();
  h.props.round = { start: start - 300_000, end: start };
  await h.render();
  await act(() => h.harness.change('background'));
  assert.equal(requests.length, 5);
  assert.ok(requests.every(r => r.signal.aborted));
  await act(() => h.harness.change('active'));
  await act(async () => requests.at(-1)!.resolve([sample(start - 1, .67)]));
  await act(async () => requests[0].resolve([sample(start - 1, .12)]));
  assert.match(h.text(), /Draw   67%/);
  assert.doesNotMatch(h.text(), /Liverpool|12%/);
  assert.equal(h.harness.handlers.size, 1);
});

test('transparent reconnects refresh in place, degraded ticks are discarded, and resolved history stays readable', async t => {
  let reads = 0;
  let fail = false;
  const h = await mount(t, async () => {
    reads++;
    if (fail) throw Error('offline');
    return [sample(end - 60_000, .3)];
  });
  const tick = async (t: number, p: number) => {
    h.props.stream = { ...h.props.stream, priceTimes: { '11': t }, prices: { '11': p } };
    await h.render();
  };
  await tick(end, .84);
  await tick(end - 1, .32);
  await tick(end, .49);
  assert.match(h.text(), /Liverpool   84%/);
  assert.equal(h.chart().series.data.length, 2);
  assert.equal(reads, 1);
  h.props.stream.snapshots++;
  await h.render();
  assert.equal(reads, 2);
  h.props.stream.status = 'degraded';
  fail = true;
  await tick(end, .99);
  assert.match(h.text(), /Stale/);
  assert.match(h.text(), /load history/);
  assert.match(h.text(), /Liverpool   84%/);
  fail = false;
  h.props.stream = live();
  await h.render();
  assert.equal(reads, 4);
  assert.equal(h.harness.handlers.size, 1);
  await act(() => h.harness.change('background'));
  await act(() => h.harness.change('active'));
  assert.equal(reads, 5);
  h.props.stream.closed = ['11'];
  h.props.stream.status = 'idle';
  await tick(end, .98);
  assert.equal(reads, 6);
  assert.doesNotMatch(h.text(), /Stale|98%/);
  h.f.screenFocused = false;
  await h.render();
  assert.equal(h.harness.handlers.size, 0);
  h.f.screenFocused = true;
  await h.render();
  assert.equal(reads, 7);
  assert.equal(h.harness.handlers.size, 1);
});

test('empty, failed, thin and recovered histories are distinct and retry only reads', async t => {
  let count = 0;
  const h = await mount(t, async () => {
    if (++count === 1) return [];
    if (count === 2) throw Error('offline');
    return [sample(end, 1)];
  });
  assert.match(h.text(), /No odds history/);
  const retry = async () => act(async () => h.label('Retry odds history').onPress());
  await retry();
  assert.match(h.text(), /load history/);
  assert.doesNotMatch(h.text(), /No odds history/);
  await retry();
  assert.match(h.text(), /Too few observations/);
  assert.match(h.text(), /Liverpool   100%/);
  assert.equal(count, 3);
});

test('underlying price scrub uses the observed USDT series only, including signed change and gaps', async () => {
  const f = navigationFixture();
  const { CycleChart } = f.load('components/CycleChart.tsx', {
    'react-native-svg': { __esModule: true, default: 'Svg', Path: 'Path', Line: 'Line', Circle: 'Circle', Rect: 'Rect', Text: 'Label' },
  });
  let tree!: ReactTestRenderer;
  await act(() => {
    tree = create(React.createElement(CycleChart, {
      current: [{ t: end - 1, p: 80100 }, { t: start, p: 80000 }, { t: end, p: 90000 }], previous: [],
      unit: 'USDT', sampleMs: 1000, roundStart: start, roundEnd: end, targetPrice: null, formatPrice: String,
    }));
  });
  try {
    const read = () => tree.root.findByProps({ accessibilityLabel: 'Round price chart' }).props.accessibilityValue.text;
    assert.match(read(), /80100 USDT.*\+100/);
    assert.doesNotMatch(read(), /%|90000/);
    const scrub = tree.root.find(n => !!n.props.onTouchStart);
    await act(() => scrub.props.onTouchStart({ nativeEvent: { locationX: 4 } }));
    assert.match(read(), /80000 USDT/);
    await act(() => scrub.props.onTouchEnd());
    assert.match(read(), /80100 USDT/);
    assert.match(JSON.stringify(tree.toJSON()), /Partial price history/);
  } finally {
    await act(() => tree.unmount());
  }
});
