import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as balances from './meteora.wallet-balances';
import * as progress from './meteora.create-progress';
import type { MeteoraDepositFooterProps } from './components/MeteoraDepositFooter';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mocks: Record<string, unknown> = {
  react: React,
  '@expo/vector-icons/MaterialIcons': { default: 'Icon' },
  'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: (s: unknown) => s } },
  '@/features/markets/action/SwipeToConfirm': { SwipeToConfirm: 'Swipe' },
  '@/features/meteora/meteora.theme': { METEORA_COLORS: {} },
  '@/lib/format': { NO_DATA: '—' },
  '../meteora.wallet-balances': balances,
};
const source = readFileSync(new URL('./components/MeteoraDepositFooter.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
} });
const loaded = {} as typeof import('./components/MeteoraDepositFooter');
runInNewContext(outputText, { React, exports: loaded, require: (id: string) => mocks[id] });
const { MeteoraDepositFooter } = loaded;
const content = (view: ReactTestRenderer) => view.root.findAllByType('Text' as never)
  .flatMap(node => node.children.filter(child => typeof child === 'string')).join('');

function fixture(setup = '0') {
  return {
    pool: { tokenX: { symbol: 'SOL' }, tokenY: { symbol: 'USDC' } },
    preview: {
      currentPrice: '50', executableMinPrice: '40', executableMaxPrice: '60',
      binCount: 70, transactionCount: 1, liquiditySlippageBps: 100, warnings: [],
      reviewedCosts: { complete: true, maximumNetworkFeeLamports: '5000', tokenAccountRentLamports: '0',
        binArrayRentLamports: setup, bitmapExtensionRentLamports: '0' },
      costs: [{ label: 'Position extension rent', value: '0 SOL', refundable: true }],
    },
    amountX: '0.1', amountY: '5', comesBack: '0.04',
    confirmDisabled: false, onConfirm() {},
  } as unknown as MeteoraDepositFooterProps;
}

test('every action keeps one disabled status control until the completion signal, then dismisses in place', async () => {
  const result = {} as typeof import('./components/MeteoraTransactionProgress');
  const resultSource = readFileSync(new URL('./components/MeteoraTransactionProgress.tsx', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(resultSource, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React,
  } });
  runInNewContext(compiled.outputText, { React, exports: result, require: (id: string) => id === '../meteora.create-progress'
    ? progress : id === '../meteora.theme' ? { METEORA_COLORS: {} } : id === 'react-native'
      ? { ...mocks[id] as object, ActivityIndicator: 'Spinner' } : mocks[id] });
  const { MeteoraTransactionProgress } = result;
  let dismissed = 0;
  const actions = { create: 'Position created', add: 'Funds added', claim: 'Fees claimed', remove: 'Liquidity removed', close: 'Position closed' };
  for (const action of Object.keys(actions) as (keyof typeof actions)[]) {
    let view!: ReactTestRenderer;
    const props = { pair: 'SOL / USDC', summary: '0.01 SOL', costs: null, action, onDismiss: () => { dismissed++; } };
    await act(() => { view = create(<MeteoraTransactionProgress {...props} completed={false} state="confirming" />); });
    const status = view.root.findByProps({ testID: 'meteora-transaction-outcome' });
    assert.equal(status.props.disabled, true);
    assert.equal(typeof status.props.onPress, 'undefined');
    assert.match(content(view), /Confirming on Solana/);
    await act(() => view.update(<MeteoraTransactionProgress {...props} completed state="success" />));
    assert.equal(view.root.findByProps({ testID: 'meteora-transaction-outcome' }), status);
    assert.equal(status.props.accessibilityLabel, actions[action]);
    assert.doesNotMatch(content(view), /View position|View transaction|Back to pool/);
    assert.equal(status.props.disabled, false);
    status.props.onPress();
    await act(() => view.unmount());
  }
  assert.equal(dismissed, 5);
});

test('one mounted swipe carries the deposit through calculation and approval without a Details toggle', async () => {
  let view!: ReactTestRenderer;
  await act(() => { view = create(<MeteoraDepositFooter {...fixture()} preview={null} pendingLabel="Calculating…" />); });
  const swipe = view.root.findByType('Swipe' as never);
  assert.equal(swipe.props.disabled, true);
  assert.equal(swipe.props.label, 'Calculating…');
  await act(() => view.update(<MeteoraDepositFooter {...fixture()} />));
  assert.match(content(view), /Max network fee.*0.000005 SOL.*Est. rent back at close.*0.04 SOL/);
  assert.doesNotMatch(content(view), /Details|Nonrefundable|extension rent|Slippage/);
  assert.equal(view.root.findByType('Swipe' as never), swipe);
  assert.equal(swipe.props.disabled, false);
  assert.equal(swipe.props.label, 'Swipe to open');
  assert.equal(swipe.props.value, '≈ 10 USDC');
  await act(() => view.unmount());
});

test('token account rent is independent of the close refund', async () => {
  const props = fixture();
  const preview = props.preview!;
  let view!: ReactTestRenderer;
  await act(() => { view = create(<MeteoraDepositFooter {...props} preview={{ ...preview,
    reviewedCosts: { ...preview.reviewedCosts!, tokenAccountRentLamports: '2039280' },
  }} />); });
  assert.match(content(view), /Est. rent back at close.*0.04 SOL.*Token account rent.*0.00203928 SOL/);
  await act(() => view.unmount());
});

test('nonzero setup remains visible and incomplete or blocked quotes cannot be swiped', async () => {
  let view!: ReactTestRenderer;
  await act(() => { view = create(<MeteoraDepositFooter {...fixture('1')} confirmDisabled />); });
  assert.match(content(view), /Nonrefundable setup · 0.000000001 SOL/);
  assert.equal(view.root.findByType('Swipe' as never).props.disabled, true);
  const props = fixture();
  await act(() => view.update(<MeteoraDepositFooter {...props} comesBack={null} />));
  assert.equal(view.root.findByType('Swipe' as never).props.disabled, true);
  await act(() => view.update(<MeteoraDepositFooter {...props} preview={{ ...props.preview!,
    warnings: [{ code: 'INSUFFICIENT_TOKEN_BALANCE', blocking: true, message: 'Insufficient funds' }],
  }} />));
  assert.match(content(view), /Action required.*Insufficient funds/);
  assert.equal(view.root.findByType('Swipe' as never).props.disabled, true);
  await act(() => view.unmount());
});

test('create delegates recovery and cannot resend or replace a confirmed receipt during reconciliation', async () => {
  const module = {} as typeof import('./use-create-transaction');
  const compiled = ts.transpileModule(readFileSync(new URL('./use-create-transaction.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  let blocked = true;
  let paused = false;
  let resolveReceipt!: (record: object, status: 'complete') => void;
  let calls = 0;
  let published = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const deps: Record<string, unknown> = {
    react: React,
    './meteora.position-sync': { meteoraPositionSync: { created: () => { published++; } } },
    '@/features/wallet/wallet.refresh': { notifyWalletDataChanged() {} },
    './meteora.wallet-send': { walletCanSend: () => true, meteoraContextWallet: (wallet: unknown) => wallet },
    './use-positions-recovery': { usePositionsRecovery: (address: string, running: boolean, onResolved: typeof resolveReceipt) => {
      resolveReceipt = onResolved;
      assert.equal(address, 'owner');
      paused = running;
      return { blocked };
    } },
  };
  runInNewContext(compiled.outputText, { exports: module, require: (id: string) => deps[id] });
  type Hook = typeof module.useCreateTransaction;
  let tx!: ReturnType<Hook>;
  const adapter: Parameters<Hook>[0] = {
    async execute(_context, _preview, emit) {
      calls++;
      emit?.({ state: 'syncing', message: 'Confirmed', confirmedPosition: {
        wallet: 'owner', pool: 'pool', address: 'opened', signature: 'signature',
      } });
      await gate;
      throw new Error('Portfolio lookup failed');
    },
  };
  const wallet = { current: { connected: true, address: 'owner' } } as Parameters<Hook>[1];
  const review = {
    pool: { address: 'pool', pair: 'SOL / USDC' }, walletAddress: 'owner', preview: { kind: 'position', id: 'quote' },
  } as Parameters<typeof tx.submit>[0];
  const submit = () => tx.submit(review, {} as Parameters<typeof tx.submit>[1], () => assert.fail('unexpected cancellation'));
  function Probe() {
    tx = module.useCreateTransaction(adapter, wallet, 'pool');
    return null;
  }
  let view!: ReactTestRenderer;
  await act(() => { view = create(<Probe />); });
  await act(async () => { await submit(); });
  assert.equal(calls, 0);
  blocked = false;
  await act(() => view.update(<Probe />));
  let pending!: Promise<void>;
  await act(() => { pending = submit(); void submit(); });
  assert.equal(calls, 1);
  assert.equal(published, 1);
  assert.equal(paused, true);
  assert.equal(tx.submission?.state, 'success');
  await act(() => tx.reset());
  await act(async () => { release(); await pending; });
  assert.equal(paused, false);
  const current = () => tx.submission?.state;
  assert.equal(current(), undefined);
  assert.equal(calls, 1);
  adapter.execute = async () => ({ state: 'submitted', message: 'Checking' });
  await act(async () => { await submit(); });
  const receipt = { walletAddress: 'owner', poolAddress: 'pool', action: 'create_position', intentId: 'quote' };
  await act(() => resolveReceipt({ ...receipt, intentId: 'other' }, 'complete'));
  assert.equal(current(), 'submitted');
  await act(() => resolveReceipt(receipt, 'complete'));
  assert.equal(current(), 'success');
  await act(() => tx.reset());
  await act(() => resolveReceipt(receipt, 'complete'));
  assert.equal(current(), undefined);
  await act(() => view.unmount());
});
