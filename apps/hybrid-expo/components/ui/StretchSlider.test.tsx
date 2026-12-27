import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = (name: string) => {
  const Host = (props: Record<string, unknown>) =>
    React.createElement(name, props, props.children as React.ReactNode);
  Host.displayName = `Stub${name}`;
  return Host;
};
function load() {
  const code = ts.transpileModule(readFileSync(new URL('./StretchSlider/index.tsx', import.meta.url), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: Record<string, unknown> = {};
  const gesture = { Pan: () => builder(), Tap: () => builder(), Race: (...items: unknown[]) => items };
  function builder() {
    const item: Record<string, unknown> = {};
    for (const method of ['enabled', 'activeOffsetX', 'failOffsetY']) item[method] = () => item;
    for (const method of ['onStart', 'onUpdate', 'onEnd', 'onFinalize'])
      item[method] = (callback: unknown) => {
        item[method] = callback;
        return item;
      };
    return item;
  }
  const native = {
    View: host('View'),
    Pressable: host('Pressable'),
    Text: host('Text'),
    StyleSheet: { create: (v: unknown) => v },
  };
  const animation = {
    Easing: { bezier: () => null },
    ReduceMotion: { System: 1 },
    __esModule: true,
    default: { View: host('AnimatedView') },
    runOnJS: (fn: unknown) => fn,
    useAnimatedStyle: (fn: () => unknown) => fn(),
    useSharedValue: (value: number) => React.useRef({ value }).current,
    withTiming: (value: number) => value,
  };
  const haptics = { useInteractionHaptics: () => ({ reset: () => {}, threshold: () => {} }) };
  const theme = {
    semantic: { background: { surface: '#111' }, text: { dim: '#aaa', primary: '#fff' } },
    tokens: {
      spacing: { xs: 4, sm: 8, md: 12 },
      radius: { full: 999, sm: 4 },
      fontSize: { sm: 12 },
      colors: { accent: '#ff0' },
    },
  };
  runInNewContext(
    code,
    {
      exports,
      React,
      require: (name: string) =>
        name === 'react'
          ? React
          : name === 'react-native'
            ? native
            : name === 'react-native-gesture-handler'
              ? { Gesture: gesture, GestureDetector: host('GestureDetector') }
              : name === 'react-native-reanimated'
                ? animation
                : name === '../haptics'
                  ? haptics
                  : theme,
    },
    { filename: 'StretchSlider.fixture.js' },
  );
  return exports as {
    default: React.ComponentType<Record<string, unknown>>;
    normalizeSliderValue: (v: number, min: number, max: number, step: number) => number;
  };
}

test('slider normalization clamps bounds, snaps to step and handles a zero range', () => {
  const { normalizeSliderValue } = load();
  assert.equal(normalizeSliderValue(110, 0, 100, 5), 100);
  assert.equal(normalizeSliderValue(42, 0, 100, 5), 40);
  assert.equal(normalizeSliderValue(8, 8, 8, 1), 8);
});

test('shortcut and accessible changes use the controlled callback contract', async () => {
  const { default: StretchSlider } = load();
  const changes: number[] = [];
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(StretchSlider, {
        min: 0,
        max: 100,
        step: 1,
        value: 50,
        shortcuts: [{ label: 'Max', value: 100 }],
        onChange: (value: number) => changes.push(value),
      }),
    );
  });
  const max = renderer.root.findByType('Pressable' as never);
  await act(async () => {
    max.props.onPress();
  });
  assert.deepEqual(changes, [100]);
  const control = renderer.root.findByType('GestureDetector' as never).props.children;
  await act(async () => {
    control.props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
  });
  assert.deepEqual(changes, [100, 49]);
});

test('tap, vertical failure and claimed pan cancellation settle once', async () => {
  const { default: StretchSlider } = load();
  const events: string[] = [];
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(StretchSlider, {
        min: 0,
        max: 100,
        step: 10,
        value: 20,
        onStart: () => events.push('start'),
        onChange: (value: number) => events.push(`change:${value}`),
        onEnd: (value: number) => events.push(`end:${value}`),
        onCancel: () => events.push('cancel'),
      }),
    );
  });
  await act(async () => {
    renderer.root
      .findByProps({ accessibilityRole: 'adjustable' })
      .props.onLayout({ nativeEvent: { layout: { width: 100 } } });
  });
  const detector = renderer.root.findByType('GestureDetector' as never);
  const [pan, tap] = detector.props.gesture as {
    onStart?: () => void;
    onEnd?: (event: { x: number }, success?: boolean) => void;
    onFinalize?: (event: unknown, success: boolean) => void;
  }[];
  await act(async () => {
    pan.onFinalize?.({}, false);
    tap.onEnd?.({ x: 50 });
  });
  assert.deepEqual(events, ['start', 'change:50', 'end:50']);
  await act(async () => {
    pan.onStart?.();
    pan.onEnd?.({ x: 50 }, false);
    pan.onFinalize?.({}, false);
  });
  assert.deepEqual(events.at(-1), 'cancel');
});

test('Wallet integrates presets, snaps in the padded travel span and cancels drags', () => {
  const { default: Slider } = load();
  let tree!: ReturnType<typeof create>;
  const events: number[] = [];
  act(() => {
    tree = create(
      <Slider
        integrated
        min={0}
        max={100}
        step={1}
        value={0}
        onChange={(value: number) => events.push(value)}
        onCancel={() => events.push(-1)}
      />,
    );
  });
  const detector = tree.root.findByType('GestureDetector' as never);
  act(() => detector.props.children.props.onLayout({ nativeEvent: { layout: { width: 356 } } }));
  const [pan, tap] = detector.props.gesture;
  const gold = tree.root.findAll(
    (n) => Array.isArray(n.props.style) && n.props.style.some((s: any) => s?.backgroundColor === '#FFD166'),
  );
  assert.ok(gold.length);
  tap.onEnd({ x: 101 }, true);
  assert.deepEqual(events.splice(0), [10]);
  pan.onStart();
  for (const x of [76, 198, 328]) pan.onUpdate({ x });
  pan.onFinalize({}, false);
  assert.deepEqual(events, [0, 50, 100, -1]);
  act(() => tree.unmount());
});

test('integrated privacy removes derived progress but keeps tap, pan and adjustment available', () => {
  const { default: Slider } = load();
  const changes: number[] = [];
  const render = (maskValue: boolean) => React.createElement(Slider, {
    min: 0, max: 100, step: 1, value: 63, integrated: true, maskValue,
    formatLabel: () => '63%',
    onChange: (value: number) => changes.push(value),
  });
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(render(false)); });
  const detector = () => tree.root.findByType('GestureDetector' as never);
  act(() => detector().props.children.props.onLayout({ nativeEvent: { layout: { width: 404 } } }));
  const width = () => tree.root.findByType('AnimatedView' as never).props.style.at(-1).width;
  assert.equal(width(), 285);
  act(() => tree.update(render(true)));
  assert.equal(width(), 96);
  assert.doesNotMatch(JSON.stringify(tree.toJSON()), /63%|"now":63/);
  const adjustable = tree.root.findByProps({ accessibilityRole: 'adjustable' });
  act(() => adjustable.props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
  const [pan, tap] = detector().props.gesture;
  act(() => tap.onEnd({ x: 106 }, true));
  act(() => {
    pan.onStart();
    pan.onUpdate({ x: 224 });
    pan.onEnd({}, true);
    pan.onFinalize({}, true);
  });
  assert.deepEqual(changes, [1, 10, 50]);
  act(() => tree.unmount());
});

test('Swap preserves precise grip taps, rounds before snapping and leaves zero off the shortcut list', () => {
  const { default: Slider } = load();
  const changes: number[] = [];
  let ends = 0;
  let cancels = 0;
  let dragging = false;
  let valid = true;
  const render = (value: number, maskValue = false, disabled = false) => (
    <Slider
      integrated min={0} max={100} step={1} value={value} maskValue={maskValue} disabled={disabled}
      shortcuts={[25, 50, 75, 100].map((value) => ({ value, label: value + '%' }))}
      swapSizing={(active: boolean) => valid && active === dragging}
      onStart={() => { dragging = true; }}
      onChange={(value: number) => changes.push(value)}
      onEnd={() => { dragging = false; ends++; }}
      onCancel={() => { dragging = false; cancels++; }}
    />
  );
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(render(14.23)); });
  const detector = () => tree.root.findByType('GestureDetector' as never);
  // Neither layer of labels may stack at the zero-width origin before layout.
  assert.equal(tree.root.findAllByType('Pressable' as never).length, 0);
  assert.equal(tree.root.findAllByType('Text' as never).length, 1);
  act(() => detector().props.children.props.onLayout({ nativeEvent: { layout: { width: 356 } } }));
  assert.equal(tree.root.findAllByType('Pressable' as never).length, 4);
  assert.equal(tree.root.findAllByType('Text' as never).length, 9);
  const [pan, tap] = detector().props.gesture;
  const at = (p: number) => ({ x: 76 + (252 * p) / 100 });
  tap.onEnd(at(14), true);
  tap.onEnd({ x: at(14.23).x - 11.99 }, true);
  assert.deepEqual(changes, []);
  assert.equal(ends, 0);
  tap.onEnd({ x: 0 }, true);
  tap.onEnd({ x: 355 }, true);
  assert.deepEqual(changes.splice(0), [0, 100]);
  pan.onStart();
  for (const p of [1, 22.7, 47.49, 52.4, 77, 97.6]) pan.onUpdate(at(p));
  pan.onEnd(at(97.6), true);
  pan.onFinalize({}, true);
  assert.deepEqual(changes.splice(0), [1, 25, 47, 50, 75, 100]);
  assert.equal(ends, 3);
  pan.onStart();
  pan.onFinalize({}, false);
  pan.onFinalize({}, false);
  assert.equal(cancels, 1);
  act(() => tree.update(render(25)));
  detector().props.gesture[1].onEnd(at(25), true);
  tree.root.findByProps({ accessibilityLabel: '25%' }).props.onPress();
  assert.deepEqual(changes.splice(0), [25]);
  const spoken = () => tree.root.findByProps({ accessibilityRole: 'adjustable' }).props;
  const increment = { nativeEvent: { actionName: 'increment' } };
  for (const precise of [14.23, 63]) {
    act(() => tree.update(render(precise, true)));
    detector().props.gesture[1].onEnd(at(14), true);
    spoken().onAccessibilityAction(increment);
    assert.deepEqual(changes.splice(0), [14, 1]);
  }
  valid = false;
  tap.onEnd(at(0), true);
  spoken().onAccessibilityAction(increment);
  valid = true;
  act(() => tree.update(render(25, false, true)));
  assert.equal(spoken().accessibilityState.disabled, true);
  assert.equal(spoken().accessibilityActions.length, 0);
  spoken().onAccessibilityAction(increment);
  assert.deepEqual(changes, []);
  act(() => tree.unmount());
});
