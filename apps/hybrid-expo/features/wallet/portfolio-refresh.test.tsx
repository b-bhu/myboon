import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { URL } from 'node:url';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
type Outcome = 'success' | 'failure' | 'timeout' | 'cancelled';
type Source = 'summary' | 'holdings' | 'collateral';
type Manual = {
  refreshing: boolean;
  pull: () => void;
  outcomes: Partial<Record<Source, Outcome | 'pending'>>;
};
type Call = {
  url: string; signal?: AbortSignal; timeoutMs?: number;
  resolve: (value: any) => void; reject: (error: Error) => void;
};
function deferred(calls: Call[], url: string, init: any = {}) {
  return new Promise<any>((resolve, reject) => {
    calls.push({ url, signal: init.signal, timeoutMs: init.timeoutMs, resolve, reject });
  });
}
function clock() {
  let now = 1000000;
  const timers = new Map<object, { at: number; fn: () => void }>();
  function setTimeout(fn: () => void, ms: number) {
    const id = {};
    timers.set(id, { at: now + ms, fn });
    return id;
  }
  function advance(ms: number) {
    const end = now + ms;
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].fn();
    }
    now = end;
  }
  return { setTimeout, clearTimeout: (id: object) => timers.delete(id), advance,
    Date: class extends Date { static now() { return now; } } };
}
const flush = async (fn: () => void) => { await act(async () => { fn(); }); };
const response = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300, status, json: async () => body,
});
const pair = (solana: string | null, evm: string | null, totalUsd: number) =>
  response({ solana, evm, totals: { totalUsd } });
const inventory = (symbol: string) => response({ items: [{ symbol }], gaps: [] });
const client = (signer: string, wallet: string) => ({ account: { signer, wallet, walletType: 3 } });
const initial = {
  solana: 'SolA' as string | null, owner: 'ownerA' as string | null,
  deposit: 'depositA' as string | null, session: 'one', active: true, hidden: false,
  visibleChain: true, secure: client('ownerA', 'depositA') as ReturnType<typeof client> | null,
};
async function mount(overrides: Partial<typeof initial> = {}) {
  const time = clock();
  const summaries: Call[] = [], holdings: Call[] = [], cash: Call[] = [], charts: Call[] = [];
  const bus = new Set<() => void>();
  const native = {
    Text: 'Text', Pressable: 'Pressable', View: 'View',
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  };
  const imports: Record<string, any> = {
    react: React, 'react-native': native,
    '@/components/MarketCredit': { MarketCredit: 'MarketCredit' },
    '@/features/swap/swap.theme': { swapTheme: {} },
    '@/lib/api-client-session': { apiClientSessionHeaders: () => ({}) },
    '@/lib/api': { resolveApiBaseUrl: () => '', fetchWithTimeout: (url: string, init: any) => {
      if (url.startsWith('/wallet/summary?')) return deferred(summaries, url, init);
      assert.ok(url.startsWith('/wallet/holdings?'), url);
      return deferred(holdings, url, init);
    } },
    './wallet.refresh': { subscribeWalletDataChanged: (fn: () => void) => {
      bus.add(fn); return () => bus.delete(fn);
    } },
    '@/features/polymarket/polymarket.api': { fetchClobBalance: (c: any) =>
      deferred(cash, c.account.wallet) },
  };
  function load(file: string) {
    const exports: Record<string, any> = {};
    const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
      fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
    }).outputText;
    runInNewContext(code, { exports, React, AbortController, URLSearchParams, queueMicrotask,
      Error, Promise, ...time, require: (id: string) => {
        assert.ok(Object.hasOwn(imports, id), 'Unexpected dependency ' + id);
        return imports[id];
      } });
    return exports;
  }
  const store = load('./wallet-summary.store.ts');
  imports['./wallet-summary.store'] = store;
  const { useWalletSummary } = load('./useWalletSummary.ts');
  const { useEvmBalance } = load('./useEvmBalance.ts');
  const { useWalletRead, State } = load('./components/WalletRead.tsx');
  const chart = () => deferred(charts, 'SOL');
  let props = { ...initial, ...overrides };
  let tree!: ReactTestRenderer;
  let summary: any, read: any, balance: any;
  const commits: any[][] = [];
  function Reader(p: typeof initial) {
    summary = useWalletSummary(p.solana, p.deposit, p.active);
    balance = useEvmBalance(p.owner, p.secure, p.deposit);
    read = useWalletRead([p.solana, p.deposit, p.session].join('|'),
      p.active && p.solana ? '/wallet/holdings?solana=' + p.solana : null, {
        identity: JSON.stringify([p.solana, p.owner, p.deposit, p.session]), active: p.active,
        summary: p.solana || p.deposit ? summary.refresh : undefined,
        collateral: p.visibleChain && !p.hidden ? balance.refreshManual : undefined,
        chart,
      });
    React.useLayoutEffect(() => {
      commits.push([p.session, read.manual?.refreshing, summary.summary?.totals.totalUsd,
        read.data?.items[0]?.symbol, balance.balanceUsd]);
    });
    return React.createElement(State, { read });
  }
  await flush(() => { tree = create(React.createElement(Reader, props)); });
  let mounted = true;
  const unmount = async () => {
    if (mounted) await flush(() => { tree.unmount(); mounted = false; });
  };
  function manual(): Manual {
    assert.ok(read.manual, 'Mounted holdings reader must expose the manual refresh controller');
    assert.equal(typeof read.manual.pull, 'function');
    return read.manual;
  }
  function check(refreshing: boolean, outcomes: Manual['outcomes']) {
    assert.equal(manual().refreshing, refreshing);
    assert.deepEqual({ ...manual().outcomes }, outcomes);
  }
  return { summaries, holdings, cash, charts, commits, manual, check, unmount,
    get summary() { return summary; }, get read() { return read; }, get balance() { return balance; },
    counts: () => [summaries.length, holdings.length, cash.length, charts.length],
    pull: () => flush(() => { manual().pull(); }),
    tick: (ms: number) => flush(() => time.advance(ms)),
    notify: () => flush(() => bus.forEach(fn => fn())),
    update: (next: Partial<typeof initial>) => flush(() => {
      props = { ...props, ...next }; tree.update(React.createElement(Reader, props));
    }),
    labels: () => tree.root.findAllByType('Text' as never).map(n => n.children.join('')),
    retry: () => flush(() => { tree.root.findByProps({ accessibilityRole: 'button' }).props.onPress(); }),
    close: async () => { await unmount(); store.walletSummaryStore.dispose(); assert.equal(bus.size, 0); },
  };
}
async function seed(h: Awaited<ReturnType<typeof mount>>) {
  assert.deepEqual(h.counts(), [1, 1, 1, 0]);
  await flush(() => {
    h.summaries[0].resolve(pair('SolA', 'depositA', 17));
    h.holdings[0].resolve(inventory('OLD'));
    h.cash[0].resolve({ balance: 6 });
  });
  assert.equal(h.summary.summary?.totals.totalUsd, 17);
  assert.equal(h.read.data?.items[0].symbol, 'OLD');
  assert.equal(h.balance.balanceUsd, 6);
}
const pending = { summary: 'pending', holdings: 'pending', collateral: 'pending' } as const;
const good = { summary: 'success', holdings: 'success', collateral: 'success' } as const;

test('The final visible balance read determines both slow and immediate pull completion', async () => {
  const h = await mount();
  try {
    await seed(h);
    await h.pull();
    assert.deepEqual(h.counts(), [2, 2, 2, 1]);
    h.check(true, pending);
    assert.equal(h.summary.summary.totals.totalUsd, 17);
    assert.equal(h.read.data.items[0].symbol, 'OLD');
    assert.equal(h.balance.balanceUsd, 6);
    await flush(() => h.holdings[1].resolve(inventory('NEW')));
    h.check(true, { ...pending, holdings: 'success' });
    await flush(() => h.cash[1].resolve({ balance: 0 }));
    assert.equal(h.balance.balanceUsd, 0);
    h.check(true, { ...good, summary: 'pending' });
    await h.tick(1800);
    h.check(true, { ...good, summary: 'pending' });
    await flush(() => h.summaries[1].resolve(pair('SolA', 'depositA', 29)));
    h.check(false, good);
    assert.equal(h.summary.summary.totals.totalUsd, 29);
    await h.pull();
    await flush(() => h.summaries[2].resolve(pair('SolA', 'depositA', 31)));
    h.check(true, { ...pending, summary: 'success' });
    await flush(() => h.holdings[2].resolve(inventory('FAST')));
    h.check(true, { ...good, collateral: 'pending' });
    await flush(() => h.cash[2].resolve({ balance: 8 }));
    h.check(false, good);
    assert.equal(h.balance.balanceUsd, 8);
    assert.equal(h.read.data.items[0].symbol, 'FAST');
  } finally { await h.close(); }
});

test('A burst of pulls joins live inventory and releases independently of the public quote', async () => {
  const h = await mount();
  try {
    const live = h.holdings[0];
    const pull = h.manual().pull;
    await flush(() => { pull(); pull(); pull(); });
    await h.tick(1100);
    await h.pull();
    assert.deepEqual(h.counts(), [1, 1, 1, 1]);
    assert.equal(live.signal?.aborted, false);
    await flush(() => h.summaries[0].resolve(pair('SolA', 'depositA', 35)));
    h.check(true, { ...pending, summary: 'success' });
    await flush(() => h.cash[0].resolve({ balance: 4 }));
    h.check(true, { ...good, holdings: 'pending' });
    await h.pull();
    assert.deepEqual(h.counts(), [1, 1, 1, 1]);
    assert.equal(live.signal?.aborted, false);
    await flush(() => live.resolve(inventory('JOINED')));
    h.check(false, good);
    assert.equal(h.read.data.items[0].symbol, 'JOINED');
    await h.notify();
    assert.deepEqual(h.counts(), [2, 1, 1, 1]);
    assert.equal(h.manual().refreshing, false);
    await flush(() => h.summaries[1].resolve(pair('SolA', 'depositA', 39)));
    await h.tick(16000);
    assert.deepEqual(h.counts(), [3, 1, 1, 1]);
    assert.equal(h.manual().refreshing, false);
  } finally { await h.close(); }
});

test('Failures retain useful values and empty or excluded sources permit isolated recovery', async () => {
  const h = await mount();
  try {
    await seed(h);
    await h.pull();
    await flush(() => h.summaries[1].resolve(response({ error: 'busy' }, 503)));
    h.check(true, { ...pending, summary: 'failure' });
    assert.equal(h.summary.errorStatus, 503);
    assert.equal(h.summary.summary.totals.totalUsd, 17);
    await flush(() => h.cash[1].resolve({ balance: 12 }));
    h.check(true, { summary: 'failure', holdings: 'pending', collateral: 'success' });
    assert.equal(h.balance.balanceUsd, 12);
    assert.equal(h.read.loading, true);
    assert.equal(h.holdings[1].timeoutMs, 25000);
    await h.tick(25000);
    await flush(() => h.holdings[1].reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' })));
    h.check(false, { summary: 'failure', holdings: 'timeout', collateral: 'success' });
    assert.equal(h.balance.balanceUsd, 12);
    assert.equal(h.read.data.items[0].symbol, 'OLD');
    assert.ok(h.labels().includes('Showing stale results'));
    assert.ok(h.labels().includes('Retry'));
    await h.retry();
    assert.deepEqual(h.counts(), [2, 3, 2, 1]);
    await flush(() => h.holdings[2].resolve(inventory('FIXED')));
    assert.equal(h.read.error, undefined);
    assert.equal(h.read.data.items[0].symbol, 'FIXED');
    await flush(() => { h.summary.retry(); });
    assert.deepEqual(h.counts(), [3, 3, 2, 1]);
    await flush(() => h.summaries[2].resolve(pair('SolA', 'depositA', 41)));
    assert.equal(h.summary.error, null);
    assert.equal(h.summary.summary.totals.totalUsd, 41);
    await h.update({ hidden: true });
    await h.pull();
    assert.deepEqual(h.counts(), [4, 4, 2, 2]);
    h.check(true, { summary: 'pending', holdings: 'pending' });
    await flush(() => h.summaries[3].resolve(pair('SolA', 'depositA', 42)));
    h.check(true, { summary: 'success', holdings: 'pending' });
    await flush(() => h.holdings[3].resolve(inventory('MASKED')));
    h.check(false, { summary: 'success', holdings: 'success' });
    await h.update({ solana: null, hidden: false, secure: client('wrong', 'depositA') });
    assert.equal(h.balance.balanceUsd, null);
    await h.pull();
    assert.deepEqual(h.counts().slice(0, 3), [5, 4, 2]);
    h.check(true, { summary: 'pending' });
    assert.equal(h.summary.loading, true);
    await flush(() => h.summaries[4].resolve(pair(null, 'depositA', 0)));
    h.check(false, { summary: 'success' });
    assert.equal(h.summary.summary.totals.totalUsd, 0);
    await h.update({ deposit: null, owner: null, secure: null });
    await h.pull();
    h.check(false, {});
    assert.deepEqual(h.counts().slice(0, 3), [5, 4, 2]);
    await h.update({ solana: 'SolB' });
    await h.pull();
    h.check(true, { summary: 'pending', holdings: 'pending' });
    assert.equal(h.summary.summary, null);
    assert.equal(h.read.data, undefined);
    await flush(() => h.summaries[5].reject(new Error('offline')));
    h.check(true, { summary: 'failure', holdings: 'pending' });
    assert.ok(h.summary.error);
    assert.equal(h.read.loading, true);
    await flush(() => h.holdings[4].reject(new Error('offline')));
    h.check(false, { summary: 'failure', holdings: 'failure' });
    assert.equal(h.summary.summary, null);
    assert.equal(h.read.data, undefined);
    assert.ok(h.labels().includes('Couldn’t load this section'));
    await h.retry();
    await flush(() => h.holdings[5].resolve(inventory('FIRST')));
    assert.equal(h.read.data.items[0].symbol, 'FIRST');
    assert.equal(h.summaries.length, 6);
  } finally { await h.close(); }
});

test('Replacement exit and disposal retire prior pulls before delayed answers arrive', async () => {
  const h = await mount();
  try {
    await seed(h);
    await h.pull();
    const obsolete = h.manual().pull;
    const start = h.commits.length;
    await h.update({ solana: 'SolB', owner: 'ownerB', deposit: 'depositB', session: 'two', secure: client('ownerB', 'depositB') });
    h.check(false, {});
    assert.equal(h.holdings[1].signal?.aborted, true);
    assert.equal(h.summaries[1].signal?.aborted, true);
    assert.ok(h.commits.slice(start).every(c => c[1] === false && c[2] == null && c[3] == null && c[4] == null));
    await h.pull();
    await flush(() => { obsolete(); h.summaries[1].resolve(pair('SolA', 'depositA', 900)); h.holdings[1].resolve(inventory('FOREIGN')); h.cash[1].resolve({ balance: 901 }); });
    h.check(true, pending);
    assert.deepEqual(h.counts(), [3, 3, 3, 2]);
    assert.ok(h.commits.slice(start).every(c => c[2] !== 900 && c[3] !== 'FOREIGN' && c[4] !== 901));
    await flush(() => { h.summaries[2].resolve(pair('SolB', 'depositB', 53)); h.cash[2].resolve({ balance: 7 }); });
    h.check(true, { ...good, holdings: 'pending' });
    await h.update({ active: false });
    h.check(false, {});
    assert.equal(h.holdings[2].signal?.aborted, true);
    await h.update({ active: true });
    await h.pull();
    await flush(() => h.holdings[2].resolve(inventory('EXITED')));
    h.check(true, pending);
    assert.notEqual(h.read.data?.items[0].symbol, 'EXITED');
    await flush(() => { h.summaries[3].resolve(pair('SolB', 'depositB', 54)); h.holdings[3].resolve(inventory('CURRENT')); h.cash[3].resolve({ balance: 9 }); });
    h.check(false, good);
    await h.pull();
    const retired = h.manual().pull;
    await h.unmount();
    assert.equal(h.holdings[4].signal?.aborted, true);
    assert.equal(h.summaries[4].signal?.aborted, true);
    const count = h.commits.length;
    await flush(() => { retired(); h.summaries[4].resolve(pair('SolB', 'depositB', 99)); h.holdings[4].resolve(inventory('LATE')); h.cash[4].resolve({ balance: 99 }); });
    await h.tick(60000);
    assert.equal(h.commits.length, count);
    assert.deepEqual(h.counts(), [5, 5, 5, 4]);
  } finally { await h.close(); }
});