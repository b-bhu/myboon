import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import * as prefill from './move-prefill';
import * as planModule from './move/move-plan';
import {
  amountAtPercent,
  amountIsSpendable,
  claimMoveIntent,
  percentOfAvailable,
  spendableAtomic,
  uiAmountToAtomicFloor,
} from './move/move-amount';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function host(name: string) {
  const Host = function Host(props: Record<string, unknown>) {
    return React.createElement(name, props, props.children as React.ReactNode);
  };
  Host.displayName = `MoveActionControlStub${name}`;
  return Host;
}

function renderMovePanel(
  phoenixWithdrawable?: number,
  integration?: { hook: unknown; store: unknown; recover: () => void; valid: () => boolean },
  withdraw = false,
) {
  const code = ts.transpileModule(
    readFileSync(new URL('./components/MovePanel.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } },
  ).outputText;
  const exports: Record<string, unknown> = {};
  const moveStarts: unknown[][] = [];
  const quote = { receiveUi: 0.99, receiveSymbol: 'USDC', fees: { networkUsd: 0.01, appUsd: 0, swapUsd: 0, totalUsd: 0.01 }, timeSeconds: 20 };
  const step = { name: 'Phoenix to USDC' };
  const plan = { ok: true, steps: [step] };
  let moveRun = {
    run: null,
    phase: 'ready',
    start: (...args: unknown[]) => { moveStarts.push(args); },
    error: null,
    restore: () => {},
    retry: () => {},
    dismiss: () => {},
    refreshTick: 0,
    doneAt: null,
    ranMs: 0,
    feesUsd: null,
  };
  const captured: { components: Record<string, Record<string, unknown>[]> } = { components: {} };
  const capture = (name: string) => {
    const Component = (props: Record<string, unknown>) => {
      (captured.components[name] ??= []).push(props);
      return React.createElement(name, props, props.children as React.ReactNode);
    };
    Component.displayName = `Captured${name}`;
    return Component;
  };
  const native = {
    ActivityIndicator: host('ActivityIndicator'), Pressable: host('Pressable'), Keyboard: { dismiss: () => {} },
    StyleSheet: { create: (value: unknown) => value, absoluteFillObject: {} }, Text: host('Text'),
    TextInput: host('TextInput'), View: host('View'),
  };
  const token = { address: 'usdc', symbol: 'USDC', name: 'USD Coin', decimals: 6, balanceAtomic: '100000000' };
  const summary = { loading: false, summary: {}, retry: () => {} };
  const wallet = { address: 'sol-wallet-a', connection: {}, connected: true, sessionKey: 'wallet-session-a', signTransaction: () => {}, signAndSendTransaction: () => {}, signMessage: () => {} };
  const modules: Record<string, unknown> = {
    react: React,
    'react-native': native,
    '@expo/vector-icons/MaterialIcons': { __esModule: true, default: host('MaterialIcons') },
    'react-native-svg': { SvgXml: host('SvgXml') },
    '@/components/ui/AmountInput': { AmountInput: capture('AmountInput') },
    '@/components/ui/HoldToConfirm': { __esModule: true, default: capture('HoldToConfirm') },
    '@/components/ui/RollingNumber': { __esModule: true, default: capture('RollingNumber') },
    '@/components/ui/StretchSlider': { __esModule: true, default: capture('StretchSlider') },
    '@/features/swap/useSwapController': { heldTokensFromBalances: () => [], SOL: { address: 'sol', symbol: 'SOL', name: 'Solana', decimals: 9 }, SOL_FEE_RESERVE_LAMPORTS: 5000000n, USDC: token },
    '@/features/swap/components/AssetSwap': { SwapTokenAvatar: host('SwapTokenAvatar') },
    '@/features/swap/swap.display': { formatTook: () => '20 sec' },
    '@/features/swap/swap.format': { formatUsd: (value: number) => `$${value.toFixed(2)}`, formatTokenNumber: (value: number) => String(value) },
    '@/features/swap/swap.math': { formatAtomicAmount: (atomic: string, decimals: number) => { const v = Number(atomic) / 10 ** decimals; return String(v); }, parseUiAmountToAtomic: (value: string, decimals: number) => { const [whole, fraction = ''] = value.split('.'); return (BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, '0') || '0')).toString(); }, sanitizeAmountInput: (value: string) => value },
    '@/features/swap/swap.theme': { swapTheme: { navy: '#000', card: '#111', text: '#fff', dim: '#aaa', gold: '#ff0', border: '#333', positive: '#0f0', error: '#f00', placeholder: '#777', composerRadius: 20 } },
    '@/hooks/useWallet': { useWallet: () => wallet },
    '@/hooks/usePolymarketWallet': { usePolymarketWallet: () => ({ client: {}, tradingAddress: 'poly-a', polygonAddress: null }) },
    '@/features/home/marketBrandAssets': { PACIFICA_MARK_SVG: '', PHOENIX_MARK_SVG: '', POLYMARKET_MARK_SVG: '' },
    './WalletNotConnectedPanel': { WalletNotConnectedPanel: host('WalletNotConnectedPanel') },
    './WalletTokenPicker': { InlinePicker: host('InlinePicker') },
    './ChainRow': { truncateAddress: (value: string) => value },
    './useCopyAddress': { useCopyAddress: () => ({ copiedKey: null, handleCopy: () => {} }) },
    '../wallet.balance-client': { walletBalanceClient: { getWalletBalances: async () => ({ data: { tokens: [] } }) } },
    '../move/move-plan': { moneyLocation: () => null, moveDestinations: () => [], moveSourcesFrom: () => [{ id: 'phoenix', name: 'Phoenix', place: { kind: 'app', app: 'phoenix' }, balanceUsd: 100, disabled: false }], planMove: () => plan },
    '../move/move-run-store': { moveRunErrorLine: () => '', moveSignerGap: () => null, NOTHING_TO_CHECK: 'Nothing to check' },
    '../move/useMoveRun': { useMoveRun: () => moveRun },
    '../move/useMoveQuote2': { useMoveQuote2: () => ({ quote, refreshing: false, error: null }) },
    '../move/move-token-rows': { moveTokenRows: () => [], walletSolBalanceUi: () => 1 },
    '../move/move-errors': { moveNotPossibleLine: () => 'Unavailable' },
    '../move/move-quote': {},
    '../move-prefill': { applyMovePrefill: () => ({ from: null, to: null }), movePrefillVerb: () => 'Move', resolveWalletTokenPrefill: () => null },
    '../useWalletSummary': { useWalletSummary: () => summary },
    './WalletRead': { State: host('WalletReadState'), useWalletRead: () => ({ loading: false, error: undefined, data: undefined, retry: () => {} }) },
    '../move/move-amount': { amountAtPercent, amountIsSpendable, claimMoveIntent, percentOfAvailable, spendableAtomic, uiAmountToAtomicFloor },
  };
  if (integration) {
    modules['../move/useMoveRun'] = integration.hook;
    modules['../move/move-run-store'] = integration.store;
    modules['../move-prefill'] = prefill;
  }
  runInNewContext(code, { exports, React, require: (id: string) => modules[id] }, { filename: 'MovePanel.fixture.js' });
  const MovePanel = exports.MovePanel as React.ComponentType<Record<string, unknown>>;
  let renderer: ReactTestRenderer;
  act(() => {
    renderer = create(React.createElement(MovePanel, {
      profileEntry: integration,
      prefill: integration ? (withdraw ? { from: 'phoenix' } : { to: 'phoenix' }) : undefined,
      phoenixWithdrawable,
      solanaAddress: 'sol-wallet-a',
      evmAddress: null,
      onStartMove: () => {},
    }));
  });
  return {
    renderer: renderer!,
    captured,
    moveStarts,
    setMoveRun(next: typeof moveRun) { moveRun = next; },
  };
}

// Real MovePanel + useMoveRun + move-run-store + storage parser. Only the
// environment, disk, quoting and execution boundaries are synthetic.
function profileHarness(records: unknown[]) {
  let disk = JSON.stringify(records);
  let writes = 0,
    recoveries = 0,
    calls = 0;
  const forbidden = () => {
    calls++;
    throw Error('Unexpected leg');
  };
  function load(file: string, imports: Record<string, unknown>) {
    const exports: Record<string, unknown> = {};
    const code = ts.transpileModule(
      readFileSync(new URL('./move/' + file + '.ts', import.meta.url), 'utf8'),
      {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
          esModuleInterop: true,
        },
      },
    ).outputText;
    runInNewContext(code, {
      exports,
      React,
      require: (id: string) => (id === 'react' ? React : (imports[id] ?? {})),
    });
    return exports;
  }
  const persistence = load('move-runs', {
    '@react-native-async-storage/async-storage': {
      getItem: async () => disk,
      setItem: async (_: string, value: string) => {
        writes++;
        disk = value;
      },
    },
  });
  const store = load('move-run-store', {
    './move-runs': persistence,
    './move-plan': planModule,
    './legs/perps': { withdrawFromPhoenix: forbidden, depositToPhoenix: forbidden },
  }) as typeof import('./move/move-run-store');
  const hook = load('useMoveRun', {
    './move-run-store': store,
    '@/features/wallet/wallet.balance-client': { walletBalanceClient: { getWalletBalances: forbidden } },
  });
  const integration = {
    hook,
    store,
    recover: () => {
      recoveries++;
    },
    valid: () => true,
  };
  return {
    integration,
    store,
    counts: () => [calls, writes, recoveries],
    save: (rows: unknown[]) => {
      disk = JSON.stringify(rows);
    },
  };
}
test('Profile Deposit never adopts or retries a saved withdrawal at a step boundary or after failure', async () => {
  for (const [failedAt, cap] of [[undefined, 0], [0, 0], [0, 5]] as const) {
    const h = profileHarness([
      {
        id: 'old',
        solanaOwner: 'sol-wallet-a',
        steps: [{ kind: 'withdraw', app: 'phoenix' }],
        stepResults: [],
        amountUi: 25,
        completed: 0,
        failedAt,
      },
    ]);
    const f = renderMovePanel(cap, h.integration);
    await act(async () => {
      await Promise.resolve();
    });
    const buttons = f.renderer.root.findAll((x) => String(x.type) === 'Pressable');
    assert.equal(buttons.length, 1);
    assert.match(JSON.stringify(f.renderer.toJSON()), /Open Wallet/);
    act(() => buttons[0].props.onPress());
    assert.deepEqual(h.counts(), [0, 0, 1]);
    assert.equal(h.store.moveRunSnapshot().run, null);
    assert.equal(f.captured.components.HoldToConfirm, undefined);
    act(() => f.renderer.unmount());
  }
});

test('Profile start rechecks disk after the composer opens without adopting a new saved step', async () => {
  const h = profileHarness([]);
  const f = renderMovePanel(5, h.integration, true);
  await act(async () => {
    await Promise.resolve();
  });
  assert.ok(f.captured.components.AmountInput);
  h.save([
    {
      id: 'late',
      solanaOwner: 'sol-wallet-a',
      steps: [{ kind: 'withdraw', app: 'phoenix' }],
      stepResults: [],
      completed: 0,
    },
  ]);
  const controls = f.captured.components;
  await act(async () => {
    (controls.AmountInput.at(-1)!.onChangeText as (v: string) => void)('1');
  });
  const hold = controls.HoldToConfirm.at(-1)!;
  assert.equal(hold.eligible, true);
  await act(async () => {
    (hold.onConfirm as () => void)();
  });
  assert.match(JSON.stringify(f.renderer.toJSON()), /Open Wallet/);
  assert.deepEqual(h.counts(), [0, 0, 0]);
  act(() => f.renderer.unmount());
});

test('Profile withdrawal caps Move at verified cross USDC, independent of summary collateral', async () => {
  const fixture = renderMovePanel(25);
  await act(async () => { await Promise.resolve(); });
  const last = (name: string) => fixture.captured.components[name]?.at(-1);
  assert.equal(last('AmountInput')?.availableText, 'Available 25 USDC');
  for (const value of ['25.01', '25']) {
    await act(async () => { (last('AmountInput')?.onChangeText as (v: string) => void)(value); });
    assert.equal(last('HoldToConfirm')?.eligible, value === '25');
  }
  assert.equal(fixture.moveStarts.length, 0);
  await act(async () => { fixture.renderer.unmount(); });
});

test('Move typed amounts and Max share the same eligible balance after native SOL reserve', () => {
  const spendable = spendableAtomic('1000000000', '5000000');
  assert.equal(spendable, '995000000');
  assert.equal(amountAtPercent(spendable, 100), '995000000');
  assert.equal(amountAtPercent(spendable, 50), '497500000');
  assert.equal(amountIsSpendable('995000000', spendable), true);
  assert.equal(amountIsSpendable('995000001', spendable), false);
  assert.equal(percentOfAvailable('995000000', spendable), 100);
});

test('Move app balances remain in exact micro units without rounding above the eligible amount', () => {
  const eligible = uiAmountToAtomicFloor(12.3456789, 6);
  assert.equal(eligible, '12345678');
  assert.equal(amountAtPercent(eligible, 100), eligible);
  assert.equal(amountIsSpendable('12345678', eligible), true);
  assert.equal(amountIsSpendable('12345679', eligible), false);
});

test('Move completion rejects stale intent changes and claims one valid completion', () => {
  const heldIntent = JSON.stringify({ wallet: 'wallet-a', from: 'SOL', to: 'USDC', amount: '0.5', route: ['swap'], quote: 1 });
  const changedIntent = JSON.stringify({ wallet: 'wallet-a', from: 'SOL', to: 'USDC', amount: '0.6', route: ['swap'], quote: 1 });
  assert.equal(claimMoveIntent(heldIntent, changedIntent, null), false);

  let completed: string | null = null;
  let starts = 0;
  if (claimMoveIntent(heldIntent, heldIntent, completed)) {
    completed = heldIntent;
    starts += 1;
  }
  if (claimMoveIntent(heldIntent, heldIntent, completed)) starts += 1;
  assert.equal(starts, 1);
});

test('MovePanel wires typed amount and a fresh hold to one controller start, rejecting a stale hold', async () => {
  const fixture = renderMovePanel();
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  const last = (name: string) => fixture.captured.components[name]?.at(-1);
  const amount = last('AmountInput');
  assert.ok(amount);
  assert.equal(amount.availableText, 'Available 100 USDC');
  assert.equal(last('HoldToConfirm')?.eligible, false);

  const staleConfirm = last('HoldToConfirm')?.onConfirm as (() => void) | undefined;
  await act(async () => { (last('AmountInput')?.onChangeText as (value: string) => void)('1'); });
  assert.equal(last('HoldToConfirm')?.eligible, true);
  await act(async () => { staleConfirm?.(); });
  assert.equal(fixture.moveStarts.length, 0);

  const confirm = last('HoldToConfirm')?.onConfirm as (() => void) | undefined;
  await act(async () => { confirm?.(); confirm?.(); });
  assert.equal(fixture.moveStarts.length, 1);
  await act(async () => { fixture.renderer.unmount(); });
});
