import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { walletFormFixture } from './wallet-form.fixture';
import { parseUiAmountToAtomic } from '@/features/swap/swap.math';
import {
  eligibleSwapBalanceAtomic,
  swapConfirmIntentKey,
  type SwapConfirmIntent,
} from '@/features/swap/swap.confirm-intent';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const intent: SwapConfirmIntent = {
  walletSession: 'session-a',
  walletAddress: 'wallet-a',
  inputMint: 'mint-pay',
  outputMint: 'mint-receive',
  amount: '1000000',
  draft: '1',
  quoteId: 'quote-a',
  quotedInput: '1000000',
  quotedOutput: '2000000',
  minimumOutput: '1990000',
  expiresAt: '2026-12-21T00:01:00.000Z',
  slippageBps: 50,
  route: [{ label: 'route-a', percent: 100 }],
};

test('Swap confirmation identity changes with wallet, assets, typed or Max amount, and refreshed quote', () => {
  const key = swapConfirmIntentKey(intent);
  assert.notEqual(swapConfirmIntentKey({ ...intent, walletSession: 'session-b' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, walletAddress: 'wallet-b' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, inputMint: 'mint-other' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, outputMint: 'mint-other' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, amount: '2000000', draft: '2' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, quoteId: 'quote-b' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, minimumOutput: '1800000' }), key);
  assert.notEqual(swapConfirmIntentKey({ ...intent, slippageBps: 100 }), key);
});

test('Swap sizing uses the spendable balance after the native SOL fee reserve', () => {
  assert.equal(eligibleSwapBalanceAtomic('3000000000', 'sol', 'sol', 5000000n), '2995000000');
  assert.equal(eligibleSwapBalanceAtomic('3000000000', 'usdc', 'sol', 5000000n), '3000000000');
  assert.equal(eligibleSwapBalanceAtomic('4000000', 'sol', 'sol', 5000000n), '0');
  assert.equal(eligibleSwapBalanceAtomic(undefined, 'sol', 'sol', 5000000n), undefined);
  assert.equal(eligibleSwapBalanceAtomic('1.1', 'sol', 'sol', 5000000n), undefined);
});

function loadAssetSwap() {
  const { ime, mocks, load } = walletFormFixture(390, 844);
  Object.assign(mocks, {
    '@/features/swap/swap.math': { parseUiAmountToAtomic },
    '@/features/swap/swap.display': {
      amountFontSize: () => 24,
      formatBalance: (atomic: string) => atomic,
    },
    '@/features/swap/swap.format': { formatUsd: (value: number) => `$${value}` },
    '@/features/swap/swap.motion': { useSwapValueAnimation: () => ({}) },
    '@/features/wallet/components/WalletAmountForm': load('./WalletAmountForm'),
  });
  const controls = (name: string) => load(name) as Record<string, React.ComponentType<any>>;
  return {
    Component: controls('Swap').AssetSwap,
    AmountInput: controls('@/components/ui/AmountInput').AmountInput,
    AmountKeypad: controls('@/components/ui/AmountInput').AmountKeypad,
    StretchSlider: controls('@/components/ui/StretchSlider').default,
    ActionTray: controls('@/components/ui/ActionTray').ActionTray,
    ime,
  };
}

test('Swap connects the custom keypad and sizing slider to the exact controlled draft; stale receive does not roll', async () => {
  const loaded = loadAssetSwap();
  const drafts: string[] = [];
  const calls: { amount?: string; percent?: number } = {};
  const payToken = { address: 'sol', symbol: 'SOL', decimals: 9 };
  const receiveToken = { address: 'usdc', symbol: 'USDC', decimals: 6 };
  const props = {
    inputToken: payToken,
    outputToken: receiveToken,
    amount: '0.75',
    outputAmount: '112.5',
    inputUsd: 112.5,
    outputUsd: 112.5,
    inputBalance: '3000000000',
    eligibleBalanceAtomic: '2995000000',
    outputBalance: '0',
    projected: { pay: '750000000', receive: '112500000' },
    connected: true,
    balancesResolved: true,
    busy: false,
    fixed: true,
    payInputRef: { current: null },
    onAmount: (value: string) => {
      drafts.push(value);
      calls.amount = value;
    },
    onAmountFocus() {},
    onAmountBlur() {},
    onPicker() {},
    onReverse() {},
    onBalancePercent: (percent: number) => {
      calls.percent = percent;
    },
  };
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      <loaded.ActionTray swap visible title="Swap" onDismiss={() => {}}>
        <loaded.Component {...props} />
      </loaded.ActionTray>,
    );
  });
  const amountInput = renderer.root.findByType(loaded.AmountInput);
  assert.equal(amountInput.props.customKeypad, true);
  assert.equal(renderer.root.findAllByType(loaded.AmountKeypad).length, 0);
  await act(async () => loaded.ime.show(true));
  await act(async () => amountInput.props.onFocus());
  assert.equal(renderer.root.findAllByType(loaded.AmountKeypad).length, 0, 'wait for native hide');
  assert.deepEqual(loaded.ime.dismissals, [true]);
  await act(async () => loaded.ime.show(false));
  await act(async () => renderer.root.findByProps({ accessibilityLabel: '1' }).props.onPress());
  assert.deepEqual(drafts, ['0.751']);
  assert.equal(renderer.root.findAllByType(loaded.AmountKeypad).length, 1);
  assert.equal(amountInput.findAllByType(loaded.AmountKeypad).length, 0, 'nested keypad cannot span both columns');
  assert.equal(renderer.root.findByType(loaded.AmountKeypad).findAllByType('Pressable' as never).length, 12);
  assert.equal(renderer.root.findByType(loaded.AmountInput).props.value, '0.75');
  await act(async () => amountInput.props.onChangeText('0.751'));
  assert.equal(calls.amount, '0.751');

  const slider = renderer.root.findByType(loaded.StretchSlider);
  assert.equal(slider.props.max, 100);
  assert.deepEqual(
    Array.from(slider.props.shortcuts as { value: number }[], (item) => item.value),
    [25, 50, 75, 100],
  );
  await act(async () => slider.props.onChange(75));
  assert.equal(calls.percent, 75);

  for (const event of ['onBlur', 'onDismiss']) {
    await act(async () => loaded.ime.show(true));
    await act(async () => amountInput.props[event]());
    await act(async () => loaded.ime.show(false));
    assert.equal(renderer.root.findAllByType(loaded.AmountKeypad).length, 0, event);
    await act(async () => amountInput.props.onFocus());
  }
  assert.ok(renderer.root.findByProps({ accessibilityLabel: 'You receive 112.5 USDC' }));

  await act(async () => {
    renderer.update(React.createElement(loaded.Component, { ...props, receiveDimmed: true }));
  });
  assert.ok(renderer.root.findByProps({ accessibilityLabel: 'You receive 0.00 USDC' }));
  await act(async () => renderer.unmount());
});

test('hidden Wallet balances and slider geometry stay private through edits, reveal and refresh', async () => {
  const loaded = loadAssetSwap();
  const props = {
    hidden: true,
    sizingSession: 'wallet-1',
    inputToken: { address: 'sol', symbol: 'SOL', decimals: 9 },
    outputToken: { address: 'usdc', symbol: 'USDC', decimals: 6 },
    amount: '0.75',
    outputAmount: '112.5',
    inputBalance: '3000000000',
    eligibleBalanceAtomic: '2995000000',
    outputBalance: '0',
    projected: { pay: '750000000', receive: '112500000' },
    connected: true, balancesResolved: true, busy: false, fixed: true,
    payInputRef: { current: null },
    onAmount: (amount: string) => { props.amount = amount; render(); },
    onBalancePercent: (percent: number) => {
      props.amount = String(Number(BigInt(props.eligibleBalanceAtomic) * BigInt(percent) / 100n) / 1e9);
      render();
    },
  };
  let tree!: ReturnType<typeof create>;
  const render = () => tree.update(<loaded.Component {...props} />);
  act(() => { tree = create(<loaded.Component {...props} />); });
  const slider = () => tree.root.findByType(loaded.StretchSlider);
  const adjustable = () => slider().findByProps({ accessibilityRole: 'adjustable' }).props;
  const output = () => JSON.stringify(tree.toJSON(), (key, value) => key === 'style' ? undefined : value);
  const fill = () => slider().findAllByType('MotionView' as never)
    .find((v) => v.props.pointerEvents === 'none')!.props.style.flat().at(-1).width;
  const privateTrack = () => {
    assert.equal(fill(), 96);
    assert.match(adjustable().accessibilityValue.text, /hidden/i);
    assert.equal(adjustable().accessibilityValue.now, undefined);
    assert.doesNotMatch(output(), /3000000000|6000000000|2995000000|5995000000|2250000000|5250000000|112500000|25\.04|12\.51|0 balance|→/);
  };
  act(() => slider().findAllByType('View' as never)[0].props.onLayout({ nativeEvent: { layout: { width: 356 } } }));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 390)); });
  privateTrack();
  for (const label of ['Pay balance hidden', 'Receive balance hidden', 'You receive 112.5 USDC']) {
    assert.ok(tree.root.findByProps({ accessibilityLabel: label }));
  }
  assert.equal(tree.root.findByType(loaded.AmountInput).props.value, '0.75');
  props.hidden = false;
  act(render);
  act(render); // the fixture evaluates animated styles on render after the effect
  assert.match(output(), /3000000000 → 2250000000/);
  assert.match(output(), /0 → 112500000/);
  assert.equal(adjustable().accessibilityValue.now, 25.04);
  assert.ok(fill() > 150);
  props.hidden = true;
  act(render);
  privateTrack();
  act(() => adjustable().onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
  assert.equal(adjustable().accessibilityValue.now, 1);
  act(() => adjustable().onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
  assert.equal(adjustable().accessibilityValue.now, 2);
  assert.equal(props.amount, '0.0599');
  const half = () => act(() => { slider().findByProps({ accessibilityLabel: '50%' }).props.onPress(); });
  half();
  assert.equal(props.amount, '1.4975');
  props.outputAmount = '223.9';
  act(render);
  assert.equal(adjustable().accessibilityValue.now, 50);
  act(() => slider().props.onStart());
  act(() => slider().props.onChange(75));
  act(() => slider().props.onCancel());
  assert.equal(props.amount, '1.4975');
  assert.equal(adjustable().accessibilityValue.now, 50);
  act(() => tree.root.findByType(loaded.AmountInput).props.onChangeText('0.75'));
  privateTrack();
  half();
  props.inputBalance = '6000000000';
  props.eligibleBalanceAtomic = '5995000000';
  act(render);
  privateTrack();
  props.amount = '0.75';
  act(render);
  privateTrack();
  half();
  props.amount = '0.75'; // external draft replacement, bypassing the input callback
  act(render);
  privateTrack();
  half();
  props.sizingSession = 'wallet-2';
  act(render);
  privateTrack();
  half();
  props.outputToken.address = 'new-asset';
  act(render);
  privateTrack();
  half();
  props.hidden = false;
  act(render);
  props.hidden = true;
  act(render);
  privateTrack();
  props.amount = '0.75';
  props.hidden = false;
  act(render);
  // The Pay hint reserves SOL for fees. The settled projection still starts from gross ownership.
  assert.match(output(), /5995000000 available/);
  assert.doesNotMatch(output(), /6000000000 available/);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 390)); });
  assert.match(output(), /6000000000 → 5250000000/);
  assert.equal(adjustable().accessibilityValue.now, 12.51);
  act(() => tree.unmount());
});
