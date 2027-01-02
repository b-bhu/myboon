import { URL as NodeURL } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { UseWalletSummaryResult } from './useWalletSummary';
import type { WalletSummaryStoreDeps } from './wallet-summary.store';

type Pair = { solana: string | null; evm: string | null };
type Screen = Pair & { focused: boolean; wallet: boolean };
type Phase = 'active' | 'background' | 'inactive';
type Hook = (solana: string | null, evm: string | null, visible?: boolean) => UseWalletSummaryResult;
type Call = { url: string; resolve: (response: Response) => void };
type Timer = { due: number; run: () => void };

const first: Pair = { solana: 'SyntheticSolA', evm: '0x1111111111111111111111111111111111111111' };
const second: Pair = { solana: 'SyntheticSolB', evm: '0x2222222222222222222222222222222222222222' };
const guest: Pair = { solana: null, evm: null };

function loadLocal(name: string, imports: Record<string, unknown>): Record<string, any> {
  const source = readFileSync(new NodeURL(name, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    fileName: name,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: Record<string, any> = {};
  const requireLocal = (id: string) => {
    assert.ok(Object.hasOwn(imports, id), `Unexpected fixture dependency ${id}`);
    return imports[id];
  };
  const evaluate = runInThisContext('(function(exports, require) {\n' + compiled + '\n})', { filename: name });
  evaluate(exports, requireLocal);
  return exports;
}

async function mounted(run: (h: ReturnType<typeof harness>) => Promise<void>) {
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = environment.IS_REACT_ACT_ENVIRONMENT;
  environment.IS_REACT_ACT_ENVIRONMENT = true;
  const h = harness();
  try {
    await h.mount();
    await run(h);
  } finally {
    try {
      await h.close();
    } finally {
      if (previous === undefined) delete environment.IS_REACT_ACT_ENVIRONMENT;
      else environment.IS_REACT_ACT_ENVIRONMENT = previous;
    }
  }
}

function harness() {
  let now = 1_000_000;
  let phase: Phase = 'active';
  let screen: Screen = { ...first, focused: true, wallet: false };
  const calls: Call[] = [];
  const timers = new Set<Timer>();
  const changes = new Set<() => void>();
  const appListeners = new Set<(next: Phase) => void>();
  const AppState = {
    get currentState() { return phase; },
    addEventListener(event: string, listener: (next: Phase) => void) {
      assert.equal(event, 'change');
      appListeners.add(listener);
      return { remove: () => { appListeners.delete(listener); } };
    },
  };
  const deps: WalletSummaryStoreDeps = {
    fetch: (url: RequestInfo | URL) => new Promise<Response>((resolve) => {
      calls.push({ url: String(url), resolve });
    }),
    now: () => now,
    setTimer: (run, ms) => {
      const timer = { run, due: now + ms };
      timers.add(timer);
      return timer;
    },
    clearTimer: (handle) => { timers.delete(handle as Timer); },
    subscribeWalletDataChanged: (listener) => {
      changes.add(listener);
      return () => { changes.delete(listener); };
    },
  };
  const storeModule = loadLocal('./wallet-summary.store.ts', {
    '@/lib/api': {
      resolveApiBaseUrl: () => 'https://fixture.invalid',
      fetchWithTimeout: deps.fetch,
    },
    '@/lib/api-client-session': { apiClientSessionHeaders: () => ({}) },
    './wallet.refresh': { subscribeWalletDataChanged: deps.subscribeWalletDataChanged },
  });
  storeModule.walletSummaryStore.dispose();
  const store = storeModule.createWalletSummaryStore(deps);
  const hookModule = loadLocal('./useWalletSummary.ts', {
    react: React,
    'react-native': { AppState },
    './wallet-summary.store': { ...storeModule, walletSummaryStore: store },
  });
  const useSummary = hookModule.useWalletSummary as Hook;
  let root: ReactTestRenderer | undefined;
  let current!: UseWalletSummaryResult;
  const commits: Array<{ owner: Pair; total: number | null; solana: string | null; evm: string | null }> = [];

  function Probe(props: Screen) {
    const result = useSummary(props.solana, props.evm, props.focused && props.wallet);
    React.useLayoutEffect(() => {
      current = result;
      commits.push({
        owner: { solana: props.solana, evm: props.evm },
        total: result.summary?.apps.spot.valueUsd ?? null,
        solana: result.summary?.solana ?? null,
        evm: result.summary?.evm ?? null,
      });
    });
    return React.createElement('summary-output', {
      total: result.summary?.apps.spot.valueUsd ?? null,
      loading: result.loading,
      error: result.error,
      status: result.errorStatus,
      solana: result.summary?.solana ?? null,
      evm: result.summary?.evm ?? null,
    });
  }

  function render() {
    return React.createElement(Probe, screen);
  }
  function update(patch: Partial<Screen>) {
    screen = { ...screen, ...patch };
    root!.update(render());
  }
  function emit(next: Phase) {
    phase = next;
    for (const listener of [...appListeners]) listener(next);
  }
  async function step(action: () => void) {
    await act(async () => {
      action();
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
  }
  function output() {
    return root!.root.findByType('summary-output' as any).props;
  }
  function count(expected: number, reason: string) {
    assert.equal(calls.length, expected, reason);
  }
  function request(index: number, pair: Pair) {
    const call = calls[index];
    assert.ok(call, `Expected summary request ${index + 1}`);
    const url = new URL(call.url);
    assert.equal(url.pathname, '/wallet/summary');
    assert.equal(url.searchParams.get('solana'), pair.solana);
    assert.equal(url.searchParams.get('evm'), pair.evm);
    return call;
  }
  async function answer(index: number, pair: Pair, total: number) {
    const call = request(index, pair);
    await step(() => call.resolve(new Response(JSON.stringify({ ...pair, apps: { spot: { status: 'ok', valueUsd: total, summary: { tokenCount: 0, tokens: [] } } } }), { status: 200 })));
  }
  async function fail(index: number, pair: Pair) {
    const call = request(index, pair);
    await step(() => call.resolve(new Response(JSON.stringify({ error: 'Synthetic outage' }), { status: 503 })));
  }
  function shown(pair: Pair, total: number, loading = false) {
    const view = output();
    assert.equal(view.total, total);
    assert.equal(view.solana, pair.solana);
    assert.equal(view.evm, pair.evm);
    assert.equal(view.loading, loading);
  }
  function empty(loading: boolean) {
    const view = output();
    assert.equal(view.total, null);
    assert.equal(view.solana, null);
    assert.equal(view.evm, null);
    assert.equal(view.loading, loading);
  }
  async function advance(ms: number) {
    await step(() => {
      const end = now + ms;
      let fired = 0;
      for (;;) {
        const next = [...timers].filter((timer) => timer.due <= end).sort((a, b) => a.due - b.due)[0];
        if (!next) break;
        assert.ok(++fired <= 20, 'Unexpected repeating wallet timer');
        timers.delete(next);
        now = next.due;
        next.run();
      }
      now = end;
    });
  }
  return {
    commits, count, request, answer, fail, shown, empty, output, advance,
    mount: async () => {
      await step(() => { root = create(render()); });
      count(1, 'Home starts its shared read before Wallet is selected');
      request(0, first);
      empty(true);
    },
    change: (patch: Partial<Screen>) => step(() => update(patch)),
    app: (next: Phase) => step(() => emit(next)),
    together: (patch: Partial<Screen>, next: Phase) => step(() => { update(patch); emit(next); }),
    retry: () => step(() => current.retry()),
    notify: () => step(() => { for (const listener of [...changes]) listener(); }),
    timerCount: () => timers.size,
    close: async () => {
      try {
        await step(() => root?.unmount());
      } finally {
        store.dispose();
      }
      assert.equal(appListeners.size, 0, 'Unmount releases app state listeners');
      assert.equal(timers.size, 0);
      assert.equal(changes.size, 0);
    },
  };
}

test('Wallet entry measures freshness from the settled shared answer across visits', async () => {
  await mounted(async (h) => {
    await h.answer(0, first, 101);
    h.shown(first, 101);
    await h.advance(60_000);
    h.count(1, 'Waiting on Feed does not poll');
    await h.change({ wallet: true });
    h.count(2, 'The delayed first visit revalidates the expired total');
    h.request(1, first);
    h.shown(first, 101, true);
    await h.advance(4_000);
    await h.answer(1, first, 112);
    h.shown(first, 112);
    await h.change({ wallet: false });
    await h.advance(14_999);
    await h.change({ wallet: true });
    h.count(2, 'A return just inside the settlement window reuses the answer');
    h.shown(first, 112);
    await h.change({ wallet: false });
    await h.advance(1);
    await h.change({ wallet: true });
    h.count(3, 'A fresh visit did not extend the original deadline');
    h.shown(first, 112, true);
    await h.answer(2, first, 125);
    h.shown(first, 125);
    assert.equal(h.output().error, null);
  });
});

test('Foreground and focus transitions coalesce and respect hidden and disconnected screens', async () => {
  await mounted(async (h) => {
    await h.answer(0, first, 210);
    await h.advance(20_000);
    await h.app('background');
    await h.app('active');
    h.count(1, 'Resuming on Feed leaves the expired record alone');
    await h.change({ focused: false, wallet: true });
    await h.app('background');
    await h.app('active');
    h.count(1, 'An unfocused Wallet cannot refresh');
    await h.app('background');
    await h.change({ focused: true });
    h.count(1, 'Focus while backgrounded cannot begin a read');
    await h.change({ wallet: false });
    await h.together({ wallet: true }, 'active');
    h.count(2, 'Concurrent selection and resume start exactly one read');
    h.request(1, first);
    h.shown(first, 210, true);
    await h.change({ wallet: false });
    await h.change({ wallet: true });
    await h.app('inactive');
    await h.app('active');
    h.count(2, 'Further transitions share the unresolved response');
    await h.answer(1, first, 220);
    h.shown(first, 220);
    await h.app('background');
    await h.advance(15_001);
    h.count(2, 'Background time alone cannot refresh Wallet');
    await h.app('active');
    h.count(3, 'A visible Wallet revalidates on resume without a tab change');
    await h.answer(2, first, 230);
    h.shown(first, 230);
    await h.change({ focused: false });
    await h.advance(15_000);
    await h.change({ focused: true });
    h.count(4, 'Regaining navigation focus revalidates the selected Wallet');
    await h.answer(3, first, 240);
    await h.change(guest);
    h.empty(false);
    assert.equal(h.output().error, null);
    await h.advance(30_000);
    await h.change({ wallet: false });
    await h.app('background');
    await h.together({ wallet: true }, 'active');
    h.count(4, 'No address means no visibility read');
    h.empty(false);
    await h.change(first);
    h.count(5, 'Reconnecting restores the initial shared read');
    h.empty(true);
    await h.answer(4, first, 250);
    h.shown(first, 250);
  });
});

test('A failed entry keeps the held value and late account or deposit replies stay isolated', async () => {
  await mounted(async (h) => {
    await h.answer(0, first, 310);
    await h.advance(16_000);
    await h.change({ wallet: true });
    h.count(2, 'Expired entry starts a request that can fail');
    h.shown(first, 310, true);
    await h.fail(1, first);
    h.shown(first, 310);
    assert.equal(h.output().error, 'Synthetic outage');
    assert.equal(h.output().status, 503);
    await h.change({ wallet: false });
    await h.change({ wallet: true });
    h.count(2, 'A recent failed attempt is not automatically repeated');
    h.shown(first, 310);
    assert.ok(h.output().error);
    await h.retry();
    h.count(3, 'Retry bypasses the recent failure');
    h.shown(first, 310, true);
    await h.answer(2, first, 320);
    h.shown(first, 320);
    assert.equal(h.output().error, null);
    assert.equal(h.output().status, null);
    await h.change({ wallet: false });
    await h.advance(20_000);
    await h.change({ wallet: true });
    h.count(4, 'The old account has an unresolved entry read');
    h.request(3, first);
    const switched = h.commits.length;
    await h.change(second);
    h.count(5, 'The new account owns a distinct request');
    h.empty(true);
    assert.equal(h.output().error, null);
    await h.answer(4, second, 410);
    h.shown(second, 410);
    await h.answer(3, first, 999);
    h.shown(second, 410);
    await h.retry();
    h.count(6, 'The connected deposit pair has pending work');
    h.request(5, second);
    const withoutDeposit = { solana: second.solana, evm: null };
    await h.change(withoutDeposit);
    h.count(7, 'Removing deposit eligibility starts the Solana only read');
    h.empty(true);
    await h.answer(5, second, 888);
    h.empty(true);
    await h.fail(6, withoutDeposit);
    h.empty(false);
    assert.equal(h.output().status, 503);
    assert.ok(h.output().error);
    await h.retry();
    h.count(8, 'An unavailable record can be retried');
    await h.answer(7, withoutDeposit, 420);
    h.shown(withoutDeposit, 420);
    assert.equal(h.output().error, null);
    for (const frame of h.commits.slice(switched)) {
      if (frame.total === null) continue;
      assert.equal(frame.solana, frame.owner.solana, 'No committed frame may borrow a different account');
      assert.equal(frame.evm, frame.owner.evm, 'No committed frame may borrow an obsolete deposit');
      assert.equal(frame.total, frame.owner.evm === null ? 420 : 410);
    }
    await h.advance(16_000);
    await h.change({ wallet: false });
    await h.change({ wallet: true });
    h.count(9, 'Only the current pair can revalidate after replacement');
    await h.answer(8, withoutDeposit, 430);
    h.shown(withoutDeposit, 430);
  });
});

test('Wallet notifications refresh twice and a manual refresh overrides a fresh answer', async () => {
  await mounted(async (h) => {
    await h.answer(0, first, 510);
    await h.change({ wallet: true });
    h.count(1, 'Selection reuses the just settled answer');
    await h.notify();
    h.count(2, 'A wallet change immediately invalidates the fresh answer');
    h.shown(first, 510, true);
    assert.equal(h.timerCount(), 1);
    await h.answer(1, first, 520);
    h.shown(first, 520);
    await h.advance(15_999);
    h.count(2, 'No early follow up');
    await h.advance(1);
    h.count(3, 'The scheduled read fires at sixteen seconds');
    h.shown(first, 520, true);
    await h.answer(2, first, 530);
    h.shown(first, 530);
    assert.equal(h.timerCount(), 0);
    await h.retry();
    h.count(4, 'The user can refresh immediately after the scheduled success');
    h.shown(first, 530, true);
    await h.retry();
    h.count(4, 'A second manual action shares the pending read');
    await h.answer(3, first, 540);
    h.shown(first, 540);
    await h.advance(48_000);
    h.count(4, 'The notification does not create a repeating refresh');
    assert.equal(h.timerCount(), 0);
  });
});
