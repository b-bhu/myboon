import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { walletFormFixture } from './wallet-form.fixture';
import * as sendState from './send-panel.state';
import * as math from '../swap/swap.math';
import * as prefill from './move-prefill';
import * as planModule from './move/move-plan';
import * as moveTransfer from '../polymarket/moveTransfer';
import * as review from './move/move-review';
import { withdrawalImpactError } from '../polymarket/withdraw-impact';
import { formatTokenNumber, formatUsd } from '../swap/swap.format';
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
    version: 1,
    authority: owner,
    traderPdaIndex: 0,
    head: 100,
    slot: 100,
    status: 'ready',
    pending: null as unknown,
    withdrawalsAvailable: true,
    capabilities: { capabilities: { withdrawCollateral: { immediate: true } } },
    accounts: [1, 0].map((subaccountIndex) => ({
      subaccountIndex,
      positions: [],
      orders: [],
      withdrawableUsdc: subaccountIndex ? 3 : amount,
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
    exports,
    AbortController,
    ...globals,
    require: (id: string) => (id === 'react' ? React : (imports[id] ?? {})),
  });
  return exports;
}

function renderMovePanel(
  phoenixWithdrawable?: number,
  integration?: {
    hook: unknown; store: unknown; recover: () => void; valid: () => boolean;
    onBusyChange?: (busy: boolean) => void;
    timer?: (callback: () => void) => void;
  },
  withdraw = false,
  loadAccount = async () => accountRow(),
  displayed: number | null = 2.5,
  walletEntry = false,
  screen?: {
    width: number;
    height: number;
    hidden?: boolean;
    profile?: 'deposit' | 'withdraw';
    walletToken?: prefill.WalletTokenPrefill;
    balances?: () => Promise<unknown>;
    quoteHook?: unknown;
    previewTransfer?: { available: number; enabled: boolean };
    collision?: boolean;
    poly?: boolean;
    signerMissing?: boolean;
    empty?: boolean;
  },
) {
  const code = ts.transpileModule(
    readFileSync(new URL('./components/MovePanel.tsx', import.meta.url), 'utf8'),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    },
  ).outputText;
  const exports: Record<string, unknown> = {};
  const moveStarts: unknown[][] = [];
  const quote = {
    receiveUi: 0.99,
    receiveSymbol: 'USDC',
    fees: { networkUsd: 0.01, appUsd: 0, swapUsd: 0, totalUsd: 0.01 },
    timeSeconds: 20,
  };
  let now = 1000;
  let reads = 0;
  let expire: (() => void) | undefined;
  let change: ((state: string) => void) | undefined;
  const AppState = {
    currentState: 'active',
    addEventListener: (_: string, listener: typeof change) => {
      change = listener;
      return {
        remove: () => {
          change = undefined;
        },
      };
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
  const gate = loadModule(
    './move/usePhoenixWithdrawal.ts',
    {
      'react-native': { AppState },
      '@/features/perps/profile/reads': readsModule,
      '@/features/perps/profile/model': { withdrawal },
      '../phoenix-cash': cash,
    },
    {
      Date: { now: () => now },
      setTimeout: (callback: () => void) => {
        expire = callback;
      },
      clearTimeout: () => {
        expire = undefined;
      },
    },
  );
  let moveRun = {
    transfer: screen?.previewTransfer && {
      preview: true, identity: 'poly-a', minimum: 2, previous: null,
      get available() { return screen?.previewTransfer?.available; },
      get enabled() { return screen?.previewTransfer?.enabled; },
    },
    run: null as planModule.MoveRun | null,
    phase: 'ready',
    start: (...args: unknown[]) => {
      moveStarts.push(args);
    },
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
    ActivityIndicator: host('ActivityIndicator'),
    Pressable: host('Pressable'),
    Keyboard: { dismiss: () => {} },
    StyleSheet: { create: (value: unknown) => value, absoluteFillObject: {} },
    Text: host('Text'),
    TextInput: host('TextInput'),
    View: host('View'),
  };
  const token = {
    address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    symbol: 'USDC',
    name: 'USD Coin',
    decimals: 6,
    balanceAtomic: '100000000',
  };
  const sol = {
    address: 'So11111111111111111111111111111111111111112',
    symbol: 'SOL',
    name: 'Solana',
    decimals: 9,
    balanceAtomic: '50000000',
  };
  if (screen) Object.assign(sol, { balanceAtomic: '1000000000', usdValue: 150 });
  const summary = {
    loading: false,
    error: null as string | null,
    retry: () => {},
    summary: {
      solana: owner,
      evm: screen?.poly ? 'poly-a' : null,
      apps: {
        polymarket: screen?.poly ? { status: 'ok', summary: { cashUsd: 200 } } : { status: 'not_connected' },
        pacifica: { status: 'not_connected' },
        phoenix: {
          status: 'ok',
          valueUsd: 12,
          summary: {
            equityUsd: 12,
            collateralUsd: 11,
            availableMarginUsd: 6,
            withdrawableUsdc: (screen?.empty ? 0 : displayed) as number | null | undefined,
          },
        },
      },
    },
  };
  const wallet = {
    address: 'sol-wallet-a',
    connection: {},
    connected: true,
    sessionKey: 'wallet-session-a',
    signTransaction: () => {},
    signAndSendTransaction: () => {},
    signMessage: () => {},
  };
  const modules: Record<string, unknown> = {
    react: React,
    'react-native': native,
    '@expo/vector-icons/MaterialIcons': { __esModule: true, default: host('MaterialIcons') },
    'react-native-svg': { SvgXml: host('SvgXml') },
    '@/components/ui/AmountInput': { AmountInput: capture('AmountInput') },
    '@/components/ui/HoldToConfirm': { __esModule: true, default: capture('HoldToConfirm') },
    '@/components/ui/RollingNumber': { __esModule: true, default: capture('RollingNumber') },
    '@/components/ui/StretchSlider': { __esModule: true, default: capture('StretchSlider') },
    '@/features/swap/useSwapController': {
      heldTokensFromBalances: () =>
        screen?.empty ? [] : screen?.collision ? [token, sol, { ...sol, address: 'other' }] : [token, sol],
      SOL: sol,
      SOL_FEE_RESERVE_LAMPORTS: 5000000n,
      USDC: token,
    },
    '@/features/swap/components/AssetSwap': { SwapTokenAvatar: host('SwapTokenAvatar') },
    '@/features/swap/swap.display': { formatTook: () => '20 sec' },
    '@/features/swap/swap.format': { formatUsd, formatTokenNumber },
    '../move/move-review': review,
    '@/features/swap/swap.math': math,
    '@/features/swap/swap.theme': {
      swapTheme: {
        navy: '#000',
        card: '#111',
        text: '#fff',
        dim: '#aaa',
        gold: '#ff0',
        border: '#333',
        positive: '#0f0',
        error: '#f00',
        placeholder: '#777',
        composerRadius: 20,
      },
    },
    '@/hooks/useWallet': { useWallet: () => wallet },
    '@/hooks/usePolymarketWallet': {
      usePolymarketWallet: () => ({
        client: {},
        tradingAddress: 'poly-a',
        depositWalletAddress: 'poly-a',
        isReady: !!screen?.poly,
        polygonAddress: null,
      }),
    },
    '@/features/home/marketBrandAssets': {
      PACIFICA_MARK_SVG: '',
      PHOENIX_MARK_SVG: '',
      POLYMARKET_MARK_SVG: '',
    },
    './WalletNotConnectedPanel': { WalletNotConnectedPanel: host('WalletNotConnectedPanel') },
    './WalletTokenPicker': { InlinePicker: host('InlinePicker') },
    './ChainRow': { truncateAddress: (value: string) => value },
    './useCopyAddress': { useCopyAddress: () => ({ copiedKey: null, handleCopy: () => {} }) },
    '../wallet.balance-client': {
      walletBalanceClient: {
        getWalletBalances:
          screen?.balances ??
          (async () => ({ data: { wallet: wallet.address, tokens: [] }, freshness: { state: 'live' } })),
      },
    },
    '../move/move-plan': planModule,
    '../move/usePhoenixWithdrawal': gate,
    '../phoenix-cash': cash,
    '../move/move-run-store': {
      moveRunErrorLine: () => '',
      moveSignerGap: () => screen?.signerMissing ? { kind: 'swap' } : null,
      NOTHING_TO_CHECK: 'Nothing to check',
    },
    '../move/useMoveRun': { useMoveRun: () => moveRun },
    '../move/useMoveQuote2': {
      useMoveQuote2: screen?.quoteHook ?? ((plan: planModule.MovePlan) => {
        const last = plan.ok && plan.steps.at(-1);
        return {
          quote: last && last.kind === 'swap' ? { ...quote, receiveSymbol: last.toSymbol } : quote,
          refreshing: false,
          error: null,
        };
      }),
    },
    '../move/move-token-rows': tokenRows,
    '../move/move-errors': { moveNotPossibleLine: () => 'Unavailable' },
    '../move/move-quote': {},
    '../send-panel.state': sendState,
    '../move-prefill': prefill,
    '../useWalletSummary': { useWalletSummary: () => summary },
    './WalletRead': {
      State: host('WalletReadState'),
      useWalletRead: () => ({ loading: false, error: undefined, data: undefined, retry: () => {} }),
    },
    '../move/move-amount': {
      amountAtPercent,
      amountIsSpendable,
      claimMoveIntent,
      percentOfAvailable,
      spendableAtomic,
      uiAmountToAtomicFloor,
    },
  };
  if (integration) {
    modules['../move/useMoveRun'] = integration.hook;
    modules['../move/move-run-store'] = integration.store;
  }
  const form = walletFormFixture(screen?.width ?? 390, screen?.height ?? 844);
  if (screen) {
    for (const key of [
      '@/components/ui/AmountInput',
      '@/components/ui/HoldToConfirm',
      '@/components/ui/StretchSlider',
      './WalletTokenPicker',
    ])
      modules[key] = form.load(key);
  }
  Object.assign(form.mocks, modules, {
    'react-native': screen ? form.host : { ...form.host, ...native, Keyboard: form.host.Keyboard },
  });
  runInNewContext(
    code,
    {
      exports,
      React,
      require: form.load,
      setTimeout: integration?.timer ?? setTimeout,
      clearTimeout,
      requestAnimationFrame: (fn: () => void) => fn(),
    },
    { filename: 'MovePanel.fixture.js' },
  );
  const MovePanel = exports.MovePanel as React.ComponentType<Record<string, unknown>>;
  let renderer: ReactTestRenderer;
  const { ActionTray } = form.load('@/components/ui/ActionTray') as {
    ActionTray: React.ComponentType<Record<string, unknown>>;
  };
  function Harness() {
    const [entry, setEntry] = React.useState<string | null>(null);
    const amountRef = React.useRef<{ blur: () => void } | null>(null);
    const picker = React.useRef<(() => void) | null>(null);
    const register = React.useCallback((close: (() => void) | null) => {
      picker.current = close;
    }, []);
    const panel = React.createElement(MovePanel, {
      onPickerDismiss: register,
      onBusyChange: integration?.onBusyChange,
      hidden: screen?.hidden,
      onEntryChange: setEntry,
      amountFieldRef: amountRef,
      profileEntry: walletEntry ? undefined : integration,
      prefill: screen?.previewTransfer ? { from: 'polymarket' } : screen?.walletToken
        ? { fromWalletToken: screen.walletToken }
        : screen && !integration
          ? undefined
          : integration && !withdraw
            ? { to: 'phoenix' }
            : { from: 'phoenix' },
      holdings: screen?.walletToken && { items: [screen.walletToken] },
      phoenixWithdrawable,
      solanaAddress: wallet.address,
      evmAddress: screen?.poly ? 'poly-a' : null,
    });
    return !screen ? (
      panel
    ) : (
      <ActionTray
        visible
        title="Move"
        walletDock={{ expanded: false, setExpanded: form.noop, amountForm: true }}
        entering={entry === 'amount'}
        keyboardHandledByParent
        dismissEntry={() => (picker.current ? picker.current() : amountRef.current?.blur())}
        onDismiss={() => picker.current?.()}
      >
        {panel}
      </ActionTray>
    );
  }
  const element = () => <Harness />;
  act(() => {
    renderer = create(element(), {
      createNodeMock: (node) => {
        const p = node.props as Record<string, () => void>;
        return node.type === 'TextInput' ? { focus: () => p.onFocus?.(), blur: () => p.onBlur?.() } : null;
      },
    });
  });
  return {
    renderer: renderer!,
    captured,
    moveStarts,
    wallet,
    summary,
    sol,
    quote,
    form,
    reads: () => reads,
    rerender: () => renderer.update(element()),
    advance: (ms: number) => {
      now += ms;
    },
    expire: () => expire?.(),
    visibility: (state: string) => {
      AppState.currentState = state;
      change?.(state);
    },
    available: () => renderer.root.findByProps({ testID: 'move-from-balance' }).props.accessibilityLabel,
    input: () => captured.components.AmountInput.at(-1)!,
    type: (value: string) =>
      (captured.components.AmountInput.at(-1)!.onChangeText as (v: string) => void)(value),
    hold: () => renderer.root.findAll((node) => String(node.type) === 'HoldToConfirm')[0]?.props,
    slider: () => captured.components.StretchSlider.at(-1)!,
    tick: () => {
      moveRun.refreshTick++;
    },
    showRun: (run: planModule.MoveRun, retry: () => void) => {
      moveRun = { ...moveRun, run, retry, phase: 'failed' };
      renderer.update(element());
    },
    setMoveRun(next: typeof moveRun) {
      moveRun = next;
    },
  };
}

// Real MovePanel + useMoveRun + move-run-store + storage parser. Only the
// environment, disk, quoting and execution boundaries are synthetic.
function profileHarness(records: unknown[], options: {
  beforeWrite?: () => Promise<void>;
  check?: () => Promise<string>;
} = {}) {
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
        await options.beforeWrite?.();
        disk = value;
      },
    },
  });
  const store = load('move-run-store', {
    '@/features/polymarket/moveTransfer': moveTransfer,
    './move-runs': persistence,
    './move-plan': planModule,
    './move-errors': load('move-errors', {}),
    './legs/polymarket': { checkPolymarketDeposit: options.check, depositSolanaToPolymarket: forbidden },
    './legs/perps': { withdrawFromPhoenix: forbidden, depositToPhoenix: forbidden },
  }) as typeof import('./move/move-run-store');
  const hook = load('useMoveRun', {
    '@/features/polymarket/moveTransfer': moveTransfer,
    '@/features/polymarket/usePolymarketMove': { usePolymarketMove: () => ({ preview: false }) },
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
    records: () => JSON.parse(disk) as planModule.MoveRun[],
    counts: () => [calls, writes, recoveries],
    save: (rows: unknown[]) => {
      disk = JSON.stringify(rows);
    },
  };
}
function stoppedMove() {
  return {
    solanaOwner: owner, id: 'stopped', createdAt: 900, amountUi: 10,
    from: { kind: 'app', app: 'polymarket' },
    to: { kind: 'token', token: { symbol: 'SOL', address: 'native', decimals: 9 } },
    steps: [
      { kind: 'withdraw', app: 'polymarket', name: 'Withdraw' },
      { kind: 'swap', fromSymbol: 'USDC', toSymbol: 'SOL', name: 'Swap' },
    ],
    completed: 1, runningStep: 1, cancelledAt: 1, failedAt: null, unknownAt: null,
    stepResults: ['tx', ''], heldAmountUi: 9.9, heldSymbol: 'USDC',
  };
}

test('Wallet Back retains stopped work, failed dismissal recovers and stale controls have no authority', async () => {
  const other = { ...stoppedMove(), solanaOwner: 'other', id: 'sibling' };
  const busy: boolean[] = [];
  let fail = true;
  let release!: () => void;
  const h = profileHarness([stoppedMove(), other], {
    beforeWrite: async () => {
      if (fail) throw Error('private disk message');
      await new Promise<void>(resolve => { release = resolve; });
    },
  });
  const open = () => renderMovePanel(undefined, {
    ...h.integration, onBusyChange: value => busy.push(value),
  }, false, undefined, 2.5, true);
  let f = open();
  const text = () => JSON.stringify(f.renderer.toJSON());
  const dismiss = () => f.renderer.root.findByProps({ accessibilityLabel: 'Dismiss this move' }).props.onPress;
  const retry = () => f.renderer.root.findByProps({ accessibilityLabel: 'Step 2 of 2 stopped Tap to retry step 2' }).props;
  await act(async () => {});
  assert.match(text(), /9\.9 USDC.*your Solana wallet.*You cancelled/);
  assert.equal(busy.includes(true), false);
  const old = dismiss();
  act(() => f.renderer.unmount());
  f = open();
  await act(async () => {});
  const priorSession = dismiss();
  await act(async () => { f.wallet.sessionKey = 'reconnected'; f.rerender(); });
  const priorOwner = dismiss();
  await act(async () => { f.wallet.address = 'other'; f.rerender(); });
  await act(async () => { old(); priorSession(); priorOwner(); });
  assert.equal(h.store.moveRunSnapshot().run?.id, 'sibling');
  const foreign = dismiss();
  await act(async () => { f.wallet.address = owner; f.rerender(); });
  const background = dismiss();
  await act(async () => { f.form.host.AppState.change('background'); background(); });
  await act(async () => { background(); dismiss(); });
  await act(async () => { f.form.host.AppState.change('active'); });
  await act(async () => { background(); foreign(); old(); priorSession(); priorOwner(); });
  const beforeSwitch = dismiss();
  await act(async () => { f.form.host.AppState.change('background'); f.form.host.AppState.change('active'); });
  await act(async () => beforeSwitch());
  assert.deepEqual(h.counts(), [0, 0, 0]);
  let refreshed = 0;
  f.summary.retry = () => { refreshed++; };
  await act(async () => dismiss()());
  assert.match(text(), /Could not dismiss this move/);
  assert.doesNotMatch(text(), /private disk message/);
  assert.equal(h.store.moveRunSnapshot().run?.id, 'stopped');
  fail = false;
  const remove = dismiss(), compete = retry().onPress;
  await act(async () => { remove(); remove(); compete(); });
  assert.equal(retry().accessibilityState.disabled, true);
  assert.deepEqual(h.counts(), [0, 2, 0]);
  await act(async () => { release(); });
  assert.equal(h.store.moveRunSnapshot().phase, 'ready');
  assert.deepEqual(h.records().map(row => row.id), ['sibling']);
  assert.equal(refreshed, 1);
  assert.deepEqual(h.counts(), [0, 2, 0]);
  act(() => f.renderer.unmount());
});

test('Wallet stays check-only after a rejected status write and binds checks and reset to the displayed outcome', async () => {
  for (const outcome of ['failed', 'confirmed']) {
    let checks = 0;
    let reject = true;
    let timer: (() => void) | undefined;
    const h = profileHarness([{
      ...stoppedMove(), cancelledAt: null, unknownAt: 1, stepResults: ['swap', 'deposit'],
      steps: [{ kind: 'swap', name: 'Swap' }, { kind: 'deposit', app: 'polymarket', name: 'Deposit' }],
      to: { kind: 'app', app: 'polymarket' },
    }], {
      check: async () => ++checks === 1 ? 'pending' : outcome,
      beforeWrite: async () => {
        if (reject) throw Error('private disk message');
      },
    });
    const busy: boolean[] = [];
    const f = renderMovePanel(undefined, {
      ...h.integration, onBusyChange: value => busy.push(value), timer: callback => { timer = callback; },
    }, false, undefined, 2.5, true);
    await act(async () => {});
    const displayedCheck = () => f.renderer.root.findByProps({
      accessibilityLabel: 'Step 2 of 2 · checking Tap to check again',
    }).props.onPress;
    const check = displayedCheck();
    assert.equal(busy.at(-1), true);
    await act(async () => { check(); check(); });
    assert.equal(checks, 1);
    assert.doesNotMatch(JSON.stringify(f.renderer.toJSON()), /Dismiss this move|Tap to retry/);
    await act(async () => check());
    const text = JSON.stringify(f.renderer.toJSON());
    assert.match(text, /Could not save the status/);
    assert.doesNotMatch(text, /private disk message|Dismiss this move|Tap to retry/);
    assert.equal(busy.at(-1), true);
    assert.equal(h.store.moveRunSnapshot().run?.unknownAt, 1);
    assert.equal(h.store.moveRunSnapshot().run?.completed, 1);
    assert.equal(h.store.moveRunSnapshot().refreshTick, 0);
    assert.equal(h.records()[0].unknownAt, 1);
    assert.equal(Boolean(timer), false);
    reject = false;
    await act(async () => check());
    assert.equal(checks, 2);
    assert.deepEqual(h.counts(), [0, 1, 0]);
    const fresh = displayedCheck();
    await act(async () => fresh());
    assert.doesNotMatch(JSON.stringify(f.renderer.toJSON()), /Could not save the status/);
    assert.equal(busy.at(-1), false);
    const phase = outcome === 'failed' ? 'failed' : 'done';
    assert.equal(h.store.moveRunSnapshot().phase, phase);
    await act(async () => { fresh(); check(); });
    assert.equal(checks, 3);
    assert.deepEqual(h.counts(), [0, 2, 0]);
    assert.equal(h.store.moveRunSnapshot().refreshTick, 1);
    assert.equal(h.store.moveRunSnapshot().phase, phase);
    if (outcome === 'confirmed') {
      assert.ok(timer);
      await act(async () => timer!());
      assert.equal(h.store.moveRunSnapshot().phase, 'ready');
      h.save([{ ...stoppedMove(), id: 'replacement', solanaOwner: 'next' }]);
      await act(async () => { f.wallet.address = 'next'; f.rerender(); });
      await act(async () => timer!());
      assert.equal(h.store.moveRunSnapshot().run?.id, 'replacement');
    }
    assert.equal(h.counts()[0], 0);
    act(() => f.renderer.unmount());
  }
});

test('Profile Deposit never adopts or retries a saved withdrawal at a step boundary or after failure', async () => {
  for (const [failedAt, cap] of [
    [undefined, 0],
    [0, 0],
    [0, 5],
  ] as const) {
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
  await act(async () => {
    await Promise.resolve();
  });
  const last = (name: string) => fixture.captured.components[name]?.at(-1);
  assert.equal(fixture.available(), 'Available 25 USDC');
  for (const value of ['25.01', '25']) {
    await act(async () => {
      (last('AmountInput')?.onChangeText as (v: string) => void)(value);
    });
    assert.equal(fixture.hold()?.eligible === true, value === '25');
  }
  assert.equal(fixture.moveStarts.length, 0);
  await act(async () => {
    fixture.renderer.unmount();
  });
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
  const heldIntent = JSON.stringify({
    wallet: 'wallet-a',
    from: 'SOL',
    to: 'USDC',
    amount: '0.5',
    route: ['swap'],
    quote: 1,
  });
  const changedIntent = JSON.stringify({
    wallet: 'wallet-a',
    from: 'SOL',
    to: 'USDC',
    amount: '0.6',
    route: ['swap'],
    quote: 1,
  });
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
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  const last = (name: string) => fixture.captured.components[name]?.at(-1);
  const amount = last('AmountInput');
  assert.ok(amount);
  assert.equal(fixture.available(), 'Available 2.5 USDC');
  assert.equal(fixture.hold(), undefined);
  await act(async () => fixture.type('2.500001'));
  assert.equal(fixture.hold(), undefined);
  await act(async () => {
    (fixture.slider().onStart as () => void)();
    (fixture.slider().onEnd as (percent: number) => void)(100);
  });
  assert.equal(fixture.input().value, '2.5');
  const staleConfirm = fixture.hold().onConfirm;
  await act(async () => fixture.type('1'));
  assert.equal(fixture.reads(), 1);
  assert.equal(last('HoldToConfirm')?.eligible, true);
  await act(async () => {
    staleConfirm?.();
  });
  assert.equal(fixture.moveStarts.length, 0);

  const confirm = last('HoldToConfirm')?.onConfirm as (() => void) | undefined;
  await act(async () => {
    confirm?.();
    confirm?.();
  });
  assert.equal(fixture.moveStarts.length, 1);
  await act(async () => {
    fixture.renderer.unmount();
  });
});

test('Wallet blocks a missing, conflicting or ineligible V2 result, including prefilled Max', async () => {
  for (const change of [
    { authority: 'other' },
    { traderPdaIndex: 1 },
    { status: 'restricted' },
    { pending: {} },
    { pending: undefined },
    { withdrawalsAvailable: false },
    { slot: 67 },
    { head: -1 },
    { accounts: [accountRow().accounts[0]] },
    { accounts: [accountRow().accounts[1], accountRow().accounts[1]] },
    { accounts: [{ ...accountRow().accounts[1], cooldownStatus: undefined }] },
    { accounts: [{ ...accountRow().accounts[1], capabilities: { capabilities: {} } }] },
    {
      accounts: [
        { ...accountRow().accounts[1], cooldownStatus: { lastDepositSlot: 91, cooldownPeriodInSlots: 10 } },
      ],
    },
    { accounts: accountRow(Infinity).accounts },
  ]) {
    const f = renderMovePanel(undefined, undefined, true, async () => Object.assign(accountRow(), change));
    await act(async () => f.type('1'));
    assert.equal(f.available(), 'Available —');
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
  assert.equal(f.available(), 'Available 2.5 USDC');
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
  assert.equal(f.available(), 'Available 1.000001 USDC');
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
  assert.equal(f.available(), 'Available —');
  act(() => f.renderer.unmount());
});

test('a failed read retries on refresh and a reversed response cannot restore the older limit', async () => {
  let attempts = 0;
  let resolve!: (v: ReturnType<typeof accountRow>) => void;
  const f = renderMovePanel(undefined, undefined, true, async () => {
    attempts++;
    if (attempts === 1) throw Error('offline');
    if (attempts === 2)
      return new Promise((done) => {
        resolve = done;
      });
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
  assert.equal(f.available(), 'Available 0.25 USDC');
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
    [undefined, null, '—'],
    [undefined, 0, '0'],
    [0, 2.5, '0'],
  ] as const) {
    const f = renderMovePanel(override, undefined, true, undefined, amount);
    if (amount === null) delete f.summary.summary.apps.phoenix.summary.withdrawableUsdc;
    await act(async () => f.type('0.1'));
    assert.equal(f.reads(), 0);
    assert.equal(f.slider().disabled, true);
    assert.equal(f.hold(), undefined);
    assert.equal(f.available(), label === '—' ? 'Available —' : 'Available 0 USDC');
    act(() =>
      f.renderer.root
        .findAll(
          (n) => String(n.type) === 'Pressable' && n.props.accessibilityLabel?.startsWith('Choose from'),
        )[0]
        .props.onPress(),
    );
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
    act(() =>
      f.renderer.root
        .findAll(
          (n) => String(n.type) === 'Pressable' && n.props.accessibilityLabel?.startsWith('Choose from'),
        )[0]
        .props.onPress(),
    );
    await act(async () =>
      f.renderer.root.findByProps({ accessibilityLabel: 'Move from ' + label }).props.onPress(),
    );
  };
  await select('USDC');
  assert.equal(f.input().value, '');
  await act(async () => f.type('1'));
  assert.equal(f.hold().eligible, true);
  assert.equal(
    f.renderer.root.findByProps({ accessibilityLabel: 'Choose to, Phoenix · USDC' }).props.accessibilityRole,
    'button',
  );
  act(() => oldHold.onConfirm());
  assert.equal(f.moveStarts.length, 0);
  assert.equal(f.reads(), 1);
  await select('Phoenix · USDC');
  assert.equal(f.input().value, '');
  await act(async () => f.type('1'));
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
  assert.equal(f.available(), 'Available 2.499999 USDC');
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
    const h = profileHarness([
      {
        id: 'prior',
        solanaOwner: owner,
        steps: [{ kind: 'withdraw', app: 'phoenix', name: 'Withdraw' }],
        stepResults: [''],
        from: { kind: 'app', app: 'phoenix' },
        to: { kind: 'app', app: 'polymarket' },
        amountUi: 25,
        heldAmountUi: 25,
        heldSymbol: 'USDC',
        completed: 0,
        failedAt,
      },
    ]);
    const f = renderMovePanel(
      undefined,
      h.integration,
      true,
      async () => ({ ...accountRow(), pending: {} }),
      null,
      true,
    );
    await act(async () => {
      await Promise.resolve();
    });
    assert.equal(h.store.moveRunSnapshot().phase, 'failed');
    assert.match(JSON.stringify(f.renderer.toJSON()), /Dismiss and confirm a new withdrawal/);
    assert.doesNotMatch(JSON.stringify(f.renderer.toJSON()), /Tap to retry step/);
    assert.deepEqual(h.counts(), [0, 0, 0]);
    await act(async () =>
      f.renderer.root.findByProps({ accessibilityLabel: 'Dismiss this move' }).props.onPress(),
    );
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

function style(n: ReactTestInstance) {
  const s = typeof n.props.style === 'function' ? n.props.style({ pressed: false }) : n.props.style;
  return Object.assign({}, ...[s].flat(Infinity));
}

test('Move places all 12 keys outside the amount row, fitting one tray through the primary action', async () => {
  for (const [w, h, pair, row, pad, primary] of [
    [390, 844, 356, 93, 185, 58],
    [360, 740, 326, 80, 159, 58],
    [320, 640, 298, 80, 145, 54],
    [430, 932, 396, 93, 202, 58],
  ]) {
    const f = renderMovePanel(undefined, undefined, false, undefined, 2.5, true, { width: w, height: h });
    await act(async () => {});
    const s = {
      tree: f.renderer,
      find: (accessibilityLabel: string) => f.renderer.root.findByProps({ accessibilityLabel }),
    };
    const tray = s.tree.root
      .findAllByType('MotionView' as never)
      .find((n) => style(n).paddingHorizontal != null)!;
    act(() => tray.parent!.props.onLayout({ nativeEvent: { layout: { width: w, height: h - 25 } } }));
    const input = () => s.tree.root.findAllByType('TextInput' as never)[0];
    act(() => input().props.onFocus());
    const keypad = s.find('Amount keypad');
    assert.equal(
      keypad.findAllByType('Pressable' as never).length,
      12,
      'dismiss belongs to tray, never a nested keypad row',
    );
    assert.equal(input().props.showSoftInputOnFocus, false);
    assert.equal(input().props.cursorColor, '#FFD166');
    assert.equal(input().props.placeholder, '0.00');
    assert.equal(w - 2 * style(tray).paddingHorizontal, pair);
    let p = keypad.parent!;
    while (p.type !== ('ScrollView' as never)) {
      assert.notEqual(style(p).flexDirection, 'row-reverse');
      assert.notEqual(style(p).flexDirection, 'row');
      assert.equal(style(p).paddingHorizontal, undefined);
      p = p.parent!;
    }
    const columns = keypad.findAllByType('View' as never).filter((n) => style(n).flexDirection === 'row');
    assert.equal(columns.length, 4);
    const padBox = style(keypad);
    let total = padBox.paddingBottom + 3 * padBox.gap;
    for (const [i, line] of columns.entries()) {
      const keys = line.findAllByType('Pressable' as never);
      const gap = style(line).gap;
      const col = (pair - 2 * gap) / 3;
      assert.ok(col > 90);
      assert.equal(keys.length, 3);
      for (const [j, k] of keys.entries()) {
        assert.equal(
          k.props.accessibilityLabel,
          ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Decimal point', '0', 'Delete previous digit'][
            3 * i + j
          ],
        );
        assert.equal(style(k).flex, 1);
        assert.ok(j * (col + gap) + col <= pair + 0.01);
      }
      total += style(keys[0]).minHeight;
    }
    assert.ok(Math.abs(total - pad) < 1, [total, pad].join(' vs '));
    const rows = s.tree.root.findAllByType('View' as never).filter((n) => style(n).minHeight === row);
    assert.equal(rows.length, 2);
    assert.equal(style(rows[1]).borderTopWidth, 1);
    const endpoint = s.find('Choose from, Solana · SOL').parent!;
    const inner = pair - 2 * style(rows[0]).paddingHorizontal;
    const left = inner - style(rows[0]).gap - (inner * parseFloat(style(endpoint).width)) / 100;
    assert.ok(left >= 130);
    assert.equal(style(endpoint).position, undefined);
    assert.equal(rows[0].findAllByType('TextInput' as never).length, 1);
    assert.equal(rows[1].findAllByType('TextInput' as never).length, 0);
    assert.equal(rows[0].findAllByProps({ accessibilityLabel: 'Amount keypad' }).length, 0);
    const press = s.find('Enter an amount');
    assert.equal(style(press).minHeight, primary);
    const track = s.find('Percentage of spendable balance').parent!;
    const facts = s.tree.root.findByProps({ testID: 'move-facts' });
    const beforeKeys =
      2 * row + style(track).height + style(track.parent!.parent!.parent!).marginTop + style(facts).minHeight;
    const occupied =
      style(s.find('Dismiss keypad')).minHeight +
      beforeKeys +
      total +
      primary +
      style(tray).paddingBottom +
      style(tray).borderTopWidth;
    assert.ok(occupied <= h - 25);
    assert.ok(beforeKeys + primary + 42 + 74 + 4 <= h - 25 - 132);
    act(() => s.tree.unmount());
  }
});

type Screen = NonNullable<Parameters<typeof renderMovePanel>[6]>;
async function assembled(screen: Screen = { width: 390, height: 844 }) {
  const f = screen.profile
    ? renderMovePanel(
        2.5,
        profileHarness([]).integration,
        screen.profile === 'withdraw',
        undefined,
        2.5,
        false,
        screen,
      )
    : renderMovePanel(undefined, undefined, false, undefined, 2.5, true, screen);
  await act(async () => {});
  const find = (accessibilityLabel: string) => f.renderer.root.findByProps({ accessibilityLabel });
  const press = (label: string) => act(() => find(label).props.onPress());
  const editor = () => f.renderer.root.findByType('TextInput' as never).props;
  const enter = (value: string) => act(() => editor().onChangeText(value));
  const gesture = () => f.renderer.root.find((n) => n.props.integrated === true).props;
  const hold = () => f.renderer.root.findAll((n) => n.props.walletAlternative === true)[0]?.props;
  const spoken = () =>
    f.renderer.root
      .findAll((n) => typeof n.type === 'string')
      .map(({ props: p }) =>
        [
          p.accessibilityLabel,
          p.accessibilityValue?.text,
          p.accessibilityHint,
          Array.isArray(p.children)
            ? p.children.filter((x) => typeof x === 'string').join('')
            : typeof p.children === 'string'
              ? p.children
              : '',
        ].join(' '),
      )
      .join(' ');
  const refresh = () => act(() => f.rerender());
  const close = () => act(() => f.renderer.unmount());
  return { ...f, find, press, editor, enter, gesture, hold, spoken, refresh, close, screen };
}

test('Move sizes native SOL in lamports, projects against the full balance and refuses one lamport over Max', async () => {
  const f = await assembled();
  assert.equal(f.available(), 'Available 0.995 SOL');
  f.press('50%');
  assert.equal(f.editor().value, '0.4975');
  assert.equal(math.parseUiAmountToAtomic(f.editor().value, 9), '497500000');
  assert.equal(f.hold().eligible, true);
  await act(async () => {
    await new Promise((done) => setTimeout(done, 390));
  });
  assert.equal(f.available(), '→ 0.5025 SOL');
  assert.match(f.spoken(), /→ 100.99 USDC/);
  f.press('Max');
  assert.equal(f.editor().value, '0.995');
  await act(async () => {
    await new Promise((done) => setTimeout(done, 390));
  });
  assert.equal(f.available(), '→ 0.005 SOL');
  const pending = f.hold().onConfirm;
  f.enter('0.995000001');
  assert.equal(f.hold(), undefined);
  assert.match(f.spoken(), /Keep 0.005 SOL/);
  act(() => pending());
  assert.equal(f.moveStarts.length, 0);
  f.enter('1234567890.123456789');
  assert.equal(f.editor().value, '1234567890.123456789');
  assert.equal(f.hold(), undefined);
  f.enter('0.000000001');
  const valid = f.hold().onConfirm;
  f.enter('0.0000000011');
  assert.equal(f.editor().value, '0.000000001');
  act(() => valid());
  assert.equal(f.moveStarts.length, 0);
  f.close();
});

test('Move masks known balances and inferred ratios across preview, cancellation and a late gesture', async () => {
  const f = await assembled({ width: 320, height: 640, hidden: true });
  f.enter('0.40');
  const ratio = () => f.find('Percentage of spendable balance').props.accessibilityValue;
  assert.equal(ratio().text, 'Percentage hidden');
  assert.equal(ratio().now, undefined);
  assert.equal(f.available(), 'Available •••• SOL');
  const gesture = f.gesture();
  act(() => {
    gesture.onStart();
    gesture.onChange(50);
  });
  assert.equal(f.editor().value, '0.4975');
  assert.equal(f.hold(), undefined);
  assert.equal(ratio().now, 50);
  act(() => gesture.onCancel());
  act(() => gesture.onEnd(75));
  assert.equal(f.editor().value, '0.40');
  assert.equal(ratio().now, undefined);
  f.press('50%');
  assert.equal(ratio().now, 50);
  f.enter('0.2');
  assert.equal(ratio().now, undefined);
  const previous = f.gesture();
  act(() => {
    previous.onStart();
    previous.onChange(25);
  });
  f.screen.hidden = false;
  f.refresh();
  f.screen.hidden = true;
  f.refresh();
  act(() => previous.onEnd(50));
  assert.equal(f.editor().value, '0.2');
  assert.equal(ratio().now, undefined);
  f.press('Choose from, Solana · SOL');
  assert.match(f.spoken(), /•••• USDC/);
  assert.doesNotMatch(f.spoken(), /0\.995|100 USDC|2\.5 USDC|1 SOL/);
  f.close();
});

test('Move picker restores editing and exact draft, route Back and changed picks revoke prior consent', async () => {
  const f = await assembled();
  f.press('Enter an amount');
  f.press('0');
  f.press('Decimal point');
  f.press('4');
  const original = f.hold().onConfirm;
  f.press('Choose from, Solana · SOL');
  assert.equal(f.hold().eligible, false);
  assert.ok(
    f
      .find('Amount keypad')
      .findAllByType('Pressable' as never)
      .every((key) => key.props.disabled),
  );
  const search = f.find('Search app or token');
  act(() => {
    search.props.onFocus();
    search.props.onChangeText(f.sol.address);
  });
  assert.equal(f.renderer.root.findAllByProps({ accessibilityLabel: 'Amount keypad' }).length, 0);
  assert.equal(f.find('Move from SOL').props.accessibilityState.selected, true);
  act(() => f.form.keyboard.keyboardDidHide());
  act(() => {
    Array.from(f.form.back).at(-1)?.();
  });
  assert.equal(f.editor().value, '0.4');
  assert.ok(f.find('Amount keypad'));
  f.press('Choose from, Solana · SOL');
  f.press('Move from SOL');
  assert.equal(f.editor().value, '0.4');
  f.press('Review route, 1 step · $0.01 fees · ~20 sec');
  assert.match(f.spoken(), /Solana · SOL → Solana · USDC/);
  assert.equal(f.hold().eligible, false);
  f.press('Back to Move');
  assert.ok(f.find('Amount keypad'));
  f.press('Choose to, Solana · USDC');
  f.press('Move to Phoenix · USDC');
  assert.equal(f.editor().value, '0.4');
  assert.equal(f.renderer.root.findByProps({ testID: 'move-to-balance' }).props.accessibilityLabel, '—');
  assert.ok(f.find('Review route, 2 steps · $0.01 fees · ~20 sec'));
  f.press('Choose from, Solana · SOL');
  f.press('Move from USDC');
  assert.equal(f.editor().value, '');
  f.enter('1.');
  assert.equal(f.editor().value, '1.');
  await act(async () => {
    f.find('Reverse move').props.onPress();
  });
  assert.equal(f.editor().value, '');
  assert.equal(f.reads(), 1);
  assert.equal(f.available(), 'Available 2.5 USDC');
  act(() => original());
  assert.equal(f.moveStarts.length, 0);
  f.press('Dismiss keypad');
  assert.equal(f.renderer.root.findAllByProps({ accessibilityLabel: 'Amount keypad' }).length, 0);
  f.close();
});

test('A different mint named SOL cannot become a native SOL quote', async () => {
  const f = await assembled({ width: 390, height: 844, collision: true });
  f.press('Choose from, Solana · SOL');
  const options = f.renderer.root.findAllByProps({ accessibilityLabel: 'Move from SOL' });
  assert.equal(options.length, 2);
  assert.equal(options.filter((row) => row.props.accessibilityState.disabled).length, 1);
  assert.equal(options.find((row) => row.props.accessibilityState.disabled)?.props.onPress, undefined);
  f.close();
});

test('Balance rejection remains retryable, loading and stale owners cannot authorize a quote', async () => {
  const pending: { resolve: (r: unknown) => void; reject: () => void }[] = [];
  const f = await assembled({
    width: 390,
    height: 844,
    balances: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  });
  const success = { data: { wallet: owner, tokens: [] }, freshness: { state: 'fresh' } };
  assert.match(f.spoken(), /Loading balances/);
  await act(async () => pending[0].reject());
  assert.ok(f.find('Balances unavailable · Retry'));
  assert.doesNotMatch(f.spoken(), /Nothing to move/);
  f.press('Balances unavailable · Retry');
  await act(async () => pending[1].resolve(success));
  f.press('50%');
  const stale = f.hold().onConfirm;
  act(() => {
    f.tick();
    f.rerender();
  });
  assert.equal(f.hold(), undefined);
  await act(async () => pending[2].reject());
  assert.ok(f.find('Balances unavailable · Retry'));
  act(() => stale());
  f.press('Balances unavailable · Retry');
  f.wallet.sessionKey = 'replacement';
  f.refresh();
  await act(async () => pending[4].resolve(success));
  await act(async () => pending[3].reject());
  assert.equal(f.available(), 'Available 0.995 SOL');
  act(() => {
    f.tick();
    f.rerender();
  });
  await act(async () => pending[5].resolve({ ...success, freshness: { state: 'stale' } }));
  f.press('Balances out of date · Retry');
  await act(async () => pending[6].resolve({ ...success, data: { ...success.data, wallet: 'other' } }));
  f.press('Balances unavailable · Retry');
  await act(async () => pending[7].resolve(success));
  assert.equal(f.editor().value, '');
  assert.equal(f.available(), 'Available 0.995 SOL');
  assert.equal(f.moveStarts.length, 0);
  f.close();
});

function controlledQuotes() {
  const pending: { resolve: (r: unknown) => void; reject: (error?: Error) => void }[] = [];
  let request: (() => Promise<void>) | undefined, refresh: (() => Promise<void>) | undefined;
  const quoteHook = loadModule(
    './move/useMoveQuote2.ts',
    {
      './move-review': review,
      './move-quote': {
        MOVE_QUOTE_REFRESH_MS: 10000,
        MOVE_QUOTE_DEBOUNCE_MS: 300,
        quoteMove: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
      },
    },
    {
      Error,
      setTimeout: (fn: typeof request) => {
        request = fn;
      },
      clearTimeout: () => {
        request = undefined;
      },
      setInterval: (fn: typeof refresh) => {
        refresh = fn;
      },
      clearInterval: () => {
        refresh = undefined;
      },
    },
  ).useMoveQuote2;
  return {
    pending, quoteHook,
    request: () => act(() => { void request!(); }),
    refreshQuote: () => act(() => { void refresh!(); }),
  };
}

test('Move keeps masked withdrawal refusals and retry consistent through the actual form and route sheet', async () => {
  const q = controlledQuotes();
  const f = await assembled({ width: 320, height: 640, hidden: true, poly: true, quoteHook: q.quoteHook });
  f.form.window.fontScale = 1.5;
  act(() => f.editor().onFocus());
  f.enter('0.75');
  const cases = [
    ['Minimum withdrawal is $2.00 USDC.', 'Increase to the $2.00 USDC minimum'],
    ['Minimum withdrawal is $5.25 USDC.', 'Increase to the $5.25 USDC minimum'],
    [withdrawalImpactError(1, 0.75)!, 'High bridge impact · Try again later'],
    [withdrawalImpactError(0.5, 100)!, 'High bridge impact · Reduce the amount'],
    [withdrawalImpactError(NaN, 1)!, 'Bridge impact unknown · Try again later'],
    ['Minimum withdrawal is $2.00 USDC. address-fake', 'Quote unavailable'],
    ['Minimum withdrawal is $02.00 USDC.', 'Quote unavailable'],
    ['Minimum withdrawal is $-2.00 USDC.', 'Quote unavailable'],
    ['Minimum withdrawal is $0.00 USDC.', 'Quote unavailable'],
    ['Minimum withdrawal is $0.74 USDC.', 'Quote unavailable'],
    ['Minimum withdrawal is $0.75 USDC.', 'Quote unavailable'],
    [withdrawalImpactError(1, 0.75) + ' address-fake', 'Quote unavailable'],
    ['address-fake 200 pUSD', 'Quote unavailable'],
    ['', 'Quote unavailable'],
  ];
  for (const [message, reason] of cases) {
    q.request();
    await act(async () => q.pending.at(-1)!.reject(new Error(message)));
    assert.equal(f.hold(), undefined);
    assert.ok(f.find(reason + ' · Retry'));
    f.press('Review route, 1 step, ' + reason);
    assert.ok(f.spoken().includes(reason + '. Go back to Move to retry.'));
    assert.doesNotMatch(f.spoken(), /address-fake|200 pUSD|Waiting|Getting a quote|Estimated receipt|Estimated time|estimated fees/);
    assert.equal(f.editor().value, '0.75');
    act(() => f.renderer.root.findByType('Modal' as never).props.onRequestClose());
    assert.ok(f.find('Amount keypad'));
    f.press(reason + ' · Retry');
    assert.match(f.spoken(), /Getting a quote/);
    assert.equal(f.hold().eligible, false);
  }
  assert.equal(f.moveStarts.length, 0);
  f.close();
});

test('A Move review reconciles costs, blocks stale work and keeps only a valid previous quote for that draft', async () => {
  const q = controlledQuotes();
  const f = await assembled({ width: 390, height: 844, poly: true, quoteHook: q.quoteHook });
  f.enter('0.75');
  q.request();
  await act(async () => q.pending[0].reject(new Error('Minimum withdrawal is $2.00 USDC.')));
  const oldRetry = f.find('Increase to the $2.00 USDC minimum · Retry').props.onPress;
  f.enter('3');
  assert.doesNotMatch(f.spoken(), /minimum/);
  q.request();
  const answer = { receiveUi: 2.91, receiveSymbol: 'USDC', timeSeconds: 120,
    fees: { networkUsd: 0.02, appUsd: 0.07, swapUsd: 0, totalUsd: 0.09 } };
  await act(async () => q.pending[1].resolve(answer));
  const stale = f.hold().onConfirm;
  act(() => oldRetry());
  assert.equal(f.hold().eligible, true);
  f.press('Review route, 1 step · $0.09 fees · ~2 min');
  assert.match(f.spoken(), /Authorize a pUSD transfer with your Polymarket wallet.*Network · \$0.02.*App or bridge · \$0.07.*Total estimated fees · \$0.09.*Estimated receipt · 2.91 USDC/);
  assert.equal(f.hold().eligible, false);
  q.refreshQuote();
  assert.match(f.spoken(), /Refreshing quote.*Previous estimate/);
  await act(async () => q.pending[2].reject(new Error('address-fake')));
  assert.match(f.spoken(), /Quote unavailable.*Previous estimate.*2.91 USDC/);
  assert.doesNotMatch(f.spoken(), /Waiting|Getting a quote|address-fake/);
  f.press('Back to Move');
  assert.equal(f.hold(), undefined);
  f.press('Quote unavailable · Retry');
  q.request();
  await act(async () => q.pending[3].resolve({ ...answer, fees: { ...answer.fees, networkUsd: NaN } }));
  assert.ok(f.find('Quote unavailable · Retry'));
  assert.match(f.spoken(), /Previous estimate/);
  assert.doesNotMatch(f.spoken(), /NaN/);
  f.press('Quote unavailable · Retry');
  q.request();
  await act(async () => q.pending[4].resolve(answer));
  assert.equal(f.hold().eligible, true);
  assert.doesNotMatch(f.spoken(), /Previous estimate/);
  act(() => stale());
  assert.equal(f.moveStarts.length, 0);
  const beforeRefresh = f.hold().onConfirm;
  await act(async () => {
    q.refreshQuote();
    q.pending[5].resolve(answer);
  });
  act(() => beforeRefresh());
  assert.equal(f.moveStarts.length, 0);
  f.enter('4');
  assert.doesNotMatch(f.spoken(), /2.91|\$0.09/);
  q.request();
  await act(async () => q.pending[6].resolve({ ...answer, receiveSymbol: 'SOL' }));
  assert.ok(f.find('Quote unavailable · Retry'));
  assert.doesNotMatch(f.spoken(), /2.91|\$0.09/);
  f.close();
});

test('Move requires at least one settlement unit and projects a single lamport or USDC micro-unit', async () => {
  for (const [receiveSymbol, small, unit, projected] of [
    ['USDC', 1e-8, 1e-6, '→ 100.000001 USDC'],
    ['SOL', 9.999e-10, 1e-9, '→ 1.000000001 SOL'],
  ] as const) {
    const q = controlledQuotes();
    const f = await assembled({ width: 390, height: 844, poly: true, quoteHook: q.quoteHook });
    if (receiveSymbol === 'SOL') {
      f.press('Choose to, Solana · USDC');
      f.press('Move to SOL');
    }
    f.enter('7');
    q.request();
    await act(async () => q.pending[0].resolve({ ...f.quote, receiveUi: small, receiveSymbol }));
    assert.ok(f.find('Quote unavailable · Retry'));
    assert.equal(f.hold(), undefined);
    assert.doesNotMatch(f.spoken(), /≈ |Estimated receipt/);
    f.press('Quote unavailable · Retry');
    q.request();
    await act(async () => q.pending[1].resolve({ ...f.quote, receiveUi: unit, receiveSymbol }));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 390)); });
    assert.equal(f.hold().eligible, true);
    assert.equal(f.renderer.root.findByProps({ testID: 'move-to-balance' }).props.accessibilityLabel, projected);
    const stale = f.hold().onConfirm;
    q.refreshQuote();
    await act(async () => q.pending[2].resolve({ ...f.quote, receiveUi: small, receiveSymbol }));
    assert.match(f.spoken(), /Previous estimate/);
    assert.equal(f.hold(), undefined);
    act(() => stale());
    assert.equal(f.moveStarts.length, 0);
    f.close();
  }
});

test('Move review explains the Solana handoff, receipt currency, sub-cent fees and missing signer', async () => {
  const f = await assembled({ width: 390, height: 844, poly: true });
  f.quote.fees = { networkUsd: 0.001, appUsd: 0.008, swapUsd: 0.001, totalUsd: 0.01 };
  f.press('Choose to, Solana · USDC');
  f.press('Move to SOL');
  f.enter('3');
  f.press('Review route, 2 steps · $0.01 fees · ~20 sec');
  assert.match(f.spoken(), /Via Solana · USDC.*Authorize a pUSD transfer.*Sign a Solana transaction.*Network · < \$0.01.*Swap · < \$0.01.*0.99 SOL/);
  f.press('Back to Move');
  f.press('Reverse move');
  f.enter('0.5');
  f.press('Review route, 2 steps · $0.01 fees · ~20 sec');
  assert.match(f.spoken(), /Swapping SOL → USDC.*Sign a Solana transaction.*Depositing to Polymarket.*Sign a Solana transaction.*0.99 pUSD/);
  f.press('Back to Move');
  const stale = f.hold().onConfirm;
  f.screen.signerMissing = true;
  f.refresh();
  assert.equal(f.hold(), undefined);
  act(() => stale());
  assert.equal(f.moveStarts.length, 0);
  assert.match(f.spoken(), /Connect a different wallet/);
  f.close();
});

test('Real quote hook ignores out-of-order replies, initial and refresh retry require a new hold', async () => {
  const { pending, quoteHook, request, refreshQuote } = controlledQuotes();
  const f = await assembled({ width: 390, height: 844, quoteHook });
  f.enter('0.4');
  request();
  f.press('Choose from, Solana · SOL');
  f.press('Move from USDC');
  assert.equal(f.editor().value, '');
  f.enter('2.');
  request();
  await act(async () => pending[1].reject());
  f.press('Quote unavailable · Retry');
  request();
  await act(async () => pending[2].resolve(f.quote));
  await act(async () => pending[0].resolve({ ...f.quote, receiveUi: 99 }));
  assert.match(f.spoken(), /≈ 0.99/);
  assert.doesNotMatch(f.spoken(), /≈ 99/);
  const stale = f.hold().onConfirm;
  refreshQuote();
  assert.equal(f.hold().eligible, false);
  await act(async () => pending[3].reject());
  f.press('Quote unavailable · Retry');
  request();
  await act(async () => pending[4].resolve({ ...f.quote, receiveUi: 1.97 }));
  act(() => stale());
  assert.equal(f.moveStarts.length, 0);
  f.summary.summary = { ...f.summary.summary };
  f.refresh();
  assert.equal(f.editor().value, '2.');
  assert.match(f.spoken(), /≈ 1.97/);
  const activate = { nativeEvent: { actionName: 'activate' } };
  assert.equal(f.find('Hold to move').props.disabled, false);
  act(() => f.find('Hold to move').props.onAccessibilityAction(activate));
  assert.equal(f.moveStarts.length, 0);
  act(() => f.find('Confirm move').props.onAccessibilityAction(activate));
  assert.equal(f.moveStarts.length, 1);
  assert.equal(f.moveStarts[0][4], 2);
  f.close();
});

test('Stopped second leg and unknown signature replace the composer with the correct store action', async () => {
  const f = await assembled();
  const token = { kind: 'token' as const, token: f.sol };
  const phoenix = { kind: 'app' as const, app: 'phoenix' as const };
  const plan = planModule.planMove({
    from: token,
    to: phoenix,
    amountUi: '0.4',
    amountUsd: 60,
    fromBalanceUi: 1,
    solBalanceUi: 1,
  });
  assert.ok(plan.ok);
  const run = planModule.startMoveRun(plan, token, phoenix, 0.4);
  planModule.completeStep(run, 'confirmed-swap', { amountUi: 59, symbol: 'USDC' });
  run.failedAt = 1;
  f.press('Enter an amount');
  f.press('0');
  f.press('Decimal point');
  f.press('4');
  const obsolete = f.hold().onConfirm;
  let retries = 0,
    checks = 0;
  act(() =>
    f.showRun(run, () => {
      retries++;
    }),
  );
  assert.doesNotMatch(f.spoken(), /Hold to|Amount keypad|Move amount|money is safe/);
  assert.match(f.spoken(), /Tap to retry step 2/);
  act(() => obsolete());
  f.press('Step 2 of 2 failed Tap to retry step 2');
  assert.equal(retries, 1);
  assert.equal(run.completed, 1);
  assert.equal(f.moveStarts.length, 0);
  act(() =>
    f.showRun({ ...run, failedAt: null, unknownAt: 1 }, () => {
      checks++;
    }),
  );
  assert.doesNotMatch(f.spoken(), /Tap to retry step|Dismiss this move|money is safe/);
  f.press('Step 2 of 2 · checking Tap to check again');
  assert.equal(retries, 1);
  assert.equal(checks, 1);
  f.close();
});

test('Polymarket to Phoenix shows actual handoffs and never credits a new withdrawal limit', async () => {
  const f = await assembled({ width: 390, height: 844, poly: true });
  assert.equal(f.available(), 'Available 200 pUSD');
  f.press('Choose to, Solana · USDC');
  f.press('Move to Phoenix · USDC');
  f.enter('1');
  await act(async () => {
    await new Promise((done) => setTimeout(done, 390));
  });
  assert.equal(f.available(), 'Available → 199 pUSD');
  assert.equal(f.renderer.root.findByProps({ testID: 'move-to-balance' }).props.accessibilityLabel, '—');
  f.press('Review route, 2 steps · $0.01 fees · ~20 sec');
  assert.match(
    f.spoken(),
    /Polymarket · pUSD → Phoenix · USDC.*Via Solana · USDC.*Withdrawing from Polymarket.*Depositing to Phoenix/,
  );
  f.press('Back to Move');
  const held = f.hold().onConfirm;
  f.summary.summary = { ...f.summary.summary, evm: 'another-address' };
  f.refresh();
  assert.equal(f.editor().value, '1');
  assert.equal(f.hold(), undefined);
  act(() => held());
  assert.equal(f.moveStarts.length, 0);
  f.close();
});

test('Confirmed empty balances stay masked, including zero', async () => {
  const f = await assembled({ width: 390, height: 844, empty: true, hidden: true });
  assert.equal(f.available(), 'Available •••• USDC');
  assert.match(f.spoken(), /Nothing to move yet/);
  assert.equal(f.hold(), undefined);
  assert.equal(f.find('Reverse move').props.disabled, true);
  f.press('Choose from, Solana · USDC');
  assert.equal(f.find('Move from USDC').props.accessibilityValue.text, '•••• USDC');
  assert.equal(f.find('Move from SOL').props.accessibilityValue.text, '•••• SOL');
  f.close();
});

test('Profile deposit keeps USDC when changing To before typing, even after a balance refresh', async () => {
  const f = await assembled({ width: 390, height: 844, profile: 'deposit' });
  assert.equal(f.available(), 'Available 100 USDC');
  f.press('Choose to, Phoenix · USDC, prefilled');
  f.press('Move to SOL');
  assert.equal(f.available(), 'Available 100 USDC');
  await act(async () => {
    f.tick();
    f.rerender();
  });
  assert.equal(f.available(), 'Available 100 USDC');
  assert.ok(f.find('Choose to, Solana · SOL'));
  f.press('Choose from, Solana · USDC');
  assert.equal(f.find('Move from SOL').props.disabled, true);
  f.press('Close token picker');
  f.enter('1');
  assert.ok(f.find('Review route, 1 step · $0.01 fees · ~20 sec'));
  f.close();
});

test('Profile keeps the opposite prefilled endpoint on a one-sided change', async () => {
  const deposit = await assembled({ width: 390, height: 844, profile: 'deposit' });
  deposit.press('Choose from, Solana · USDC');
  deposit.press('Move from SOL');
  assert.ok(deposit.find('Choose to, Phoenix · USDC, prefilled'));
  assert.equal(deposit.available(), 'Available 0.995 SOL');
  deposit.close();
  const withdrawal = await assembled({ width: 390, height: 844, profile: 'withdraw' });
  withdrawal.press('Choose to, Solana · USDC');
  withdrawal.press('Move to SOL');
  assert.ok(withdrawal.find('Choose from, Phoenix · USDC, prefilled'));
  assert.equal(withdrawal.available(), 'Available 2.5 USDC');
  withdrawal.close();
});

test('Explicit To pins the highest-balance default without bypassing an exact wallet-token prefill', async () => {
  const wallet = await assembled();
  wallet.press('Choose to, Solana · USDC');
  wallet.press('Move to Phoenix · USDC');
  wallet.summary.summary = {
    ...wallet.summary.summary,
    apps: {
      ...wallet.summary.summary.apps,
      phoenix: {
        status: 'ok',
        valueUsd: 300,
        summary: {
          ...wallet.summary.summary.apps.phoenix.summary,
          withdrawableUsdc: 300,
        },
      },
    },
  };
  await act(async () => wallet.rerender());
  assert.equal(wallet.available(), 'Available 0.995 SOL');
  assert.ok(wallet.find('Choose to, Phoenix · USDC'));
  wallet.close();
  const exact = await assembled({
    width: 390,
    height: 844,
    walletToken: {
      source: 'solana',
      assetKey: 'native:sol',
      kind: 'native',
      mint: wallet.sol.address,
      quantityRaw: '1000000000',
      decimals: 9,
    },
  });
  exact.press('Choose to, Solana · USDC');
  exact.press('Move to Phoenix · USDC');
  assert.ok(exact.find('Choose from, Solana · SOL, prefilled'));
  exact.sol.balanceAtomic = '2000000000';
  await act(async () => {
    exact.tick();
    exact.rerender();
  });
  assert.equal(exact.available(), 'Available —');
  assert.ok(exact.find('This token is unavailable · Choose another source'));
  exact.press('Choose to, Phoenix · USDC');
  assert.equal(exact.find('Move to SOL').props.disabled, true);
  exact.close();
});

test('Move requests native hide while the search is mounted and waits before showing the pad', async () => {
  for (const side of ['from', 'to', 'cancel']) {
    const f = await assembled();
    const ime = f.form.ime;
    const keypad = () => f.renderer.root.findAllByProps({ accessibilityLabel: 'Amount keypad' });
    if (side !== 'from') f.press('Enter an amount');
    f.press(side === 'to' ? 'Choose to, Solana · USDC' : 'Choose from, Solana · SOL');
    const search = f.find('Search app or token');
    act(() => {
      search.props.onFocus();
      search.props.onChangeText(side === 'to' ? 'pho' : 'sol');
      ime.show(true);
    });
    assert.equal(keypad().length, 0);
    assert.deepEqual(ime.dismissals, []);
    f.press(
      side === 'to' ? 'Move to Phoenix · USDC' : side === 'from' ? 'Move from SOL' : 'Close token picker',
    );
    assert.ok(ime.dismissals.length > 0);
    if (side === 'from') f.press('Enter an amount');
    assert.equal(keypad().length, 0);
    assert.equal(ime.dismissals.at(-1), true);
    act(() => ime.show(false));
    assert.equal(keypad().length, 1);
    f.press('1');
    assert.equal(f.editor().value, '1');
    f.press('Dismiss keypad');
    assert.equal(keypad().length, 0);
    f.close();
  }
});

test('failed bridge after source confirmation warns about the debit and never offers retry', async () => {
  const f = await assembled({ width: 360, height: 640, poly: true });
  const run = stoppedMove();
  Object.assign(run, { failedAt: 0, cancelledAt: null, polymarket: { phase: 'failed', sourceDebitRisk: true } });
  act(() => f.showRun(run as planModule.MoveRun, () => assert.fail('Retry forbidden')));
  assert.match(f.spoken(), /Bridge failed/);
  assert.match(f.spoken(), /source wallet may still be debited/);
  assert.doesNotMatch(f.spoken(), /Tap to retry|Dismiss to review|Your .* is in /);
  assert.equal(f.hold(), undefined);
  f.close();
});

test('preview withdrawal sizes against free pUSD, honors the release switch and invalidates stale holds', async () => {
  const previewTransfer = { available: 3, enabled: false };
  const f = await assembled({ width: 360, height: 640, poly: true, previewTransfer,
    quoteHook: (_: unknown, amount: string, deps: { reviewPolymarket: boolean }) => {
      assert.ok(deps.reviewPolymarket);
      return { expires: Date.now() + 10_000, refreshing: false, error: null,
        quote: { receiveUi: 2.9, receiveSymbol: 'USDC', timeSeconds: 120,
          polymarket: { minimum: 2.8, amount: Number(amount) },
          fees: { networkUsd: 0.02, appUsd: 0.08, swapUsd: 0, totalUsd: 0.10 } } };
    } });
  assert.equal(f.available(), 'Available 3 pUSD');
  f.enter('3');
  assert.match(f.spoken(), /Transfers are disabled/);
  assert.equal(f.hold(), undefined);
  previewTransfer.enabled = true;
  f.refresh();
  assert.equal(f.hold().eligible, true);
  const retired = f.hold().onConfirm;
  previewTransfer.available = 2;
  f.refresh();
  act(() => retired());
  assert.equal(f.moveStarts.length, 0);
  f.enter('2');
  assert.equal(f.hold().eligible, true);
  const submit = f.hold().onConfirm;
  act(() => { submit(); submit(); });
  assert.equal(f.moveStarts.length, 1);
  assert.equal((f.moveStarts[0][5] as { current(): boolean }).current(), true);
  f.close();
});
