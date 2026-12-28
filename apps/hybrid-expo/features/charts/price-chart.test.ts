import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as paths from './market-chart.geometry';
import * as normalization from './market-chart.normalization';
import { tokens } from '@/theme/tokens';
import * as geometry from './price-chart.geometry';
import type { PriceChartProps } from './price-chart';

// Run the real React components and handlers with host stand-ins for native layout and SVG.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const modules: Record<string, unknown> = {
  react: React,
  'react-native': {
    Pressable: 'Button', ScrollView: 'Scroll', View: 'View', Text: 'Text', StyleSheet: { create: (v: unknown) => v },
    useWindowDimensions: () => ({ fontScale: 2 }),
  },
  'react-native-svg': {
    __esModule: true, default: 'Svg', ClipPath: 'ClipPath', G: 'Group', Defs: 'Defs',
    Path: 'Path', Line: 'Line', Text: 'Label', Rect: 'Rect',
  },
  './market-chart.geometry': paths,
  './market-chart.normalization': normalization,
  '@/theme/tokens': { tokens },
  './price-chart.geometry': geometry,
};
function compile(file: string) {
  return ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
}
const code = compile('./price-chart.tsx');
const components = {} as typeof import('./price-chart');
runInNewContext(code, { React, exports: components, require: (id: string) => modules[id] });
const { PriceChartPlot, PriceChartPanel } = components;
const data = Array.from({ length: 500 }, (_, i) => ({
  timeMs: i, open: i, high: i + 1, low: i - 1, close: i, volume: i,
}));
const base: PriceChartProps = {
  marketKey: 'A', seriesKey: 'same', accessibilityLabel: 'Price', mode: 'candles',
  series: { kind: 'candles', data }, formatTime: t => 'T' + t, formatPrice: v => String(v),
};

async function mount(element: React.ReactElement) {
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(element); });
  const nodes = (type: string) => tree.root.findAllByType(type as never);
  const buttons = (label: string) => nodes('Button').filter(n => n.props.accessibilityLabel === label);
  return {
    nodes, buttons,
    summaries: () => nodes('View').filter(n => n.props.accessibilityRole === 'image').map(n => n.props.accessibilityLabel),
    layout: (width: number) => act(async () => {
      for (const node of nodes('View')) node.props.onLayout?.({ nativeEvent: { layout: { width, height: 360 } } });
    }),
    press: (label: string) => act(async () => { buttons(label)[0].props.onPress(); }),
    update: (next: React.ReactElement) => act(async () => tree.update(next)),
    close: () => act(async () => tree.unmount()),
  };
}

test('MC1517-01/04/07/08 independent panels zoom, resize, reset and disable at both limits', async () => {
  const app = await mount(React.createElement('Pair', {},
    React.createElement(PriceChartPanel, base), React.createElement(PriceChartPanel, base)));
  assert.equal(app.nodes('Svg').length, 0);
  await app.layout(390);
  assert.equal(app.nodes('Button').length, 6);
  assert.ok(app.buttons('Zoom out')[0].props.disabled);
  for (const start of [476, 483, 488, 492]) {
    await app.press('Zoom in');
    assert.match(app.summaries()[0], new RegExp('T' + start + ', T499'));
    assert.match(app.summaries()[1], /T466, T499/);
  }
  assert.equal(app.buttons('Zoom in')[0].props.onPress, undefined);
  await app.press('Zoom out');
  await app.layout(0);
  assert.equal(app.nodes('Svg').length, 0);
  for (const width of [320, 375, 390, 430]) {
    await app.layout(width);
    assert.match(app.summaries()[0], /T488, T499/);
    assert.ok(app.nodes('Label').every(n => n.props.x >= 0 && n.props.x < width));
  }
  await app.press('Reset chart');
  assert.match(app.summaries()[0], /T466, T499/);
  await app.close();
});

test('MC1517-06 retained error, one retry, quote removal, identity replacement and empty snapshots', async () => {
  let calls = 0;
  const panel = (overrides: Partial<PriceChartProps>) =>
    React.createElement(PriceChartPanel, { ...base, ...overrides });
  const app = await mount(panel({ liveQuote: 0 }));
  await app.layout(390);
  assert.match(app.summaries()[0], /Live 0/);
  assert.ok(app.nodes('Line').some(n => n.props.strokeDasharray));
  await app.press('Zoom in');
  await app.update(panel({
    series: { kind: 'candles', data: [...data, { ...data[499], close: 498 }] },
    status: { kind: 'error', title: 'Stale' }, onRetry: () => calls++,
  }));
  assert.match(app.summaries()[0], /T476, T499, Close 498 down/);
  assert.doesNotMatch(app.summaries()[0], /Live/);
  assert.ok(!app.nodes('Line').some(n => n.props.strokeDasharray));
  await app.press('Retry');
  assert.equal(calls, 1);
  await app.update(panel({ marketKey: 'B', series: { kind: 'candles', data: data.slice(0, 100) } }));
  assert.equal(app.summaries().length, 0);
  await app.layout(390);
  assert.match(app.summaries()[0], /T66, T99/);
  for (const status of [undefined, { kind: 'loading' }, { kind: 'empty', title: 'None' }, { kind: 'error', title: 'Failed' }] as const) {
    await app.update(panel({ marketKey: 'B', series: { kind: 'candles', data: [] }, status }));
    assert.equal(app.nodes('Svg').length, 0);
    assert.equal(app.nodes('Button').length, 0);
    assert.equal(app.nodes('Text')[0].props.children, status === undefined ? 'No chart data'
      : status.kind === 'loading' ? 'Loading chart' : status.title);
  }
  await app.close();
});

test('MC1517-01/03 bare plot accepts a flat sample without controls, fake volume or duplicate ticks', async () => {
  const app = await mount(React.createElement(PriceChartPlot, {
    ...base, series: { kind: 'candles', data: [{ timeMs: 0, open: 0, close: 0, high: 0, low: 0 }] },
    formatAxisPrice: () => 'flat',
  }));
  await app.layout(320);
  assert.equal(app.nodes('Button').length, 0);
  assert.equal(app.nodes('Path').length, 1);
  assert.equal(app.nodes('Label').filter(n => n.props.children === 'flat').length, 1);
  await app.close();
});

test('MC1517-04/05/08 historical buttons keep the same UTC midpoint through resize and prepend', async () => {
  const minute = 60000;
  const epoch = Date.UTC(2026, 0, 1);
  const bars = data.map(row => ({ ...row, timeMs: epoch + row.timeMs * minute }));
  const render = (rows: typeof bars, wide = false) => React.createElement(PriceChartPanel, {
    ...base, series: { kind: 'candles', data: rows },
    initialRange: { startTimeMs: bars[100].timeMs, endTimeMs: bars[133].timeMs },
    formatTime: t => 'T' + (t - epoch) / minute,
    formatAxisPrice: v => wide ? v.toFixed(5) : v.toFixed(0),
  });
  const app = await mount(render(bars));
  await app.layout(390);

  // Infer price-slot pitch from the SVG wicks and time from a positioned tick.
  // This does not call the implementation's forward or inverse projection.
  function read() {
    const d: string = app.nodes('Path').find(n => n.props.strokeWidth === 1)!.props.d;
    const xs = Array.from(d.matchAll(/M(-?[\d.]+),[\d.]+V/g), m => Number(m[1]));
    const pitch = (xs[xs.length - 1] - xs[0]) / (xs.length - 1);
    const right = app.nodes('Rect').find(n => !n.props.fill)!.props.width;
    const tick = app.nodes('Label').find(n => n.props.textAnchor === 'middle')!.props;
    const time = Number(tick.children.slice(1)) + ((4 + right) / 2 - tick.x) / pitch;
    return { time, pitch };
  }
  assert.match(app.summaries()[0], /T100, /);
  const anchor = read();
  assert.ok(Math.abs(anchor.time - 119.962) < 0.1);
  function check() {
    const { time, pitch } = read();
    assert.ok(Math.abs(time - anchor.time) * pitch <= 1, `midpoint moved to ${time}`);
  }
  await app.press('Zoom in');
  assert.ok(Math.abs(read().pitch / anchor.pitch - 34 / 24) < 0.01);
  check();
  await app.layout(320);
  check();
  await app.update(render([{ ...bars[0], timeMs: epoch - minute }, ...bars], true));
  check();
  for (const label of ['Zoom in', 'Zoom in', 'Zoom in', 'Zoom out', 'Zoom out', 'Zoom out', 'Zoom out']) {
    await app.press(label);
    check();
  }
  await app.press('Reset chart');
  assert.match(app.summaries()[0], /T466, T499/);
  await app.press('Zoom in');
  assert.match(app.summaries()[0], /T476, T499/);
  await app.close();
});

test('MC1517-05 clamping either edge does not convert history to live', async () => {
  for (const start of [0, 491]) {
    const panel = (rows: typeof data) => React.createElement(PriceChartPanel, {
      ...base, series: { kind: 'candles', data: rows },
      formatAxisPrice: v => v.toFixed(0),
      initialRange: { startTimeMs: start, endTimeMs: start + 7 },
    });
    const app = await mount(panel(data));
    await app.layout(390);
    await app.press('Zoom out');
    assert.match(app.summaries()[0], start ? /T488, T499/ : /T0, /);
    await app.update(panel([...data, ...data.slice(0, 30).map(row => ({ ...row, timeMs: row.timeMs + 500 }))]));
    assert.match(app.summaries()[0], start ? /T488, T503/ : /T0, /);
    await app.press('Reset chart');
    assert.match(app.summaries()[0], /T496, T529/);
    await app.close();
  }
});

test('UI-02 preview and Price panel use the mapped application tokens', async () => {
  const preview = {} as typeof import('../../app/dev-market-chart');
  const imports: Record<string, unknown> = {
    ...modules, '@/features/charts': components, 'expo-router': { Stack: { Screen: 'Screen' } },
    'react-native-safe-area-context': { SafeAreaView: 'Page' },
  };
  runInNewContext(compile('../../app/dev-market-chart.tsx'), {
    React, __DEV__: true, exports: preview, require: (id: string) => imports[id],
  });
  const app = await mount(React.createElement(preview.default));
  await app.layout(390);
  const c = tokens.colors;
  assert.equal(app.nodes('Page')[0].props.style.backgroundColor, c.walletCore);
  const views = app.nodes('View').map(n => n.props.style);
  assert.ok(views.some(s => s?.backgroundColor === c.walletCore && s.borderColor === c.borderMuted));
  assert.ok(views.some(s => s?.backgroundColor === c.ground && s.borderColor === c.borderMuted));
  const choices = app.nodes('Button').filter(n => Array.isArray(n.props.style));
  assert.ok(choices.length > 0 && choices.every(n => n.props.style[0].backgroundColor === c.backgroundDark));
  assert.ok(choices.some(n => n.props.style[1]?.backgroundColor === c.lift));
  assert.ok(app.nodes('Text').some(n => n.props.style.color === c.bone));
  assert.ok(app.nodes('Label').some(n => n.props.fill === c.textDim));
  assert.ok(app.nodes('Line').some(n => n.props.stroke === c.borderMuted));
  const grid = app.nodes('Line').filter(n => n.props.opacity !== undefined);
  assert.ok(grid.length && grid.every(n => n.props.stroke === c.textDim && n.props.opacity === 0.085));
  assert.ok(app.nodes('Rect').some(n => n.props.fill === c.accent));
  for (const color of [c.viridian, c.vermillion]) {
    assert.ok(app.nodes('Path').some(n => n.props.stroke === color));
  }
  const zoom = app.buttons('Zoom in')[0];
  await act(async () => { zoom.props.onFocus(); });
  assert.equal(zoom.props.style({ pressed: false })[1].borderColor, c.accent);
  const history = choices.find(n => n.findByType('Text' as never).props.children === 'View history')!;
  await act(async () => { history.props.onPress(); });
  await app.layout(390);
  assert.doesNotMatch(app.summaries()[0], /Live/);
  assert.match(app.summaries()[0], /01:45/);
  await app.press('Reset chart');
  assert.match(app.summaries()[0], /11:00/);
  await app.close();
});
