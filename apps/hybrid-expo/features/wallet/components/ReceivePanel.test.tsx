import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { loadReceivePanel } from './receive-panel.fixture';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const sol = '11111111111111111111111111111111';
const evm = '0x1234567890abcdef1234567890abcdef12345678';

const replacement = 'So11111111111111111111111111111111111111112';
const defaults = { solanaAddress: sol, evmAddress: evm, chains: ['solana', 'evm'] };
function loadPanel(setStringAsync: (value: string) => Promise<boolean>) {
  return loadReceivePanel({ setStringAsync });
}

function qrValue(tree: ReactTestRenderer) {
  return tree.root.findAllByType('QRCode' as never)[0]?.props.value;
}
function button(tree: ReactTestRenderer, label: string) {
  return tree.root.findByProps({ accessibilityLabel: label });
}
function text(tree: ReactTestRenderer, value: string) {
  return (
    tree.root.findAll((node) => {
      const children = node.props.children;
      return (
        String(node.type) === 'Text' &&
        (Array.isArray(children) ? children.join('') === value : children === value)
      );
    }).length > 0
  );
}

test('Solana and EVM show and copy the exact address encoded by their QR', async () => {
  const copied: string[] = [];
  const Panel = loadPanel(async (value) => {
    copied.push(value);
    return true;
  });
  let tree!: ReactTestRenderer;
  const props = { solanaAddress: sol, evmAddress: evm, chains: ['solana', 'evm'] };
  await act(async () => {
    tree = create(React.createElement(Panel, props));
  });
  assert.equal(qrValue(tree), sol);
  assert.ok(text(tree, sol));
  await act(async () => {
    await button(tree, 'Copy Solana address').props.onPress();
  });
  assert.deepEqual(copied, [sol]);
  await act(async () => {
    tree.root.findByType('Segments' as never).props.onValueChange('evm');
  });
  assert.equal(qrValue(tree), evm);
  assert.ok(text(tree, evm));
  await act(async () => {
    await button(tree, 'Copy EVM address').props.onPress();
  });
  assert.deepEqual(copied, [sol, evm]);
  await act(async () => tree.unmount());
});

test('a pending old-address copy cannot mark the new network as copied', async () => {
  let resolve!: (value: boolean) => void;
  const Panel = loadPanel(
    () =>
      new Promise<boolean>((done) => {
        resolve = done;
      }),
  );
  let tree!: ReactTestRenderer;
  const props = { solanaAddress: sol, evmAddress: evm, chains: ['solana', 'evm'] };
  await act(async () => {
    tree = create(React.createElement(Panel, props));
  });
  await act(async () => {
    button(tree, 'Copy Solana address').props.onPress();
  });
  await act(async () => {
    tree.root.findByType('Segments' as never).props.onValueChange('evm');
  });
  resolve(true);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(qrValue(tree), evm);
  assert.equal(text(tree, 'Address copied'), false);
  assert.ok(button(tree, 'Copy EVM address'));
  await act(async () => tree.unmount());
});

test('a pending copy cannot mark a replacement account address as copied', async () => {
  let resolve!: (value: boolean) => void;
  const Panel = loadPanel(
    () =>
      new Promise<boolean>((done) => {
        resolve = done;
      }),
  );
  let tree!: ReactTestRenderer;
  const props = { solanaAddress: sol, evmAddress: evm, chains: ['solana', 'evm'] };
  await act(async () => {
    tree = create(React.createElement(Panel, props));
  });
  await act(async () => {
    button(tree, 'Copy Solana address').props.onPress();
  });
  await act(async () => {
    tree.update(React.createElement(Panel, { ...props, solanaAddress: replacement }));
  });
  resolve(true);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  assert.equal(qrValue(tree), replacement);
  assert.equal(text(tree, 'Address copied'), false);
  await act(async () => tree.unmount());
});

test('clipboard failure offers a retry message without changing the address', async () => {
  const Panel = loadPanel(async () => {
    throw new Error('clipboard unavailable');
  });
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(
      React.createElement(Panel, { solanaAddress: sol, evmAddress: evm, chains: ['solana', 'evm'] }),
    );
  });
  await act(async () => {
    await button(tree, 'Copy Solana address').props.onPress();
  });
  assert.equal(qrValue(tree), sol);
  assert.ok(text(tree, 'Copy failed · Retry'));
  await act(async () => tree.unmount());
});

test('dormant EVM clears copy feedback and exposes no QR or copy action', async () => {
  const Panel = loadPanel(async () => true);
  let tree!: ReactTestRenderer;
  const props = { solanaAddress: sol, evmAddress: null, chains: ['solana', 'evm'] };
  await act(async () => {
    tree = create(React.createElement(Panel, props));
  });
  await act(async () => {
    await button(tree, 'Copy Solana address').props.onPress();
  });
  assert.ok(text(tree, 'Address copied'));
  await act(async () => {
    tree.root.findByType('Segments' as never).props.onValueChange('evm');
  });
  assert.equal(qrValue(tree), undefined);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'Copy EVM address' }).length, 0);
  assert.ok(text(tree, 'EVM is not set up yet'));
  await act(async () => tree.unmount());
});

test('replaced targets and their retained callbacks cannot write or retarget a press', async () => {
  const writes: string[] = [];
  let haptics = 0;
  const subscribers = new Map<string, (state: string) => void>();
  const Panel = loadReceivePanel(
    { setStringAsync: async (value: string) => { writes.push(value); return true; } },
    async () => { haptics++; },
    { currentState: 'active', addEventListener: (name, fn) => {
      subscribers.set(name, fn);
      return { remove: () => subscribers.delete(name) };
    } },
  );
  const render = (props = {}) => React.createElement(Panel, { ...defaults, ...props });
  let tree!: ReactTestRenderer;
  act(() => { tree = create(render()); });
  const select = (name: string) => tree.root.findByType('Segments' as never).props.onValueChange(name);
  const target = () => tree.root.findByType('Pressable' as never);
  const original = target();
  const retired = original.props.onPress;
  act(() => { select('solana'); tree.update(render({ chains: ['solana', 'evm'] })); });
  assert.equal(target(), original);
  await act(async () => retired());
  assert.ok(text(tree, 'Address copied'));
  act(() => select('evm'));
  assert.ok(target() !== original, 'a held press must retire when switching networks');
  await act(async () => retired());
  assert.equal(text(tree, 'Address copied'), false);
  assert.deepEqual(writes, [sol]);
  const oldEvm = target().props.onPress;
  act(() => tree.update(render({ evmAddress: null })));
  await act(async () => oldEvm());
  act(() => tree.update(render()));
  act(() => select('solana'));
  await act(async () => retired());
  for (const change of [
    { solanaAddress: replacement }, { solanaAddress: null }, { chains: ['evm'] }, { foreground: false },
  ]) {
    const stale = target().props.onPress;
    act(() => tree.update(render(change)));
    await act(async () => stale());
    act(() => tree.update(render()));
    await act(async () => stale());
  }
  for (const [away, back] of [['blur', 'focus'], ['change', 'change']]) {
    const stale = target().props.onPress;
    act(() => subscribers.get(away)!('background'));
    await act(async () => stale());
    act(() => subscribers.get(back)!('active'));
    await act(async () => stale());
  }
  const beforeRoundTrip = target().props.onPress;
  act(() => { select('evm'); select('solana'); });
  assert.equal(qrValue(tree), sol);
  await act(async () => beforeRoundTrip());
  const beforeInterruption = target().props.onPress;
  act(() => {
    subscribers.get('blur')!('');
    subscribers.get('change')!('background');
    subscribers.get('focus')!('');
  });
  await act(async () => target().props.onPress());
  act(() => subscribers.get('change')!('active'));
  await act(async () => beforeInterruption());
  const fresh = target().props.onPress;
  await act(async () => fresh());
  assert.ok(text(tree, 'Address copied'));
  act(() => tree.unmount());
  await act(async () => fresh());
  assert.deepEqual(writes, [sol, sol]);
  assert.equal(haptics, 2);
});

test('invalid raw keys never expose a QR or copy affordance', () => {
  const Panel = loadPanel(async () => assert.fail('no clipboard writes'));
  let tree!: ReactTestRenderer;
  for (const address of ['22222222222222222222222222222222', ' ' + sol, sol + ' ', '']) {
    act(() => { tree = create(React.createElement(Panel, { ...defaults, solanaAddress: address, evmAddress: evm + ' ' })); });
    assert.equal(qrValue(tree), undefined);
    assert.equal(text(tree, address), false);
    assert.ok(button(tree, 'Connect Solana wallet'));
    act(() => tree.root.findByType('Segments' as never).props.onValueChange('evm'));
    assert.equal(qrValue(tree), undefined);
    assert.ok(button(tree, 'Connect EVM wallet'));
    act(() => tree.unmount());
  }
});

test('only the newest eligible copy owns feedback, timers and haptics', async () => {
  const timers: (() => void)[] = [];
  const pending: { done: (ok: boolean) => void; fail: () => void }[] = [];
  let haptics = 0;
  const Panel = loadReceivePanel({
    setStringAsync: () => new Promise<boolean>((done, fail) => pending.push({ done, fail })),
  }, async () => { haptics++; }, undefined, {
    setTimeout: (fn: () => void) => timers.push(fn),
    clearTimeout: () => {}, // Exercise already-queued callbacks even after cancellation.
  });
  let tree!: ReactTestRenderer;
  act(() => { tree = create(React.createElement(Panel, defaults)); });
  const press = () => button(tree, 'Copy Solana address').props.onPress();
  act(() => { press(); press(); });
  await act(async () => pending[1].done(false));
  await act(async () => pending[0].done(true));
  assert.ok(text(tree, 'Copy failed · Retry'));
  assert.equal(haptics, 0);
  act(() => { press(); press(); });
  await act(async () => pending[3].done(true));
  await act(async () => pending[2].fail());
  act(timers[0]);
  assert.ok(text(tree, 'Address copied'));
  act(() => { press(); });
  await act(async () => pending[4].fail());
  assert.ok(text(tree, 'Copy failed · Retry'));
  act(() => { press(); });
  await act(async () => pending[5].done(true));
  act(timers[2]);
  assert.ok(text(tree, 'Address copied'));
  act(timers[3]);
  assert.equal(text(tree, 'Address copied'), false);
  assert.equal(haptics, 2);
  act(() => tree.unmount());
});
