import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { createMeteoraRecoveryCoordinator } from './meteora.recovery';

test('Positions recovers on entry and after Manage without sending or clearing a hold automatically', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { outputText } = ts.transpileModule(readFileSync(new URL('./use-positions-recovery.native.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  });
  let checks = 0, releases = 0, updates = 0;
  let confirm!: () => Promise<void>;
  let keepChecking!: () => void;
  let message = '';
  const timers = new Map<number, () => void>();
  const transaction = { intentId: 'id', action: 'claim', resourceAddress: 'position', totalSteps: 1, steps: [] };
  const syncing = { ...transaction, status: 'confirmed_syncing', steps: [{ status: 'confirmed' }] };
  const mocks: Record<string, unknown> = {
    react: React, '@/theme': { semantic: { text: {} } },
    'react-native': { Text: 'Text', Pressable: 'Button', View: 'View',
      Alert: { alert(_title: string, body: string, choices: { onPress: typeof confirm }[]) {
        message = body;
        keepChecking = choices[0].onPress;
        confirm = choices[1].onPress;
      } } },
    '@/features/perps/pacific.config': { PACIFIC_ENV: 'mainnet' },
    '@/features/wallet/wallet.refresh': { notifyWalletDataChanged() { updates++; } },
    './meteora.position-sdk.native': { positionSdk: { clearPoolCache() {} } },
    './meteora.position-sync': {},
    './meteora.network': { assertMeteoraWalletNetwork() {} },
    './use-meteora-sheet': { useMeteoraSheet: () => ({ visible: true }) },
    './meteora.execution': {
      createNativeMeteoraPendingStorage: () => ({}),
      createMeteoraPendingStore: () => ({ findActive: async () => releases ? null : transaction }),
      createMeteoraExecutionController: () => ({
        recover: async () => ++checks === 1 ? { status: 'complete' } :
          checks === 2 ? { status: 'confirmation_unknown', pending: transaction } : { status: 'confirmed_syncing', pending: syncing },
        canReviewHandoff: async () => true,
        releaseReviewedHandoff: async () => { releases++; return true; },
      }),
    },
  };
  const loaded = {} as { usePositionsRecovery: (wallet: string, manage: boolean) => { blocked: boolean; notice: React.ReactNode } };
  runInNewContext(outputText, { React, exports: loaded, require: (name: string) => mocks[name],
    setTimeout(run: () => void, delay: number) { timers.set(delay, run); return delay; },
    clearTimeout(delay: number) { timers.delete(delay); },
  });
  let blocked = true;
  function Screen({ manage }: { manage: boolean }) {
    const state = loaded.usePositionsRecovery('wallet', manage);
    blocked = state.blocked;
    return state.notice;
  }
  let tree!: ReactTestRenderer;
  await act(() => { tree = create(React.createElement(Screen, { manage: false })); });
  assert.equal(blocked, false);
  assert.equal(updates, 1);
  await act(() => tree.update(React.createElement(Screen, { manage: true })));
  assert.equal(checks, 1);
  await act(() => tree.update(React.createElement(Screen, { manage: false })));
  assert.equal(checks, 2);
  assert.equal(blocked, true);
  await act(() => tree.root.findByType('Button' as never).props.onPress());
  assert.equal(releases, 0);
  assert.match(message, /expired/);
  await act(() => keepChecking());
  assert.equal(checks, 3);
  assert.equal(blocked, true);
  assert.ok(timers.has(2000));
  await act(() => { timers.get(2000)!(); timers.delete(2000); });
  assert.equal(checks, 4);
  assert.equal(releases, 0);
  assert.ok(timers.has(5000));
  await act(() => tree.root.findByType('Button' as never).props.onPress());
  assert.equal(timers.size, 0);
  assert.match(message, /Every transaction finalized/);
  assert.doesNotMatch(message, /expired/);
  await act(async () => confirm());
  assert.equal(releases, 1);
  assert.equal(blocked, false);
  assert.equal(updates, 2);
  await act(() => tree.unmount());
});

function fixture() {
  const timers: { run: () => void; cancelled: boolean }[] = [];
  const coordinator = createMeteoraRecoveryCoordinator((run) => {
    const timer = { run, cancelled: false };
    timers.push(timer);
    return () => { timer.cancelled = true; };
  });
  coordinator.setScope('pool-a:wallet-a');
  return { coordinator, timers };
}

test('an empty initial lookup does not block recovery after submitted or syncing execution', () => {
  for (const result of ['submitted', 'syncing', 'partial']) {
    const { coordinator } = fixture();
    assert.ok(coordinator.beginAttempt());
    // The initial adapter lookup resolved null while the screen stayed mounted.
    assert.equal(coordinator.beginAttempt(), null);
    const execution = coordinator.beginExecution();
    assert.equal(coordinator.beginAttempt(), null, 'never recover during the wallet flow');
    assert.equal(execution.finish(result), true);
    assert.ok(coordinator.beginAttempt(), 'the same mounted screen can now recover its new pending record');
  }
});

test('a delayed recovery callback cannot replace a newer execution state', async () => {
  const { coordinator } = fixture();
  const initial = coordinator.beginAttempt()!;
  let resolve!: () => void;
  const delayed = new Promise<void>((done) => { resolve = done; });
  let state = 'editing';
  const oldCallback = delayed.then(() => {
    if (initial.isCurrent()) state = 'old-confirming';
  });
  const execution = coordinator.beginExecution();
  state = 'awaiting-wallet';
  execution.finish('submitted');
  state = 'submitted';
  resolve();
  await oldCallback;
  assert.equal(state, 'submitted');
  assert.equal(initial.isCurrent(), false, 'stays stale after execution ends');
  assert.ok(coordinator.beginAttempt());
});

test('pending retries release the attempt and run only in the same wallet and pool generation', () => {
  const { coordinator, timers } = fixture();
  let reruns = 0;
  const attempt = coordinator.beginAttempt()!;
  attempt.retry(() => { reruns += 1; });
  timers[0].run();
  assert.equal(reruns, 1);
  const next = coordinator.beginAttempt()!;
  next.retry(() => { reruns += 1; });
  coordinator.setScope('pool-b:wallet-a');
  coordinator.setScope('pool-a:wallet-a');
  timers[1].run();
  assert.equal(reruns, 1, 'returning to the same scope does not revive its old timer');
  assert.ok(coordinator.beginAttempt());
});

test('scope changes, unmount cleanup, and a new execution cancel old callbacks and retry timers', () => {
  for (const action of ['wallet', 'pool', 'unmount', 'execution']) {
    const { coordinator, timers } = fixture();
    const attempt = coordinator.beginAttempt()!;
    let reruns = 0;
    attempt.retry(() => { reruns += 1; });
    if (action === 'wallet') coordinator.setScope('pool-a:wallet-b');
    if (action === 'pool') coordinator.setScope('pool-b:wallet-a');
    if (action === 'unmount') attempt.cancel();
    if (action === 'execution') coordinator.beginExecution();
    assert.equal(attempt.isCurrent(), false);
    timers[0].run(); // Even a queued timer firing after cleanup must be harmless.
    assert.equal(reruns, 0);
    if (action === 'unmount') assert.equal(timers[0].cancelled, true);
  }
});

test('cancelled in-flight lookups can restart, while terminal execution needs no new recovery', () => {
  const { coordinator } = fixture();
  coordinator.beginAttempt()!.cancel();
  assert.ok(coordinator.beginAttempt(), 'dependency cleanup cannot strand an unfinished lookup');
  for (const result of ['confirmed', 'cancelled', null]) {
    assert.equal(coordinator.beginExecution().finish(result), false);
  }
  const execution = coordinator.beginExecution();
  coordinator.setScope('pool-a:wallet-b');
  assert.equal(execution.isCurrent(), false, 'old-wallet completion cannot update the new wallet UI');
  assert.equal(execution.finish('submitted'), true, 'the new wallet can perform its own initial recovery lookup');
  assert.ok(coordinator.beginAttempt());
});

test('same-scope dependency cleanup restarts a finished pending poll without clearing a newer attempt', () => {
  const { coordinator, timers } = fixture();
  const first = coordinator.beginAttempt()!;
  first.retry(() => {});
  first.cancel(); // e.g. a newer pool/freshness object rerenders the effect.
  assert.equal(timers[0].cancelled, true);
  const second = coordinator.beginAttempt();
  assert.ok(second, 'cleanup must release the pending retry marker');
  first.cancel(); // Delayed cleanup from an older effect cannot release second.
  assert.equal(coordinator.beginAttempt(), null);
  assert.equal(second.isCurrent(), true);
});

test('retry after a failed build checks for a pending signature before another consent', () => {
  const { coordinator } = fixture();
  coordinator.beginAttempt();
  const run = coordinator.beginExecution();
  coordinator.requestRecheck();
  assert.equal(coordinator.beginAttempt(), null);
  run.finish(null);
  coordinator.requestRecheck();
  assert.ok(coordinator.beginAttempt());
});
