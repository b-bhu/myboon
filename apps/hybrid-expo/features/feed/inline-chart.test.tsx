import { creditFixture } from '../../components/market-credit.fixture';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { FEED_TOKENS } from './feed-tokens';
import { formatFeedUsd } from './feed-format';
import { formatSignedPercent } from './feed-mosaic';
import { activityThrough, type ReplayLine } from './inline-replay';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Render the chart with the real price, comparison and activity logic.
const mocks: Record<string, unknown> = {
  react: React,
  'react-native': {
    View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: (styles: unknown) => styles },
    PanResponder: { create: (panHandlers: unknown) => ({ panHandlers }) },
  },
  'react-native-svg': { default: 'Svg', Circle: 'Circle', Path: 'Path' },
  '../feed-design': { FEED_TOKENS, monoFontFamily: () => 'mono' },
  '../feed-format': { formatFeedUsd },
  '../feed-mosaic': { formatSignedPercent },
  '../inline-replay': { activityThrough },
};
const source = readFileSync(fileURLToPath(new URL('./components/inline-chart.tsx', import.meta.url).href), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
} });
const loaded = {} as typeof import('./components/inline-chart');
runInNewContext(outputText, { React, exports: loaded, require: (id: string) => id === '@/components/MarketCredit' ? creditFixture() : mocks[id] });
const { InlineChart, PreviewPlaceholder } = loaded;

const time = (h: number) => new Date(Date.UTC(2025, 0, 1, h)).toISOString();
function line(key: string, closes: number[]): ReplayLine {
  const interval = { currency: 'USD', interval: '1h', from: time(0), to: time(closes.length) } as const;
  const instrument = 'solana:pool:' + key;
  const points = closes.map((close, i) => ({ close, time: time(i + 1), volume: null }));
  const history = { ...interval, points, instrument, coverage: 'complete', attribution: 'Data by Coingecko API', asOf: interval.to } as const;
  return {
    asset: { assetKey: key, name: key, symbol: key, displaySymbol: key.toUpperCase(), instrumentId: instrument, actions: [], chart: { ...interval, kind: 'market' } },
    history,
    activity: { ...history, buckets: points.map((p, i) => ({ time: p.time, volumeUsd: 4 * i, tradeCount: i,
      buyVolumeUsd: 3 * i, sellVolumeUsd: i })) },
  };
}
const content = (view: ReactTestRenderer) => view.root.findAllByType('Text' as never)
  .flatMap(node => node.children.filter(child => typeof child === 'string')).join('');

test('pending previews reserve the plot and time axis without fabricating a trace or quote', async () => {
  let view!: ReactTestRenderer;
  const a = line('alpha', [1, 2, 3]);
  await act(() => { view = create(<PreviewPlaceholder asset={a.asset} />); });
  assert.match(content(view), /ALPHA \/ USD.*3H.*Jan 1 00:00.*Jan 1 03:00/);
  assert.doesNotMatch(content(view), /\$|%/);
  assert.equal(view.root.findAllByType('Svg' as never).length, 0);
  const height = view.root.findAllByType('View' as never).find(v => v.props.style?.paddingVertical)?.props.style.height;
  assert.ok(height);
  await act(() => view.update(<InlineChart lines={[a]} index={2} />));
  assert.equal(view.root.findByType('Svg' as never).props.height, height);
  await act(() => view.update(<PreviewPlaceholder asset={line('single', [1]).asset} />));
  assert.equal(view.root.findAllByType('View' as never).some(v => v.props.style?.height === height), true);
  await act(() => view.unmount());
});

test('a shared credit follows visible market data and keeps timestamps and fallback labels', async () => {
  const { MarketCredit, MarketCreditScope, MarketCreditSummary } = creditFixture();
  const screen = (heatmap: string, sentiment: boolean) => <MarketCreditScope>
    <MarketCredit style={{}} sources={heatmap} detail="10:41 PM" />
    {sentiment && <MarketCredit style={{}} sources="CoinGecko" />}
    <MarketCreditSummary style={{}} />
  </MarketCreditScope>;
  let view!: ReactTestRenderer;
  await act(() => { view = create(screen('CoinGecko', true)); });
  const credits = () => view.root.findAllByProps({ children: 'Powered by CoinGecko API' });
  assert.equal(credits().length, 1);
  assert.equal(credits()[0].props.onPress, undefined);
  assert.match(content(view), /10:41 PM/);
  await act(() => view.update(screen('Jupiter', true)));
  assert.equal(credits().length, 1);
  assert.match(content(view), /Jupiter/);
  await act(() => view.update(screen('Jupiter', false)));
  assert.equal(credits().length, 0);
  await act(() => view.unmount());
});

test('compact preview shows the period, display ticker, change and source, with no replay button', async () => {
  let view!: ReactTestRenderer;
  await act(() => { view = create(<InlineChart lines={[line('alpha', [10, 11, 12])]} index={2} />); });
  assert.match(content(view), /ALPHA \/ USD.*\+20.00%.*2H.*UTC.*Powered by CoinGecko API/);
  assert.doesNotMatch(content(view), /Market context/);
  assert.equal(view.root.findAllByProps({ accessibilityRole: 'link' }).length, 0);
  assert.equal(view.root.findByProps({ children: 'Powered by CoinGecko API' }).props.onPress, undefined);
  assert.equal(view.root.findAllByProps({ accessibilityRole: 'button' }).length, 0);
  assert.equal(view.root.findByType('Circle' as never).props.fill, FEED_TOKENS.colors.accent);
  await act(() => view.unmount());
});

test('BTC before update spans exactly 24 hours and suppresses unsupported activity even if supplied', async () => {
  const btc = line('bitcoin', [47464, ...Array(22).fill(45000), 44411]);
  const opening = { time: time(0), close: 47430 };
  btc.asset.displaySymbol = 'BTC';
  btc.asset.instrumentId = 'coin:bitcoin';
  btc.history = { ...btc.history, instrument: 'coin:bitcoin', opening,
    points: [{ ...opening, volume: null }, ...btc.history.points] };
  let view!: ReactTestRenderer;
  await act(() => { view = create(<InlineChart lines={[btc]} index={24} inspect={() => {}} />); });
  assert.match(content(view), /BTC \/ USD.*24H.*-6.37%.*Jan 1 00:00.*Jan 2 00:00/);
  assert.doesNotMatch(content(view), /-6.43%|Volume|Trades|Buy|Sell|Classified USD|unavailable/);
  await act(() => view.unmount());
});

test('one dated close cannot invent a change, trend, ratio or playback', async () => {
  let view!: ReactTestRenderer;
  await act(() => { view = create(<InlineChart lines={[line('a', [20])]} index={0} inspect={() => assert.fail()} play={assert.fail} />); });
  assert.match(content(view), /\$20.00.*Jan 1, 2025 · 01:00 UTC.*Volume \$0.00.*Trades 0/);
  assert.doesNotMatch(content(view), /%|Replay|NaN|unavailable|Buy|Sell/);
  assert.equal(view.root.findAllByType('Svg' as never).length, 0);
  assert.equal(view.root.findAllByType('Pressable' as never).length, 0);
  await act(() => view.unmount());
});

test('Replay describes cumulative coverage through the cursor and leaves transient errors to Retry', async () => {
  let view!: ReactTestRenderer;
  const a = line('a', [20, 21, 22]);
  const activity = a.activity!;
  const render = (index: number) => <InlineChart lines={[a]} index={index} inspect={() => {}} />;
  a.activity = undefined;
  await act(() => { view = create(render(2)); });
  assert.doesNotMatch(content(view), /unavailable|Only volume/);
  a.activity = { ...activity, coverage: 'partial', buckets: activity.buckets.map((bucket, i) =>
    i === 1 ? { ...bucket, coverage: 'volume' } : { ...bucket }) };
  await act(() => view.update(render(2)));
  assert.match(content(view), /Volume \$12/);
  assert.doesNotMatch(content(view), /Trades|Buy|Sell|—/);
  a.activity.buckets[0]!.coverage = 'unavailable';
  await act(() => view.update(render(2)));
  assert.doesNotMatch(content(view), /Volume|Trades|Buy|Sell|unavailable/);
  a.activity = activity;
  await act(() => view.update(render(2)));
  assert.doesNotMatch(content(view), /unavailable|Only volume/);
  assert.match(content(view), /Trades 3.*Buy 75.0%/);
  await act(() => view.unmount());
});

test('comparison normalizes visible history and steps both series with one accessible cursor', async () => {
  let view!: ReactTestRenderer;
  const a = line('a', [10, 12, 999]), b = line('b', [100, 90, 999]);
  b.activity = null;
  const selected: number[] = [];
  await act(() => { view = create(<InlineChart lines={[a, b]} index={1} reduced inspect={i => selected.push(i)} play={assert.fail} />); });
  assert.match(content(view), /A \/ USD.*\+20.00%.*Trades 1.*Buy 75.0%.*Sell 25.0%.*B \/ USD.*-10.00%/);
  assert.doesNotMatch(content(view), /B \/ USD.*(Volume|Trades|unavailable)/);
  assert.doesNotMatch(content(view), /999|Play/);
  const traces = view.root.findAllByProps({ strokeWidth: 2 });
  assert.equal(traces.length, 2);
  assert.equal(traces[0].props.d.split('L')[0], traces[1].props.d.split('L')[0]);
  for (const trace of traces) assert.equal(trace.props.d.split('L').length, 2);
  const slider = view.root.findByProps({ accessibilityRole: 'adjustable' });
  for (const actionName of ['decrement', 'increment']) slider.props.onAccessibilityAction({ nativeEvent: { actionName } });
  slider.props.onPanResponderMove({ nativeEvent: { locationX: 160 } });
  slider.findByType('Pressable' as never).props.onPress({ nativeEvent: { locationX: 315 } });
  assert.deepEqual(selected, [0, 2, 1, 2]);
  await act(() => view.update(<InlineChart lines={[a, b]} index={0} inspect={() => {}} />));
  assert.match(content(view), /A \/ USD.*0.00%.*B \/ USD.*0.00%/);
  await act(() => view.unmount());
});

test('reduced replay starts on the prior close at its observed time, with no future activity', async () => {
  let view!: ReactTestRenderer;
  const a = line('a', [60, 999]);
  const baseline = { time: time(0), close: 55 };
  a.history = { ...a.history, baseline, points: [{ ...baseline, volume: null }, ...a.history.points] };
  const render = (index: number) => <InlineChart lines={[a]} index={index} reduced
    inspect={i => view.update(render(i))} play={() => view.update(render(0))} />;
  await act(() => { view = create(render(2)); });
  const press = (label: string) => view.root.findAllByType('Pressable' as never)
    .find(button => button.findAllByType('Text' as never).some(node => node.children.join('') === label))!.props.onPress();
  await act(() => { press('Replay'); });
  assert.match(content(view), /\$55.00.*Last close before update · Jan 1, 2025 · 00:00 UTC/);
  assert.match(content(view), /0.00%/);
  assert.doesNotMatch(content(view), /999|\$60|Play/);
  assert.equal(view.root.findAllByProps({ strokeWidth: 2 }).length, 0);
  await act(() => { press('Next'); });
  assert.match(content(view), /\$60.00.*Trades 0/);
  await act(() => { press('Previous'); });
  assert.match(content(view), /\$55.00/);
  assert.doesNotMatch(content(view), /Volume|Trades|Buy|Sell/);
  await act(() => view.unmount());
});
