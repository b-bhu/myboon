import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

import * as chart from '@/features/perps/phoenix.chart-adapter';
import * as format from '@/lib/format';
import { tokens } from '@/theme/tokens';
import type { ShortcutSection } from './types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const code = ts.transpileModule(readFileSync(new URL('./phoenix.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
}).outputText;

async function render(ids?: string[]) {
  const markets: { resolve: (rows: unknown[]) => void; reject: () => void }[] = [];
  const charts: { symbol: string; interval: string; count: number; signal: AbortSignal }[] = [];
  const routes: { pathname: string; params: { symbol: string } }[] = [];
  const mocks: Record<string, unknown> = {
    react: React,
    'expo-router': { useRouter: () => ({ push: (route: typeof routes[number]) => routes.push(route) }) },
    'react-native': {
      Platform: { OS: 'ios' }, Pressable: 'Button', Text: 'Text', View: 'View', StyleSheet: { create: (v: unknown) => v },
    },
    'react-native-svg': {
      __esModule: true, default: 'Svg', Defs: 'Defs', LinearGradient: 'Gradient', Stop: 'Stop', Polygon: 'Polygon', Polyline: 'Line',
    },
    '@/theme': { tokens },
    '@/components/TokenIcon': { TokenIcon: 'Icon' },
    '@/lib/format': format,
    '@/features/perps/phoenix.chart-adapter': chart,
    '@/features/perps/phoenix.api': {
      fetchPhoenixMarkets: () => new Promise<unknown[]>((resolve, reject) => markets.push({ resolve, reject })),
      fetchPhoenixCandles: async (symbol: string, interval: string, count: number, { signal }: { signal: AbortSignal }) => {
        charts.push({ symbol, interval, count, signal });
        if (symbol === 'BTC-PERP') throw new Error('No candles');
        return [3, 8, 6].map((close, time) => ({ time, open: close, high: close, low: close, close, volume: 1 }));
      },
    },
  };
  const exports = {} as typeof import('./phoenix');
  runInNewContext(code, { exports, React, AbortController, require: (id: string) => mocks[id] });
  let section!: ShortcutSection;
  function Screen({ active }: { active: boolean }) {
    section = exports.usePhoenixShortcuts(active);
    return section.render(ids ?? section.defaults);
  }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Screen, { active: false })); });
  const nodes = (type: string) => tree.root.findAllByType(type as never);
  return {
    markets, charts, routes, nodes, section: () => section,
    text: () => nodes('Text').map(node => node.props.children),
    focus: (active: boolean) => act(async () => tree.update(React.createElement(Screen, { active }))),
    close: () => act(async () => tree.unmount()),
  };
}

const sol = { symbol: 'SOL-PERP', markPrice: 83.84, change24h: -1.46 };
const btc = { symbol: 'BTC-PERP', markPrice: 81000, change24h: 2.1 };

test('only selected Phoenix rows load charts, keep the preset order and open the exact market', async () => {
  const ui = await render(['phoenix:BTC-PERP', 'phoenix:SOL-PERP', 'phoenix:OTHER']);
  assert.equal(ui.markets.length, 0);
  assert.deepEqual([...ui.section().defaults], ['phoenix:SOL-PERP', 'phoenix:BTC-PERP', 'phoenix:ETH-PERP']);
  await ui.focus(true);
  assert.equal(ui.section().loading, true);
  await act(async () => ui.markets[0].resolve([btc, { symbol: 'ETH-PERP' }, sol]));
  assert.deepEqual(ui.text(), ['SOL-PERP', '$83.84', '-1.46%', 'BTC-PERP', '$81,000', '+2.10%']);
  assert.deepEqual(ui.charts.map(c => [c.symbol, c.interval, c.count]), [['SOL-PERP', '30m', 48], ['BTC-PERP', '30m', 48]]);
  assert.deepEqual(ui.nodes('Line').map(line => line.props.points), ['0.00,29.00 50.00,4.00 100.00,14.00']);
  ui.nodes('Button')[1].props.onPress();
  assert.equal(ui.routes[0].pathname, '/markets/phoenix/[symbol]');
  assert.equal(ui.routes[0].params.symbol, 'BTC-PERP');
  await ui.focus(false);
  assert(ui.charts.every(c => c.signal.aborted));
  await ui.focus(true);
  assert.equal(ui.section().loading, false);
  assert.equal(ui.nodes('Button').length, 2);
  await ui.close();
});

test('ignores late market responses, retries failures and never substitutes prices or routes', async () => {
  const ui = await render();
  await ui.focus(true);
  await ui.focus(false);
  await act(async () => ui.markets[0].resolve([sol]));
  assert.equal(ui.nodes('Button').length, 0);
  await ui.focus(true);
  await act(async () => ui.markets[1].reject());
  assert.match(ui.section().error!, /unavailable/);
  await act(async () => ui.section().retry());
  await act(async () => ui.markets[2].resolve([{ ...sol, markPrice: null, change24h: null }, { ...btc, status: 'closed' }]));
  assert.equal(ui.section().error, undefined);
  assert.deepEqual(ui.text(), ['SOL-PERP', '—', '—', 'BTC-PERP', 'Retry', 'ETH-PERP', 'Retry']);
  await act(async () => ui.nodes('Button')[1].props.onPress());
  assert.equal(ui.routes.length, 0);
  assert.equal(ui.markets.length, 4);
  await ui.close();
});
