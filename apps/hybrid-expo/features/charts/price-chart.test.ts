import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test, { afterEach } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as accessibility from './market-chart.accessibility';
import * as viewport from './market-chart.viewport';
import * as paths from './market-chart.geometry';
import * as normalization from './market-chart.normalization';
import { tokens } from '@/theme/tokens';
import * as geometry from './price-chart.geometry';
import type { PriceChartProps } from './price-chart';

// Run the real React components and handlers with host stand-ins for native layout and SVG.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const lifecycle = new Set<(state: string) => void>();
let reduced = false;
let nextFrame = 0;
const frames = new Map<number, (now: number) => void>();
const scheduler = {
  requestAnimationFrame(task: (now: number) => void) { frames.set(++nextFrame, task); return nextFrame; },
  cancelAnimationFrame(id: number) { frames.delete(id); },
};
function advance(now: number) {
  const queue = [...frames.values()];
  frames.clear();
  queue.forEach(task => task(now));
}

function gesture() {
  const events: Record<string, unknown> = {};
  const chain: object = new Proxy({}, {
    get: (_, name: string) => name === 'events' ? events : (value: unknown) => {
      events[name] = value;
      return chain;
    },
  });
  return chain;
}
const gestures = { GestureDetector: 'Detector', Gesture: {
  Pan: gesture, Pinch: gesture, Tap: gesture, Simultaneous: (...parts: unknown[]) => parts,
} };
const platform = { OS: 'android' };
const work = { projections: 0, normalizations: 0, draws: 0 };
const modules: Record<string, unknown> = {
  react: React,
  '@react-navigation/native': { NavigationContext: React.createContext(null) },
  'react-native-gesture-handler': gestures,
  'react-native-reanimated': { useReducedMotion: () => reduced },
  './market-chart.viewport': viewport,
  './market-chart.accessibility': accessibility,
  'react-native': {
    Platform: platform,
    AppState: { currentState: 'active', addEventListener(_: string, fn: (state: string) => void) {
      lifecycle.add(fn);
      return { remove: () => lifecycle.delete(fn) };
    } },
    Pressable: 'Button', ScrollView: 'Scroll', View: 'View', Text: 'Text', StyleSheet: { create: (v: unknown) => v },
    useWindowDimensions: () => ({ width: 390, fontScale: 2 }),
  },
  'react-native-svg': {
    __esModule: true, default: 'Svg', Circle: 'Circle', ClipPath: 'ClipPath', G: 'Group', Defs: 'Defs',
    Path: 'Path', Line: 'Line', Text: 'Label', Rect: 'Rect',
  },
  './market-chart.geometry': {
    ...paths,
    buildCandlestickPaths(...args: Parameters<typeof paths.buildCandlestickPaths>) {
      work.draws++;
      return paths.buildCandlestickPaths(...args);
    },
  },
  './market-chart.normalization': {
    ...normalization,
    normalizeMarketCandles(...args: Parameters<typeof normalization.normalizeMarketCandles>) {
      work.normalizations++;
      return normalization.normalizeMarketCandles(...args);
    },
  },
  '@/theme/tokens': { tokens },
  './price-chart.geometry': {
    ...geometry,
    priceGeometry(...args: Parameters<typeof geometry.priceGeometry>) {
      work.projections++;
      return geometry.priceGeometry(...args);
    },
  },
};
function compile(file: string) {
  return ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
}
// TypeScript alone skips Expo's gesture worklet transform, which changes closure capture.
const localRequire = createRequire(import.meta.url);
const expoRequire = createRequire(localRequire.resolve('expo'));
const { code: inputCode } = expoRequire('@babel/core').transformFileSync(
  fileURLToPath(new URL('./price-chart.input.ts', import.meta.url)),
  {
    configFile: false, babelrc: false,
    caller: { name: 'metro', platform: 'android', isDev: true },
    presets: [expoRequire.resolve('babel-preset-expo')],
  },
);
const input = {};
runInNewContext(inputCode, { ...scheduler, global: { Error }, exports: input, require: (id: string) => modules[id] });
modules['./price-chart.input'] = input;
const code = compile('./price-chart.tsx');
const components = {} as typeof import('./price-chart');
runInNewContext(code, { ...scheduler, React, exports: components, require: (id: string) => modules[id] });
const { PriceChartPlot, PriceChartPanel } = components;
const data = Array.from({ length: 500 }, (_, i) => ({
  timeMs: i, open: i, high: i + 1, low: i - 1, close: i, volume: i,
}));
const base: PriceChartProps = {
  marketKey: 'A', seriesKey: 'same', accessibilityLabel: 'Price', mode: 'candles',
  series: { kind: 'candles', data }, formatTime: t => 'T' + t, formatPrice: v => String(v),
};

const mounted = new Set<ReactTestRenderer>();

async function close(tree: ReactTestRenderer) {
  if (mounted.delete(tree)) await act(async () => tree.unmount());
}

// A failed assertion must not leave a mounted chart in the next lifecycle test.
afterEach(async () => {
  for (const tree of mounted) await close(tree);
  reduced = false;
  platform.OS = 'android';
});

async function mount(element: React.ReactElement, node?: unknown) {
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(element, { createNodeMock: () => node ?? null }); mounted.add(tree); });
  const nodes = (type: string) => tree.root.findAllByType(type as never);
  const buttons = (label: string) => nodes('Button').filter(n => n.props.accessibilityLabel === label);
  return {
    nodes, buttons,
    events: (region: number, part: number) => nodes('Detector')[region].props.gesture[part].events,
    access: (region: number, actionName: string) => act(async () => {
      nodes('Detector')[region].findByType('View' as never).props.onAccessibilityAction({ nativeEvent: { actionName } });
    }),
    summaries: () => nodes('View').filter(n => n.props.accessibilityRole === 'image').map(n => n.props.accessibilityLabel),
    layout: (width: number) => act(async () => {
      for (const node of nodes('View')) node.props.onLayout?.({ nativeEvent: { layout: { width, height: 360 } } });
    }),
    press: (label: string) => act(async () => { buttons(label)[0].props.onPress(); }),
    update: (next: React.ReactElement) => act(async () => tree.update(next)),
    close: () => close(tree),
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
  const readout = () => app.nodes('View').find(n => n.props.testID === 'price-readout')!.props.style.height;
  const resting = readout();
  assert.ok(app.nodes('Text').some(n => n.props.children === '$147.12'));
  await app.access(0, 'activate');
  assert.equal(readout(), resting);
  for (const label of ['Open', 'High', 'Low', 'Close', 'Volume']) {
    assert.ok(app.nodes('Text').some(n => n.props.children === label));
  }
  assert.ok(app.nodes('Label').some(n => n.props.children === 'Jan 1 11:00 UTC'));
  await app.access(0, 'clear');
  assert.ok(app.nodes('Text').some(n => n.props.children === '$147.12'));
  const history = choices.find(n => n.findByType('Text' as never).props.children === 'View history')!;
  await act(async () => { history.props.onPress(); });
  await app.layout(390);
  assert.doesNotMatch(app.summaries()[0], /Live/);
  assert.match(app.summaries()[0], /01:45/);
  await app.press('Reset chart');
  assert.match(app.summaries()[0], /11:00/);
  async function choose(label: string) {
    const target = app.nodes('Button').find(n => n.findByType('Text' as never).props.children === label)!;
    await act(async () => target.props.onPress());
  }
  for (const status of ['Loading', 'Empty', 'Failed']) {
    await choose(status);
    assert.equal(app.nodes('Detector').length, 0);
  }
  await choose('Ready');
  await app.layout(390);
  await choose('Retained');
  await app.press('Zoom in');
  assert.equal(app.nodes('Detector').length, 3);
  await app.press('Retry');
  assert.ok(app.nodes('Text').some(n => String(n.props.children).endsWith('1')));
  assert.equal(app.buttons('Retry').length, 0);
  await app.close();
});

test('MC1518-01/02 · Price delayed capture, strict drift, slide, correction and release', async () => {
  const rows = [24, 25].map(day => ({
    timeMs: Date.UTC(2026, 11, day, 16), open: 10, high: 12, low: 8, close: 10, volume: 0,
  }));
  const events: string[] = [];
  const render = (values: typeof rows, custom = false) => React.createElement(PriceChartPlot, {
    ...base, series: { kind: 'candles', data: values }, liveQuote: 11,
    formatTime: () => '16:00', formatInspectionTime: custom ? t => 'Host ' + t : undefined,
    formatVolume: v => String(v) + ' units',
    onSelectionChange: ({ candle, candleIndex }) => events.push(candle ? candleIndex + '/' + candle.close : 'clear'),
  });
  const app = await mount(render(rows));
  await app.layout(390);
  const hold = app.events(0, 0);
  const pinch = app.events(0, 2);
  const down = { x: 60, y: 100 };
  const move = (dx: number, dy = 0) => hold.onTouchesMove({ allTouches: [{ x: 60 + dx, y: 100 + dy }] });
  const elapsed = (ms: number) => { if (ms >= hold.activateAfterLongPress) hold.onStart(down); };
  await act(async () => {
    for (const [dx, dy] of [[8, 0], [0, 9], [6, 6]]) {
      hold.onBegin(down);
      move(dx, dy);
      move(0);
      elapsed(320);
      hold.onFinalize();
    }
    hold.onBegin(down);
    pinch.onTouchesDown({ numberOfTouches: 2, allTouches: [down, { x: 170, y: 100 }] });
    elapsed(320);
    pinch.onFinalize();
    hold.onBegin(down);
    move(7);
    elapsed(319);
  });
  assert.deepEqual(events, []);
  await act(async () => elapsed(320));
  assert.match(app.summaries()[0], /Dec 24 16:00 UTC.*volume 0 units/);
  assert.equal(app.nodes('Circle').length, 1);
  const dot = app.nodes('Circle')[0].props;
  const guides = app.nodes('Line').filter(n => n.props.strokeDasharray);
  assert.equal(guides.length, 2);
  assert.ok(guides.some(n => n.props.x1 === dot.cx && n.props.x2 === dot.cx));
  assert.ok(guides.some(n => n.props.y1 === dot.cy && n.props.y2 === dot.cy));
  await act(async () => { hold.onUpdate(down); hold.onUpdate({ x: 260 }); });
  assert.match(app.summaries()[0], /Dec 25 16:00 UTC/);
  const replacement = [rows[0], { ...rows[1], close: 12 }];
  await app.update(render(replacement, true));
  await app.update(render([...replacement], true));
  assert.ok(app.nodes('Label').some(n => n.props.children === 'Host ' + rows[1].timeMs));
  await act(async () => hold.onFinalize());
  assert.deepEqual(events, ['0/10', '1/10', '1/12', 'clear']);
  assert.match(app.summaries()[0], /Live 11/);
  assert.ok(app.nodes('Label').some(n => n.props.children === '16:00'));
  await app.access(0, 'activate');
  await app.update(render([rows[0]]));
  await app.access(0, 'clear');
  assert.deepEqual(events.slice(4), ['1/12', 'clear']);
  await app.close();
});

test('MC1518-03/QA · Price independent axis actions, accessible inspection and full reset', async () => {
  const app = await mount(React.createElement(PriceChartPanel, {
    ...base, formatAxisPrice: n => n.toFixed(0), initialRange: { startTimeMs: 100, endTimeMs: 123 },
  }));
  await app.layout(375);
  for (const width of [320, 375, 390, 430]) {
    await app.layout(width);
    const [plot, price, time] = app.nodes('Detector').map(n => n.findByType('View' as never).props.style[1]);
    assert.equal(plot.width, price.left);
    assert.equal(plot.height, time.top);
    assert.equal(price.height, time.top);
    assert.ok(width - price.left >= 48 && 360 - time.top >= 48);
  }
  await app.layout(375);
  const axes = () => app.nodes('View').filter(n => n.props.accessibilityRole === 'adjustable');
  const value = (i: number) => axes()[i].props.accessibilityValue.text;
  await app.access(1, 'increment');
  await app.access(2, 'increment');
  assert.equal(value(0), '125%');
  assert.equal(value(1), '19.2 candles');
  await app.access(2, 'activate');
  assert.equal(value(1), '24.0 candles');
  assert.equal(value(0), '125%');
  assert.match(app.summaries()[0], /T100,/);
  await app.press('Zoom in');
  await app.access(1, 'activate');
  assert.equal(value(0), '100%');
  assert.equal(value(1), '17.0 candles');
  await app.access(0, 'activate');
  await app.access(0, 'previous');
  assert.match(app.summaries()[0], /open /);
  await app.access(0, 'clear');
  assert.doesNotMatch(app.summaries()[0], /open /);
  await app.access(0, 'reset');
  assert.match(app.summaries()[0], /T476, T499/);
  await app.close();
});

test('MC1518-09/OPS · Price interrupted frames, pinch takeover, static histories and isolated peer', async () => {
  for (const length of [500, 5000]) {
    const rows = Array.from({ length }, (_, i) => ({ ...data[i % 500], timeMs: i }));
    const changes: number[] = [];
    const selections: (number | null)[] = [];
    const app = await mount(React.createElement('Pair', {},
      React.createElement(PriceChartPanel, {
        ...base, series: { kind: 'candles', data: rows },
        onViewportChange: v => changes.push(v.visibleStartIndex),
        onSelectionChange: v => selections.push(v.candleIndex),
      }), React.createElement(PriceChartPlot, base)));
    await app.layout(390);
    await act(async () => advance(0));
    const hold = app.events(0, 0);
    const pan = app.events(0, 1);
    const pinch = app.events(0, 2);
    const point = { x: 100, y: 30 };
    const drag = () => {
      hold.onBegin(point);
      pan.onStart();
      for (let i = 1; i <= 60; i++) pan.onUpdate({ translationX: i });
      pan.onEnd({ translationX: 60, velocityX: 600 }, true);
    };
    await act(async () => drag());
    assert.ok(frames.size > 0);
    await act(async () => { lifecycle.forEach(fn => fn('background')); advance(100); });
    assert.equal(frames.size, 0);
    await act(async () => {
      lifecycle.forEach(fn => fn('active'));
      hold.onBegin(point);
      hold.onStart(point);
    });
    await act(async () => {
      pinch.onTouchesDown({ numberOfTouches: 2, allTouches: [point, { x: 180, y: 30 }] });
      pinch.onUpdate({ numberOfPointers: 2, scale: 1.5, focalX: 145 });
      pinch.onFinalize();
      pan.onEnd({ translationX: 20, velocityX: 900 }, true);
    });
    assert.equal(selections.length, 2);
    assert.equal(selections[1], null);
    await act(async () => advance(120));
    assert.equal(frames.size, 0);
    assert.match(app.summaries()[1], /T466, T499/);
    reduced = true;
    await app.press('Reset chart');
    await act(async () => advance(140));
    await act(async () => drag());
    await act(async () => advance(160));
    assert.equal(frames.size, 0);
    reduced = false;
    await app.press('Reset chart');
    await act(async () => advance(180));
    assert.equal(changes.at(-1), length - 34);
    assert.ok(changes.length > 2 && changes.every((v, i) => v !== changes[i - 1]));
    await app.close();
    assert.equal(lifecycle.size, 0);
    assert.equal(frames.size, 0);
  }
});

test('MC1518-09 · Price disposal and zero layout invalidate inspection and pending notifications', async () => {
  const events: (number | null)[] = [];
  const reports: number[] = [];
  const panel = (marketKey: string) => React.createElement(PriceChartPanel, {
    ...base, marketKey, onSelectionChange: e => events.push(e.candleIndex),
    onViewportChange: e => reports.push(e.visibleEndIndex),
  });
  const app = await mount(panel('first'));
  await app.layout(390);
  const hold = app.events(0, 0);
  const point = { x: 120, y: 20 };
  await act(async () => { hold.onBegin(point); hold.onStart(point); });
  await app.layout(0);
  assert.equal(app.nodes('Detector').length, 0);
  assert.equal(events.length, 2);
  assert.equal(events[1], null);
  assert.equal(frames.size, 0);
  await app.layout(390);
  await act(async () => hold.onBegin(point));
  await app.update(panel('second'));
  await app.layout(390);
  await act(async () => { hold.onStart(point); hold.onUpdate(point); advance(20); });
  assert.equal(events.length, 2);
  assert.deepEqual(reports, [499]);
  const drag = app.events(0, 1);
  const next = app.events(0, 0);
  await act(async () => {
    next.onBegin(point);
    drag.onStart();
    drag.onEnd({ translationX: 35, velocityX: 500 }, true);
  });
  const stale = [...frames.values()];
  assert.ok(stale.length > 0);
  await app.close();
  await act(async () => stale.forEach(fn => fn(200)));
  assert.equal(frames.size, 0);
  assert.deepEqual(reports, [499]);
});

test('MC1518-03/QA · Price off-screen close has a directional badge without a false guide', async () => {
  const app = await mount(React.createElement(PriceChartPlot, { ...base, formatPrice: n => n.toFixed(2) }));
  await app.layout(390);
  const priceAxis = app.events(1, 0);
  await act(async () => {
    priceAxis.onBegin({ x: 20, y: 100 });
    priceAxis.onUpdate({ translationY: -400 });
    priceAxis.onFinalize();
  });
  await app.access(0, 'activate');
  assert.ok(app.nodes('Label').some(n => n.props.children === '↑ 499.00'));
  assert.equal(app.nodes('Circle').length, 0);
  assert.equal(app.nodes('Line').filter(n => n.props.strokeDasharray).length, 1);
  await act(async () => app.events(1, 1).onEnd({}, true));
  await app.access(0, 'activate');
  assert.equal(app.nodes('Circle').length, 1);
  await app.close();
});

test('MC1518-03 · Price reset distinguishes a corrected snapshot from an advanced live edge', async () => {
  const panel = (rows: typeof data) => React.createElement(PriceChartPanel, {
    ...base, series: { kind: 'candles', data: rows }, initialVisibleCandles: 17,
    initialRange: { startTimeMs: 100, endTimeMs: 111 },
  });
  const app = await mount(panel(data));
  await app.layout(390);
  await app.update(panel([...data.slice(0, -1), { ...data[499], close: 500 }]));
  await app.press('Reset chart');
  assert.match(app.summaries()[0], /T488, T499/);

  await app.update(panel([...data, { ...data[499], timeMs: 500 }]));
  assert.match(app.summaries()[0], /T489, T500/);
  await app.access(0, 'reset');
  assert.match(app.summaries()[0], /T484, T500/);
  await app.close();
});

test('MC1518-09 · Price unmount removes only its own lifecycle listener', async () => {
  const one = await mount(React.createElement(PriceChartPlot, base));
  const two = await mount(React.createElement(PriceChartPanel, base));
  await one.layout(390);
  await two.layout(390);
  assert.equal(lifecycle.size, 2);
  await one.close();
  assert.equal(lifecycle.size, 1);
  await two.close();
  assert.equal(lifecycle.size, 0);
  assert.equal(frames.size, 0);
});

test('MC1518-03 · Price pinch and DOM wheel reverse a historical clamp and stay off live after append', async () => {
  for (const web of [false, true]) {
    platform.OS = web ? 'web' : 'android';
    let wheel: ((e: { clientX: number; deltaY: number; preventDefault(): void }) => void) | undefined;
    const host = {
      getBoundingClientRect: () => ({ left: 20 }),
      addEventListener(name: string, fn: typeof wheel) { assert.equal(name, 'wheel'); wheel = fn; },
      removeEventListener(name: string, fn: typeof wheel) { assert.equal(fn, wheel); wheel = undefined; },
    };
    const api = {} as typeof components;
    runInNewContext(code, { ...scheduler, React, exports: api, require: (id: string) => modules[id] });
    const reports: [number, number, boolean][] = [];
    const render = (rows: typeof data) => React.createElement(api.PriceChartPlot, {
      ...base, series: { kind: 'candles', data: rows }, formatAxisPrice: v => v.toFixed(0),
      initialRange: { startTimeMs: 491, endTimeMs: 498 },
      onViewportChange: v => reports.push([v.visibleStartIndex, v.visibleEndIndex, v.atLiveEdge]),
    });
    const app = await mount(render(data), host);
    await app.layout(390);
    await act(async () => advance(0));
    const pinch = app.events(0, 2);
    const focalX = 169.5;
    if (!web) await act(async () => pinch.onTouchesDown({
      numberOfTouches: 2, allTouches: [{ x: focalX - 50 }, { x: focalX + 50 }],
    }));
    for (const out of [true, false, true]) {
      await act(async () => {
        if (web) {
          let prevented = false;
          wheel!({ clientX: focalX + 20, deltaY: (out ? 1 : -1) * Math.log(1.5) / 0.002,
            preventDefault() { prevented = true; } });
          assert.ok(prevented);
        } else pinch.onUpdate({ numberOfPointers: 2, scale: out ? 2 / 3 : 1, focalX });
      });
      await act(async () => advance(16));
      assert.deepEqual(reports.at(-1), [out ? 488 : 491, 499, false]);
    }
    if (!web) {
      await act(async () => pinch.onFinalize());
      const hold = app.events(0, 0);
      const drag = app.events(0, 1);
      await act(async () => {
        hold.onBegin({ x: 100, y: 100 });
        drag.onStart();
        drag.onUpdate({ translationX: 30 });
      });
      await act(async () => advance(16));
      assert.ok(reports.at(-1)![0] < 488);
      await act(async () => {
        drag.onUpdate({ translationX: 0 });
        drag.onEnd({ translationX: 0, velocityX: 0 }, true);
        hold.onFinalize();
      });
      await act(async () => advance(16));
      assert.deepEqual(reports.at(-1), [488, 499, false]);
    }
    await app.update(render([...data, ...data.slice(0, 30).map(row => ({ ...row, timeMs: 500 + row.timeMs }))]));
    await act(async () => advance(32));
    assert.deepEqual(reports.at(-1), [488, 503, false]);
    await app.close();
    assert.equal(wheel, undefined);
  }
});

test('MC1518-01/09 - Inspection cannot count as the first tap of a reset', async () => {
  const app = await mount(React.createElement(PriceChartPlot, {
    ...base, initialRange: { startTimeMs: 100, endTimeMs: 123 },
  }));
  await app.layout(390);
  const hold = app.events(0, 0);
  const historical = app.summaries()[0];
  assert.match(historical, /T100,/);
  const tap = app.events(0, 3);
  const point = { x: 100, y: 100 };
  const pair = (firstMs: number) => tap.numberOfTaps === 2 && firstMs <= (tap.maxDuration ?? 500);
  await act(async () => { hold.onBegin(point); hold.onStart(point); });
  assert.match(app.summaries()[0], /open /);
  await act(async () => { hold.onFinalize(); tap.onEnd({}, pair(350)); });
  assert.equal(app.summaries()[0], historical);
  assert.ok(tap.maxDuration < hold.activateAfterLongPress);
  await act(async () => tap.onEnd({}, pair(90)));
  assert.match(app.summaries()[0], /T476, T499/);
  await app.close();
});

test('MC1518-QA · Price focus and accessibility actions drive chart and axis commands', async () => {
  const app = await mount(React.createElement(PriceChartPlot, base));
  await app.layout(390);
  const region = (index: number) => app.nodes('Detector')[index].findByType('View' as never);
  await act(async () => region(0).props.onFocus());
  assert.ok(region(0).props.style.some((s: { borderColor?: string }) => s?.borderColor === tokens.colors.accent));
  await app.access(0, 'activate');
  await app.access(0, 'previous');
  assert.match(app.summaries()[0], /close 498/);
  await app.access(0, 'next');
  assert.match(app.summaries()[0], /close 499/);
  await app.access(0, 'clear');
  assert.equal(app.nodes('Circle').length, 0);
  await app.access(1, 'increment');
  assert.equal(region(1).props.accessibilityValue.text, '125%');
  await app.access(0, 'reset');
  assert.equal(region(1).props.accessibilityValue.text, '100%');
  await app.close();
});

test('MC1518-OPS · Price fixed 60-unit pan reports its final window before reset', async t => {
  for (const length of [500, 5000]) {
    const rows = Array.from({ length }, (_, i) => ({ ...data[i % 500], timeMs: i }));
    const reports: [number, number, boolean][] = [];
    const selections: unknown[] = [];
    const renders = { parent: 0, active: 0, idle: 0 };
    function Host() {
      renders.parent++;
      return React.createElement('Pair', {}, ...(['active', 'idle'] as const).map(id =>
        React.createElement(React.Profiler, { key: id, id, onRender: () => { renders[id]++; } },
          React.createElement(PriceChartPlot, {
            ...base, series: { kind: 'candles', data: rows }, formatAxisPrice: v => v.toFixed(0),
            onSelectionChange: s => selections.push(s),
            onViewportChange: id === 'active' ? v =>
              reports.push([v.visibleStartIndex, v.visibleEndIndex, v.atLiveEdge]) : undefined,
          }))));
    }
    Object.assign(work, { normalizations: 0, projections: 0, draws: 0 });
    const app = await mount(React.createElement(Host));
    await app.layout(390);
    await act(async () => advance(0));
    const initial = { ...renders, ...work };
    const peer = app.summaries()[1];
    const hold = app.events(0, 0);
    const pan = app.events(0, 1);
    await act(async () => { hold.onBegin({ x: 100, y: 100 }); pan.onStart(); });
    for (let frame = 1; frame <= 12; frame++) {
      await act(async () => {
        for (let dx = frame * 5 - 4; dx <= frame * 5; dx++) pan.onUpdate({ translationX: dx });
      });
      await act(async () => advance(frame * 16));
    }
    await act(async () => pan.onEnd({ translationX: 60, velocityX: 0 }, true));
    await act(async () => advance(208));
    // Width 390 minus 4 inset, 55 measured axis and 56 allowance gives
    // 275 / 34 units per slot. 60 units reveal eight earlier slots.
    assert.deepEqual(reports.at(-1), [length - 42, length - 1, false]);
    assert.equal(app.summaries()[1], peer);
    assert.equal(renders.idle, initial.idle);
    assert.equal(renders.parent, initial.parent);
    assert.equal(work.normalizations, initial.normalizations);
    assert.equal(selections.length, 0);
    const duplicates = reports.filter((r, i) => i && String(r) === String(reports[i - 1])).length;
    assert.equal(duplicates, 0);
    assert.equal(frames.size, 0);
    t.diagnostic(JSON.stringify({ length, initial, final: { ...renders, ...work }, reports, duplicates, pending: frames.size }));
    await app.close();
  }
});
