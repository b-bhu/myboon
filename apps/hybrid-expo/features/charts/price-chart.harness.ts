import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach } from 'node:test';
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
const base: Extract<PriceChartProps, { series: { kind: 'candles' } }> = {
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
    tree, nodes, buttons, plot: () => tree.root.findByType(PriceChartPlot).props as PriceChartProps,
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

import * as codec from './market-chart.preference-codec';
import * as store from './market-chart.preference-store';
modules['./market-chart.preference-codec'] = codec;
modules['./market-chart.preference-store'] = store;
export const preferences = load('@/features/charts/market-chart.preferences', compile('./market-chart.preferences.ts')) as typeof import('./market-chart.preferences');
export function setReduced(value: boolean) { reduced = value; }
export function setScale(value: number) { chartFontScale = value; }
export { compile, Navigation, lifecycle, frames, scheduler, advance, platform, work, clock, timers, drainTimers, modules, calculations, fullPasses,
  code, components, PriceChartPlot, PriceChartPanel, charts, recognize, data, base, mount, mountPreview, tapDrawing, type Mounted };
function mountPreview(schedule: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout;
  setInterval?: typeof setInterval; clearInterval?: typeof clearInterval } = { setTimeout, clearTimeout }, navigation: React.ContextType<typeof Navigation> = null, chartStorage?: import('./market-chart.preference-store').PreferenceStorage) {
  const preview = {} as typeof import('../../app/dev-market-chart');
  const imports: Record<string, unknown> = {
    ...modules, '@/features/charts/market-chart.preference-native': { chartStorage }, '@/features/charts': charts, 'expo-router': { Stack: { Screen: 'Screen' } },
    'react-native-safe-area-context': { SafeAreaView: 'Page' },
  };
  runInNewContext(compile('../../app/dev-market-chart.tsx'), {
    React, __DEV__: true, setInterval, clearInterval, ...schedule, exports: preview, require: (id: string) => imports[id],
  });
  const route = React.createElement(preview.default);
  return mount(navigation ? React.createElement(Navigation.Provider, { value: navigation }, route) : route);
}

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
