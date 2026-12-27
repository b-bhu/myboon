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
import * as tokenRows from './move/move-token-rows';
import { phoenixWithdrawalMicros } from '@myboon/shared/wallet-summary';
import * as cash from './phoenix-cash';
import { withdrawal } from '../perps/profile/model';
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

const owner = 'sol-wallet-a';
function accountRow(amount = 2.5) {
  return {
    version: 1, authority: owner, traderPdaIndex: 0, head: 100, slot: 100, status: 'ready',
    pending: null as unknown, withdrawalsAvailable: true,
    capabilities: { capabilities: { withdrawCollateral: { immediate: true } } },
    accounts: [1, 0].map((subaccountIndex) => ({
      subaccountIndex, positions: [], orders: [], withdrawableUsdc: subaccountIndex ? 3 : amount,
      margin: { withdrawableQuoteCollateral: { ui: String(subaccountIndex ? 3 : amount) } },
      cooldownStatus: { lastDepositSlot: 90, cooldownPeriodInSlots: 10 },
    })),
  };
}

function loadModule(file: string, imports: Record<string, unknown>, globals = {}) {
  const exports: Record<string, unknown> = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  runInNewContext(code, {
    exports, AbortController, ...globals,
    require: (id: string) => id === 'react' ? React : imports[id] ?? {},
  });
  return exports;
}

function renderMovePanel(
  phoenixWithdrawable?: number,
  integration?: { hook: unknown; store: unknown; recover: () => void; valid: () => boolean },
  withdraw = false,
  loadAccount = async () => accountRow(),
  displayed: number | null = 2.5,
  walletEntry = false,
) {
  const code = ts.transpileModule(
    readFileSync(new URL('./components/MovePanel.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } },
  ).outputText;
  const exports: Record<string, unknown> = {};
  const moveStarts: unknown[][] = [];
  const quote = { receiveUi: 0.99, receiveSymbol: 'USDC', fees: { networkUsd: 0.01, appUsd: 0, swapUsd: 0, totalUsd: 0.01 }, timeSeconds: 20 };
  let now = 1000;
  let reads = 0;
  let expire: (() => void) | undefined;
  let change: ((state: string) => void) | undefined;
  const AppState = {
    currentState: 'active',
    addEventListener: (_: string, listener: typeof change) => {
      change = listener;
      return { remove: () => { change = undefined; } };
    },
  };
  const readsModule = loadModule('../perps/profile/reads.ts', {
    '@myboon/shared/wallet-summary': { phoenixWithdrawalMicros },
    '@/lib/api': {
      resolveApiBaseUrl: () => 'test',
      fetchWithTimeout: async (url: string) => {
        reads++;
        assert.ok(url.includes('/perps/phoenix/v2/accounts/'));
        return { ok: true, status: 200, json: loadAccount };
      },
    },
    '../phoenix.api': { PHOENIX_API_PATH: '/perps/phoenix' },
  });
  const gate = loadModule('./move/usePhoenixWithdrawal.ts', {
    'react-native': { AppState },
    '@/features/perps/profile/reads': readsModule,
    '@/features/perps/profile/model': { withdrawal },
    '../phoenix-cash': cash,
  }, {
    Date: { now: () => now },
    setTimeout: (callback: () => void) => { expire = callback; },
    clearTimeout: () => { expire = undefined; },
  });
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
  const token = { address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', name: 'USD Coin', decimals: 6, balanceAtomic: '100000000' };
  const sol = { address: 'So11111111111111111111111111111111111111112', symbol: 'SOL', name: 'Solana', decimals: 9, balanceAtomic: '50000000' };
  const summary = {
    loading: false, error: null as string | null, retry: () => {},
    summary: { solana: owner, apps: { phoenix: {
      status: 'ok', valueUsd: 12,
      summary: { equityUsd: 12, collateralUsd: 11, availableMarginUsd: 6, withdrawableUsdc: displayed as number | null | undefined },
    } } },
  };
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
    '@/features/swap/useSwapController': { heldTokensFromBalances: () => [token, sol], SOL: sol, SOL_FEE_RESERVE_LAMPORTS: 5000000n, USDC: token },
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
    '../move/move-plan': planModule,
    '../move/usePhoenixWithdrawal': gate,
    '../phoenix-cash': cash,
    '../move/move-run-store': { moveRunErrorLine: () => '', moveSignerGap: () => null, NOTHING_TO_CHECK: 'Nothing to check' },
    '../move/useMoveRun': { useMoveRun: () => moveRun },
    '../move/useMoveQuote2': { useMoveQuote2: () => ({ quote, refreshing: false, error: null }) },
    '../move/move-token-rows': tokenRows,
    '../move/move-errors': { moveNotPossibleLine: () => 'Unavailable' },
    '../move/move-quote': {},
    '../move-prefill': prefill,
    '../useWalletSummary': { useWalletSummary: () => summary },
    './WalletRead': { State: host('WalletReadState'), useWalletRead: () => ({ loading: false, error: undefined, data: undefined, retry: () => {} }) },
    '../move/move-amount': { amountAtPercent, amountIsSpendable, claimMoveIntent, percentOfAvailable, spendableAtomic, uiAmountToAtomicFloor },
  };
  if (integration) {
    modules['../move/useMoveRun'] = integration.hook;
    modules['../move/move-run-store'] = integration.store;
  }
  runInNewContext(code, { exports, React, require: (id: string) => modules[id] }, { filename: 'MovePanel.fixture.js' });
  const MovePanel = exports.MovePanel as React.ComponentType<Record<string, unknown>>;
  let renderer: ReactTestRenderer;
  const element = () => React.createElement(MovePanel, {
    profileEntry: walletEntry ? undefined : integration,
    prefill: integration && !withdraw ? { to: 'phoenix' } : { from: 'phoenix' },
    phoenixWithdrawable,
    solanaAddress: wallet.address,
    evmAddress: null,
  });
  act(() => { renderer = create(element()); });
  return {
    renderer: renderer!,
    captured,
    moveStarts,
    wallet, summary, reads: () => reads,
    rerender: () => renderer.update(element()),
    advance: (ms: number) => { now += ms; },
    expire: () => expire?.(),
    visibility: (state: string) => { AppState.currentState = state; change?.(state); },
    input: () => captured.components.AmountInput.at(-1)!,
    type: (value: string) => (captured.components.AmountInput.at(-1)!.onChangeText as (v: string) => void)(value),
    hold: () => renderer.root.findAll((node) => String(node.type) === 'HoldToConfirm')[0]?.props,
    slider: () => captured.components.StretchSlider.at(-1)!,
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
    assert.equal(fixture.hold()?.eligible === true, value === '25');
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
  assert.equal(amount.availableText, 'Available 2.5 USDC');
  assert.equal(fixture.hold(), undefined);
  await act(async () => fixture.type('2.500001'));
  assert.equal(fixture.hold(), undefined);
  await act(async () => (fixture.slider().onChange as (percent: number) => void)(100));
  assert.equal(fixture.input().value, '2.5');
  const staleConfirm = fixture.hold().onConfirm;
  await act(async () => fixture.type('1'));
  assert.equal(fixture.reads(), 1);
  assert.equal(last('HoldToConfirm')?.eligible, true);
  await act(async () => { staleConfirm?.(); });
  assert.equal(fixture.moveStarts.length, 0);

  const confirm = last('HoldToConfirm')?.onConfirm as (() => void) | undefined;
  await act(async () => { confirm?.(); confirm?.(); });
  assert.equal(fixture.moveStarts.length, 1);
  await act(async () => { fixture.renderer.unmount(); });
});

test('Wallet blocks a missing, conflicting or ineligible V2 result, including prefilled Max', async () => {
  for (const change of [
    { authority: 'other' }, { traderPdaIndex: 1 }, { status: 'restricted' }, { pending: {} },
    { pending: undefined }, { withdrawalsAvailable: false }, { slot: 67 }, { head: -1 },
    { accounts: [accountRow().accounts[0]] }, { accounts: [accountRow().accounts[1], accountRow().accounts[1]] },
    { accounts: [{ ...accountRow().accounts[1], cooldownStatus: undefined }] },
    { accounts: [{ ...accountRow().accounts[1], capabilities: { capabilities: {} } }] },
    { accounts: [{ ...accountRow().accounts[1], cooldownStatus: { lastDepositSlot: 91, cooldownPeriodInSlots: 10 } }] },
    { accounts: accountRow(Infinity).accounts },
  ]) {
    const f = renderMovePanel(undefined, undefined, true, async () => Object.assign(accountRow(), change));
    await act(async () => f.type('1'));
    assert.equal(f.input().availableText, 'Available —');
    assert.equal(f.slider().disabled, true);
    assert.equal(f.hold(), undefined);
    assert.equal(f.reads(), 1);
    act(() => f.renderer.unmount());
  }
});

test('fresh and displayed amounts both cap Max, expiry and changed sessions invalidate captured holds', async () => {
  let amount = 3;
  const f = renderMovePanel(undefined, undefined, true, async () => accountRow(amount));
  await act(async () => f.type('1'));
  assert.equal(f.input().availableText, 'Available 2.5 USDC');
  const prior = f.hold();
  assert.equal(prior.eligible, true);
  await act(async () => f.rerender());
  assert.equal(f.hold().intentKey, prior.intentKey);
  assert.equal(f.reads(), 1);
  amount = 1.0000019;
  await act(async () => {
    f.summary.summary = { ...f.summary.summary };
    f.rerender();
  });
  assert.equal(f.input().availableText, 'Available 1.000001 USDC');
  act(() => prior.onConfirm());
  const current = f.hold();
  f.advance(-1);
  act(() => current.onConfirm());
  assert.equal(f.moveStarts.length, 0);
  f.advance(30001);
  act(() => current.onConfirm());
  assert.equal(f.moveStarts.length, 0);
  act(() => f.expire());
  assert.equal(f.hold(), undefined);
  assert.equal(f.slider().disabled, true);
  await act(async () => f.visibility('active'));
  const resumed = f.hold();
  act(() => f.visibility('background'));
  act(() => resumed.onConfirm());
  assert.equal(f.hold(), undefined);
  await act(async () => f.visibility('active'));
  const oldOwner = f.hold();
  await act(async () => {
    f.wallet.address = 'sol-wallet-b';
    f.wallet.sessionKey = 'new-session';
    f.rerender();
  });
  act(() => oldOwner.onConfirm());
  assert.equal(f.moveStarts.length, 0);
  assert.equal(f.hold(), undefined);
  assert.equal(f.input().availableText, 'Available —');
  act(() => f.renderer.unmount());
});

test('a failed read retries on refresh and a reversed response cannot restore the older limit', async () => {
  let attempts = 0;
  let resolve!: (v: ReturnType<typeof accountRow>) => void;
  const f = renderMovePanel(undefined, undefined, true, async () => {
    attempts++;
    if (attempts === 1) throw Error('offline');
    if (attempts === 2) return new Promise((done) => { resolve = done; });
    return accountRow(0.25);
  });
  await act(async () => f.type('1'));
  assert.equal(f.hold(), undefined);
  assert.match(JSON.stringify(f.renderer.toJSON()), /Tap to refresh/);
  for (let i = 0; i < 2; i++) {
    await act(async () => {
      f.summary.summary = { ...f.summary.summary };
      f.rerender();
    });
  }
  await act(async () => resolve(accountRow(2)));
  assert.equal(attempts, 3);
  assert.equal(f.hold(), undefined);
  assert.equal(f.input().availableText, 'Available 0.25 USDC');
  await act(async () => f.type('0.25'));
  const prior = f.hold();
  assert.equal(prior.eligible, true);
  await act(async () => {
    f.summary.error = 'offline';
    f.rerender();
  });
  act(() => prior.onConfirm());
  assert.equal(f.moveStarts.length, 0);
  assert.equal(f.hold(), undefined);
  act(() => f.renderer.unmount());
});

test('legacy, zero and Profile-zero cash are disabled in the picker and on the prefilled route', async () => {
  for (const [override, amount, label] of [
    [undefined, null, '—'], [undefined, 0, '0'], [0, 2.5, '0'],
  ] as const) {
    const f = renderMovePanel(override, undefined, true, undefined, amount);
    if (amount === null) delete f.summary.summary.apps.phoenix.summary.withdrawableUsdc;
    await act(async () => f.type('0.1'));
    assert.equal(f.reads(), 0);
    assert.equal(f.slider().disabled, true);
    assert.equal(f.hold(), undefined);
    assert.equal(f.input().availableText, label === '—' ? 'Available —' : 'Available 0 USDC');
    act(() => f.renderer.root.findAll((n) => String(n.type) === 'Pressable')[0].props.onPress());
    const row = f.renderer.root.findByProps({ accessibilityLabel: 'Move from Phoenix · USDC' });
    assert.equal(row.props.accessibilityState.disabled, true);
    assert.equal(row.props.onPress, undefined);
    assert.equal(row.props.accessibilityValue.text, 'Prefilled · ' + label + ' USDC');
    act(() => f.renderer.unmount());
  }
});

test('changing the source to wallet USDC allows deposits, returning to Phoenix requires another read', async () => {
  const f = renderMovePanel();
  await act(async () => f.type('1'));
  const oldHold = f.hold();
  const select = async (label: string) => {
    act(() => f.renderer.root.findAll((n) => String(n.type) === 'Pressable')[0].props.onPress());
    await act(async () => f.renderer.root.findByProps({ accessibilityLabel: 'Move from ' + label }).props.onPress());
  };
  await select('USDC');
  assert.equal(f.hold().eligible, true);
  assert.match(JSON.stringify(f.renderer.toJSON()), /Depositing to Phoenix/);
  act(() => oldHold.onConfirm());
  assert.equal(f.moveStarts.length, 0);
  assert.equal(f.reads(), 1);
  await select('Phoenix · USDC');
  assert.equal(f.reads(), 2);
  assert.equal(f.hold().eligible, true);
  act(() => oldHold.onConfirm());
  assert.equal(f.moveStarts.length, 0);
  act(() => f.renderer.unmount());
});

test('a fresh older V2 response cannot round up a lowered raw limit or change the amount held', async () => {
  let raw = '2.5';
  const f = renderMovePanel(undefined, undefined, true, async () => {
    const row = accountRow(Number(raw));
    row.accounts[1].margin.withdrawableQuoteCollateral.ui = raw;
    return row;
  });
  await act(async () => f.type('2.5'));
  const old = f.hold();
  assert.equal(old.eligible, true);
  raw = '2.49999999999999999';
  await act(async () => {
    f.summary.summary = { ...f.summary.summary };
    f.rerender();
  });
  assert.equal(f.input().availableText, 'Available 2.499999 USDC');
  assert.equal(f.hold(), undefined);
  act(() => old.onConfirm());
  assert.equal(f.moveStarts.length, 0);
  raw = '8589934592.000001';
  await act(async () => {
    f.summary.summary = { ...f.summary.summary };
    f.rerender();
  });
  assert.equal(f.slider().disabled, true);
  assert.equal(f.hold(), undefined);
  act(() => f.renderer.unmount());
  const large = renderMovePanel(undefined, undefined, true, async () => accountRow(8589934593), 8589934593);
  await act(async () => large.type('8589934592.000001'));
  assert.equal(large.hold()?.eligible === true, false);
  act(() => large.hold()?.onConfirm());
  assert.equal(large.moveStarts.length, 0);
  act(() => large.renderer.unmount());
});

test('ordinary Wallet requires dismissal and a fresh hold to replace an unsent Phoenix withdrawal', async () => {
  for (const failedAt of [undefined, 0]) {
    const h = profileHarness([{
      id: 'prior', solanaOwner: owner, steps: [{ kind: 'withdraw', app: 'phoenix', name: 'Withdraw' }],
      stepResults: [''], from: { kind: 'app', app: 'phoenix' }, to: { kind: 'app', app: 'polymarket' },
      amountUi: 25, heldAmountUi: 25, heldSymbol: 'USDC', completed: 0, failedAt,
    }]);
    const f = renderMovePanel(undefined, h.integration, true, async () => ({ ...accountRow(), pending: {} }), null, true);
    await act(async () => { await Promise.resolve(); });
    assert.equal(h.store.moveRunSnapshot().phase, 'failed');
    assert.match(JSON.stringify(f.renderer.toJSON()), /Dismiss and confirm a new withdrawal/);
    assert.doesNotMatch(JSON.stringify(f.renderer.toJSON()), /Tap to retry step/);
    assert.deepEqual(h.counts(), [0, 0, 0]);
    await act(async () => f.renderer.root.findByProps({ accessibilityLabel: 'Dismiss this move' }).props.onPress());
    assert.equal(h.store.moveRunSnapshot().run, null);
    assert.equal(f.hold(), undefined);
    assert.equal(f.slider().disabled, true);
    await act(async () => {
      f.summary.summary = { ...f.summary.summary };
      f.summary.summary.apps.phoenix.summary.withdrawableUsdc = 2.5;
      f.rerender();
    });
    await act(async () => f.type('1'));
    assert.ok(f.reads() > 0);
    assert.equal(f.hold(), undefined);
    assert.equal(h.counts()[0], 0);
    act(() => f.renderer.unmount());
  }
});
