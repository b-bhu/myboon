import { URL } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
import * as guard from './operationGuard';
import * as timeline from './activityTimeline';
import * as errors from './redeemErrors';
import type { OperationOwner, OperationAttempt } from './operationGuard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const owner = { signer: '0x' + '1'.repeat(40), wallet: '0x' + '2'.repeat(40) };
const other = { ...owner, wallet: '0x' + '3'.repeat(40) };
const conditionId = '0x' + 'a'.repeat(64);
const hash = '0x' + 'b'.repeat(64);
const settledAt = 1735689600123;
const transactionId = 'relay-817';
const first = { wallet: owner.wallet, conditionId, assetId: '101', outcomeIndex: 0,
  shares: '8', balance: '8', reserved: '0', redeemable: true, cost: '3', outcome: 'North' };
const second = { ...first, assetId: '202', outcomeIndex: 1, shares: '4', balance: '4', cost: '1', outcome: 'South' };
type Leg = typeof first;
type Snapshot = { status: 'closed' | 'awaiting' | 'disputed' | 'resolved'; settledAt?: number;
  payouts: string[] | null; assets: string[]; holdings: Leg[]; complete: boolean; mark: number };
type Cash = { wallet: string; balance: string; reserved: string; block: number };
type Receipt = { wallet: string; conditionId: string; transactionId: string; transactionHash: string;
  state: 'confirmed' | 'reverted'; amount: string; outcomeIndex: number; block: number; timestamp: number };
type Account = { available: string | null; collectible: string | null; realizedPnl: string | null };
type Claim = { readState: string; phase: string; canConfirm: boolean; gross: string | null;
  net: string | null; available: string | null; collectible: string | null; scope: Leg[];
  assetId: string; transactionHash?: string; settledAt?: number; retry(): void; confirm(): void;
  dismiss(): void; retryLabel: string; closeLabel: string; account: Account };
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function snapshot(patch: Partial<Snapshot> = {}): Snapshot {
  return { status: 'resolved', settledAt, payouts: ['1', '0'], assets: ['101', '202'],
    holdings: [{ ...first }], complete: true, mark: 0.01, ...patch };
}
const receipt: Receipt = { wallet: owner.wallet, conditionId, transactionId, transactionHash: hash,
  state: 'confirmed', amount: '8', outcomeIndex: 0, block: 91, timestamp: settledAt + 60000 };
const cash: Cash = { wallet: owner.wallet, balance: '20', reserved: '2', block: 90 };
const creditedCash: Cash = { ...cash, balance: '28', block: 93 };
const flush = async (fn: () => void = () => {}) => { await act(async () => { fn(); }); };
function checkAccount(claim: Claim, available: string, collectible: string) {
  assert.ok(claim.account, 'Expose the shared account projection used by Wallet and Profile');
  assert.deepEqual([claim.account.available, claim.account.collectible, claim.account.realizedPnl], [available, collectible, '5']);
}
function environment() {
  const disk = new Map<string, string>();
  const storage = { getItem: async (key: string) => disk.get(key) ?? null,
    setItem: async (key: string, value: string) => { disk.set(key, value); } };
  const calls = { sends: [] as string[], reads: [] as string[], checks: [] as string[],
    refresh: [] as string[], focus: [] as string[], beforeSend: [] as string[], beforeWait: [] as string[] };
  const sources = {
    holdings: async (_who: OperationOwner): Promise<Snapshot> => snapshot(),
    cash: async (_who: OperationOwner): Promise<Cash> => ({ ...cash }),
    receipt: async (_who: OperationOwner, _row: OperationAttempt): Promise<Receipt | null> => null,
    wait: async (): Promise<{ transactionHash: string }> => { throw Error('Acknowledgement lost'); },
    send: async () => ({ transactionId, wait: async () => {
      calls.beforeWait.push(disk.get(guard.operationKey(owner)) ?? '');
      return sources.wait();
    } }),
  };
  function boot() {
    const modules: Record<string, unknown> = {
      react: React, './operationGuard': guard, './activityTimeline': timeline, './redeemErrors': errors,
      '@react-native-async-storage/async-storage': storage,
      'expo-router': { useFocusEffect: (effect: React.EffectCallback) => React.useEffect(effect, [effect]) },
      'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
        View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: (s: unknown) => s } },
      '@/components/ui/HoldToConfirm': 'HoldToConfirm',
      '@/theme': { semantic: { text: {} }, tokens: { spacing: {}, fontSize: {}, colors: {} } },
      './navigationSession': { isPolymarketPreviewEnabled: () => true },
    };
    function load(file: string): Record<string, any> {
      const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.React, esModuleInterop: true }, fileName: file,
      }).outputText;
      const exports: Record<string, any> = {};
      runInNewContext(code, { exports, React, AbortController, setTimeout, clearTimeout,
        process: { env: { EXPO_PUBLIC_POLYMARKET_OPERATIONS: '1' } },
        require(name: string) {
          if (Object.hasOwn(modules, name)) return modules[name];
          if (name === './claimRecovery' || name === './claimReads') {
            modules[name] = load(name + '.ts'); return modules[name];
          }
          throw Error('Unexpected dependency in ' + file + ': ' + name);
        },
      }, { filename: file });
      return exports;
    }
    return load('./OperationConfirm.tsx').useOperations;
  }
  async function mount(origin = 'wallet', assetId = '101', useOperations = boot()) {
    let who = owner;
    let root!: ReturnType<typeof create>;
    let result!: { rows?: OperationAttempt[]; claim?: Claim };
    const input = { origin, conditionId, assetId,
      readHoldings: (account: OperationOwner) => { calls.reads.push(account.wallet); return sources.holdings(account); },
      readCash: (account: OperationOwner) => sources.cash(account),
      readReceipt: (account: OperationOwner, row: OperationAttempt) => {
        calls.checks.push([account.wallet, row.transactionId ?? '', row.transactionHash ?? ''].join(':'));
        return sources.receipt(account, row);
      },
      redeem: async (account: OperationOwner, condition: string) => {
        calls.beforeSend.push(disk.get(guard.operationKey(account)) ?? '');
        calls.sends.push(account.wallet + ':' + condition); return sources.send();
      },
      refreshAccount: (account: OperationOwner) => { calls.refresh.push(account.wallet); },
      onDismiss: () => { calls.focus.push(origin + ':' + assetId); },
    };
    function Harness() { result = useOperations(who, input); return null; }
    const render = () => React.createElement(Harness);
    await flush(() => { root = create(render()); });
    return {
      get claim() {
        assert.ok(result.claim, 'Mounted operations must expose the settlement review for the selected holding');
        return result.claim;
      },
      get rows() { return result.rows; },
      switchTo: (next: OperationOwner) => flush(() => { who = next; root.update(render()); }),
      retry: () => flush(() => { result.claim!.retry(); }),
      dispose: () => flush(() => root.unmount()),
    };
  }
  return { boot, mount, calls, sources, storage, disk };
}

test('Verified payout vectors separate unresolved picks, zero awards and asymmetric proceeds', async () => {
  const e = environment();
  let data = snapshot({ status: 'closed', settledAt: undefined, payouts: null, mark: 1 });
  e.sources.holdings = async () => data;
  const view = await e.mount();
  try {
    assert.deepEqual(view.rows, []);
    assert.deepEqual([view.claim.phase, view.claim.gross, view.claim.canConfirm], ['closed', null, false]);
    await flush(view.claim.confirm); assert.equal(e.calls.sends.length, 0);
    for (const status of ['awaiting', 'disputed'] as const) {
      data = snapshot({ status, payouts: null, settledAt: undefined, mark: 1 }); await view.retry();
      assert.deepEqual([view.claim.phase, view.claim.gross, view.claim.canConfirm], [status, null, false]);
    }
    data = snapshot({ payouts: ['0', '1'], holdings: [{ ...first, redeemable: false }], mark: 1 });
    await view.retry();
    assert.deepEqual([view.claim.phase, view.claim.gross, view.claim.net, view.claim.canConfirm], ['loss', '0', '-3', false]);
    data = snapshot({ payouts: ['0.25', '0.75'] }); await view.retry();
    assert.deepEqual([view.claim.phase, view.claim.gross, view.claim.net, view.claim.available], ['split', '2', '-1', '18']);
    assert.equal(view.claim.canConfirm, true);
    data = snapshot(); await view.retry();
    assert.deepEqual([view.claim.phase, view.claim.gross, view.claim.net, view.claim.collectible], ['claimable', '8', '5', '8']);
    assert.equal(view.claim.available, '18'); assert.equal(e.calls.sends.length, 0);
  } finally { await view.dispose(); }
});

test('Two mounted entry points review both legs and compete for one durable condition claim', async () => {
  const e = environment();
  const both = snapshot({ payouts: ['0.25', '0.75'], holdings: [first, second] });
  let data = both; e.sources.holdings = async () => data;
  const hook = e.boot();
  const wallet = await e.mount('wallet', '101', hook), detail = await e.mount('detail', '202', hook);
  const waiting = deferred<{ transactionHash: string }>(); e.sources.wait = () => waiting.promise;
  try {
    for (const v of [wallet, detail]) {
      assert.deepEqual(Array.from(v.claim.scope, p => [p.assetId, p.outcomeIndex, p.shares]).sort(), [['101', 0, '8'], ['202', 1, '4']]);
      assert.equal(v.claim.gross, '5'); assert.equal(v.claim.canConfirm, true);
    }
    for (const patch of [{ wallet: other.wallet }, { assetId: '303' }, { outcomeIndex: 0 },
      { balance: '3' }, { reserved: '1' }, { redeemable: false }]) {
      data = { ...both, holdings: [first, { ...second, ...patch }] }; await wallet.retry();
      assert.equal(wallet.claim.canConfirm, false, JSON.stringify(patch));
    }
    data = { ...both, complete: false }; await wallet.retry(); assert.equal(wallet.claim.canConfirm, false);
    data = both; await wallet.retry(); const outdated = wallet.claim.confirm;
    data = { ...both, holdings: [first, { ...second, reserved: '1' }] };
    await flush(outdated); assert.equal(e.calls.sends.length, 0, 'Recheck the affected sibling at confirmation');
    data = both; await wallet.retry(); await detail.retry();
    assert.ok(wallet.claim.canConfirm && detail.claim.canConfirm);
    const a = wallet.claim.confirm, b = detail.claim.confirm;
    await flush(() => { a(); b(); a(); });
    assert.deepEqual(e.calls.sends, [owner.wallet + ':' + conditionId]);
    const pending = JSON.parse(e.calls.beforeSend[0]).rows[0];
    assert.deepEqual([pending.kind, pending.subject, pending.state], ['claim', conditionId, 'pending']);
    assert.equal(JSON.parse(e.calls.beforeWait[0]).rows[0].transactionId, transactionId);
    assert.equal(wallet.claim.canConfirm, false); assert.equal(detail.claim.canConfirm, false);
  } finally {
    await flush(() => waiting.resolve({ transactionHash: hash }));
    await wallet.dispose(); await detail.dispose();
  }
});

test('Restart recovers the original acknowledgement once and isolates reversal and wallet changes', async () => {
  const e = environment(); const original = await e.mount();
  try {
    assert.equal(original.claim.canConfirm, true); await flush(original.claim.confirm);
    assert.equal(original.claim.phase, 'submitted'); assert.equal(original.claim.canConfirm, false);
    await original.retry(); assert.equal(e.calls.sends.length, 1);
  } finally { await original.dispose(); }
  const saved = await guard.readOperationJournal(e.storage, owner);
  assert.equal(saved.length, 1); assert.equal(saved[0].transactionId, transactionId);
  const answer = deferred<Receipt | null>(); e.sources.receipt = () => answer.promise;
  const restartChecks = e.calls.checks.length; const restored = await e.mount('detail');
  try {
    const fresh = e.calls.checks.slice(restartChecks);
    assert.ok(fresh.some(value => value.startsWith(owner.wallet + ':' + transactionId + ':')), 'Fresh lookup must use the saved wallet and reference');
    assert.equal(restored.claim.canConfirm, false);
    await flush(() => answer.resolve(receipt)); assert.equal(restored.claim.phase, 'confirmed');
    e.sources.cash = async () => creditedCash; await restored.retry(); await restored.retry();
    assert.deepEqual([restored.claim.phase, restored.claim.available, restored.claim.collectible], ['credited', '26', '0']);
    assert.equal(restored.claim.transactionHash, hash); checkAccount(restored.claim, '26', '0');
    await flush(restored.claim.confirm);
  } finally { await restored.dispose(); }
  const again = await e.mount('profile');
  try {
    assert.equal(again.claim.phase, 'credited'); assert.equal(again.claim.canConfirm, false);
    await again.retry(); await flush(again.claim.confirm); checkAccount(again.claim, '26', '0');
    assert.deepEqual(e.calls.sends, [owner.wallet + ':' + conditionId]);
    const rows = await guard.readOperationJournal(e.storage, owner);
    assert.equal(rows.length, 1); assert.equal(rows[0].id, saved[0].id);
    assert.equal(rows[0].transactionHash, hash); assert.equal(rows[0].state, 'completed');
  } finally { await again.dispose(); }
  const r = environment(); const reversalId = 'relay-924', reversalHash = '0x' + 'c'.repeat(64);
  r.sources.send = async () => ({ transactionId: reversalId, wait: r.sources.wait });
  const before = await r.mount();
  try { await flush(before.claim.confirm); } finally { await before.dispose(); }
  const late = deferred<Receipt | null>(); r.sources.receipt = () => late.promise;
  const switched = await r.mount();
  const reversal: Receipt = { ...receipt, transactionId: reversalId, transactionHash: reversalHash, state: 'reverted', amount: '0' };
  try {
    assert.equal(switched.claim.canConfirm, false);
    r.sources.holdings = async () => snapshot({ holdings: [] });
    r.sources.cash = async () => ({ ...cash, wallet: other.wallet, balance: '7' });
    await switched.switchTo(other); await flush(() => late.resolve(reversal));
    assert.deepEqual([switched.claim.readState, switched.claim.transactionHash, switched.claim.gross], ['empty', undefined, null]);
    assert.deepEqual(await guard.readOperationJournal(r.storage, other), []);
    assert.equal((await guard.readOperationJournal(r.storage, owner))[0].state, 'pending');
    r.sources.holdings = async () => snapshot(); r.sources.cash = async () => cash; r.sources.receipt = async () => reversal;
    await switched.switchTo(owner); await switched.retry();
    assert.equal(r.calls.sends.length, 1); assert.equal(switched.claim.canConfirm, true);
    r.sources.send = async () => { throw Error('Transport lost before handle'); };
    r.sources.receipt = async () => null; await flush(switched.claim.confirm);
    assert.equal(r.calls.sends.length, 2); assert.equal(switched.claim.canConfirm, false);
  } finally { await switched.dispose(); }
  const uncertain = await r.mount();
  try {
    assert.equal(uncertain.claim.phase, 'submitted'); await uncertain.retry(); await flush(uncertain.claim.confirm);
    assert.equal(uncertain.claim.canConfirm, false); assert.equal(r.calls.sends.length, 2);
  } finally { await uncertain.dispose(); }
});

test('Wallet and Profile converge on one dated settlement and reject unrelated receipt evidence', async () => {
  const wrong = environment(); const wrongHash = '0x' + 'd'.repeat(64), wrongId = 'relay-306';
  wrong.sources.send = async () => ({ transactionId: wrongId, wait: async () => ({ transactionHash: wrongHash }) });
  const mismatch = await wrong.mount();
  try {
    assert.equal(mismatch.claim.canConfirm, true); await flush(mismatch.claim.confirm);
    wrong.sources.cash = async () => creditedCash;
    wrong.sources.receipt = async () => ({ ...receipt, transactionId: wrongId, transactionHash: wrongHash, outcomeIndex: 1 });
    const prior = wrong.calls.checks.length; await mismatch.retry();
    assert.ok(wrong.calls.checks.length > prior);
    assert.notEqual(mismatch.claim.phase, 'credited'); assert.equal(mismatch.claim.canConfirm, false);
    assert.notEqual((await guard.readOperationJournal(wrong.storage, owner))[0].state, 'completed');
    assert.equal(wrong.calls.sends.length, 1);
  } finally { await mismatch.dispose(); }
  const e = environment(); e.sources.wait = async () => ({ transactionHash: hash });
  const hook = e.boot();
  const view = await e.mount('wallet', '101', hook), profile = await e.mount('profile', '101', hook);
  try {
    assert.equal(view.claim.settledAt, settledAt); checkAccount(view.claim, '18', '8');
    await flush(view.claim.confirm);
    e.sources.receipt = async () => receipt; e.sources.cash = async () => ({ ...cash, block: 92 });
    await view.retry();
    assert.deepEqual([view.claim.phase, view.claim.available, view.claim.canConfirm], ['confirmed', '18', false]);
    e.sources.cash = async () => creditedCash; await view.retry(); await profile.retry();
    e.sources.cash = async () => ({ ...creditedCash, block: 94 }); await view.retry(); await profile.retry();
    for (const v of [view, profile]) {
      assert.deepEqual([v.claim.phase, v.claim.available, v.claim.collectible, v.claim.net], ['credited', '26', '0', '5']);
      assert.equal(v.claim.transactionHash, hash); assert.equal(v.claim.settledAt, settledAt);
      checkAccount(v.claim, '26', '0'); assert.equal(v.claim.canConfirm, false);
    }
    assert.equal(e.calls.sends.length, 1); assert.ok(e.calls.refresh.includes(owner.wallet));
    const attempts = await guard.readOperationJournal(e.storage, owner);
    assert.equal(attempts.length, 1); assert.equal(attempts[0].transactionHash, hash);
    const activity = { type: 'REDEEM', isCombo: false, wallet: owner.wallet, conditionId,
      outcomeIndex: 0, transactionHash: hash, timestamp: receipt.timestamp, amount: '8', outcome: 'North' };
    const closed = { ...first, status: 'CLOSED', lastEventAt: settledAt, title: 'Result', realizedPnl: '5' };
    const sources = { activity: [activity, { ...activity }], trades: [], moves: [], attempts, closed: [closed], orders: [] };
    const rows = timeline.buildTimeline(owner, sources as unknown as timeline.HistorySources).items;
    const summaryId = 'closed:' + timeline.closedKey(closed as unknown as Parameters<typeof timeline.closedKey>[0]);
    const economic = rows.filter(r => !(r.id === summaryId && r.conditionId === conditionId && r.assetId === first.assetId &&
      r.amount == null && r.gross == null && !r.redemption && !r.attempt && !r.transactionHash && !r.fills.length));
    assert.equal(economic.length, 1, 'No additional settlement, claim, cash or profit entry under another identity');
    assert.ok(rows.length <= 2, 'At most one separate noncash holding summary');
    const paid = economic[0]; assert.equal(paid.at, settledAt); assert.equal(paid.transactionHash, hash);
    assert.equal(paid.attempt?.id, attempts[0].id); assert.equal(paid.redemption?.timestamp, receipt.timestamp);
    assert.equal(paid.amount, '8'); assert.equal(rows.reduce((sum, row) => sum + Number(row.amount ?? 0), 0), 8);
  } finally { await view.dispose(); await profile.dispose(); }
});

test('Read recovery retains the selected pick and dismissal retires stale controls and replies', async () => {
  const e = environment(); const initial = deferred<Snapshot>(); e.sources.holdings = () => initial.promise;
  const view = await e.mount('detail'); const late = deferred<Snapshot>();
  try {
    assert.equal(view.claim.readState, 'loading'); await flush(() => initial.reject(Error('Read failed')));
    assert.equal(view.claim.readState, 'failed'); assert.match(view.claim.retryLabel, /retry|refresh/i);
    e.sources.holdings = async () => snapshot({ holdings: [] }); await view.retry(); assert.equal(view.claim.readState, 'empty');
    e.sources.holdings = async () => snapshot(); await view.retry();
    assert.equal(view.claim.readState, 'ready'); const oldConfirm = view.claim.confirm;
    e.sources.cash = async () => { throw Error('Balance unavailable'); }; await view.retry();
    assert.deepEqual([view.claim.readState, view.claim.assetId, view.claim.gross, view.claim.canConfirm], ['stale', '101', '8', false]);
    await flush(oldConfirm); assert.equal(e.calls.sends.length, 0);
    e.sources.cash = async () => cash; await view.retry(); assert.equal(view.claim.canConfirm, true);
    const confirm = view.claim.confirm; e.sources.holdings = () => late.promise; await view.retry();
    assert.equal(view.claim.assetId, '101'); assert.equal(view.claim.canConfirm, false);
    assert.match(view.claim.closeLabel, /close|back|dismiss/i);
    await flush(view.claim.dismiss); assert.deepEqual(e.calls.focus, ['detail:101']); await flush(confirm);
  } finally { await view.dispose(); }
  await flush(() => late.resolve(snapshot()));
  assert.deepEqual(e.calls.focus, ['detail:101']); assert.deepEqual(e.calls.sends, []);
  assert.deepEqual(e.calls.refresh, []); assert.equal(e.disk.size, 0);
});