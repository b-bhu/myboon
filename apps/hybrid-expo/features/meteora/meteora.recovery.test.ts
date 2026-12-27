import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';

test('Positions recovers on entry and after Manage without sending or clearing a hold automatically', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const { outputText } = ts.transpileModule(readFileSync(new URL('./use-positions-recovery.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  });
  let checks = 0, releases = 0, updates = 0;
  let confirm!: () => Promise<void>;
  let keepChecking!: () => void;
  let message = '';
  const timers = new Map<number, () => void>();
  const transaction = { intentId: 'id', action: 'claim', resourceAddress: 'position', totalSteps: 1, steps: [] };
  const syncing = { ...transaction, status: 'confirmed_syncing', steps: [{ status: 'confirmed' }] };
  let mixed = false, background = false, resolved = 0;
  let finish!: () => void;
  const inFlight = new Promise(resolve => { finish = () => resolve({ status: 'complete' }); });
  const mocks: Record<string, unknown> = {
    react: React, '@/theme': { semantic: { text: {} } },
    'react-native': { Platform: { OS: 'android' }, Text: 'Text', Pressable: 'Button', View: 'View',
      Alert: { alert(_title: string, body: string, choices: { onPress: typeof confirm }[]) {
        message = body;
        keepChecking = choices[0].onPress;
        confirm = choices[1].onPress;
      } } },
    '@/features/perps/pacific.config': { PACIFIC_ENV: 'mainnet' },
    '@/features/wallet/wallet.refresh': { notifyWalletDataChanged() { updates++; } },
    './meteora.position-sdk.native': { positionSdk: { clearPoolCache() {} } },
    './meteora.position-sync': {},
    './meteora.pending': { isPositionSyncOnly: (record: unknown) => record === syncing },
    './meteora.network': { assertMeteoraWalletNetwork() {} },
    './use-meteora-sheet': { useMeteoraSheet: () => ({ visible: true }) },
    './meteora.execution': {
      createMeteoraPendingStorage: () => ({}),
      createMeteoraPendingStore: () => ({ list: async () => background ? [transaction] : mixed ? [transaction, syncing] : releases ? [] : [transaction] }),
      createMeteoraExecutionController: () => ({
        recover: async (item: unknown) => background ? inFlight : mixed ? { status: 'confirmation_unknown', pending: item } : ++checks === 1 ? { status: 'complete' } :
          checks === 2 ? { status: 'confirmation_unknown', pending: transaction } : { status: 'confirmed_syncing', pending: syncing },
        canReviewHandoff: async (record: unknown) => !mixed || record === syncing,
        releaseReviewedHandoff: async () => { releases++; return true; },
      }),
    },
  };
  const loaded = {} as { usePositionsRecovery: (wallet: string, manage: boolean, onResolved: () => void) => { blocked: boolean; notice: React.ReactNode } };
  runInNewContext(outputText, { React, exports: loaded, require: (name: string) => mocks[name],
    setTimeout(run: () => void, delay: number) { timers.set(delay, run); return delay; },
    clearTimeout(delay: number) { timers.delete(delay); },
  });
  let blocked = true;
  function Screen({ manage }: { manage: boolean }) {
    const state = loaded.usePositionsRecovery('wallet', manage, () => { resolved++; });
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
  assert.equal(blocked, false);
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
  mixed = true;
  await act(() => tree.update(React.createElement(Screen, { manage: true })));
  await act(async () => tree.update(React.createElement(Screen, { manage: false })));
  assert.equal(blocked, true);
  assert.equal(tree.root.findByType('Button' as never).findByType('Text' as never).children.join(''), 'Check again');
  assert.ok(timers.has(2000), 'a sync-only review cannot interrupt wallet recovery');
  background = true;
  await act(() => tree.update(React.createElement(Screen, { manage: true })));
  await act(async () => tree.update(React.createElement(Screen, { manage: false })));
  await act(() => tree.update(React.createElement(Screen, { manage: true })));
  assert.equal(resolved, 1);
  await act(async () => finish());
  assert.equal(resolved, 2, 'terminal receipt reaches its sheet even if polling paused before resolution');
  await act(() => tree.unmount());
});
