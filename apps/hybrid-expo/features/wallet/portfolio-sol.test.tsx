import { URL } from 'node:url';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as history from './token-history';
import * as coverage from './value-history';
import * as types from './wallet.types';
import * as scrubber from '../../components/ui/useTimeScrubber';
import { computeWalletTotals, portfolioSources } from './wallet.totals';
import { usd } from './app-view/phoenix-top';
import type { MarketHistory } from '@myboon/shared/market-data';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const now = Date.parse('2026-12-22T15:59:59Z');
const prefix = '/market/history?instrument=coin%3Asolana';
const cases = [
  ['1D', '1h', '2026-12-21T14', 25],
  ['1W', '1h', '2026-12-15T14', 169],
  ['1M', '1h', '2026-11-22T14', 721],
  ['3M', '1d', '2026-09-22T00', 91],
  ['1Y', '1d', '2025-12-21T00', 366],
] as const;
const all = prefix + '&currency=USD&range=all';
test('public SOL requests include only the exact UTC close window and comparison baseline', () => {
  for (const [period, interval, from, count] of cases) {
    const to = interval === '1h' ? '2026-12-22T15' : '2026-12-22T00';
    const request = history.solRequest(period, now);
    assert.equal(
      request.path,
      prefix +
        '&interval=' +
        interval +
        '&currency=USD&from=' +
        from +
        '%3A00%3A00.000Z&to=' +
        to +
        '%3A00%3A00.000Z',
    );
    assert.equal(request.window.count, count);
  }
  assert.equal(history.solRequest('All', now).path, all);
});
function candles(prices: number[], daily = false): MarketHistory {
  const from = daily ? '2026-12-18T00:00:00Z' : '2026-12-21T14:00:00Z';
  const to = daily ? '2026-12-22T00:00:00Z' : '2026-12-22T15:00:00Z';
  return {
    instrument: 'coin:solana',
    currency: 'USD',
    interval: daily ? '1d' : '1h',
    from,
    to,
    asOf: to,
    coverage: 'complete',
    attribution: 'CoinGecko',
    points: prices.map((close, i) => ({
      close,
      time: i === 0 ? new Date(Date.parse(from) + (daily ? 86400000 : 3600000)).toISOString() : to,
      volume: null,
    })),
  };
}
test('internal and endpoint gaps, flat, unpriced baseline, and malformed closes', () => {
  const series = (data: MarketHistory) => history.solSeries(data, history.solRequest('All', now));
  const down = series(candles([100, 90], true));
  assert.deepEqual(
    down.grid.map((p) => p.value),
    [100, null, null, 90],
  );
  assert.equal(down.change?.toFixed(2), '-10.00');
  assert.equal(series(candles([10, 10], true)).change, 0);
  assert.equal(series(candles([0, 10], true)).change, null);
  assert.equal(series(candles([10], true)).change, null);
  const missing = candles([100, 105]);
  missing.points.shift();
  assert.equal(history.solSeries(missing, history.solRequest('1D', now)).change, null);
  assert.throws(() => series(candles([NaN], true)));
  assert.throws(() => series(candles([100])));
});
const source = (valueUsd: number) => ({
  valueUsd,
  status: 'resolved' as const,
  resolvedAt: now,
  detail: null,
  error: null,
});
const accounts = {
  spot: source(0),
  meteora: source(1000),
  phoenix: source(470.28),
  polymarket: source(70),
  pacifica: source(999),
};
test('deposit and Solana isolation exclude legacy funds even if supplied', () => {
  const total = (sol: string | null, deposit: string | null) =>
    computeWalletTotals(portfolioSources(accounts, sol, deposit));
  assert.equal(total('sol', 'deposit').totalUsd, 1540.28);
  assert.equal(total(null, 'deposit').totalUsd, 70);
  assert.equal(total(null, null).totalUsd, null);
  assert.deepEqual(Object.keys(total('sol', 'deposit').mix), ['spot', 'meteora', 'phoenix', 'polymarket']);
});

// Run the chart, request subscription, scrubbing hook and overview together.
// Replace network transport and native drawing only.
test('public chart survives privacy, scrub, delayed range, 404, retry, stale and empty responses', async () => {
  const requests: { path: string; signal: AbortSignal; reply: (response: Response) => void }[] = [];
  const mocks: Record<string, unknown> = {
    react: React,
    '../token-history': history,
    './token-history': history,
    '../value-history': coverage,
    '../wallet.types': types,
    '@/components/ui/useTimeScrubber': scrubber,
    '../app-view/phoenix-top': { usd },
    '@/features/swap/swap.theme': { swapTheme: {} },
    '@/components/MarketCredit': { MarketCredit: 'Credit' },
    './ChainMarks': {},
    '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
    '@/components/ui/RollingNumber': { default: 'Number' },
    '@/components/ui/SegmentedControl': { default: 'Periods' },
    'react-native': {
      StyleSheet: { hairlineWidth: 1 },
      Text: 'Text',
      View: 'View',
      Pressable: 'Button',
      useWindowDimensions: () => ({ height: 844, width: 320, fontScale: 1 }),
    },
    'react-native-reanimated': {
      default: { View: 'View' },
      useAnimatedStyle: () => ({}),
      useDerivedValue: () => ({ value: 0 }),
      useReducedMotion: () => false,
    },
    'react-native-svg': {
      default: 'Svg',
      SvgXml: 'Logo',
      Defs: 'Defs',
      LinearGradient: 'Gradient',
      Stop: 'Stop',
      Path: 'Path',
      Circle: 'Circle',
      Line: 'Line',
    },
    './WalletRead': { s: {}, Action: 'Action', Coverage: 'Coverage' },
    '@/lib/api': {
      resolveApiBaseUrl: () => '',
      fetchWithTimeout: (path: string, { signal }: { signal: AbortSignal }) =>
        new Promise<Response>((reply) => requests.push({ path, signal, reply })),
    },
  };
  function load(file: string) {
    const exports: Record<string, React.ComponentType<Record<string, unknown>>> = {};
    const js = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
    runInNewContext(js, {
      exports,
      React,
      Date: class extends Date {
        static now() {
          return now;
        }
      },
      AbortController,
      require: (key: string) => mocks[key],
    });
    return exports;
  }
  mocks['../feed/use-replay'] = load('../feed/use-replay.ts');
  mocks['../useSolPrice'] = load('./useSolPrice.ts');
  mocks['./WalletChart'] = load('./components/WalletChart.tsx');
  const component = load('./components/PortfolioOverview.tsx').PortfolioOverview;
  const walletSources = portfolioSources(accounts, 'sol', null);
  const render = (hidden = false, refreshKey = 0) =>
    React.createElement(component, {
      walletSources,
      totals: computeWalletTotals(walletSources),
      active: true,
      hidden,
      refreshKey,
      scroll: { value: 0 },
      holdings: { data: { items: [], gaps: [], asOf: '2026-12-22' } },
    });
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(render());
  });
  const text = () => JSON.stringify(tree.toJSON());
  const period = async (p: string) => {
    await act(async () => tree.root.findByType('Periods' as never).props.onValueChange(p));
  };
  const respond = async (response: Response, index = requests.length - 1) => {
    await act(async () => requests[index].reply(response));
  };
  const retry = () => act(async () => tree.root.findByType('Action' as never).props.onPress());
  assert.match(text(), /Loading SOL price/);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, history.solRequest('1D', now).path);
  const day = candles([100, 105]);
  day.points.splice(1, 0, { time: '2026-12-21T21:00:00Z', close: 98, volume: null });
  await respond(Response.json(day));
  assert.match(text(), /\$1,470\.28/);
  assert.match(text(), /\+5\.00%/);
  const plot = tree.root.findByProps({ accessibilityRole: 'adjustable' });
  assert.match(plot.props.accessibilityLabel, /105/);
  await act(async () => plot.props.onResponderGrant({ nativeEvent: { locationX: 0.5 } }));
  assert.match(text(), /Gap/);
  assert.match(text(), /1,470/);
  await act(async () => plot.props.onResponderMove({ nativeEvent: { locationX: 0.25 } }));
  assert.match(text(), /98\.00/);
  assert.match(text(), /-2\.00%/);
  assert.match(text(), /1,470/);
  await act(async () => plot.props.onResponderTerminate());
  assert.match(text(), /\+5\.00%/);
  await act(async () => tree.update(render(true)));
  assert.doesNotMatch(text(), /1,470/);
  assert.match(text(), /105\.00/);
  assert.equal(requests.length, 1);
  await period('1W');
  await period('All');
  assert.equal(requests[1].signal.aborted, true);
  assert.equal(requests[2].path, all);
  await respond(new Response('not found', { status: 404 }));
  await respond(Response.json(candles([100, 110])), 1);
  assert.match(text(), /Couldn’t load SOL price/);
  await retry();
  await respond(Response.json(candles([100, 90], true)));
  assert.match(text(), /-10\.00%/);
  assert.match(text(), /#EF476F/);
  await act(async () => tree.update(render(true, 1)));
  await respond(Response.json({ code: 'offline' }, { status: 503 }));
  assert.match(text(), /Stale SOL price/);
  assert.match(text(), /90\.00/);
  await retry();
  await respond(Response.json(candles([100], true)));
  assert.doesNotMatch(text(), /10\.00%/);
  assert.match(text(), /100\.00/);
  await act(async () => tree.update(render(true, 2)));
  await respond(Response.json(candles([], true)));
  assert.match(text(), /No SOL prices available/);
  assert.ok(requests.every((r) => r.path.startsWith(prefix)));
  await act(async () => tree.unmount());
});
