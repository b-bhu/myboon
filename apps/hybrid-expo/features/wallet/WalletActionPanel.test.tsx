import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import type { SwapToken } from '@/features/swap/swap.types';
import type { SwapController } from '@/features/swap/useSwapController';
import { createControllerFixture, deferred } from '../swap/swap.controller.fixture';
import * as prefill from './swap-prefill';
import { USDT } from './token-price';
import type { WalletChartSelection } from './WalletActionPanel';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SOL: SwapToken = {
  address: 'So11111111111111111111111111111111111111112',
  symbol: 'SOL',
  name: 'Solana',
  decimals: 9,
};
const USDC: SwapToken = {
  address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  symbol: 'USDC',
  name: 'USD Coin',
  decimals: 6,
  verified: true,
};
const OTHER: SwapToken = {
  address: 'mint-other',
  symbol: 'AAA',
  name: 'Alpha Asset',
  decimals: 6,
  verified: true,
};

type ComposerProps = {
  controller: SwapController;
  payFromSpot: boolean;
  chartToken: SwapToken;
  onPreview: (token: SwapToken, temporary: boolean) => void;
};

function load(
  initial: { inputToken: SwapToken; outputToken: SwapToken },
  useSwapController?: Awaited<ReturnType<typeof createControllerFixture>>['useSwapController'],
) {
  const outputText = ts.transpileModule(
    readFileSync(new URL('./WalletActionPanel.tsx', import.meta.url), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const callbacks: (WalletChartSelection | null)[] = [];
  const composers: ComposerProps[] = [];
  const pickers: ((() => void) | null)[] = [];
  function SwapComposer(props: ComposerProps) {
    composers.push(props);
    return React.createElement('Composer', props);
  }
  const controller = {
    ...initial,
    heldTokens: [SOL, USDC, OTHER],
    selectedToken: initial.inputToken,
    phase: 'compose',
    pickerSide: 'input',
    interactionBusy: false,
  };
  const mocks: Record<string, unknown> = {
    react: React,
    '@/components/ui/ActionTray': { TrayCompactSearch: React.createContext(false) },
    'react-native': { Text: 'Text', View: 'View', Pressable: 'Pressable' },
    '@/features/swap/swap.theme': { swapTheme: { navy: '#001', text: '#fff' } },
    '@/features/swap/components/SwapComposer': { SwapComposer },
    '@/features/swap/useSwapController': { SOL, USDC, useSwapController: useSwapController ?? (() => controller) },
    '@/features/wallet/swap-prefill': prefill,
  };
  const loaded = {} as { WalletActionPanel: React.ComponentType<Record<string, unknown>> };
  runInNewContext(outputText, { exports: loaded, React, require: (name: string) => mocks[name] });
  const render = (active: boolean, hidden = false, key?: number, mint?: string) =>
    React.createElement(loaded.WalletActionPanel, {
      active,
      hidden,
      key,
      swapPrefill: mint && { mint, source: 'spot' },
      onPickerDismiss: (dismiss: (() => void) | null) => pickers.push(dismiss),
      surfaceKey: 'wallet',
      onBusyChange: () => {},
      onChartTokenChange: (token: WalletChartSelection | null) => callbacks.push(token),
    });
  return { loaded, controller, callbacks, composers, pickers, render };
}

test('default SOL/USDC chart selection reports native SOL with exact mint identity', () => {
  const panel = load({ inputToken: USDC, outputToken: SOL });
  act(() => {
    create(panel.render(true));
  });
  const selection = panel.callbacks.at(-1) as { address: string; symbol: string; native: boolean };
  assert.equal(selection.address, SOL.address);
  assert.equal(selection.symbol, 'SOL');
  assert.equal(selection.native, true);
});

test('verified stable Receive prefers the non-stable Pay asset; unverified metadata falls back to Receive', () => {
  const unverifiedStable = { ...USDC, address: 'stable-mint', symbol: 'USDT', verified: false };
  const panel = load({ inputToken: OTHER, outputToken: unverifiedStable });
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(panel.render(true));
  });
  let selection = panel.callbacks.at(-1) as { address: string; symbol: string; native: boolean };
  assert.equal(selection.address, unverifiedStable.address);
  assert.equal(selection.symbol, 'USDT');
  panel.controller.outputToken = { ...unverifiedStable, verified: true };
  act(() => {
    renderer.update(panel.render(true));
  });
  selection = panel.callbacks.at(-1) as { address: string; symbol: string; native: boolean };
  assert.equal(selection.address, OTHER.address);
  assert.equal(selection.symbol, 'AAA');
  assert.equal(selection.native, false);
});

test('closing Wallet Swap clears the chart selection so Portfolio can return', () => {
  const panel = load({ inputToken: USDC, outputToken: SOL });
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(panel.render(true));
  });
  act(() => {
    renderer.update(panel.render(false));
  });
  assert.equal(panel.callbacks.at(-1), null);
});

test('reversing two volatile tokens preserves the selected market', () => {
  const panel = load({ inputToken: OTHER, outputToken: SOL });
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(panel.render(true));
  });
  Object.assign(panel.controller, { inputToken: SOL, outputToken: OTHER });
  act(() => tree.update(panel.render(true)));
  assert.equal((panel.callbacks.at(-1) as SwapToken).address, SOL.address);
  act(() => tree.unmount());
});

test('a committed volatile Receive replaces Pay history and cancelling preview restores it', () => {
  const panel = load({ inputToken: SOL, outputToken: USDC });
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(panel.render(true));
  });
  const latest = () => panel.callbacks.at(-1) as { address: string; preview: boolean };
  assert.equal(latest().address, SOL.address);
  panel.controller.outputToken = OTHER;
  act(() => tree.update(panel.render(true)));
  assert.equal(latest().address, OTHER.address);
  panel.controller.phase = 'picker';
  act(() => tree.update(panel.render(true)));
  const preview = tree.root.findByType('Composer' as any).props.onPreview;
  act(() => preview(SOL, true));
  assert.equal(latest().preview, true);
  assert.equal(latest().address, SOL.address);
  act(() => preview(OTHER, false));
  assert.equal(latest().address, OTHER.address);
  assert.equal(latest().preview, false);
  panel.controller.inputToken = { ...OTHER, address: 'mint-spl' };
  panel.controller.outputToken = { ...OTHER, address: 'mint-second' };
  act(() => tree.update(panel.render(true)));
  assert.equal(latest().address, 'mint-second');
  act(() => tree.unmount());
});

test('Swap forwards privacy to the composer without changing the chart or controller', () => {
  const panel = load({ inputToken: SOL, outputToken: USDC });
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(panel.render(true, true)); });
  const composer = () => tree.root.findByType('Composer' as never).props;
  assert.equal(composer().hidden, true);
  assert.equal(composer().chartToken.address, SOL.address);
  act(() => tree.update(panel.render(true, false)));
  assert.equal(composer().hidden, false);
  assert.equal(composer().controller, panel.controller);
  act(() => tree.unmount());
});

const alpha = { ...OTHER, address: 'Aa'.repeat(22), name: 'Alpha' };
const heldAlpha = {
  mint: alpha.address, symbol: 'AAA', name: 'Alpha', decimals: 6, amount: '1500000', valueUsd: 3,
};
const usdt = { ...alpha, address: USDT, symbol: 'USDT' };

async function mounted(t: TestContext) {
  const env = await createControllerFixture({ active: false });
  await env.dispose();
  const { fixture } = env;
  const { callbacks, composers, pickers, render } = load(
    { inputToken: USDC, outputToken: SOL }, env.useSwapController,
  );
  let tree!: ReturnType<typeof create>;
  let key = 0;
  t.after(async () => {
    if (tree) await act(async () => tree.unmount());
    const { quotes, orders, sign, execute } = fixture.calls;
    assert.deepEqual([quotes.length, orders.length, sign, execute], [0, 0, 0, 0]);
  });
  const selections = () => callbacks.filter((c): c is WalletChartSelection => !!c);
  return {
    fixture,
    resume: env.resume,
    async open(mint?: string) {
      callbacks.length = composers.length = pickers.length = 0;
      const element = render(true, false, ++key, mint);
      await act(async () => {
        if (tree) tree.update(element);
        else tree = create(element);
      });
    },
    chart: () => selections().at(-1)!,
    composer: () => composers.at(-1)!,
    expectStatus(message: string) {
      assert.equal(composers.length, 0);
      assert.equal(selections().length, 0);
      assert.ok(!pickers.some(Boolean));
      const status = tree.root.findByProps({ accessibilityLiveRegion: 'polite' });
      assert.equal(status.props.children, message);
    },
    button(label: string) {
      const button = tree.root.findByProps({ accessibilityRole: 'button' });
      assert.equal(button.props.children.props.children, label);
      return button.props.onPress as () => void;
    },
    expectEntry(pay: SwapToken, receive: SwapToken, chart: SwapToken, locked = true, amount = '') {
      assert.ok(composers.length && selections().length);
      assert.ok(!pickers.some(Boolean));
      for (const { controller, chartToken, payFromSpot } of composers) {
        assert.equal(controller.inputToken.address, pay.address);
        assert.equal(controller.outputToken.address, receive.address);
        assert.equal(controller.amount, amount);
        assert.equal(payFromSpot, locked);
        assert.notEqual(controller.phase, 'picker');
        assert.equal(chartToken.address, chart.address);
        assert.equal(chartToken.symbol, chart.symbol);
      }
      for (const selection of selections()) {
        assert.equal(selection.address, chart.address);
        assert.equal(selection.symbol, chart.symbol);
        assert.equal(selection.native, chart.address === SOL.address);
        assert.equal(selection.preview, false);
      }
    },
  };
}

test('held Pay seeds the market once per opening, preserving manual changes and preview cancellation', async (t) => {
  const h = await mounted(t);
  h.fixture.heldTokens = [heldAlpha];
  const search = deferred<SwapToken[]>();
  h.fixture.searchRequest = () => search.promise;
  await h.open(alpha.address);
  h.expectEntry(alpha, SOL, alpha);
  const oldSwitch = h.chart().switchAsset!;
  await act(async () => oldSwitch());
  await act(async () => h.composer().controller.retryBalances());
  await act(async () => search.resolve([{ ...alpha, symbol: 'Late' }]));
  assert.equal(h.chart().address, SOL.address);
  assert.equal(h.composer().controller.inputToken.symbol, 'AAA');
  await act(async () => h.composer().controller.openPicker('output'));
  await act(async () => h.composer().onPreview(OTHER, true));
  assert.equal(h.chart().address, OTHER.address);
  await act(async () => h.composer().controller.cancelPicker());
  assert.equal(h.chart().address, SOL.address);
  await h.open(alpha.address);
  await act(async () => oldSwitch());
  h.expectEntry(alpha, SOL, alpha);
  await act(async () => h.composer().controller.openPicker('output'));
  await act(async () => h.composer().controller.selectToken(OTHER));
  assert.equal(h.chart().address, OTHER.address);
});

test('ordinary SOL-only holdings retain the default pair and the draft until a locked prefill', async (t) => {
  const h = await mounted(t);
  h.fixture.heldTokens = [{ ...heldAlpha, mint: SOL.address, symbol: 'SOL', decimals: 9 }];
  await h.open();
  h.expectEntry(USDC, SOL, SOL, false);
  await act(async () => h.composer().controller.setManualAmount('2'));
  await h.open();
  h.expectEntry(USDC, SOL, SOL, false, '2');
  await h.open(SOL.address);
  h.expectEntry(SOL, USDC, SOL);
  await h.open();
  h.expectEntry(USDC, SOL, SOL, false);
  await h.open(USDC.address);
  h.expectEntry(USDC, SOL, SOL);
});

test('canonical held USDT selects SOL while an unverified lookalike selects Pay', async (t) => {
  const h = await mounted(t);
  const lookalike = { ...alpha, symbol: 'USDT' };
  h.fixture.heldTokens = [usdt, lookalike].map(({ address, symbol }) => ({ ...heldAlpha, mint: address, symbol }));
  await h.open(usdt.address);
  h.expectEntry(usdt, SOL, SOL);
  await h.open(lookalike.address);
  h.expectEntry(lookalike, SOL, lookalike);
});

test('completed balances cannot dismiss a pending search, and a different-case mint is a miss', async (t) => {
  const h = await mounted(t);
  h.fixture.heldTokens = [];
  for (const match of [false, true]) {
    const search = deferred<SwapToken[]>();
    h.fixture.searchRequest = () => search.promise;
    await h.open(alpha.address);
    h.expectStatus('Loading token…');
    const unrelated = { ...alpha, address: alpha.address.toLowerCase() };
    await act(async () => search.resolve(match ? [unrelated, alpha] : [unrelated]));
    if (match) h.expectEntry(alpha, SOL, alpha);
    else h.expectStatus('This token is unavailable for Swap.');
  }
});

test('retry only repeats the failed search, once, and retired retries and late results are ignored', async (t) => {
  const h = await mounted(t);
  let count = 0;
  const search = deferred<SwapToken[]>();
  h.fixture.searchRequest = async () => {
    if (++count === 1) throw new Error('offline');
    return search.promise;
  };
  await h.open(alpha.address);
  h.expectStatus('Couldn’t load token');
  const retry = h.button('Retry');
  await act(async () => { retry(); retry(); });
  h.expectStatus('Loading token…');
  assert.equal(count, 2);
  assert.equal(h.fixture.calls.balance, 1);
  await h.open(USDC.address);
  await act(async () => { retry(); search.resolve([alpha]); });
  assert.equal(count, 2);
  h.expectEntry(USDC, SOL, SOL);
});

test('a late balance can identify Pay after a search miss, including on balance-only retry', async (t) => {
  const h = await mounted(t);
  let searches = 0;
  h.fixture.searchRequest = async () => { searches++; return []; };
  const first = deferred<Record<string, string>>();
  h.fixture.balanceRequest = () => first.promise;
  await h.open(alpha.address);
  h.expectStatus('Loading token…');
  await act(async () => first.reject(new Error('offline')));
  h.expectStatus('Couldn’t load token');
  const retry = h.button('Retry');
  const second = deferred<Record<string, string>>();
  h.fixture.balanceRequest = () => second.promise;
  await act(async () => { retry(); retry(); });
  h.expectStatus('Loading token…');
  assert.equal(searches, 1);
  assert.equal(h.fixture.calls.balance, 2);
  h.fixture.heldTokens = [heldAlpha];
  await act(async () => second.resolve({}));
  h.expectEntry(alpha, SOL, alpha);
});

test('disconnected balances never block a miss or successful retry', async (t) => {
  const h = await mounted(t);
  Object.assign(h.fixture.wallet, { connected: false, address: null });
  await h.open(alpha.address);
  h.expectStatus('This token is unavailable for Swap.');
  h.fixture.searchRequest = async () => { throw new Error('offline'); };
  await h.open(alpha.address);
  h.expectStatus('Couldn’t load token');
  h.fixture.searchRequest = async () => [alpha];
  await act(async () => h.button('Retry')());
  assert.equal(h.fixture.calls.balance, 0);
  h.expectEntry(alpha, SOL, alpha);
});

test('a pending previous swap remains protected until foreground reconciliation', async (t) => {
  const h = await mounted(t);
  await h.fixture.store.save({
    version: 1, requestId: 'previous', walletAddress: h.fixture.wallet.address!,
    inputMint: SOL.address, outputMint: USDC.address, inAmountAtomic: '1000000000',
    minimumOutAmountAtomic: '149250000', signature: null, lastValidBlockHeight: '150',
    outcome: 'unknown', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });
  await h.open(alpha.address);
  h.expectStatus('A previous swap may have been submitted. Do not submit it again while its status is unknown.');
  h.fixture.heldTokens = [heldAlpha];
  h.fixture.blockHeight = 151;
  await h.resume();
  await h.open(alpha.address);
  h.expectEntry(alpha, SOL, alpha);
});
