import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import type { UseMeteoraPositionsResult } from '../wallet/app-view/useMeteoraPositions';
import * as positions from '../wallet/app-view/meteora-positions';
import { createPositionSync, positionRefreshDelays } from './meteora.position-sync';

test('hide only the confirmed close across stale pool and wallet reads, including after navigation', () => {
  let time = 0;
  const sync = createPositionSync(() => time);
  const change = { wallet: 'wallet', pool: 'pool', address: 'a' };
  const rows = [{ address: 'a' }, { address: 'b' }];
  sync.confirmed({ ...change, state: 'closed' });
  assert.deepEqual(sync.reconcile('wallet', 'pool', rows), { visible: [rows[1]], pending: true });
  assert.equal(sync.reconcile('wallet', 'pool', [rows[1]!]).pending, false);
  assert.deepEqual(sync.reconcile('wallet', null, rows).visible, [rows[1]]);
  assert.equal(sync.reconcile('another', 'pool', rows).visible, rows);
  assert.equal(sync.reconcile('wallet', 'other', rows).visible, rows);
  time += 120_000;
  assert.equal(sync.reconcile('wallet', 'pool', rows).visible, rows);
});

test('an open waits for a real row and a subsequent close supersedes that expectation', () => {
  const sync = createPositionSync();
  const change = { wallet: 'w', pool: 'p', address: 'new' };
  sync.confirmed({ ...change, state: 'opened' });
  assert.deepEqual(sync.reconcile('w', 'p', []), { visible: [], pending: true });
  assert.equal(sync.reconcile('w', 'p', [{ address: 'new' }]).pending, false);
  sync.confirmed({ ...change, state: 'closed' });
  assert.deepEqual(sync.reconcile('w', 'p', []), { visible: [], pending: false });
});

test('confirmed close notifies detail once and preserves the signature', () => {
  const sync = createPositionSync();
  const signatures: (string | undefined)[] = [];
  const unsubscribe = sync.subscribe(change => signatures.push(change.signature));
  const close = { wallet: 'w', pool: 'p', address: 'x', state: 'closed' as const, signature: 'confirmed' };
  sync.confirmed(close);
  unsubscribe();
  sync.confirmed(close);
  assert.deepEqual(signatures, ['confirmed']);
});

const amounts = (x: string, y = '0', totalUsd = 5) => ({
  x: { amount: x, usd: totalUsd }, y: { amount: y, usd: 0 }, totalUsd,
});
const before = {
  address: 'a', poolAddress: 'p', poolName: 'pool', lowerBinId: 1, upperBinId: 2,
  minPrice: null, maxPrice: null, outOfRange: false, pnlUsd: null, pnlPct: null,
  feeTvl24hPct: null, poolUnclaimedFeesUsd: null,
  balances: amounts('1'), unclaimedFees: amounts('0.001'),
};

test('cached amounts and price-only updates stay pending until the intended token movement', () => {
  const other = { ...before, address: 'b' };
  for (const option of ['add', 'remove', 'claim'] as const) {
    const sync = createPositionSync();
    sync.managed('w', before, option);
    const old = { ...before, balances: amounts('1.000', '0', 7) };
    const fresh = { ...before, ...(
      option === 'claim' ? { unclaimedFees: amounts('0') } :
        { balances: amounts(option === 'add' ? '1.00000000000000001' : '0') }
    ) };
    for (const row of [old, { ...fresh, lowerBinId: 2 }, { ...old, balances: undefined }]) {
      const visible = option === 'claim' ? [{ ...row, unclaimedFees: undefined }, other] : [other];
      assert.deepEqual(sync.reconcile('w', null, [row, other]), { visible, pending: true, updating: true });
    }
    assert.equal(sync.reconcile('w', null, []).pending, true);
    assert.equal(sync.reconcile('w', null, [{ ...fresh, poolAddress: 'other' }]).pending, true);
    assert.equal(sync.reconcile('another', null, [old]).pending, false);
    assert.equal(sync.reconcile('w', 'p', [fresh]).pending, false);
    assert.equal(sync.reconcile('w', null, [fresh]).pending, false);
    assert.equal(sync.reconcile('w', null, [old]).pending, true);
  }
});

test('a swap in the active bin must not acknowledge a deposit or 25% withdrawal', () => {
  const sync = createPositionSync();
  const initial = { ...before, activePrice: 59.99, balances: amounts('0.00572061', '0.777787', 1.12) };
  const swap = { ...initial, balances: amounts('0.00572066', '0.777786', 1.12) };
  sync.managed('w', initial, 'remove', 'sig', { x: '0.001440499', y: '0.194438' });
  assert.equal(sync.reconcile('w', null, [swap]).pending, true);
  const withdrawn = { ...initial, balances: amounts('0.004321536', '0.583315', 0.84) };
  assert.equal(sync.reconcile('w', null, [withdrawn]).pending, false);
  sync.managed('w', initial, 'add', 'sig2', { x: '0', y: '0.5' });
  assert.equal(sync.reconcile('w', null, [swap]).pending, true);
  const deposited = { ...initial, balances: amounts('0.00570', '1.279', 1.62) };
  assert.equal(sync.reconcile('w', null, [deposited]).pending, false);
});

test('fees can be earned and claimed between two zero-fee portfolio reads', () => {
  const sync = createPositionSync();
  const zero = { ...before, unclaimedFees: amounts('0.000000000', '0', 0) };
  sync.managed('w', zero, 'claim');
  assert.deepEqual(sync.reconcile('w', null, [zero]), { visible: [zero], pending: false });
  const lagging = sync.reconcile('w', null, [before]);
  assert.equal(lagging.visible[0]?.balances, before.balances);
  assert.equal(lagging.visible[0]?.unclaimedFees, undefined);
  assert.equal(lagging.pending, true);
});

test('claim hides ambiguous fees but leaves matching liquidity available to manage during catch-up', () => {
  for (const previous of [amounts('0'), amounts('0.001'), undefined]) {
    let time = 0;
    const sync = createPositionSync(() => time);
    const existing = { ...before, activeBinId: 1, activePrice: 1.5, unclaimedFees: previous };
    const accrued = { ...existing, unclaimedFees: amounts('0.002'), poolUnclaimedFeesUsd: 1 };
    sync.managed('w', existing, 'claim');
    for (const pool of [null, 'p']) {
      const waiting = sync.portfolio('w', pool, [accrued], true);
      assert.equal(waiting.pending, true);
      const row = waiting.visible[0]!;
      assert.equal(row.syncing, undefined);
      assert.equal(row.activeBinId, existing.activeBinId);
      assert.equal(row.activePrice, existing.activePrice);
      assert.equal(row.balances, existing.balances);
      assert.equal(row.unclaimedFees, undefined);
      assert.equal(row.poolUnclaimedFeesUsd, null);
      assert.equal(sync.portfolio('w', pool, waiting.visible).visible[0]?.syncing, undefined);
    }
    time = 120_001;
    assert.equal(sync.portfolio('w', null, [accrued]).visible[0]?.unclaimedFees, undefined);
    assert.equal(sync.portfolio('w', null, [{ ...accrued, lowerBinId: -1 }], true).visible[0]?.syncing?.action, 'claim');
    const fresh = sync.portfolio('w', null, [{ ...accrued }], true);
    assert.equal(fresh.pending, false);
    assert.equal(fresh.visible[0]?.unclaimedFees, accrued.unclaimedFees);
    assert.equal(sync.portfolio('w', null, fresh.visible).pending, false);
  }
});

test('missing token baselines require a new complete read after the window, never the held row', () => {
  for (const action of ['add', 'remove'] as const) {
    let time = 0;
    const sync = createPositionSync(() => time);
    sync.managed('w', { ...before, balances: undefined }, action);
    const latest = { ...before, balances: amounts('2') };
    assert.equal(sync.portfolio('w', null, [latest], true).visible[0]?.syncing?.action, action);
    time = 120_001;
    assert.equal(sync.portfolio('w', null, [latest]).visible[0]?.balances, undefined);
    for (const row of [{ ...latest, balances: undefined }, { ...latest, upperBinId: 40 }]) {
      assert.equal(sync.portfolio('w', null, [row], true).visible[0]?.syncing?.action, action);
    }
    const fresh = sync.portfolio('w', null, [{ ...latest }], true);
    assert.equal(fresh.pending, false);
    assert.equal(fresh.visible[0]?.balances, latest.balances);
    assert.equal(sync.portfolio('w', null, fresh.visible).pending, false);

    // With a usable baseline time alone must not approve a stale read.
    sync.managed('w', before, action);
    time += 120_001;
    assert.equal(sync.portfolio('w', null, [{ ...before }], true).visible[0]?.syncing?.action, action);
  }
});

test('close supersedes pending add and suppresses only the matching receipt warning', () => {
  const sync = createPositionSync();
  sync.managed('w', before, 'add');
  sync.managed('w', before, 'close', 'sig');
  assert.ok(sync.wasClosed('w', 'p', 'a'));
  assert.ok(sync.wasClosed('w', 'p'));
  assert.ok(!sync.wasClosed('w'));
  assert.ok(!sync.wasClosed('w', 'p', ''));
  assert.ok(!sync.wasClosed('w', 'other', 'a'));
  assert.ok(!sync.wasClosed('other', 'p', 'a'));
  assert.ok(!sync.wasClosed('w', 'p', 'other'));
  assert.deepEqual(sync.reconcile('w', null, [before]), { visible: [], pending: true });
  assert.deepEqual(sync.reconcile('w', null, []), { visible: [], pending: false });
});

const reviewed: import('./meteora.form').MeteoraPhaseTwoPreview = {
  id: 'preview', walletAddress: 'w', kind: 'position', network: 'mainnet-beta',
  createdAt: '', expiresAt: '', currentPrice: '1', canExecute: true, costs: [], warnings: [],
  minBinId: 1, maxBinId: 2, executableMinPrice: '1.25', executableMaxPrice: '1.5',
  requiredAmountX: '1', requiredAmountY: '0', transactionCount: 1,
};

test('a verified create appears before either feed, with reviewed inputs separate from actual balances', () => {
  const sync = createPositionSync();
  const target = { wallet: 'w', pool: 'p', address: 'a', signature: 'sig' };
  sync.created(target, 'X/Y', { ...reviewed, walletAddress: 'other' });
  assert.deepEqual(sync.portfolio('w', null, []).visible, []);
  sync.created(target, 'X/Y', reviewed);
  for (const pool of [null, 'p']) {
    const result = sync.portfolio('w', pool, []);
    assert.equal(result.pending, true);
    assert.equal(result.visible.length, 1);
    const row = result.visible[0]!;
    assert.deepEqual(row.syncing, { action: 'opened', reviewed: { x: '1', y: '0' } });
    assert.equal(row.address, 'a');
    assert.equal(row.poolName, 'X/Y');
    assert.equal(row.minPrice, 1.25);
    assert.equal(row.balances, undefined);
    assert.equal(row.unclaimedFees, undefined);
    assert.equal(sync.portfolio('w', pool, result.visible).updating, true);
  }
  assert.equal(sync.portfolio('w', 'other', []).visible.length, 0);
  assert.equal(sync.portfolio('other', null, []).visible.length, 0);
  assert.equal(sync.portfolio('w', null, [{ ...before, upperBinId: 3 }], true).updating, true);
  const partial = { ...before, balances: undefined };
  assert.equal(sync.portfolio('w', null, [partial], true).updating, true);
  assert.deepEqual(sync.portfolio('w', 'p', [before], true).visible, [before]);
  assert.deepEqual(sync.portfolio('w', null, [partial], true).visible, [before]);
  assert.deepEqual(sync.portfolio('w', null, [], true).visible, [before]);
  sync.managed('w', before, 'close');
  sync.confirmed({ ...target, state: 'opened' });
  assert.deepEqual(sync.portfolio('w', null, [before]).visible, []);
});

test('managed rows stay visible and distinct from their stale balances across pool and wallet refreshes', () => {
  for (const action of ['add', 'remove', 'claim'] as const) {
    const sync = createPositionSync();
    sync.managed('w', before, action, 'sig', action === 'claim' ? undefined : { x: '1', y: '0' });
    const other = { ...before, address: 'b' };
    for (const rows of [[before, other], [other]]) {
      const result = sync.portfolio('w', null, rows, true);
      assert.equal(result.visible.length, 2);
      const row = result.visible[0]!;
      assert.equal(row.syncing?.action, action === 'claim' && rows.includes(before) ? undefined : action);
      assert.equal(row.address, 'a');
      assert.equal(row.balances, action === 'claim' ? before.balances : undefined);
      assert.equal(row.unclaimedFees, undefined);
      assert.equal(result.visible[1], other);
    }
    const fresh = action === 'claim' ? { ...before, unclaimedFees: amounts('0') }
      : { ...before, balances: amounts(action === 'add' ? '2' : '0') };
    assert.equal(sync.portfolio('w', 'p', [fresh], true).updating, false);
    assert.deepEqual(sync.portfolio('w', null, [before], true).visible, [fresh]);
  }
});

test('a late wallet feed cannot drop confirmed rows, including after a direct pool refresh', () => {
  for (const action of ['opened', 'add', 'remove', 'claim'] as const) {
    let time = 0;
    const sync = createPositionSync(() => time);
    if (action === 'opened') sync.created({ wallet: 'w', pool: 'p', address: 'a' }, 'pool', reviewed);
    else sync.managed('w', before, action);
    const sibling = { ...before, address: 'b' };
    const fresh = { ...before, balances: amounts(action === 'add' ? '2' : '0'), unclaimedFees: amounts('0') };
    const held = sync.portfolio('w', null, [sibling], true);
    assert.deepEqual(sync.missingRows('w', [sibling]).map(row => row.address), ['a']);
    assert.deepEqual(sync.missingRows('other', [sibling]), []);
    time = 120_001;
    const delayed = sync.portfolio('w', null, held.visible);
    assert.equal(delayed.updating, true);
    assert.equal(delayed.visible[0]?.syncing?.action, action);
    assert.equal(delayed.visible[1], sibling);
    assert.equal(sync.portfolio('w', null, [fresh], true, []).visible[0], fresh);
    time += 120_001;
    assert.equal(sync.portfolio('w', null, []).visible[0]?.syncing?.action, action);
    assert.equal(sync.portfolio('w', null, [fresh], true).updating, false);
    time += 120_001;
    assert.equal(sync.hasRecentChange('w'), false);
  }
});

test('a slow or exhausted pool lookup only locks the pending position', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const sync = createPositionSync();
  sync.created({ wallet: 'w', pool: 'p', address: 'a' }, 'pool', reviewed);
  const sibling = { ...before, address: 'b' };
  const payload = { status: 'ok', positions: [sibling], totalPools: 1, hasMore: false };
  const { outputText } = ts.transpileModule(readFileSync(
    new URL('../wallet/app-view/useMeteoraPositions.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const dependencies: Record<string, unknown> = {
    react: React, './meteora-positions': positions,
    '@/features/wallet/wallet.refresh': { subscribeWalletDataChanged: () => undefined },
    '@/features/meteora/meteora.position-sync': { meteoraPositionSync: sync, positionRefreshDelays },
    '@/features/meteora/meteora.all-positions': { fillPositionDetails: async () => { await hold; return [sibling]; } },
    '@/lib/api': { resolveApiBaseUrl: () => 'https://example.invalid',
      fetchWithTimeout: async () => ({ ok: true, status: 200, json: async () => payload }) },
    '@/lib/api-client-session': { apiClientSessionHeaders: () => ({}) },
  };
  const hook = {} as { useMeteoraPositions: (wallet: string, details: boolean) => UseMeteoraPositionsResult };
  const timers: (() => void)[] = [];
  runInNewContext(outputText, {
    exports: hook, require: (name: string) => dependencies[name], AbortController,
    setTimeout: (fn: () => void) => timers.push(fn), clearTimeout: () => {},
  });
  let result!: UseMeteoraPositionsResult;
  function Probe() { result = hook.useMeteoraPositions('w', true); return null; }
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Probe)); });
  try {
    assert.equal(result.loading, false);
    assert.equal(result.positions?.[1], sibling);
    await act(async () => { release(); });
    for (const _ of positionRefreshDelays) await act(async () => { timers.shift()!(); });
    assert.equal(timers.length, 0);
    assert.equal(result.delayed, true);
    assert.equal(result.error, null);
    assert.equal(result.hasMore, false);
    assert.equal(result.positions?.[0]?.syncing?.action, 'opened');
    assert.equal(result.positions?.[1], sibling);
  } finally {
    await act(async () => tree.unmount());
  }
});
