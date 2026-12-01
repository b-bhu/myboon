/**
 * Pure test for the Move panel's per-side lists (issue #813).
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/move-panel-lists.test.ts
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { movePanelLists } from './move-panel-lists';
import {
  walletSummaryFixture,
  type AppSummary,
  type WalletSummary,
} from '@myboon/shared/wallet-summary';

/** A disconnected or failed slot: no summary, no rows. */
function slot<T>(status: AppSummary<T>['status']): AppSummary<T> {
  return { status, valueUsd: null, summary: null };
}

function summaryWith(overrides: Partial<WalletSummary['apps']>): WalletSummary {
  return { ...walletSummaryFixture, apps: { ...walletSummaryFixture.apps, ...overrides } };
}

test('Solana: Chain rows are the Spot tokens; Apps rows list the ok apps only', () => {
  const summary = summaryWith({
    phoenix: walletSummaryFixture.apps.phoenix,
    // Not-connected and failed apps show nothing in the Apps list.
    pacifica: slot('not_connected'),
    meteora: slot('unavailable'),
  });
  assert.deepEqual(movePanelLists(summary, 'solana'), {
    chainRows: [
      {
        id: 'So11111111111111111111111111111111111111112',
        name: 'SOL',
        iconUri: 'https://example.invalid/icons/sol.png',
      },
      { id: 'ExampleMint111111111111111111111111111111111', name: 'Exam', iconUri: null },
    ],
    appRows: [{ id: 'phoenix', name: 'Phoenix', iconUri: null }],
    address: null,
  });
});

test('Solana: a missing summary or a not-ok Spot leaves the Chain list empty; ok apps still list', () => {
  // Still loading (no summary at all): nothing anywhere.
  assert.deepEqual(movePanelLists(null, 'solana'), { chainRows: [], appRows: [], address: null });
  // Spot failed but Phoenix is fine: Chain empty, Apps shows Phoenix.
  const lists = movePanelLists(
    summaryWith({ spot: slot('unavailable'), pacifica: slot('not_connected'), meteora: slot('unavailable') }),
    'solana',
  );
  assert.deepEqual(lists.chainRows, []);
  assert.deepEqual(lists.appRows, [{ id: 'phoenix', name: 'Phoenix', iconUri: null }]);
});

test('Base: no token or app rows; the EVM address shows when present, nothing when missing', () => {
  assert.deepEqual(movePanelLists(walletSummaryFixture, 'base'), {
    chainRows: [],
    appRows: [],
    address: '0xf70da97812cb96acdf810712aa562c6119a4bd4d',
  });
  assert.deepEqual(
    movePanelLists({ ...walletSummaryFixture, evm: null }, 'base'),
    { chainRows: [], appRows: [], address: null },
  );
  assert.deepEqual(movePanelLists(null, 'base'), { chainRows: [], appRows: [], address: null });
});
