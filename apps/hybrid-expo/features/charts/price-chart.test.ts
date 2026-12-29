import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test, { afterEach } from 'node:test';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import * as ReactRuntime from 'react/jsx-runtime';
import * as ReactDevRuntime from 'react/jsx-dev-runtime';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { semantic } from '@/theme/semantic';
import { marketChartTheme } from './market-chart.theme';
import * as indicators from './market-chart.indicators';
import * as intervals from './market-chart.interval';
import * as levels from './market-chart.levels';
import * as annotations from './market-chart.annotations';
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
let chartFontScale = 2;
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
  Race: (...parts: unknown[]) => parts, Exclusive: (...parts: unknown[]) => parts, Pan: gesture, Pinch: gesture, Tap: gesture, Simultaneous: (...parts: unknown[]) => parts,
} };
const platform = { OS: 'android' };
const work = { projections: 0, normalizations: 0, draws: 0, bars: 0, volume: 0, inputs: 0 };
const clock = new Map<number, () => void>();
let timerId = 0;
const timers = {
  setTimeout: ((task: () => void) => { const id = ++timerId; clock.set(id, () => { clock.delete(id); task(); }); return id; }) as unknown as typeof setTimeout,
  clearTimeout: ((id: number) => clock.delete(id)) as unknown as typeof clearTimeout,
};
async function drainTimers() {
  const queue = [...clock.values()];
  await act(async () => queue.forEach(task => task()));
}
const Navigation = React.createContext<null | {
  isFocused: () => boolean;
  addListener: (name: string, listener: () => void) => () => void;
}>(null);
const modules: Record<string, unknown> = {
  react: React, 'react/jsx-runtime': ReactRuntime, 'react/jsx-dev-runtime': ReactDevRuntime,
  '@/theme': { tokens, semantic }, './market-chart.theme': { marketChartTheme },
  './market-chart-toolbar': { MarketChartToolbar: 'LegacyToolbar' },
  '@react-navigation/native': { NavigationContext: Navigation },
  'react-native-gesture-handler': gestures,
  'react-native-reanimated': { runOnJS: (fn: Function) => fn, useReducedMotion: () => reduced },
  './market-chart.viewport': viewport,
  './market-chart.interval': intervals,
  './market-chart.levels': levels,
  './market-chart.annotations': annotations,
  './market-chart.accessibility': accessibility,
  'react-native': {
    Platform: platform,
    AppState: { currentState: 'active', addEventListener(_: string, fn: (state: string) => void) {
      lifecycle.add(fn);
      return { remove: () => lifecycle.delete(fn) };
    } },
    findNodeHandle: () => 1, AccessibilityInfo: { setAccessibilityFocus() {} },
    Modal: 'Modal', Pressable: 'Button', ScrollView: 'Scroll', View: 'View', Text: 'Text', StyleSheet: { create: (v: unknown) => v },
    useWindowDimensions: () => ({ width: 390, fontScale: chartFontScale }),
  },
  'react-native-svg': {
    __esModule: true, default: 'Svg', Circle: 'Circle', ClipPath: 'ClipPath', G: 'Group', Defs: 'Defs',
    Path: 'Path', Line: 'Line', Text: 'Label', Rect: 'Rect',
  },
  './market-chart.geometry': {
    ...paths,
    buildVolumePaths(...args: Parameters<typeof paths.buildVolumePaths>) {
      work.volume += args[1].visibleEndIndex - args[1].visibleStartIndex + 1;
      return paths.buildVolumePaths(...args);
    },
    buildCandlestickPaths(...args: Parameters<typeof paths.buildCandlestickPaths>) {
      work.draws++;
      work.bars += args[1].visibleEndIndex - args[1].visibleStartIndex + 1;
      return paths.buildCandlestickPaths(...args);
    },
  },
  './market-chart.normalization': {
    ...normalization,
    normalizeMarketCandles(...args: Parameters<typeof normalization.normalizeMarketCandles>) {
      work.normalizations++;
      work.inputs += args[0].length;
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
function expo(file: string) {
  return expoRequire('@babel/core').transformFileSync(fileURLToPath(new URL(file, import.meta.url)), {
    configFile: false, babelrc: false,
    caller: { name: 'metro', platform: 'android', isDev: true },
    presets: [expoRequire.resolve('babel-preset-expo')],
  }).code;
}
function load(file: string, source: string) {
  const exported = {};
  runInNewContext(source, {
    ...scheduler, React, process: { env: {} }, ...timers, global: { Error }, exports: exported,
    require: (id: string) => id.startsWith('@babel/runtime/') ? expoRequire(id) : modules[id.replace('@/features/charts/', './')],
  });
  modules[file] = exported;
  return exported;
}
load('./market-chart.split', expo('./market-chart.split.tsx'));
let calculations = 0, fullPasses = 0;
modules['./market-chart.indicators'] = {
  ...indicators, computeStudy(...args: Parameters<typeof indicators.computeStudy>) {
    calculations++;
    if (!args[4]) fullPasses++;
    return indicators.computeStudy(...args);
  },
};
load('./price-chart.studies', compile('./price-chart.studies.tsx'));
load('./market-chart.drawings', expo('./market-chart.drawings.ts'));
load('./price-chart.drawings', compile('./price-chart.drawings.tsx'));
load('./price-chart.controls', compile('./price-chart.controls.tsx'));
load('./price-chart.input', expo('./price-chart.input.ts'));
const code = compile('./price-chart.tsx');
const components = load('./price-chart', code) as typeof import('./price-chart');
const { PriceChartPlot, PriceChartPanel } = components;
load('./market-chart', compile('./market-chart.tsx'));
load('./market-chart-panel', compile('./market-chart-panel.tsx'));
const charts = load('./index', compile('./index.ts')) as typeof import('./index');

// Send only legal state transitions through the installed RNGH JS dispatcher.
const receiver = {} as { onGestureHandlerEvent: (event: object) => void };
const state = { UNDETERMINED: 0, FAILED: 1, BEGAN: 2, CANCELLED: 3, ACTIVE: 4, END: 5 };
let handlers: Record<string, unknown>;
const receiverFile = new URL('./src/handlers/gestures/eventReceiver.ts',
  pathToFileURL(localRequire.resolve('react-native-gesture-handler/package.json')));
runInNewContext(compile(receiverFile.href), { exports: receiver, require: () => ({
  State: state, findHandler: () => ({ handlers }),
}) });

function recognize(events: Record<string, any>, point: { x: number; y: number }) {
  let phase = state.UNDETERMINED;
  const trace: string[] = [];
  function send(name: string, event: object, next?: number) {
    handlers = events;
    trace.push(name);
    receiver.onGestureHandlerEvent({ handlerTag: 1, ...event, oldState: next === undefined ? undefined : phase, state: next ?? phase });
    phase = next ?? phase;
  }
  send('begin', point, state.BEGAN);
  return {
    trace,
    tap() {
      if (phase === state.BEGAN && events.maxDuration && !events.numberOfTaps) {
        send('activate', point, state.ACTIVE);
        send('end', point, state.END);
      }
    },
    down() {
      events.onTouchesDown({ allTouches: [point] }, { fail: () => send('fail', point, state.FAILED) });
    },
    pinch(scale: number, focalX: number) {
      const event = { numberOfPointers: 2, scale, focalX };
      if (phase === state.BEGAN) {
        events.onTouchesDown({ numberOfTouches: 2, allTouches: [{ x: 90 }, { x: 170 }] });
        send('activate', event, state.ACTIVE);
      }
      if (phase === state.ACTIVE) send('update', event);
    },
    move(dx: number, dy: number) {
      const event = { x: point.x + dx, y: point.y + dy, translationX: dx, translationY: dy, velocityX: 0 };
      if (phase === state.BEGAN) {
        if (events.failOffsetY && Math.abs(dy) > events.failOffsetY[1]) send('fail', event, state.FAILED);
        else if (!events.manualActivation && (events.activeOffsetX ? Math.abs(dx) > events.activeOffsetX[1]
          : Math.hypot(dx, dy) >= events.minDistance)) send('activate', event, state.ACTIVE);
      }
      if (phase === state.ACTIVE) send('update', event);
      return event;
    },
    finish(event: object, success = true) {
      if (phase === state.ACTIVE) send(success ? 'end' : 'cancel', event, success ? state.END : state.CANCELLED);
      else if (phase === state.BEGAN) send('fail', event, state.FAILED);
    },
  };
}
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
  chartFontScale = 2;
  platform.OS = 'android';
});

async function mount(element: React.ReactElement, node?: unknown) {
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(element, { createNodeMock: () => node ?? null }); mounted.add(tree); });
  const nodes = (type: string) => tree.root.findAllByType(type as never);
  const buttons = (label: string) => nodes('Button').filter(n => n.props.accessibilityLabel === label);
  return {
    nodes, buttons, plot: () => tree.root.findByType(PriceChartPlot).props as PriceChartProps,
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
  const panel = (overrides: Partial<Extract<PriceChartProps, { series: { kind: 'candles' } }>>) =>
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

function mountPreview(schedule: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout;
  setInterval?: typeof setInterval; clearInterval?: typeof clearInterval } = { setTimeout, clearTimeout }, navigation: React.ContextType<typeof Navigation> = null) {
  const preview = {} as typeof import('../../app/dev-market-chart');
  const imports: Record<string, unknown> = {
    ...modules, '@/features/charts': charts, 'expo-router': { Stack: { Screen: 'Screen' } },
    'react-native-safe-area-context': { SafeAreaView: 'Page' },
  };
  runInNewContext(compile('../../app/dev-market-chart.tsx'), {
    React, __DEV__: true, setInterval, clearInterval, ...schedule, exports: preview, require: (id: string) => imports[id],
  });
  const route = React.createElement(preview.default);
  return mount(navigation ? React.createElement(Navigation.Provider, { value: navigation }, route) : route);
}

test('UI-02 preview and Price panel use the mapped application tokens', async () => {
  const app = await mountPreview();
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
  assert.match(app.summaries()[0], /17:25, .*Live/);
  assert.ok(app.nodes('Text').some(n => n.props.children === 'Loading history'));
  await app.press('Reset chart');
  assert.match(app.summaries()[0], /11:00/);
  async function choose(label: string) {
    const target = app.nodes('Button').find(n => n.findByType('Text' as never).props.children === label)!;
    await act(async () => target.props.onPress());
  }
  for (const status of ['Loading', 'Empty', 'Failed']) {
    await choose(status);
    assert.equal(app.summaries().length, 0);
  }
  await choose('Ready');
  await app.layout(390);
  await choose('Refreshing');
  assert.match(app.summaries()[0], /11:00/);
  await choose('Retained');
  await app.press('Zoom in');
  assert.equal(app.nodes('Detector').length, 4);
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
    Object.assign(work, { normalizations: 0, projections: 0, draws: 0, bars: 0, inputs: 0, volume: 0 });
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
test('MC1517-01/08 MC1518-02 points inspect real values, survive prepends and clear on removal', async () => {
  const events: (number | null)[] = [];
  const selection = (s: { value: number } | null) => events.push(s?.value ?? null);
  const point = (timeMs: number, value: number) => ({ timeMs, value });
  const render = (rows: ReturnType<typeof point>[]) => React.createElement(PriceChartPlot, {
    ...base, mode: 'line', series: { kind: 'points', data: rows }, onPointSelectionChange: selection,
  });
  const first = point(1, 0);
  const second = point(2, 1);
  const app = await mount(render([first, second]));
  await app.layout(320);
  assert.equal(app.nodes('Path').length, 1);
  await app.access(0, 'activate');
  assert.doesNotMatch(app.summaries()[0], /open|close|volume/i);
  await app.update(render([point(0, 0), first, second]));
  await app.update(render([first, point(2, 0)]));
  await app.update(render([first]));
  await app.layout(0);
  await app.layout(430);
  assert.deepEqual(events, [1, 0, null]);
  await app.close();
});

test('MC1518-04/05/09 pinch dispatches once on release, scoped reset ignores pending edits', async () => {
  const events: import('./market-chart.types').IntervalIntent[] = [];
  const edits: string[] = [];
  const panel = (resetSignal: number) => React.createElement(PriceChartPanel, {
    ...base, resetSignal, activeIntervalId: '5', startingIntervalId: '5', autoIntervalIds: ['1'],
    intervals: [1, 5].map(id => ({ id: String(id), label: id + 'm', durationMs: id })),
    onIntervalRequest: intent => events.push(intent),
    layer: { hitTest: () => 'hit', edit: (_, __, phase) => edits.push(phase), cancel: () => edits.push('cancel') },
  });
  const app = await mount(panel(0));
  await app.layout(390);
  const edit = app.events(0, 1);
  const pinch = app.events(0, 2);
  await act(async () => {
    const down = { x: 15, y: 16 };
    app.events(0, 0).onBegin(down);
    assert.deepEqual(edits, []);
    const drag = recognize(edit, down);
    drag.move(25, 14 / 2);
    assert.deepEqual(drag.trace, ['begin', 'activate', 'update']);
    pinch.onTouchesDown({ numberOfTouches: 2, allTouches: [{ x: 20 }, { x: 100 }] });
    pinch.onUpdate({ numberOfPointers: 2, scale: 7, focalX: 60 });
  });
  assert.equal(events.length, 0);
  assert.deepEqual(edits, ['start', 'move', 'cancel']);
  await act(async () => { pinch.onFinalize({}, true); pinch.onFinalize({}, true); });
  assert.equal(events.length, 1);
  assert.equal(events[0].targetId, '1');
  assert.ok(Object.isFrozen(events[0]));
  assert.ok(events[0].relativeX > 0 && events[0].relativeX < 1);
  await app.update(panel(1));
  assert.match(app.summaries()[0], /T466, T499/);
  await app.close();
});

test('MC1518-07 toolbar keeps controlled visibility and removes the sheet with its feature', async () => {
  const upper = { id: 'u', value: 498, label: 'Upper', accessibilityLabel: 'Upper' };
  const lower = { id: 'l', value: 0, label: 'Lower', accessibilityLabel: 'Lower' };
  const requested: unknown[] = [];
  const panel = (levels: typeof upper[]) => React.createElement(PriceChartPanel, {
    ...base, levels, levelVisibility: { u: true, l: false }, onLevelVisibilityChange: v => requested.push(v),
  });
  const app = await mount(panel([upper, lower]));
  await app.layout(320);
  await app.press('Levels');
  await app.press('Upper, 498');
  assert.equal(JSON.stringify(requested), JSON.stringify([{ u: false, l: false }]));
  assert.equal(app.buttons('Upper, 498')[0].props.accessibilityState.checked, true);
  await app.update(panel([]));
  assert.equal(app.nodes('Modal').length, 0);
  assert.equal(app.buttons('Levels').length, 0);
  await app.close();
});

test('MC1518-08 split preserves both mounted children during fallback and commits once', async () => {
  const { MarketChartSplit } = modules['./market-chart.split'] as typeof import('./market-chart.split');
  const commits: number[] = [];
  let mounts = 0;
  function Child() {
    React.useEffect(() => { mounts++; }, []);
    return null;
  }
  const render = (height: number) => React.createElement(MarketChartSplit, {
    height, initialPanel: 120, onCommit: n => commits.push(n),
    chart: () => React.createElement(Child), lower: React.createElement(Child),
  });
  const app = await mount(render(600));
  const drag = app.events(0, 0);
  const gesture = recognize(drag, { x: 0, y: 0 });
  await act(async () => { gesture.move(0, -60); });
  assert.equal(commits.length, 0);
  await act(async () => { gesture.finish({ translationY: -60 }); });
  await app.update(render(280));
  assert.ok(app.nodes('Scroll')[0].props.scrollEnabled);
  await app.update(render(600));
  await app.access(0, 'activate');
  await app.access(0, 'activate');
  assert.deepEqual(commits, [180, 120]);
  assert.equal(mounts, 2);
  await app.close();
});

test('MC1518-10/OPS two 5,000-sample plots converge during replay and burst', async t => {
  const rows = Array.from({ length: 5000 }, (_, timeMs) => ({ ...data[timeMs % 500], timeMs }));
  const changes: (number | null)[] = [];
  const views: string[] = [];
  let commits = 0;
  let intents = 0;
  Object.assign(work, { normalizations: 0, projections: 0, draws: 0, bars: 0, inputs: 0, volume: 0 });
  const shared = {
    levels: [{ id: 'entry', label: 'Entry', accessibilityLabel: 'Entry price', value: 495 }],
    drawings: [{ id: 'a', kind: 'marker', anchors: [{ timeMs: 4995, value: 495 }] }],
    studies: [{ id: 'reference', parameters: { value: 490 } }],
    layer: { render(plot: geometry.PriceProjection) {
      return React.createElement('Group', {}, React.createElement('Circle', {
        cx: plot.xForTime(4995), cy: plot.yForValue(495),
      }), React.createElement('Line', { y1: plot.yForValue(490), y2: plot.yForValue(490) }));
    } },
  };
  const target = rows.map((row, i) => ({ ...row, timeMs: i * 2 - 4999 }));
  let request: import('./market-chart.types').IntervalIntent | undefined;
  let change: ((id: string) => void) | undefined;
  let destination: ReturnType<typeof intervals.resolveInterval> | undefined;
  const render = (sequence: number) => {
    const sample = { timeMs: 4999, open: 0, low: 0, close: sequence, high: sequence };
    const series = { kind: 'candles' as const, data: [...rows.slice(0, -1), sample] };
    if (sequence === 125) {
      assert.ok(request);
      destination = intervals.resolveInterval({ marketKey: 'A', seriesKey: 'same', intervalId: '1', series }, request,
        { marketKey: 'A', seriesKey: 'two', intervalId: '2', requestId: request.requestId,
          series: { kind: 'candles', data: target } }, 'two');
      assert.ok(typeof destination === 'object');
    }
    const switched = typeof destination === 'object' ? destination : undefined;
    return React.createElement(React.Profiler, { id: 'pair', onRender: () => { commits++; } },
      React.createElement(PriceChartPlot, { ...base, ...shared,
        series: switched ? { kind: 'candles', data: [...target.slice(0, -1), sample] } : series,
        seriesKey: switched?.seriesKey ?? base.seriesKey, transition: switched?.transition,
        intervals: [1, 2].map(durationMs => ({ id: String(durationMs), label: String(durationMs), durationMs })),
        activeIntervalId: switched?.intervalId ?? '1', onIntervalRequest: intent => { intents++; request = intent; },
        renderControls: controls => { change = controls.interval; return null; },
        formatAxisPrice: () => '0000',
        onViewportChange: event => views.push(JSON.stringify(event)),
        onSelectionChange: s => changes.push(s.candle?.close ?? null) }),
      React.createElement(PriceChartPlot, { ...base, ...shared, marketKey: 'other', series }));
  };
  const app = await mount(render(0));
  await app.layout(390);
  await app.access(0, 'activate');
  let sequence = 0;
  let elapsed = 0;
  for (const frequency of [10, 20]) {
    for (let i = 0; i < frequency * 60; i++) {
      if (sequence === 100) {
        const hold = app.events(0, 0);
        const pan = app.events(0, 1);
        await act(async () => {
          hold.onBegin({ x: 10, y: 10 }); pan.onStart();
          pan.onUpdate({ translationX: 330 }); pan.onEnd({ translationX: 330, velocityX: 0 }, true);
        });
      }
      if (sequence === 101) await act(async () => change?.('2'));
      await app.update(render(++sequence));
      elapsed += 1000 / frequency;
      await act(async () => advance(elapsed));
    }
    assert.match(app.summaries()[1], new RegExp('Close ' + sequence + ' up'));
    assert.doesNotMatch(app.summaries()[0], /T4999/);
  }
  assert.deepEqual(changes, [...Array.from({ length: 101 }, (_, n) => n), null]);
  assert.equal(views.length, 3);
  assert.equal(new Set(views).size, 3);
  const before = JSON.parse(views[1]);
  const after = JSON.parse(views[2]);
  assert.ok(Math.abs(before.startTimeMs + before.endTimeMs - after.startTimeMs - after.endTimeMs) <= 2);
  await app.close();
  assert.equal(frames.size, 0);
  assert.equal(intents, 1);
  assert.equal(clock.size, 0);
  assert.equal(work.bars, work.volume);
  t.diagnostic(JSON.stringify({ ...work, commits, intents, sequence, plots: 2, changes: changes.length, views: views.length, pending: frames.size }));
});

test('MC1518-04/06 actual preview resolves deferred replies, refusal, retry, reset and market switch', async () => {
  const queue = new Map<number, () => void>();
  let id = 0;
  const app = await mountPreview({
    setTimeout: ((fn: () => void) => { queue.set(++id, fn); return id; }) as unknown as typeof setTimeout,
    clearTimeout: ((key: number) => { queue.delete(key); }) as typeof clearTimeout,
  });
  const complete = async (key: number) => {
    const resolve = queue.get(key)!;
    queue.delete(key);
    await act(async () => resolve());
  };
  const interval = async (from: string, to: string) => {
    await app.press('Interval ' + from);
    await app.press(to);
  };
  await app.layout(390);
  await interval('5m', '15m');
  await interval('5m', '30m');
  await complete(2);
  await complete(1);
  assert.equal(app.buttons('Interval 30m').length, 1);
  assert.match(app.summaries()[0], /18:30, 11:00/);
  await app.press('Refuse next');
  await interval('30m', '15m');
  await complete(3);
  assert.equal(app.buttons('Interval 30m').length, 1);
  await app.press('Retry interval');
  await complete(4);
  assert.equal(app.buttons('Interval 15m').length, 1);
  await interval('15m', '1h');
  const stale = queue.get(5)!;
  await app.press('Reset chart');
  assert.equal(queue.has(5), false);
  await complete(6);
  await act(async () => stale());
  assert.equal(app.buttons('Interval 5m').length, 1);
  await app.press('Fail next');
  await app.press('View history');
  await app.press('View history');
  assert.equal(queue.size, 1);
  const anchor = app.summaries()[0];
  await complete(7);
  assert.equal(queue.size, 0);
  await app.press('Retry history');
  await complete(8);
  assert.equal(app.summaries()[0], anchor);
  await interval('5m', '15m');
  await app.press('Prediction');
  assert.equal(queue.size, 0);
  await app.layout(390);
  assert.match(app.summaries()[0], /Yes probability.*Value .*%/);
  await app.close();
});

test('MC1517-07/QA enlarged interval label and overflow keep all actions at constrained widths', async () => {
  let calls = 0;
  const app = await mount(React.createElement(PriceChartPanel, {
    ...base, intervals: [15, 30].map(n => ({ id: String(n), label: n + 'm', durationMs: n })),
    activeIntervalId: '15', onIntervalRequest: () => {}, onModeChange: () => { calls++; },
    actions: [{ id: 'drawing', label: 'Drawing', disabled: true, onPress: () => { calls++; } },
      { id: 'studies', label: 'Indicators', onPress: () => { calls++; } }],
    levels: [{ id: 'target', value: 498, label: 'Target', accessibilityLabel: 'Target' }],
    onLevelVisibilityChange: () => {},
  }));
  for (const width of [320, 375, 390, 430]) {
    await app.layout(width);
    assert.equal(app.buttons('Interval 15m').length, 1);
    assert.equal(app.buttons('Reset chart').length, 1);
    const row = app.nodes('View').find(n => n.props.style?.justifyContent === 'space-evenly')!;
    const widths = row.findAllByType('View' as never).map(n => n.props.style?.width).filter(Number.isFinite);
    assert.ok(widths.length >= 3 && widths.every(n => n >= 48) && widths.reduce((a, b) => a + b, 0) <= width);
    await app.press('More chart actions');
    for (const label of ['Drawing', 'Indicators', 'Levels', 'Zoom in', 'Zoom out', 'Show line']) {
      assert.equal(app.buttons(label).length, 1);
    }
    assert.equal(app.buttons('Drawing')[0].props.onPress, undefined);
    await app.press('Show line');
    assert.equal(app.nodes('Modal').length, 0);
  }
  assert.equal(calls, 4);
  await app.close();
});

test('MC1518-01/03 public preview pan, reset, confirmed marker hit, vertical rejection and miss', async () => {
  const app = await mountPreview();
  await app.layout(390);
  const ready = app.summaries()[0];
  const pitch = () => {
    const wicks = app.nodes('Path').filter(n => n.props.strokeWidth === 1)
      .flatMap(n => Array.from(String(n.props.d).matchAll(/M(-?[\d.]+),[\d.]+V/g), m => Number(m[1]))).sort((a, b) => a - b);
    return (wicks.at(-1)! - wicks[0]) / (wicks.length - 1);
  };
  const report = () => app.nodes('Text').find(n => n.props.testID === 'chart-viewport')!.props.children;
  await act(async () => advance(0));
  assert.match(report(), /08:15 UTC.*Latest edge/);
  const originalPitch = pitch();
  async function drag(x: number, y: number, dx: number, dy: number) {
    const down = { x, y };
    await act(async () => {
      const hold = app.events(0, 0);
      hold.onBegin(down);
      const pan = recognize(app.events(0, 1), down);
      hold.onTouchesMove({ allTouches: [{ x: x + dx, y: y + dy }] });
      const last = pan.move(dx, dy);
      pan.finish(last);
      hold.onFinalize();
      assert.deepEqual(pan.trace, dy > 8 ? ['begin', 'fail'] : ['begin', 'activate', 'update', 'end']);
    });
  }
  await drag(60, 50, 42, 0);
  assert.notEqual(app.summaries()[0], ready);
  assert.ok(Math.abs(pitch() - originalPitch) < 0.01);
  await act(async () => advance(16));
  assert.match(report(), /History/);
  assert.doesNotMatch(report(), /08:15 UTC/);
  await app.press('Reset chart');
  assert.equal(app.summaries()[0], ready);
  await act(async () => advance(32));
  assert.match(report(), /08:15 UTC.*Latest edge/);
  await app.press('Sample tools');
  if (!app.buttons('Sample marker').length) await app.press('More chart actions');
  await app.press('Sample marker');
  const marker = () => app.nodes('Circle').find(n => n.props.r === 10)!.props;
  const { cx, cy } = marker();
  await drag(cx, cy, 0, 12);
  assert.equal(marker().cy, cy);
  await drag(cx, cy, -25, 2);
  assert.ok(Math.abs(marker().cx - cx + 25) < 0.01);
  assert.equal(app.summaries()[0], ready);
  await drag(40, 50, 42, 0);
  assert.notEqual(app.summaries()[0], ready);
  await app.close();
});

test('MC1517-01/06/QA both public hosts, same-pair pools and actual endpoints', async () => {
  const app = await mountPreview();
  const has = (text: string) => app.nodes('Text').some(n => n.props.children === text);
  for (const name of ['Price', 'Liquidity', 'Prediction']) {
    await app.press(name);
    await app.layout(375);
    if (name === 'Liquidity') {
      assert.ok(has('SOL / USDC'));
      const path = app.nodes('Path')[0].props.d;
      await app.access(0, 'activate');
      await app.press('Pool B');
      assert.equal(app.summaries().length, 0);
      await app.layout(375);
      assert.ok(has('SOL / USDC'));
      assert.notEqual(app.nodes('Path')[0].props.d, path);
    }
    if (name === 'Prediction') {
      assert.equal(app.buttons('Show candles').length, 0);
      await app.access(0, 'activate');
      assert.ok(has('100.0%'));
      await app.access(0, 'previous');
      assert.ok(has('0.0%'));
      assert.ok(!has('Volume'));
      await app.access(0, 'clear');
    } else {
      await app.press('Show line');
      assert.ok(app.nodes('Path').some(n => n.props.strokeWidth === 2));
      await app.press('Show candles');
    }
    await app.press('Bare plot');
    await app.layout(375);
    assert.equal(app.buttons('Reset chart').length, 0);
    assert.ok(app.nodes('Path').length);
    await app.press('Remove quote');
    assert.doesNotMatch(app.summaries()[0], /Live/);
    await app.press('Show quote');
    await app.press('Show panel');
    await app.layout(375);
    assert.equal(app.buttons('Reset chart').length, 1);
  }
  await app.close();
});

test('MC1517-09 identical candles preserve legacy openings and opt-in conversion', async () => {
  for (const Chart of [charts.MarketChart, charts.MarketChartPanel]) {
    for (const [preset, initialVisibleCandles, count] of [[undefined, undefined, 90], [undefined, 48, 48], ['v2', undefined, 34]] as const) {
      let span = 0;
      const app = await mount(React.createElement(Chart as React.ComponentType<any>, {
        seriesKey: 'fixture', marketKey: 'fixture', preset, candles: data, mode: 'candles',
        initialVisibleCandles, accessibilityLabel: 'Price', formatPrice: String, formatTime: String,
        overlay: (g: paths.MarketChartGeometry) => { span = g.viewport.end - g.viewport.start; return null; },
      }));
      await app.layout(390);
      assert.equal(span, count);
      assert.ok(app.nodes('Path').length);
      await app.close();
    }
  }
});

test('MC1517-04 delayed data, range precedence, bounds and fractional stops', async () => {
  const render = (n: number, start = 4, end = 25) => React.createElement(charts.MarketChartPanel, {
    ...base, preset: 'v2', series: { kind: 'candles', data: data.slice(0, n) },
    initialRange: { startTimeMs: start, endTimeMs: end }, initialVisibleCandles: 12,
    minimumVisibleCandles: 9, maximumVisibleCandles: 17,
  });
  const app = await mount(render(0));
  await app.update(render(35));
  await app.layout(320);
  assert.match(app.summaries()[0], /T9,/);
  assert.equal(app.buttons('Zoom out')[0].props.disabled, true);
  await app.close();
  for (const n of [0, 1, 7, 8, 33, 34, 35]) {
    const { start, end } = geometry.openingWindow(data.slice(0, n), { startTimeMs: 9, endTimeMs: 2 }, 12);
    assert.equal(end - start, Math.min(n, 12));
    assert.equal(geometry.zoomCount(n, Math.min(n, 16.5), 'in'), n <= 8 ? undefined : 12);
    assert.equal(geometry.zoomCount(n, Math.min(n, 16.5), 'out'), n <= 8 ? undefined : 17);
  }
});

async function automaticPreview() {
  const app = await mountPreview(timers);
  await app.layout(390);
  await app.press('Auto interval');
  await app.press('Slow replies');
  const pinch = recognize(app.events(0, 2), { x: 130, y: 50 });
  const requests = () => app.nodes('Text').find(n => n.props.testID === 'chart-requests')!.props.children;
  async function settle() {
    await act(async () => pinch.pinch(7, 130));
    await drainTimers();
    assert.equal(requests(), 'Intervals 1 · Pages 0');
    assert.equal(clock.size, 1);
    return [...clock.values()][0];
  }
  return { app, pinch, requests, settle };
}

for (const scale of [0.25, 2]) {
  test('MC1518-03/04/05/09 consecutive pinches ignore superseded replies at scale ' + scale, async () => {
    async function replay(early: boolean) {
      const { app, pinch, requests, settle } = await automaticPreview();
      const firstReply = await settle();
      await act(async () => pinch.finish({}));
      const second = recognize(app.events(0, 2), { x: 130, y: 50 });
      await act(async () => {
        second.pinch(scale, 130);
        if (early) firstReply();
      });
      await act(async () => second.finish({}));
      if (!early) await act(async () => firstReply());
      await drainTimers();
      const axis = app.nodes('View').find(n => n.props.accessibilityLabel === 'Time scale')!;
      const result = {
        interval: app.buttons('Interval 5m').length ? '5m' : '1m',
        density: axis.props.accessibilityValue.text, summary: app.summaries()[0], requests: requests(),
      };
      await app.close();
      assert.equal(clock.size + frames.size, 0);
      return result;
    }
    const control = await replay(false);
    assert.equal(control.interval, scale === 2 ? '1m' : '5m');
    assert.equal(control.density, scale === 2 ? '20.0 candles' : '32.0 candles');
    assert.match(control.summary, scale === 2 ? /09:35, 10:02/ : /08:20, 11:00/);
    assert.equal(control.requests, scale === 2 ? 'Intervals 2 · Pages 0' : 'Intervals 1 · Pages 0');
    assert.deepEqual(await replay(true), control);
  });
}

test('MC1518-04/09 consecutive pinches allow a late reply before new movement', async () => {
  const { app, pinch, requests, settle } = await automaticPreview();
  const firstReply = await settle();
  await act(async () => pinch.finish({}));
  await act(async () => {
    app.events(0, 2).onTouchesDown({ numberOfTouches: 2, allTouches: [{ x: 90 }, { x: 170 }] });
    firstReply();
  });
  assert.equal(app.buttons('Interval 1m').length, 1);
  assert.match(app.summaries()[0], /09:33, 10:05/);
  assert.equal(requests(), 'Intervals 1 · Pages 0');
  await app.close();
  assert.equal(clock.size + frames.size, 0);
});

test('MC1518-04/05 pinch movement and settlement preserve a pending explicit interval', async () => {
  const { app, pinch, requests } = await automaticPreview();
  await app.press('Interval 5m');
  await app.press('15m');
  await act(async () => { pinch.pinch(7, 130); pinch.finish({}); });
  await drainTimers();
  assert.equal(app.buttons('Interval 15m').length, 1);
  assert.equal(requests(), 'Intervals 1 · Pages 0');
  await app.close();
  assert.equal(clock.size + frames.size, 0);
});

test('MC1518-04/05 consecutive pinches preserve an equivalent pending reply', async () => {
  const { app, pinch, requests, settle } = await automaticPreview();
  const firstReply = await settle();
  await act(async () => pinch.finish({}));
  const second = recognize(app.events(0, 2), { x: 130, y: 50 });
  // The first pinch clamped locally to eight slots. Request the same raw duration again.
  await act(async () => { second.pinch(8 / (34 / 7), 130); second.finish({}); });
  await act(async () => firstReply());
  assert.equal(app.buttons('Interval 1m').length, 1);
  assert.match(app.summaries()[0], /09:33, 10:05/);
  assert.equal(requests(), 'Intervals 1 · Pages 0');
  await app.close();
  assert.equal(clock.size + frames.size, 0);
});

for (const reverse of [false, true]) {
  test('MC1518-03/04/05/09 reply before settlement after pinch ' + (reverse ? 'reversal' : 'change'), async () => {
    const { app, pinch, requests, settle } = await automaticPreview();
    const stale = await settle();
    await act(async () => {
      if (reverse) pinch.pinch(1, 130);
      else pinch.pinch(10, 165);
      // Deliver the already queued reply before React rerenders or the next settle timer fires.
      stale();
    });
    assert.equal(app.buttons('Interval 5m').length, 1, app.summaries()[0]);
    assert.equal(requests(), 'Intervals 1 · Pages 0');
    assert.equal(clock.size, 1);
    await drainTimers();
    await act(async () => pinch.finish({}));
    await drainTimers();
    assert.equal(app.buttons(reverse ? 'Interval 5m' : 'Interval 1m').length, 1);
    const scale = app.nodes('View').find(n => n.props.accessibilityLabel === 'Time scale')!;
    assert.equal(scale.props.accessibilityValue.text, reverse ? '34.0 candles' : '17.0 candles');
    assert.match(app.summaries()[0], reverse ? /08:15, 11:00/ : /09:34, 09:58/);
    assert.equal(requests(), reverse ? 'Intervals 1 · Pages 0' : 'Intervals 2 · Pages 0');
    assert.equal(clock.size, 0);
    await app.close();
    assert.equal(clock.size + frames.size, 0);
  });
}

test('MC1518-03/04/05 changed automatic pinch uses the final projection for the same target', async () => {
  async function project(delayed: boolean) {
    const { app, pinch, requests, settle } = await automaticPreview();
    const late = delayed ? await settle() : undefined;
    await act(async () => { pinch.pinch(10, 165); pinch.finish({}); });
    await drainTimers();
    if (late) await act(async () => late());
    assert.equal(app.buttons('Interval 1m').length, 1);
    const scale = app.nodes('View').find(n => n.props.accessibilityLabel === 'Time scale')!;
    const result = [scale.props.accessibilityValue.text, app.summaries()[0]];
    const count = requests();
    await app.close();
    assert.equal(clock.size + frames.size, 0);
    return { result, count };
  }
  const direct = await project(false);
  const delayed = await project(true);
  assert.equal(direct.result[0], '17.0 candles');
  assert.match(direct.result[1], /09:34, 09:58/);
  assert.deepEqual(delayed.result, direct.result);
  assert.equal(direct.count, 'Intervals 1 · Pages 0');
  assert.equal(delayed.count, 'Intervals 2 · Pages 0');
});

test('MC1518-03/05 automatic pinch midpoint alone supersedes the pending anchor', async () => {
  const { app, pinch, requests, settle } = await automaticPreview();
  const stale = await settle();
  await act(async () => { pinch.pinch(7, 165); pinch.finish({}); });
  await act(async () => stale());
  assert.equal(app.buttons('Interval 5m').length, 1);
  assert.equal(requests(), 'Intervals 2 · Pages 0');
  assert.equal(clock.size, 1);
  await drainTimers();
  const shifted = app.summaries()[0];
  assert.equal(app.buttons('Interval 1m').length, 1);
  await app.close();

  const direct = await automaticPreview();
  await act(async () => { direct.pinch.pinch(7, 165); direct.pinch.finish({}); });
  await drainTimers();
  assert.equal(direct.app.summaries()[0], shifted);
  await direct.app.close();
  assert.equal(clock.size + frames.size, 0);
});

for (const outcome of ['cancel', 'disable', 'disable after release', 'release', 'reverse', 'explicit']) {
  test('MC1518-04/05/09 delayed automatic pinch ' + outcome, async () => {
    const { app, pinch, requests, settle } = await automaticPreview();
    const late = await settle();
    if (outcome === 'explicit') {
      await app.press('Interval 5m');
      await app.press('15m');
    }
    if (outcome === 'disable' || outcome === 'explicit') await app.press('Auto interval');
    await act(async () => {
      if (outcome === 'reverse') pinch.pinch(1, 130);
      pinch.finish({}, outcome !== 'cancel' && outcome !== 'explicit');
    });
    if (outcome === 'disable after release') await app.press('Auto interval');
    const pending = clock.size;
    await act(async () => late());
    await drainTimers();
    const expected = outcome === 'release' ? '1m' : outcome === 'explicit' ? '15m' : '5m';
    assert.equal(app.buttons('Interval ' + expected).length, 1, app.summaries()[0]);
    assert.equal(pending, expected === '5m' ? 0 : 1);
    assert.equal(requests(), outcome === 'explicit' ? 'Intervals 2 · Pages 0' : 'Intervals 1 · Pages 0');
    await app.close();
    assert.equal(clock.size + frames.size, 0);
  });
}

test('MC1518-05/09 stationary settle, unchanged pinch, opt-out and interruption', async () => {
  const app = await mountPreview(timers);
  await app.layout(390);
  const requests = () => app.nodes('Text').find(n => n.props.testID === 'chart-requests')!.props.children;
  const pinch = app.events(0, 2);
  const move = () => pinch.onUpdate({ numberOfPointers: 2, scale: 7, focalX: 130 });
  async function start() {
    await act(async () => {
      pinch.onTouchesDown({ numberOfTouches: 2, allTouches: [{ x: 90 }, { x: 170 }] });
      move();
    });
  }
  await start();
  await act(async () => pinch.onFinalize({}, true));
  assert.equal(requests(), 'Intervals 0 · Pages 0');
  await app.press('Reset chart');
  await app.press('Auto interval');
  await start();
  assert.equal(clock.size, 1);
  await act(async () => lifecycle.forEach(listener => listener('background')));
  assert.equal(clock.size, 0);
  await act(async () => lifecycle.forEach(listener => listener('active')));
  await app.press('Reset chart');
  await start();
  await drainTimers();
  assert.equal(requests(), 'Intervals 1 · Pages 0');
  await act(async () => { move(); pinch.onFinalize({}, true); });
  assert.equal(clock.size, 1);
  await drainTimers();
  assert.equal(app.buttons('Interval 1m').length, 1);
  assert.equal(requests(), 'Intervals 1 · Pages 0');
  await app.close();
  assert.equal(clock.size, 0);
});

test('MC1518-04/06/10 host failures, cancellation, live replay, prepend, exhaust and late pool reply', async () => {
  const app = await mountPreview(timers);
  const message = (s: string) => app.nodes('Text').some(n => n.props.children === s);
  const request = async () => { await app.press('Interval 5m'); await app.press('15m'); };
  await app.layout(390);
  const initial = app.summaries()[0];
  for (const [input, reason] of [['Wrong series next', 'Unexpected series'], ['Fail next', 'Interval failed'],
    ['Missing anchor next', 'Time unavailable']]) {
    await app.press(input);
    await request();
    await drainTimers();
    assert.ok(message(reason));
    assert.equal(app.summaries()[0], initial);
    assert.equal(clock.size, 0);
  }
  await request();
  await app.press('Cancel request');
  assert.equal(clock.size, 0);
  await drainTimers();
  assert.equal(app.summaries()[0], initial);
  await app.access(0, 'activate');
  const old = app.summaries()[0];
  await app.press('Correct');
  assert.notEqual(app.summaries()[0], old);
  await app.access(0, 'clear');
  await app.press('Append');
  await app.press('Burst');
  assert.match(app.summaries()[0], /12:45/);
  await app.press('View history');
  await app.access(0, 'activate');
  const anchor = app.summaries()[0];
  await drainTimers();
  await app.press('Append');
  assert.equal(app.summaries()[0], anchor);
  await app.access(0, 'clear');
  for (let i = 0; i < 4; i++) {
    await app.press('View history');
    assert.equal(clock.size, 1);
    await drainTimers();
  }
  assert.ok(message('Start of history'));
  assert.ok(message('Intervals 4 · Pages 5'));
  await app.press('Reset chart');
  assert.equal(app.buttons('View history').length, 1);
  await app.press('Liquidity');
  await app.layout(390);
  await request();
  const late = [...clock.values()][0];
  await app.press('Pool B');
  assert.equal(clock.size, 0);
  await act(async () => late());
  await app.layout(390);
  assert.equal(app.buttons('Interval 5m').length, 1);
  assert.ok(message('Intervals 0 · Pages 0'));
  await app.close();
});

test('MC1518-07/QA uncontrolled levels survive a series change, isolate peers and reset by market', async () => {
  const changes: unknown[] = [];
  let focused = 0;
  const levels = [{ id: 'u', label: 'Upper', accessibilityLabel: 'Upper', value: 510 },
    { id: 'l', label: 'Lower', accessibilityLabel: 'Lower', value: -200 }];
  const render = (marketKey: string, seriesKey: string, locked = false) => React.createElement('Pair', {},
    React.createElement(charts.MarketChartPanel, { ...base, marketKey, seriesKey, preset: 'v2', levels,
      ...(locked ? { levelVisibility: {} } : { onLevelVisibilityChange: (map: unknown) => changes.push(map) }) }),
    React.createElement(charts.MarketChartPanel, { ...base, preset: 'v2', levels }));
  const app = await mount(render('A', '1'), { focus() { focused++; } });
  await app.layout(390);
  await app.press('Levels');
  await app.press('Upper, 510');
  assert.equal(JSON.stringify(changes), '[{"u":false,"l":true}]');
  assert.equal(app.buttons('Upper, 510')[0].props.accessibilityState.checked, false);
  assert.equal(app.buttons('Lower, -200')[0].props.accessibilityState.checked, true);
  await app.press('Close');
  assert.equal(focused, 1);
  assert.equal(app.nodes('Label').filter(n => n.props.children === '↓ -200').length, 2);
  await app.update(render('A', '2'));
  await app.layout(375);
  await app.press('Levels');
  assert.equal(app.buttons('Upper, 510')[0].props.accessibilityState.checked, false);
  await app.update(render('B', '2', true));
  await app.layout(375);
  assert.equal(app.nodes('Modal').length, 0);
  await app.press('Levels');
  assert.equal(app.buttons('Upper, 510')[0].props.accessibilityState.checked, true);
  assert.equal(app.buttons('Upper, 510')[0].props.onPress, undefined);
  await app.close();
});

test('MC1517-08 MC1518-08/09 split capture excludes plot input, cancels and restores through zero', async () => {
  const commits: number[] = [];
  const render = (height: number) => React.createElement(charts.MarketChartSplit, {
    height, initialPanel: 120, lower: React.createElement('Lower'), onCommit: value => commits.push(value),
    chart: space => React.createElement(charts.MarketChart, { ...base, preset: 'v2', height: space,
      initialRange: { startTimeMs: 200, endTimeMs: 233 } }),
  });
  const app = await mount(render(600));
  await app.layout(320);
  const start = app.summaries()[0];
  const down = { x: 35, y: 42 };
  const divider = recognize(app.events(3, 0), down);
  await act(async () => {
    divider.move(0, -40);
    app.events(0, 0).onBegin(down);
    const pan = recognize(app.events(0, 1), down);
    pan.finish(pan.move(54, 0));
  });
  assert.equal(app.summaries()[0], start);
  assert.ok(app.nodes('View').some(n => n.props.style?.backgroundColor === tokens.colors.accent));
  await act(async () => divider.finish({ translationY: -40 }, false));
  assert.deepEqual(commits, []);
  await app.access(3, 'increment');
  await app.access(3, 'decrement');
  assert.deepEqual(commits, [144, 120]);
  await app.update(render(0));
  assert.equal(app.nodes('Svg').length, 0);
  await app.update(render(600));
  await app.layout(320);
  assert.equal(app.summaries()[0], start);
  await app.access(0, 'older');
  assert.notEqual(app.summaries()[0], start);
  await app.close();
});

test('MC1517-07 editing replaces normal actions and interval stays reachable with long labels', async () => {
  let calls = 0;
  const label = 'Thirty minute observations';
  const render = (editing: boolean) => React.createElement(charts.MarketChartPanel, {
    ...base, preset: 'v2', activeIntervalId: 'a', onIntervalRequest() {},
    intervals: [{ id: 'a', label, durationMs: 1800000 }, { id: 'b', label: 'B', durationMs: 60000 }],
    editingActions: editing ? [{ id: 'save', label: 'Save', onPress: () => { calls++; } }] : undefined,
  });
  const app = await mount(render(false));
  await app.layout(320);
  await app.press('Interval ' + label);
  assert.equal(app.buttons(label).length, 1);
  await app.update(render(true));
  assert.equal(app.nodes('Modal').length, 0);
  assert.equal(app.buttons('Zoom in').length, 0);
  await app.press('Save');
  assert.equal(calls, 1);
  await app.close();
});

test('MC1518-02 point slide sends only A, B, corrected B and clear', async () => {
  const selected: (number | null)[] = [];
  const render = (value: number) => React.createElement(charts.MarketChart, {
    ...base, mode: 'line', preset: 'v2', series: { kind: 'points', data: [{ timeMs: 1, value: 0 }, { timeMs: 3, value }] },
    onPointSelectionChange: item => selected.push(item?.value ?? null),
  });
  const app = await mount(render(1));
  await app.layout(390);
  const hold = app.events(0, 0);
  const a = { x: 32, y: 40 };
  await act(async () => {
    hold.onBegin(a);
    hold.onStart(a);
    hold.onUpdate(a);
    hold.onUpdate({ x: 260, y: 40 });
  });
  await app.update(render(0.75));
  await app.update(render(0.75));
  await act(async () => { hold.onFinalize(); hold.onFinalize(); });
  assert.deepEqual(selected, [0, 1, 0.75, null]);
  await app.close();
});

test('MC1518-04/10/OPS preview accepts only the latest reply amid history, correction and live ticks', async () => {
  const ticks = new Set<() => void>();
  const app = await mountPreview({
    ...timers,
    setInterval: ((fn: () => void) => { ticks.add(fn); return fn; }) as unknown as typeof setInterval,
    clearInterval: ((fn: () => void) => ticks.delete(fn)) as unknown as typeof clearInterval,
  });
  await app.layout(390);
  await app.press('Run live');
  await act(async () => ticks.forEach(fn => fn()));
  await app.press('Pause live');
  assert.equal(ticks.size, 0);
  assert.match(app.summaries()[0], /11:05/);
  await app.press('View history');
  await app.access(0, 'activate');
  const historical = app.summaries()[0];
  await app.press('Correct');
  await app.press('Burst');
  await drainTimers();
  assert.equal(app.summaries()[0], historical);
  await app.press('Slow replies');
  await app.press('Interval 5m');
  await app.press('15m');
  await app.press('Slow replies');
  await app.press('Interval 5m');
  await app.press('30m');
  await app.press('Append');
  await app.press('Correct');
  const [older, newer] = [...clock.values()];
  assert.equal(clock.size, 2);
  await act(async () => newer());
  const accepted = app.summaries()[0];
  assert.equal(app.buttons('Interval 30m').length, 1);
  await act(async () => older());
  assert.equal(app.summaries()[0], accepted);
  assert.ok(app.nodes('Text').some(n => n.props.children === 'Intervals 2 · Pages 1'));
  await app.press('Reset chart');
  assert.equal(clock.size, 1);
  await drainTimers();
  // 1 tick + 20 burst + 1 append at five minutes. Corrections do not advance time.
  assert.match(app.summaries()[0], /12:50/);
  await app.access(0, 'activate');
  const i = 499 + 22 + 1;
  const expected = 146 + Math.sin(i / 6) + 0.44 * Math.cos(i / 2) + 0.18 * Math.sin(i * 8) + 0.05;
  assert.ok(app.nodes('Text').some(n => n.props.children === '$' + expected.toFixed(2)));
  await app.close();
  assert.equal(clock.size + frames.size + ticks.size, 0);
});

test('MC1518-09 hit handle wins over body, removal and disposal each cancel exactly once', async () => {
  const edits: string[] = [];
  const render = (enabled: boolean) => React.createElement(charts.MarketChartPanel, {
    ...base, preset: 'v2', layer: enabled ? {
      hitHandle: () => 'handle', hitTest: () => 'body',
      edit: (id, _, phase) => edits.push(id + phase), cancel: id => edits.push(id + 'cancel'),
    } : undefined,
  });
  const app = await mount(render(true));
  await app.layout(390);
  async function begin() {
    const origin = { x: 120, y: 20 };
    const drag = recognize(app.events(0, 1), origin);
    await act(async () => { app.events(0, 0).onBegin(origin); drag.move(14, 0); });
    return drag;
  }
  const first = await begin();
  await app.update(render(false));
  await act(async () => first.finish({ x: 134, y: 20 }));
  await app.update(render(true));
  await begin();
  await app.close();
  const phases = ['handlestart', 'handlemove', 'handlecancel'];
  assert.deepEqual(edits, [...phases, ...phases]);
});

test('MC1517-QA UI-02 mapped opaque token contrast and MC1519-QA tile roles', t => {
  function luminance(hex: string) {
    const linear = [1, 3, 5].map(i => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  }
  const c = tokens.colors;
  const ratio = (fg: string, bg: string) => (luminance(fg) + 0.05) / (luminance(bg) + 0.05);
  for (const fg of [c.textDim, c.bone, c.accent]) {
    for (const bg of [c.ground, c.walletCore, c.backgroundDark, c.lift]) assert.ok(ratio(fg, bg) >= 4.5);
  }
  // Focus and checkmarks are on lift. Lines sit on ground in previews and walletCore on the plot.
  assert.ok(ratio(c.accent, c.lift) >= 3);
  for (const fg of [c.accent, c.viridian, c.vermillion, c.bone, c.textDim]) assert.ok(ratio(fg, c.ground) >= 3);
  for (const fg of [c.viridian, c.vermillion, c.textFaint]) assert.ok(ratio(fg, c.walletCore) >= 3);
  t.diagnostic(JSON.stringify({ dimGround: ratio(c.textDim, c.ground), downCore: ratio(c.vermillion, c.walletCore),
    faintCore: ratio(c.textFaint, c.walletCore), goldCore: ratio(c.accent, c.walletCore) }));
});

test('MC1518-03/04/06 fractional pan survives prepend and inspected interval focal x survives commit', async () => {
  const steps = [1, 2].map(durationMs => ({ id: String(durationMs), label: String(durationMs), durationMs }));
  let intent: import('./market-chart.types').IntervalIntent | undefined;
  let projection!: geometry.PriceProjection;
  const render = (rows: typeof data, interval = '1') => React.createElement(charts.MarketChartPanel, {
    ...base, preset: 'v2', seriesKey: 's' + interval, intervals: steps, activeIntervalId: interval,
    series: { kind: 'candles', data: rows }, formatAxisPrice: () => '000',
    initialRange: { startTimeMs: 200, endTimeMs: 233 },
    layer: { render: plot => { projection = plot; return null; } },
    onIntervalRequest: next => { intent = next; }, transition: interval === '2' ? intent : undefined,
  });
  const app = await mount(render(data));
  await app.layout(390);
  const origin = { x: 120, y: 50 };
  const x = projection.xForTime(216);
  const pitch = (390 - 4 - 55 - 56) / 34;
  const pan = recognize(app.events(0, 1), origin);
  await act(async () => {
    app.events(0, 0).onBegin(origin);
    pan.move(15, 0);
  });
  const extended = [{ ...data[0], timeMs: -1 }, ...data];
  await app.update(render(extended));
  assert.ok(Math.abs(projection.xForTime(216) - x - 15) < 0.01);
  await act(async () => pan.finish(pan.move(15 + pitch / 4, 0)));
  assert.ok(Math.abs(projection.xForTime(216) - x - 15 - pitch / 4) < 0.01);
  await app.access(0, 'activate');
  await app.access(0, 'previous');
  const dot = app.nodes('Circle')[0].props.cx;
  await app.press('Interval 1');
  await app.press('2');
  assert.ok(intent);
  assert.equal(intent.atLiveEdge, false);
  assert.ok(Math.abs(4 + intent.relativeX * 331 - dot) <= 1);
  const target = data.filter(row => row.timeMs % 2 === 0);
  await app.update(render(target, '2'));
  assert.ok(Math.abs(projection.xForTime(intent.focalTimeMs) - dot) <= 1);
  await app.close();
  const fresh = await mount(render(target, '2'));
  await fresh.layout(390);
  assert.match(fresh.summaries()[0], /T200,/);
  await fresh.close();
});

test('MC1517-07/QA all feature subsets keep interval and reset reachable at enlarged widths', () => {
  const { toolbarLayout } = modules['./price-chart.controls'] as typeof import('./price-chart.controls');
  for (const width of [320, 375, 390, 430]) {
    for (let mask = 0; mask < 128; mask++) {
      const items = ['interval', 'drawing', 'studies', 'levels', 'mode', 'zoom', 'reset']
        .flatMap((id, i) => mask & (1 << i) ? (id === 'zoom' ? ['out', 'in'] : [id])
          .map(label => ({ id: label, label, priority: [8, 5, 4, 3, 1, 2, 9][i], width: id === 'interval' ? 110 : 48 })) : []);
      const { row, more } = toolbarLayout(items, width);
      assert.equal(new Set([...row, ...more]).size, items.length);
      assert.ok(row.reduce((sum, item) => sum + item.width!, more.length ? 48 : 0) <= width);
      assert.ok(more.every(item => item.priority < 8));
    }
  }
});

test('MC1518-07/QA preview position, range and probability switches and marker alternative', async () => {
  const app = await mountPreview();
  for (const [host, names] of [['Price', ['Entry', 'TP', 'SL', 'Liquidation']], ['Liquidity', ['Upper', 'Lower']],
    ['Prediction', ['Even']]] as const) {
    await app.press(host);
    await app.layout(390);
    if (host === 'Price') await app.press('Position levels');
    await app.press('Levels');
    const switches = () => app.nodes('Button').filter(n => n.props.accessibilityRole === 'switch');
    assert.deepEqual(switches().map(n => n.props.accessibilityLabel.split(',')[0]), names);
    for (let i = 0; i < names.length; i++) {
      await app.press(switches()[i].props.accessibilityLabel);
      assert.equal(switches()[i].props.accessibilityState.checked, false);
    }
    await app.press('Close');
    assert.equal(app.nodes('Line').filter(n => n.props.strokeDasharray).length, 1);
    await app.press('Sample tools');
    if (!app.buttons('Sample marker').length) await app.press('More chart actions');
    await app.press('Sample marker');
    const markerX = () => app.nodes('Circle').find(n => n.props.r === 10)!.props.cx;
    const before = markerX();
    await app.press('Move marker to latest');
    assert.ok(markerX() > before);
    await app.press('Sample tools');
    assert.equal(app.nodes('Circle').filter(n => n.props.r === 10).length, 0);
  }
  await app.close();
});

test('MC1518-09 preview navigation blur cancels requests, divider and pending hold', async () => {
  const events = new Map<string, Set<() => void>>();
  const app = await mountPreview(timers, {
    isFocused: () => true,
    addListener(name, listener) {
      const set = events.get(name) ?? new Set();
      set.add(listener);
      events.set(name, set);
      return () => set.delete(listener);
    },
  });
  await app.layout(390);
  await app.press('Interval 5m');
  await app.press('30m');
  await app.press('View history');
  assert.equal(clock.size, 2);
  const point = { x: 20, y: 10 };
  const hold = app.events(0, 0);
  const divider = recognize(app.events(3, 0), point);
  const panel = () => app.nodes('View').find(n => n.props.accessibilityLabel === 'Resize lower panel')!.props.accessibilityValue.now;
  const initial = panel();
  await act(async () => { divider.move(0, -24); });
  assert.notEqual(panel(), initial);
  await act(async () => events.get('blur')!.forEach(fn => fn()));
  await act(async () => divider.finish({ translationY: -24 }));
  assert.equal(panel(), initial);
  assert.equal(clock.size + frames.size, 0);
  await act(async () => events.get('focus')!.forEach(fn => fn()));
  await act(async () => hold.onBegin(point));
  await act(async () => events.get('blur')!.forEach(fn => fn()));
  await act(async () => { hold.onStart(point); hold.onFinalize(); });
  assert.doesNotMatch(app.summaries()[0], /open /);
  await app.close();
  assert.equal(events.get('blur')!.size + events.get('focus')!.size, 0);
});

test('MC1518-01/07 overlay, annotation and sheet capture exclude plot movement', async () => {
  const actions: string[] = [];
  const app = await mount(React.createElement(charts.MarketChartPanel, {
    ...base, preset: 'v2', overlay: () => React.createElement('Overlay'),
    annotations: [{ id: 'news', label: 'N', timeMs: 490, accessibilityLabel: 'News' }],
    onAnnotationSelectionChange: item => actions.push(item!.id),
    levels: [{ id: 'entry', value: 499, label: 'Entry', accessibilityLabel: 'Entry' }],
    actions: [{ id: 'absent', label: 'No handler' }],
  }));
  await app.layout(390);
  assert.equal(app.buttons('No handler').length, 0);
  const initial = app.summaries()[0];
  const drag = () => {
    const origin = { x: 25, y: 50 };
    app.events(0, 0).onBegin(origin);
    const pan = recognize(app.events(0, 1), origin);
    pan.finish(pan.move(42, 0));
  };
  for (const node of [app.nodes('Overlay')[0].parent!, app.buttons('News')[0]]) {
    await act(async () => { node.props.onTouchStart(); drag(); node.props.onTouchEnd(); });
    assert.equal(app.summaries()[0], initial);
  }
  await app.press('News');
  await app.press('Levels');
  await act(async () => drag());
  assert.equal(app.summaries()[0], initial);
  await app.press('Entry, 499');
  await app.press('Close');
  assert.deepEqual(actions, ['news']);
  await act(async () => drag());
  assert.notEqual(app.summaries()[0], initial);
  await app.close();
});

test('MC1517-QA MC1518-QA public access order and hit boundaries at double text size', async () => {
  for (const entry of [charts.MarketChart, charts.MarketChartPanel]) {
    const app = await mount(React.createElement(entry, { ...base, preset: 'v2' }));
    for (const width of [320, 375, 390, 430]) {
      await app.layout(width);
      const regions = app.nodes('Detector').map(n => n.findByType('View' as never).props);
      assert.deepEqual(regions.map(r => r.accessibilityRole), ['image', 'adjustable', 'adjustable']);
      assert.equal(regions[1].accessibilityLabel, 'Price scale');
      assert.equal(regions[2].accessibilityLabel, 'Time scale');
      const [plot, price, time] = regions.map(r => r.style[1]);
      assert.ok(plot.width >= 48 && plot.height >= 48 && width - price.left >= 48 && 360 - time.top >= 48);
      assert.equal(plot.width, price.left);
      assert.equal(plot.height, time.top);
      assert.equal(price.height, time.top);
      for (const button of app.nodes('Button')) {
        const target = button.props.style({ pressed: false })[0];
        assert.ok(target.minWidth >= 48 && target.minHeight >= 48);
      }
    }
    await app.close();
  }
});

test('MC1517-01 MC1518-06 bare injected records and obsolete page cancellation', async () => {
  const app = await mountPreview(timers);
  await app.layout(390);
  await app.press('View history');
  await app.press('Interval 5m');
  await app.press('15m');
  const [page, change] = [...clock.values()];
  await act(async () => change());
  assert.equal(clock.size, 0);
  const committed = app.summaries()[0];
  await act(async () => page());
  assert.equal(app.summaries()[0], committed);
  assert.equal(app.buttons('Interval 15m').length, 1);
  await app.press('Bare plot');
  await app.layout(375);
  await app.press('Sample tools');
  await app.press('Sample marker');
  await app.press('Sample reference');
  assert.equal(app.buttons('Reset chart').length, 0);
  assert.ok(app.nodes('Circle').some(n => n.props.r === 10));
  assert.ok(app.nodes('Line').some(n => n.props.strokeWidth === 2));
  await app.press('Sample marker');
  await app.press('Sample reference');
  assert.equal(app.nodes('Circle').length, 0);
  assert.ok(!app.nodes('Line').some(n => n.props.strokeWidth === 2));
  await app.close();
  assert.equal(clock.size + frames.size, 0);
});

type Mounted = Awaited<ReturnType<typeof mount>>;
async function tapDrawing(app: Mounted, x: number, y: number) {
  await act(async () => {
    const point = { x, y };
    app.events(0, 0).onBegin(point);
    const tap = recognize(app.events(0, 4), point);
    tap.tap();
    assert.deepEqual(tap.trace, ['begin', 'activate', 'end']);
  });
}
async function dragDrawing(app: Mounted, x: number, y: number, dx: number, dy: number, interrupt?: () => void) {
  const pan = recognize(app.events(0, 5), { x, y });
  let event!: object;
  await act(async () => {
    const hold = app.events(0, 0);
    hold.onBegin({ x, y });
    pan.down();
    hold.onTouchesMove({ allTouches: [{ x: x + dx, y: y + dy }] });
    event = pan.move(dx, dy);
    assert.deepEqual(pan.trace, ['begin', 'activate', 'update']);
  });
  await act(async () => {
    interrupt?.();
    pan.finish(event, !interrupt);
    assert.equal(pan.trace.at(-1), interrupt ? 'cancel' : 'end');
  });
}
test('MC1519-03 Price picker through Expo, vertical edit, pinch cancellation, miss and background pan', async () => {
  const app = await mountPreview(timers);
  await app.layout(390);
  await app.press('Sample tools');
  await app.press('Drawing');
  await app.press('Trendline');
  await tapDrawing(app, 60, 80);
  assert.equal(app.plot().drawings!.length, 0);
  await tapDrawing(app, 150, 160);
  const original = app.plot().drawings!;
  assert.equal(original.length, 1);
  assert.equal(app.buttons('Done').length, 1);
  await dragDrawing(app, 60, 80, 0, 25);
  const edited = app.plot().drawings!;
  assert.equal(edited[0].anchors[0].timeMs, original[0].anchors[0].timeMs);
  assert.notEqual(edited[0].anchors[0].value, original[0].anchors[0].value);
  assert.deepEqual(edited[0].anchors[1], original[0].anchors[1]);
  await dragDrawing(app, 60, 105, 0, 25, () => {
    const pinch = recognize(app.events(0, 2), { x: 90, y: 80 });
    pinch.pinch(1.1, 120);
    pinch.finish({});
  });
  assert.equal(app.plot().drawings, edited);
  await app.press('Done');
  const before = app.summaries()[0];
  const down = { x: 25, y: 240 };
  const miss = recognize(app.events(0, 5), down);
  miss.down();
  assert.deepEqual(miss.trace, ['begin', 'fail']);
  await act(async () => {
    app.events(0, 0).onBegin(down);
    const pan = recognize(app.events(0, 1), down);
    pan.finish(pan.move(50, 0));
    assert.deepEqual(pan.trace, ['begin', 'activate', 'update', 'end']);
  });
  assert.notEqual(app.summaries()[0], before);
  assert.equal(app.plot().drawings, edited);
  await app.close();
});

test('MC1519-04 historical plot keeps its primary clip and UTC ticks across tool and layout transitions', async () => {
  const rows = [{ ...data[0], timeMs: -1 }, ...data];
  const render = (tools: boolean, lower: boolean, prepend: boolean) => React.createElement(PriceChartPanel, {
    ...base, series: { kind: 'candles', data: prepend ? rows : data },
    initialRange: { startTimeMs: 100, endTimeMs: 133 },
    allowedStudyIds: tools ? ['rsi'] : undefined, studies: lower ? [{ id: 'rsi', parameters: {} }] : [],
    formatAxisPrice: () => '000',
  });
  const control = await mount(render(false, false, false));
  const chart = await mount(render(true, true, false));
  const ticks = (app: Mounted) => app.nodes('Label').filter(n => n.props.textAnchor === 'middle')
    .map(n => [n.props.children, n.props.x]);
  function check(count: number) {
    const clips = chart.nodes('ClipPath').map(n => n.findByType('Rect' as never).props);
    const right = chart.nodes('Detector')[0].findByType('View' as never).props.style[1].width;
    assert.equal(control.nodes('ClipPath').length, 1);
    assert.equal(clips.length, count);
    assert.equal(clips[0].width, right);
    for (const inset of clips.slice(1)) assert.equal(inset.x + inset.width, right);
    if (count === 3) assert.equal(clips[2].y, clips[0].height);
    assert.deepEqual(ticks(chart), ticks(control));
    assert.ok(ticks(chart).length);
  }
  for (const app of [control, chart]) {
    await app.layout(390);
    await app.press('Zoom in');
  }
  check(3);
  await chart.update(render(true, false, false));
  check(2);
  await chart.layout(320);
  await chart.update(render(false, false, true));
  await control.update(render(false, false, true));
  await control.layout(320);
  check(1);
  for (const app of [chart, control]) await app.press('Zoom out');
  await chart.update(render(true, true, true));
  check(3);
  await chart.close();
  await control.close();
});

for (const order of ['older last', 'older first', 'uninterrupted'] as const) {
  test('MC1519-04 pool A preserves both raw anchors across interval replies, ' + order, async () => {
    await poolIntervalReplay(order);
  });
}

async function poolIntervalReplay(order: 'older last' | 'older first' | 'uninterrupted') {
  const app = await mountPreview(timers);
  await app.press('Liquidity');
  await app.layout(390);
  await app.press('Sample tools');
  await app.press('Drawing');
  await app.press('Trendline');
  await tapDrawing(app, 55, 75);
  await tapDrawing(app, 145, 145);
  const original = app.plot().drawings!;
  const anchors = JSON.stringify(original[0].anchors);
  assert.equal(original[0].anchors.length, 2);
  const changes = () => app.nodes('Text').find(n => n.props.testID === 'chart-drawing-changes')!.props.children;
  assert.equal(changes(), 'Drawing changes 1');
  assert.equal(app.plot().marketKey, 'venue-02:pool-71');
  if (order !== 'uninterrupted') await dragDrawing(app, 55, 75, 0, 40, () => {
    const pinch = recognize(app.events(0, 2), { x: 90, y: 80 });
    pinch.pinch(1.05, 120);
    pinch.finish({});
  });
  assert.equal(app.plot().drawings, original);
  await app.press('Done');
  assert.equal(clock.size, 0);
  for (const interval of ['15m', '30m']) {
    await app.press('Interval 5m');
    await app.press(interval);
  }
  assert.equal(clock.size, 2);
  const [older, newer] = [...clock.values()];
  if (order === 'older first') {
    await act(async () => older());
    assert.equal(app.plot().activeIntervalId, '5m');
    await act(async () => newer());
  } else {
    await act(async () => newer());
    assert.equal(app.plot().activeIntervalId, '30m');
    await act(async () => older());
  }
  assert.equal(app.plot().activeIntervalId, '30m');
  assert.equal(app.buttons('Interval 30m').length, 1);
  assert.equal(app.plot().drawings, original);
  assert.equal(JSON.stringify(app.plot().drawings![0].anchors), anchors);
  assert.equal(changes(), 'Drawing changes 1');
  await app.press('Pool B');
  await app.layout(390);
  assert.equal(app.plot().marketKey, 'venue-02:pool-72');
  assert.equal(app.plot().drawings!.length, 0);
  await app.close();
}

const allowedStudyIds = Object.keys(indicators.studyNames) as import('./market-chart.types').MarketStudyId[];
const allowedDrawingKinds = ['trendline', 'horizontal', 'vertical', 'ray', 'rectangle', 'fibonacci', 'measure'] as const;
const builtins = { allowedStudyIds, allowedDrawingKinds, preset: 'v2' as const };
const toolNodes = (app: Mounted, type: string, prefix: string) => app.nodes(type).filter(n => n.props.testID?.startsWith(prefix));
const handles = (app: Mounted) => toolNodes(app, 'Circle', 'handle-').map(n => [n.props.cx, n.props.cy]);

test('MC1519-01/QA public bare and panel capabilities, replacement, disabled choices, layouts and zero volume', async () => {
  for (const Chart of [charts.MarketChart, charts.MarketChartPanel]) {
    const render = (options: Partial<PriceChartProps> = {}) => React.createElement(Chart, {
      ...base, ...builtins, ...options,
    } as import('./market-chart.types').MarketChartV2Props);
    const app = await mount(render());
    for (const width of [320, 375, 390, 430]) {
      await app.layout(width);
      const buttons = app.nodes('Button');
      assert.ok(buttons.length * 48 <= width);
      let used = 0;
      for (const button of buttons) {
        const style = button.props.style({ pressed: false })[0];
        assert.ok(style.minWidth >= 48 && style.minHeight >= 48);
        used += button.parent!.parent!.props.style.width;
      }
      assert.ok(used <= width);
      await app.press('Indicators');
      for (const label of Object.values(indicators.studyNames)) {
        const button = app.buttons(label)[0];
        assert.equal(button.props.accessibilityState.selected, label === 'Volume');
        assert.equal(button.props.style({ pressed: true })[1].backgroundColor, tokens.colors.lift);
        assert.equal(button.props.style({ pressed: false })[0].minHeight, 56);
      }
      await app.press('Close');
    }
    await app.press('Indicators');
    await app.press('Volume');
    await app.press('Close');
    for (const volume of [undefined, 0]) {
      await app.update(render({ series: { kind: 'candles', data: data.map(r => ({ ...r, volume })) } }));
      await app.press('Indicators');
      assert.equal(app.buttons('Volume').length, volume === 0 ? 1 : 0);
      assert.equal(app.buttons('VWAP').length, volume === 0 ? 1 : 0);
      if (volume === 0) assert.equal(app.buttons('Volume')[0].props.accessibilityState.selected, false);
      await app.press('Close');
    }
    await app.update(render({ mode: 'line', series: { kind: 'points', data: [{ timeMs: 1, value: 0 }, { timeMs: 9, value: 1 }] } }));
    await app.layout(390);
    await app.press('Indicators');
    const compatible = Object.values(indicators.studyNames).filter(label => app.buttons(label).length);
    assert.deepEqual(compatible, ['SMA', 'EMA', 'Bollinger', 'RSI', 'MACD', 'Stoch RSI']);
    await app.update(render({ drawings: [{ kind: 'vertical', id: 'a', anchors: [{ timeMs: 490, value: 490 }] }],
      studies: [{ id: 'rsi', parameters: {} }] }));
    await app.layout(390);
    assert.equal(toolNodes(app, 'Group', 'drawing-').length, 1);
    assert.equal(toolNodes(app, 'Group', 'layer-rsi').length, 1);
    await app.press('Drawing');
    assert.ok(app.buttons('Vertical')[0].props.disabled);
    await app.press('Close');
    await app.update(render({ drawings: [], studies: [] }));
    assert.equal(toolNodes(app, 'Group', 'drawing-').length + toolNodes(app, 'Group', 'layer-').length, 0);
    await app.press('Indicators');
    assert.ok(app.buttons('SMA')[0].props.disabled);
    assert.equal(app.buttons('Volume')[0].props.accessibilityState.selected, false);
    await app.update(render({ allowedDrawingKinds: undefined, allowedStudyIds: undefined }));
    assert.equal(app.nodes('Modal').length + app.buttons('Indicators').length + app.buttons('Drawing').length, 0);
    if (Chart === charts.MarketChart) assert.equal(app.nodes('Button').length, 0);
    await app.close();
  }
});

test('MC1519-08/09 preview overlays, exactly one oscillator, restored space and no requests or viewport calculation', async () => {
  for (const host of ['Price', 'Liquidity', 'Prediction']) {
    const app = await mountPreview(timers);
    await app.press(host);
    await app.layout(390);
    await app.press('Sample tools');
    const before = calculations;
    const bottom = () => app.nodes('ClipPath').find(n => n.props.id.endsWith('tools'))!.findByType('Rect' as never).props.height;
    const full = bottom();
    await app.press('Indicators');
    assert.equal(app.buttons('Volume').length, host === 'Prediction' ? 0 : 1);
    for (const name of ['SMA', 'EMA']) await app.press(name);
    assert.equal(toolNodes(app, 'Path', 'preview-sma').length, 1);
    for (const name of host === 'Prediction' ? ['RSI', 'MACD'] : ['RSI', 'MACD', 'Stoch RSI', 'ATR']) {
      await app.press(name);
      assert.equal(toolNodes(app, 'Group', 'layer-').length, 3);
      assert.equal(app.buttons(name)[0].props.accessibilityState.selected, true);
      assert.ok(Math.abs(full - bottom() - 75.6) < 1e-8);
      for (const label of ['SMA', 'EMA', ...(host === 'Prediction' ? [] : ['Volume'])])
        assert.equal(app.buttons(label)[0].props.accessibilityState.selected, true);
    }
    await app.press(host === 'Prediction' ? 'MACD' : 'ATR');
    assert.equal(bottom(), full);
    await app.press('Close');
    await app.access(0, 'older');
    await app.access(0, 'activate');
    await app.access(0, 'previous');
    await app.access(0, 'clear');
    await app.access(2, 'increment');
    await app.layout(320);
    await app.press('Drawing');
    await app.press('Horizontal');
    await tapDrawing(app, 85, 100);
    await app.press('Done');
    assert.equal(calculations, before);
    assert.equal(clock.size, 0);
    await app.close();
  }
});

test('MC1519-07/08 irregular points use shared UTC centers, insufficient history recovers, preview and plot masks', async () => {
  const values = [0, 1, 0, 1];
  let projection!: geometry.PriceProjection;
  const render = (times: number[]) => React.createElement(PriceChartPanel, {
    ...base, ...builtins, mode: 'line', series: { kind: 'points', data: times.map((timeMs, i) => ({ timeMs, value: values[i] })) },
    studies: [{ id: 'rsi', parameters: { period: 1 } }, { id: 'sma', parameters: { period: 2 } }],
    layer: { render(p) { projection = p; return null; } },
  });
  const app = await mount(render([9000]));
  await app.layout(390);
  const missing = () => app.nodes('Text').filter(n => String(n.props.children).includes('Not enough data'));
  assert.equal(missing().length, 2);
  const times = [-1000, 0, 1000, 9000];
  await app.update(render(times));
  assert.equal(missing().length, 0);
  assert.equal(toolNodes(app, 'Path', 'study-rsi')[0].props.d.match(/[ML]/g).length, 2);
  await app.access(2, 'decrement');
  assert.equal(projection.geometry.visibleStartIndex, 0);
  await app.press('Indicators');
  for (const id of ['sma', 'rsi']) {
    const path = toolNodes(app, 'Path', 'study-' + id)[0].props.d;
    const preview = toolNodes(app, 'Path', 'preview-' + id)[0].props.d;
    const previewSvg = app.nodes('Svg').find(n => n.findAll(node => node.props.testID === 'preview-' + id + '-0').length);
    assert.equal(previewSvg!.props.style.backgroundColor, tokens.colors.ground);
    assert.equal(preview.match(/[ML]/g).length, 3);
    const xs = Array.from(String(path).matchAll(/[ML]([^,]+),/g), m => Number(m[1]));
    assert.deepEqual(xs, times.slice(1).map(t => projection.xForTime(t)));
  }
  await app.close();
});


type DrawingRecords = readonly import('./market-chart.types').MarketDrawing[];

test('MC1519-03/04 two independent shapes, move, no-op, duplicate, delete, controlled rejection and clearing', async () => {
  const events: DrawingRecords[] = [];
  const marker = { id: 'drawing-1', kind: 'marker', anchors: [{ timeMs: 480, value: 482 }] };
  const sibling = { id: 'other', kind: 'vertical', anchors: [{ timeMs: 492, value: 493 }] };
  let accepted: DrawingRecords = [marker, sibling];
  const render = () => React.createElement(charts.MarketChartPanel, { ...base, ...builtins, drawings: accepted,
    onDrawingsChange: next => events.push(next) });
  const app = await mount(render());
  await app.layout(390);
  await app.press('Drawing');
  await app.press('Trendline');
  await dragDrawing(app, 40, 60, 100, 100);
  assert.equal(events.length, 1);
  assert.equal(events[0].length, 3);
  assert.equal(events[0][0], marker);
  assert.equal(events[0][1], sibling);
  assert.notEqual(events[0][2].id, marker.id);
  assert.equal(handles(app).length, 0);
  accepted = events[0];
  await app.update(render());
  await tapDrawing(app, 90, 110);
  assert.equal(handles(app).length, 2);
  const original = handles(app);
  await dragDrawing(app, 90, 110, 0, 20);
  assert.equal(events.length, 2);
  assert.deepEqual(handles(app), original);
  const anchors = events[1][2].anchors;
  assert.equal(anchors[0].timeMs, accepted[2].anchors[0].timeMs);
  assert.ok(Math.abs((anchors[0].value - anchors[1].value) - (accepted[2].anchors[0].value - accepted[2].anchors[1].value)) < 1e-8);
  assert.ok(anchors[0].value < accepted[2].anchors[0].value);
  assert.equal(events[1][1], sibling);
  accepted = events[1];
  await app.update(render());
  await act(async () => {
    const point = { x: 40, y: 80 };
    app.events(0, 0).onBegin(point);
    const pan = recognize(app.events(0, 5), point);
    pan.down();
    pan.move(0, 12);
    pan.finish(pan.move(0, 0));
    assert.deepEqual(pan.trace, ['begin', 'activate', 'update', 'update', 'end']);
  });
  assert.equal(events.length, 2);
  await dragDrawing(app, 40, 80, 15, 0);
  assert.equal(events.length, 3);
  assert.deepEqual(events[2][2].anchors[1], anchors[1]);
  assert.notEqual(events[2][2].anchors[0].timeMs, anchors[0].timeMs);
  accepted = events[2];
  await app.update(render());
  await app.press('Done');
  await tapDrawing(app, 55, 80);
  await app.press('Duplicate');
  assert.equal(events.length, 4);
  const copy = events[3][3];
  assert.notEqual(copy.id, accepted[2].id);
  assert.notEqual(copy.anchors[0], accepted[2].anchors[0]);
  assert.equal(events[3][2], accepted[2]);
  assert.equal(handles(app).length, 0);
  accepted = events[3];
  await app.update(render());
  await app.press('Drawing');
  const label = app.nodes('Button').map(n => n.props.accessibilityLabel).find(label => label?.startsWith('Trendline ' + copy.id + ','));
  await app.press(label);
  await app.press('Delete');
  assert.equal(events.length, 5);
  assert.deepEqual(events[4], events[2]);
  await app.update(render());
  await tapDrawing(app, 55, 80);
  accepted = [];
  await app.update(render());
  assert.equal(handles(app).length + app.buttons('Done').length + toolNodes(app, 'Group', 'drawing-').length, 0);
  assert.equal(events.length, 5);
  await app.close();
});

test('MC1519-04/09 draft interruption on blur, loss, source replacement, reset, background and market swap', async () => {
  let records: DrawingRecords = [];
  const changes: DrawingRecords[] = [];
  let blur!: () => void, focus!: () => void;
  const navigation = { isFocused: () => true, addListener(name: string, fn: () => void) {
    if (name === 'blur') blur = fn;
    if (name === 'focus') focus = fn;
    return () => {};
  } };
  const render = (overrides: Partial<PriceChartProps> = {}) => React.createElement(Navigation.Provider, { value: navigation },
    React.createElement(PriceChartPanel, { ...base, ...builtins, drawings: records,
      onDrawingsChange: (next: DrawingRecords) => changes.push(next), ...overrides } as PriceChartProps));
  const app = await mount(render());
  await app.layout(390);
  await app.press('Drawing');
  await app.press('Trendline');
  await tapDrawing(app, 55, 90);
  await tapDrawing(app, 140, 180);
  records = changes[0];
  await app.update(render());
  const before = calculations;
  for (const reason of ['blur', 'background', 'reset', 'loss', 'source', 'market']) {
    await tapDrawing(app, 55, 90);
    const down = { x: 55, y: 90 };
    const pan = recognize(app.events(0, 5), down);
    let last!: object;
    await act(async () => {
      app.events(0, 0).onBegin(down);
      pan.down();
      last = pan.move(0, 40);
    });
    assert.deepEqual(pan.trace, ['begin', 'activate', 'update']);
    assert.ok(Math.abs(handles(app)[0][1] - 130) < 1);
    if (reason === 'blur') await act(async () => blur());
    if (reason === 'background') await act(async () => lifecycle.forEach(fn => fn('background')));
    if (reason === 'reset') await app.access(0, 'reset');
    if (reason === 'loss') await app.update(render({ allowedDrawingKinds: [] }));
    if (reason === 'source') await app.update(render({ drawings: [{ ...records[0], anchors: records[0].anchors.slice().reverse() }] }));
    if (reason === 'market') await app.update(render({ marketKey: 'B', drawings: [] }));
    await act(async () => pan.finish(last));
    assert.equal(changes.length, 1);
    if (reason === 'blur') await act(async () => focus());
    if (reason === 'background') await act(async () => lifecycle.forEach(fn => fn('active')));
    if (reason !== 'market') {
      await app.update(render());
      assert.equal(calculations, before);
      if (app.buttons('Done').length) await app.press('Done');
    }
  }
  assert.equal(toolNodes(app, 'Group', 'drawing-').length, 0);
  await app.close();
});

test('MC1519-10 accessibility activation cursor, overlapping selection, endpoint adjustment, reduced motion and focus', async () => {
  reduced = true;
  let focus = 0;
  const changes: DrawingRecords[] = [];
  const app = await mount(React.createElement(PriceChartPanel, { ...base, ...builtins,
    onDrawingsChange: next => changes.push(next) }), { focus() { focus++; } });
  await app.layout(390);
  async function activate(label: string) {
    const button = app.buttons(label)[0];
    assert.ok(button && !button.props.disabled, label);
    assert.ok(button.props.accessibilityActions.some((a: { name: string }) => a.name === 'activate'));
    await act(async () => button.props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }));
  }
  await activate('Drawing');
  await activate('Close');
  assert.equal(focus, 1);
  await activate('Drawing');
  await activate('Trendline');
  await activate('Confirm anchor');
  assert.equal(app.buttons('Confirm anchor')[0].props.disabled, true);
  await activate('Later time');
  await activate('Increase value');
  assert.ok(app.nodes('Text').some(n => String(n.props.children).includes('Anchor 2 · T')));
  await activate('Confirm anchor');
  await activate('Edit endpoint 1');
  await activate('Earlier time');
  await activate('Confirm anchor');
  assert.equal(changes.length, 2);
  assert.ok(changes[1][0].anchors[0].timeMs < changes[0][0].anchors[0].timeMs);
  await activate('Duplicate');
  assert.equal(frames.size, 0);
  await activate('Delete');
  assert.deepEqual(changes[3], changes[1]);
  for (let i = 0; i < 2; i++) {
    await activate('Drawing');
    await activate('Horizontal');
    await activate('Confirm anchor');
    await activate('Done');
  }
  await activate('Drawing');
  const rows = app.nodes('Button').map(n => n.props.accessibilityLabel).filter(s => s?.startsWith('Horizontal '));
  assert.equal(rows.length, 2);
  await activate(rows[0]);
  await activate('Delete');
  assert.equal(changes.at(-1)![1].id, changes[5][2].id);
  await activate('Drawing');
  await activate('Rectangle');
  await activate('Cancel');
  assert.equal(changes.length, 7);
  await activate('Indicators');
  await activate('RSI');
  await activate('MACD');
  assert.equal(app.buttons('RSI')[0].props.accessibilityState.selected, false);
  assert.equal(app.buttons('MACD')[0].props.accessibilityState.selected, true);
  await activate('Close');
  await app.close();
});


test('MC1519-09 isolated idle peer, parameter key, unchanged immutable history, interval and disposal', async () => {
  const starts = calculations;
  const render = (period: number, interval: string, last: number) => React.createElement(React.Fragment, {},
    ...['A', 'B'].map(key => React.createElement(PriceChartPanel, {
      ...base, marketKey: key, key, activeIntervalId: key === 'A' ? interval : '1',
      series: { kind: 'candles', data: key === 'A' ? [...data.slice(0, -1), { ...data[499], close: last }] : data },
      allowedStudyIds: ['ema', 'sma'], studyParameters: { ema: { period: key === 'A' ? period : 12 } },
    })));
  const app = await mount(render(12, '1', 499));
  await app.layout(390);
  await app.update(render(12, '1', 499));
  await app.press('Indicators');
  await app.press('EMA');
  await app.press('Close');
  await app.access(0, 'older');
  await app.access(0, 'activate');
  await app.press('Zoom in');
  await app.layout(320);
  assert.equal(calculations - starts, 4);
  assert.equal(toolNodes(app, 'Group', 'layer-ema').length, 1);
  await app.update(render(2, '1', 499));
  assert.equal(calculations - starts, 5);
  await app.update(render(2, '1', 500));
  assert.equal(calculations - starts, 7);
  await app.update(render(2, '2', 500));
  assert.equal(calculations - starts, 9);
  await app.close();
  assert.equal(frames.size + clock.size, 0);
});

test('MC1519-OPS D1 two 5000-row plots, 50 drawings each, 600 ticks and 20 Hz burst match fresh final replay', async t => {
  const history = Array.from({ length: 4999 }, (_, i) => ({
    timeMs: i * 1000, open: 100, close: 100 + i % 5, high: 105, low: 99, volume: i % 13,
  }));
  const drawings = Array.from({ length: 50 }, (_, i) => ({
    id: 'line' + i, kind: 'trendline', anchors: [
      { timeMs: 4966000, value: 100 + i / 20 }, { timeMs: 4997000, value: 101 + i / 20 },
    ],
  }));
  const ids = allowedStudyIds.filter(id => !indicators.lowerStudy(id) || id === 'rsi');
  const studies = ids.map(id => ({ id, parameters: {} }));
  const initial = { calculations, fullPasses, draws: work.draws };
  let renders = 0, mutations = 0;
  const render = (sequence: number) => React.createElement(React.Profiler, { id: 'D1', onRender: () => { renders++; } },
    ...[0, 1].map(peer => {
      const close = 101 + sequence / 500 + peer;
      const series = { kind: 'candles' as const, data: [...history,
        { timeMs: 4999000, open: 100, close, high: 105, low: 99, volume: sequence }] };
      return React.createElement(PriceChartPanel, {
        ...base, key: peer, marketKey: 'D1-' + peer, series, formatAxisPrice: () => '0000', allowedStudyIds: ids,
        studies, drawings, allowedDrawingKinds, onDrawingsChange: () => { mutations++; },
      });
    }));
  const app = await mount(render(0));
  await app.layout(390);
  let sequence = 0, now = 0;
  for (const [hz, ticks] of [[10, 600], [20, 20]]) {
    for (let i = 0; i < ticks; i++) {
      if (sequence === 25) await app.access(0, 'older');
      if (sequence === 35) await app.press('Reset chart');
      if (sequence === 45) await app.press('Zoom in');
      if (sequence === 55) await app.press('Reset chart');
      if (sequence === 70) await app.access(0, 'activate');
      if (sequence === 80) await app.access(0, 'clear');
      if (sequence === 100) {
        await app.press('Drawing');
        await app.press('Ray');
        await tapDrawing(app, 120, 45);
        await app.press('Cancel');
      }
      await app.update(render(++sequence));
      now += 1000 / hz;
      await act(async () => advance(now));
    }
  }
  function snapshot(tree: Mounted) {
    return {
      summaries: tree.summaries(),
      paths: tree.nodes('Path').map(n => [n.props.testID, n.props.d]),
      shapes: toolNodes(tree, 'Group', 'drawing-').map(n => n.props.testID),
    };
  }
  const final = snapshot(app);
  assert.equal(final.shapes.length, 100);
  for (let i = 0; i < 2; i++) {
    assert.equal(new Set(final.shapes.slice(i * 50, (i + 1) * 50)).size, 50);
    assert.ok(final.summaries[i].includes('Close ' + (101 + sequence / 500 + i)));
  }
  assert.equal(mutations, 0);
  assert.equal(fullPasses - initial.fullPasses, ids.length * 2);
  assert.equal(calculations - initial.calculations, ids.length * 2 * (sequence + 1));
  const stats = { updatesPerPlot: sequence, elapsedSimulatedMs: now, pairCommits: renders, plotDraws: work.draws - initial.draws,
    calculations: calculations - initial.calculations, fullPasses: fullPasses - initial.fullPasses };
  await app.close();
  const fresh = await mount(render(sequence));
  await fresh.layout(390);
  assert.deepEqual(final, snapshot(fresh));
  await fresh.close();
  assert.equal(clock.size + frames.size, 0);
  t.diagnostic(JSON.stringify({ ...stats, pending: clock.size + frames.size, droppedFinalValues: 0, duplicates: 0,
    saturation: 'unmeasured, synchronous synthetic frames' }));
});


test('MC1519-04 raw anchors survive pan, reverse zoom, prepend, zero layout, snapshot replacement and reset', async () => {
  let records: DrawingRecords | undefined;
  let p!: geometry.PriceProjection;
  let changes = 0;
  let retained: DrawingRecords | undefined;
  function render(rows: typeof data, seriesKey: string) {
    return React.createElement(charts.MarketChartPanel, {
      ...base, ...builtins, seriesKey, series: { kind: 'candles', data: rows },
      onDrawingsChange: next => { changes++; records = next; },
      layer: { render(plot, state) { p = plot; retained = state.drawings; return null; } },
    });
  }
  const app = await mount(render(data, '5m'));
  await app.layout(390);
  await app.press('Drawing');
  await app.press('Trendline');
  await tapDrawing(app, 70, 90);
  await tapDrawing(app, 130, 170);
  const original = JSON.stringify(records);
  const anchor = records![0].anchors[0];
  const check = () => {
    assert.equal(JSON.stringify(retained), original);
    assert.equal(changes, 1);
    const g = p.geometry;
    const pitch = (g.plotWidth - Math.min(56, Math.max(44, g.plotWidth * 0.17))) / (g.viewport.end - g.viewport.start);
    const x = g.plotLeft + (anchor.timeMs + (g.viewport.start > 500 ? 100 : 0) - g.viewport.start + 0.5) * pitch;
    const y = g.plotTop + g.priceHeight * (g.maximumPrice - anchor.value) / (g.maximumPrice - g.minimumPrice);
    assert.ok(Math.abs(handles(app)[0][0] - x) <= 1);
    assert.ok(Math.abs(handles(app)[0][1] - y) <= 1);
  };
  check();
  await app.access(2, 'increment');
  check();
  await app.access(2, 'decrement');
  check();
  await act(async () => {
    const down = { x: 45, y: 240 };
    app.events(0, 0).onBegin(down);
    const pan = recognize(app.events(0, 1), down);
    pan.finish(pan.move(20, 0));
    assert.deepEqual(pan.trace, ['begin', 'activate', 'update', 'end']);
  });
  check();
  const extended = [...data.slice(0, 100).map(row => ({ ...row, timeMs: row.timeMs - 100 })), ...data];
  await app.update(render(extended, '5m'));
  check();
  await app.layout(0);
  assert.equal(handles(app).length, 0);
  await app.layout(430);
  async function reselect() {
    await app.press('Drawing');
    const label = app.nodes('Button').map(n => n.props.accessibilityLabel).find(s => s?.startsWith('Trendline drawing-'));
    await app.press(label);
    check();
  }
  await reselect();
  await app.update(render(data, '15m'));
  await app.layout(375);
  await app.press('Reset chart');
  await reselect();
  await app.close();
});

test('MC1519-01/03 marker and custom study survive built-in operations and vice versa', async () => {
  const app = await mountPreview(timers);
  await app.layout(390);
  await app.press('Sample tools');
  const pressAction = async (label: string) => {
    if (!app.buttons(label).length) await app.press('More chart actions');
    await app.press(label);
  };
  await pressAction('Sample marker');
  await pressAction('Sample reference');
  await app.press('Drawing');
  await app.press('Vertical');
  await tapDrawing(app, 50, 90);
  await app.press('Done');
  const line = app.plot().drawings!.find(d => d.kind === 'vertical');
  assert.ok(line);
  await app.press('Move marker to latest');
  await pressAction('Sample marker');
  assert.equal(app.plot().drawings![0], line);
  await app.press('Indicators');
  await app.press('SMA');
  await app.press('RSI');
  await app.press('MACD');
  await app.press('Close');
  assert.equal(app.plot().studies!.map(s => s.id).join(','), 'volume,reference,sma,macd');
  await pressAction('Sample reference');
  assert.equal(app.plot().studies!.map(s => s.id).join(','), 'volume,sma,macd');
  await app.close();
});

test('MC1519-03/10 animated duplicate changes display only, reset and disposal release frames', async () => {
  const changes: DrawingRecords[] = [];
  const app = await mount(React.createElement(PriceChartPanel, { ...base, ...builtins, onDrawingsChange: next => changes.push(next) }));
  await app.layout(390);
  await app.press('Drawing');
  await app.press('Trendline');
  await tapDrawing(app, 50, 80);
  await tapDrawing(app, 145, 145);
  const original = handles(app);
  await app.press('Duplicate');
  const target = JSON.stringify(changes[1]);
  assert.equal(frames.size, 1);
  assert.ok(Math.abs(handles(app)[0][1] - original[0][1]) < 1);
  await act(async () => advance(0));
  await act(async () => advance(120));
  assert.ok(Math.abs(handles(app)[0][1] - original[0][1]) > 1);
  assert.equal(JSON.stringify(changes[1]), target);
  await app.access(0, 'reset');
  assert.equal(frames.size, 0);
  assert.equal(changes.length, 2);
  assert.equal(toolNodes(app, 'Group', 'drawing-').length, 2);
  await tapDrawing(app, 50, 80);
  await app.press('Duplicate');
  assert.equal(frames.size, 1);
  await app.close();
  assert.equal(frames.size, 0);
});


test('MC1519-06/07 bucket volume uses the same totals in the picker and native paths', async () => {
  const rows = [0, 400, 1000, 2000].map((timeMs, i) => ({
    ...data[10], timeMs, volume: [2, 3, 0, 4][i],
  }));
  const app = await mount(React.createElement(PriceChartPanel, {
    ...base, series: { kind: 'candles', data: rows }, activeIntervalId: 's',
    intervals: [{ id: 's', durationMs: 1000, label: '1s' }], allowedStudyIds: ['volume'],
  }));
  await app.layout(390);
  await app.press('Indicators');
  const volume = app.nodes('Path').find(n => n.props.opacity === 0.22)!.props.d;
  assert.equal(volume.match(/M/g).length, 2);
  const preview = toolNodes(app, 'Path', 'preview-volume')[0].props.d;
  const heights = Array.from(String(preview).matchAll(/M[^,]+,([\d.]+)V([\d.]+)/g), m => Number(m[1]) - Number(m[2]));
  assert.equal(heights.length, 3);
  assert.equal(heights[1], 0);
  assert.ok(Math.abs(heights[0] / heights[2] - 5 / 4) < 1e-8);
  await app.press('Volume');
  assert.equal(app.nodes('Path').filter(n => n.props.opacity === 0.22).length, 0);
  await app.close();
});

for (const controlled of [true, false]) {
  test('MC1519-01/08 lower replacement survives restored capabilities, controlled=' + controlled, async () => {
    type Studies = readonly import('./market-chart.types').MarketStudy[];
    const custom = { id: 'host', parameters: { value: 42 } };
    for (const restore of ['always available', 'before replacement', 'after replacement', 'after removal']) {
      let records: Studies = controlled ? [custom] : [];
      let available = true;
      const changes: Studies[] = [];
      const render = () => React.createElement(PriceChartPanel, {
        ...base, allowedStudyIds: available ? ['volume', 'ema', 'rsi', 'macd'] : ['volume', 'ema', 'macd'],
        studies: controlled ? records : undefined,
        onStudiesChange: next => { records = next; changes.push(next); },
      });
      const app = await mount(render());
      await app.layout(390);
      async function choose(label: string) {
        await app.press('Indicators');
        await app.press(label);
        await app.update(render());
        await app.press('Close');
      }
      async function allowRsi(value: boolean) {
        available = value;
        await app.update(render());
      }
      const pane = () => toolNodes(app, 'Group', 'layer-').map(n => n.props.testID).filter(id => id !== 'layer-ema');
      await choose('EMA');
      await choose('RSI');
      const retained = records.slice(0, -1);
      assert.deepEqual(pane(), ['layer-rsi']);
      if (restore !== 'always available') {
        await allowRsi(false);
        assert.deepEqual(pane(), []);
        if (restore === 'before replacement') {
          await allowRsi(true);
          assert.deepEqual(pane(), ['layer-rsi']);
        }
      }
      await choose('MACD');
      assert.deepEqual(pane(), ['layer-macd']);
      if (restore === 'after replacement') await allowRsi(true);
      assert.deepEqual(pane(), ['layer-macd'], restore);
      assert.equal(records.map(s => s.id).join(','), controlled ? 'host,ema,macd' : 'volume,ema,macd');
      await choose('MACD');
      if (restore === 'after removal') await allowRsi(true);
      assert.deepEqual(pane(), []);
      assert.equal(app.nodes('ClipPath').some(n => n.props.id.endsWith('lower')), false);
      assert.deepEqual(records, retained);
      assert.equal(changes.length, 4);
      await app.close();
    }
  });
}

test('MC1519-01/08 controlled study rejection, unknown IDs, replacement and lower removal', async () => {
  const host = { id: 'custom', parameters: { value: 42 } };
  const study = { id: 'rsi', parameters: { period: 10 } };
  const emitted: (readonly import('./market-chart.types').MarketStudy[])[] = [];
  const render = (studies: readonly import('./market-chart.types').MarketStudy[]) =>
    React.createElement(PriceChartPanel, { ...base, ...builtins, studies, onStudiesChange: next => emitted.push(next) });
  const app = await mount(render([host, study]));
  await app.layout(390);
  await app.press('Indicators');
  assert.equal(app.buttons('RSI')[0].props.accessibilityValue.text, '10');
  await app.press('ATR');
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0][0], host);
  assert.equal(emitted[0][1].id, 'atr');
  assert.equal(app.buttons('RSI')[0].props.accessibilityState.selected, true);
  await app.update(render(emitted[0]));
  assert.equal(toolNodes(app, 'Group', 'layer-atr').length, 1);
  await app.press('ATR');
  assert.equal(emitted[1].length, 1);
  assert.equal(emitted[1][0], host);
  await app.update(render(emitted[1]));
  assert.equal(toolNodes(app, 'Group', 'layer-').length, 0);
  await app.close();
});


test('MC1519-QA normal and enlarged tile layout, study roles, focus and selected checkmarks', async () => {
  const c = tokens.colors;
  const roles = [c.viridian, c.accent, c.bone, c.textDim, c.viridian, c.vermillion, c.bone, c.viridian, c.accent, c.vermillion];
  const app = await mount(React.createElement(PriceChartPanel, { ...base, ...builtins }));
  for (const scale of [1, 2]) {
    chartFontScale = scale;
    await app.layout(390);
    await app.press('Indicators');
    for (const [i, id] of allowedStudyIds.entries()) {
      const label = indicators.studyNames[id];
      const tile = app.buttons(label)[0];
      assert.equal(tile.parent!.parent!.props.style.width, scale === 1 ? '48%' : '100%');
      if (!tile.props.accessibilityState.selected) await app.press(label);
      assert.ok(tile.findAllByType('Text' as never).some(n => n.props.children === '✓' && n.props.style.color === c.accent));
      assert.equal(tile.props.style({ pressed: false })[2].borderColor, roles[i]);
      await act(async () => tile.props.onFocus());
      assert.equal(tile.props.style({ pressed: false })[2].borderColor, c.accent);
      await act(async () => tile.props.onBlur());
    }
    await app.press('Close');
  }
  await app.close();
});

test('MC1519-02/03 actual picker arity, invalid placement remains cancellable, no stale handles', async () => {
  const events: DrawingRecords[] = [];
  const app = await mount(React.createElement(charts.MarketChart, { ...base, ...builtins, onDrawingsChange: next => events.push(next) }));
  await app.layout(390);
  await app.press('Drawing');
  await app.press('Trendline');
  await tapDrawing(app, 65, 80);
  await tapDrawing(app, 65, 80);
  assert.equal(events.length, 0);
  await app.press('Cancel');
  for (const [i, label] of ['Trendline', 'Horizontal', 'Vertical', 'Ray', 'Rectangle', 'Fibonacci', 'Measure'].entries()) {
    await app.press('Drawing');
    await app.press(label);
    const count = label === 'Horizontal' || label === 'Vertical' ? 1 : 2;
    await tapDrawing(app, 70, 80);
    if (count === 2) {
      assert.equal(events.length, i * 2);
      await tapDrawing(app, 135, 200);
    }
    assert.equal(handles(app).length, count);
    assert.equal(events.length, i * 2 + 1);
    assert.equal(events.at(-1)![0].kind, label.toLowerCase());
    if (label === 'Fibonacci' || label === 'Rectangle') {
      assert.ok(app.nodes('Rect').some(n => n.props.fill === tokens.colors.accent && n.props.opacity === 22 / 255));
    }
    if (label === 'Measure') assert.ok(app.nodes('Label').some(n => String(n.props.children).includes('%)')));
    await app.press('Delete');
    assert.equal(handles(app).length + events.at(-1)!.length, 0);
  }
  await app.close();
});
