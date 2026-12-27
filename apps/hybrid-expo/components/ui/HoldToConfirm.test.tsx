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
  const code = ts.transpileModule(readFileSync(new URL('./HoldToConfirm/index.tsx', import.meta.url), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: Record<string, unknown> = {};
  const jobs: { callback: () => void; cancelled: boolean }[] = [];
  let onAppState: ((state: string) => void) | undefined;
  const native = {
    AppState: {
      addEventListener: (_event: string, callback: (state: string) => void) => {
        onAppState = callback;
        return { remove: () => {} };
      },
    },
    View: host('View'),
    Pressable: host('Pressable'),
    Text: host('Text'),
    StyleSheet: { create: (v: unknown) => v },
  };
  const animation = {
    Easing: { linear: (x: number) => x },
    ReduceMotion: { Never: 'never' },
    __esModule: true,
    default: { View: host('AnimatedView') },
    useReducedMotion: () => false,
    useSharedValue: (value: number) => React.useRef({ value }).current,
    useAnimatedStyle: (fn: () => unknown) => fn(),
    withRepeat: (v: number) => v,
    withTiming: (value: number) => value,
  };
  const theme = {
    semantic: { background: { surface: '#111' }, text: { primary: '#fff', dim: '#aaa', accent: '#ff0' } },
    tokens: { spacing: { xxs: 2, sm: 8, md: 12, lg: 16 }, radius: { md: 6 }, fontSize: { sm: 12 } },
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
            : name === 'react-native-reanimated'
              ? animation
              : theme,
      setTimeout: (callback: () => void) => {
        const job = { callback, cancelled: false };
        jobs.push(job);
        return job;
      },
      clearTimeout: (job: { cancelled: boolean }) => {
        job.cancelled = true;
      },
    },
    { filename: 'HoldToConfirm.fixture.js' },
  );
  return {
    Component: exports.default as React.ComponentType<Record<string, unknown>>,
    jobs,
    background: (state: string) => onAppState?.(state),
  };
}

test('hold cancels early and stale intent, then confirms once after a complete hold', async () => {
  const { Component, jobs } = load();
  let confirmed = 0;
  const props = {
    label: 'Confirm',
    eligible: true,
    intentKey: 'quote-a',
    onConfirm: () => {
      confirmed += 1;
    },
  };
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(React.createElement(Component, props));
  });
  let hold = renderer.root.findByProps({ accessibilityLabel: 'Confirm' });
  await act(async () => {
    hold.props.onPressIn();
    hold.props.onPressOut();
  });
  jobs.at(-1)!.callback();
  assert.equal(confirmed, 0);
  await act(async () => {
    renderer.update(React.createElement(Component, props));
    hold = renderer.root.findByProps({ accessibilityLabel: 'Confirm' });
    hold.props.onPressIn();
  });
  const stale = jobs.at(-1)!;
  await act(async () => {
    renderer.update(React.createElement(Component, { ...props, intentKey: 'quote-b' }));
  });
  stale.callback();
  assert.equal(confirmed, 0);
  await act(async () => {
    renderer.root.findByProps({ accessibilityLabel: 'Confirm' }).props.onPressIn();
  });
  jobs.at(-1)!.callback();
  assert.equal(confirmed, 1);
  await act(async () => {
    renderer.root.findByProps({ accessibilityLabel: 'Confirm' }).props.onPressIn();
  });
  assert.equal(confirmed, 1);
});

test('background cancels a hold and accessible confirmation uses the same single guard', async () => {
  const { Component, jobs, background } = load();
  let confirmed = 0;
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      React.createElement(Component, {
        label: 'Send',
        eligible: true,
        intentKey: 'intent',
        onConfirm: () => {
          confirmed += 1;
        },
      }),
    );
  });
  await act(async () => {
    renderer.root.findByProps({ accessibilityLabel: 'Send' }).props.onPressIn();
    background('background');
  });
  await act(async () => {
    jobs.at(-1)!.callback();
  });
  assert.equal(confirmed, 0);
  await act(async () => {
    renderer.root.findByProps({ accessibilityLabel: 'Confirm action' }).props.onPress();
  });
  assert.ok(renderer.root.findByProps({ accessibilityLabel: 'Confirm action' }));
  await act(async () => background('active'));
  await act(async () => {
    renderer.root.findByProps({ accessibilityLabel: 'Confirm action' }).props.onPress();
  });
  await act(async () => {
    renderer.root.findByProps({ accessibilityLabel: 'Confirm Send' }).props.onPress();
  });
  assert.equal(confirmed, 1);
});

test('Wallet requires continuous hold, cancels on lost eligibility and latches a completed order', async () => {
  const { Component, jobs } = load();
  let calls = 0;
  const props = {
    walletHeight: 58,
    label: 'Hold to swap',
    intentKey: 'order',
    eligible: true,
    onConfirm: () => calls++,
  };
  let tree!: ReturnType<typeof create>;
  await act(async () => {
    tree = create(<Component {...props} />);
  });
  const hold = () => tree.root.findByProps({ accessibilityLabel: 'Hold to swap' });
  assert.equal(tree.root.findAllByType('Pressable' as never).length, 1);
  for (const cancel of ['onTouchEnd', 'onTouchCancel', 'onBlur', 'onPressOut']) {
    await act(async () => hold().props.onPressIn());
    await act(async () => hold().props[cancel]());
    jobs.at(-1)!.callback();
  }
  await act(async () => hold().props.onPressIn());
  await act(async () => tree.update(<Component {...props} eligible={false} />));
  jobs.at(-1)!.callback();
  assert.equal(calls, 0);
  await act(async () => tree.update(<Component {...props} intentKey="new" />));
  await act(async () => hold().props.onPressIn());
  await act(async () => {
    jobs.at(-1)!.callback();
    jobs.at(-1)!.callback();
  });
  assert.equal(calls, 1);
  await act(async () => tree.unmount());
});

test('cancelled accessible actions stay cancelled after rearming the same intent', () => {
  for (const wallet of [true, false]) {
    const { Component, background } = load();
    let calls = 0;
    let tree!: ReturnType<typeof create>;
    const props = {
      label: 'Move', eligible: true, intentKey: 'same', onConfirm: () => calls++,
      walletHeight: wallet ? 58 : undefined, walletAlternative: wallet, alternativeLabel: 'Activate',
    };
    act(() => { tree = create(<Component {...props} />); });
    const find = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityLabel }).props;
    const activate = { nativeEvent: { actionName: 'activate' } };
    const action = (armed: boolean) => wallet
      ? find(armed ? 'Activate' : 'Move').onAccessibilityAction
      : find(armed ? 'Confirm Move' : 'Activate').onPress;
    const arm = () => {
      act(() => action(false)(activate));
      return action(true);
    };
    for (const cancel of [
      () => find(wallet ? 'Activate' : 'Move').onBlur(),
      () => background('background'),
      () => tree.update(<Component {...props} busy />),
      () => tree.update(<Component {...props} resetKey="reset" />),
    ]) {
      const delayed = arm();
      act(cancel);
      act(() => delayed(activate));
      assert.equal(calls, 0);
      act(() => background('active'));
      act(() => tree.update(<Component {...props} />));
      const old = arm();
      act(cancel);
      act(() => background('active'));
      act(() => tree.update(<Component {...props} />));
      arm();
      act(() => old(activate));
      assert.equal(calls, 0);
      act(() => find(wallet ? 'Activate' : 'Move').onBlur());
    }
    const current = arm();
    act(() => { current(activate); current(activate); });
    assert.equal(calls, 1);
    act(() => tree.unmount());
  }
});

test('trading hold-only controls still require a fresh continuous press after interruption', () => {
  const { Component, jobs, background } = load();
  let confirmed = 0;
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <Component label="Hold to close" intentKey="order" eligible holdOnly actionColor="#FFF"
        onConfirm={() => confirmed++} />,
    );
  });
  const target = () => tree.root.findByProps({ accessibilityLabel: 'Hold to close' }).props;
  assert.equal(tree.root.findAllByType('Pressable' as never).length, 1);
  assert.equal(target().onAccessibilityAction, undefined);
  act(() => target().onPressIn());
  const interrupted = jobs.at(-1)!;
  act(() => background('background'));
  act(() => target().onPressIn());
  assert.equal(jobs.length, 1);
  act(() => background('active'));
  act(() => target().onPressIn());
  act(() => interrupted.callback());
  assert.equal(confirmed, 0);
  act(() => jobs.at(-1)!.callback());
  assert.equal(confirmed, 1);
  act(() => tree.unmount());
});
