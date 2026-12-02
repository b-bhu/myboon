/**
 * move-status behaviour tests (issue #817) — each relay status to its
 * n / N / label, the clamp, the N = 2 fallback for a missing or not-a-list
 * steps entry, and "Still running" past the cap, plus the issue's cadence
 * and cap numbers.
 *
 * The fixture quote carries only `step`: the label reads nothing else on it.
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/move-status.test.ts
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import type { WalletMoveQuote, WalletMoveRelayStatus, WalletMoveStatus } from '@myboon/shared/wallet-move';

import { MOVE_POLL_CAP_MS, MOVE_POLL_INTERVAL_MS, MOVE_POLL_CAP_TICKS, MOVE_STILL_RUNNING, moveStepLabel } from './move-status';

const REQUEST_ID = 'move-request-1';

/** A status whose `relayStatus` and `final` the test sets; the rest is the API's shape. */
function status(relayStatus: WalletMoveRelayStatus, overrides?: Partial<WalletMoveStatus>): WalletMoveStatus {
  return {
    requestId: REQUEST_ID,
    state: 'pending',
    relayStatus,
    final: false,
    txHashes: [],
    ...overrides,
  };
}

const EMPTY_QUOTE_STEPS = { step: [{ item: 1 }, { item: 2 }, { item: 3 }] } as const;
const QUOTE_THREE_STEPS: Pick<WalletMoveQuote, 'step'> = EMPTY_QUOTE_STEPS;
const QUOTE_ONE_STEP: Pick<WalletMoveQuote, 'step'> = { step: [{ item: 1 }] } as const;

test('each relay status maps to its step number, count and sentence-case name', () => {
  assert.deepEqual(moveStepLabel(status('waiting'), QUOTE_THREE_STEPS), { small: 'Step 1 of 3', strong: 'Waiting' });
  assert.deepEqual(moveStepLabel(status('depositing'), QUOTE_THREE_STEPS), { small: 'Step 1 of 3', strong: 'Depositing' });
  assert.deepEqual(moveStepLabel(status('pending'), QUOTE_THREE_STEPS), { small: 'Step 2 of 3', strong: 'Pending' });
  assert.deepEqual(moveStepLabel(status('submitted'), QUOTE_THREE_STEPS), { small: 'Step 2 of 3', strong: 'Submitted' });
  assert.deepEqual(moveStepLabel(status('unknown'), QUOTE_THREE_STEPS), { small: 'Step 2 of 3', strong: 'Unknown' });
  assert.deepEqual(moveStepLabel(status('success', { state: 'done', final: true }), QUOTE_THREE_STEPS), {
    small: 'Step 2 of 3',
    strong: 'Success',
  });
  assert.deepEqual(moveStepLabel(status('refund', { state: 'failed', final: true }), QUOTE_THREE_STEPS), {
    small: 'Step 2 of 3',
    strong: 'Refund',
  });
  assert.deepEqual(moveStepLabel(status('failure', { refundFailReason: 'no-funds' }), QUOTE_THREE_STEPS), {
    small: 'Step 2 of 3',
    strong: 'Failure',
  });
});

test('N is the number of entries in the quote steps', () => {
  assert.equal(moveStepLabel(status('pending'), { step: [1, 2] } as Pick<WalletMoveQuote, 'step'>).small, 'Step 2 of 2');
  assert.equal(moveStepLabel(status('depositing'), QUOTE_THREE_STEPS).small, 'Step 1 of 3');
});

test('a missing or not-a-list steps entry defaults N to 2', () => {
  assert.equal(moveStepLabel(status('waiting'), null).small, 'Step 1 of 2');
  assert.equal(moveStepLabel(status('pending'), null).small, 'Step 2 of 2');
  // A step that is not a list (malformed pass-through) counts as missing.
  assert.equal(moveStepLabel(status('pending'), { step: { not: 'a list' } }).small, 'Step 2 of 2');
  assert.equal(moveStepLabel(status('pending'), { step: undefined }).small, 'Step 2 of 2');
});

test('n clamps to N when it would exceed it', () => {
  assert.equal(moveStepLabel(status('pending'), QUOTE_ONE_STEP).small, 'Step 1 of 1');
  assert.equal(moveStepLabel(status('unknown'), QUOTE_ONE_STEP).small, 'Step 1 of 1');
  assert.equal(moveStepLabel(status('waiting'), QUOTE_ONE_STEP).small, 'Step 1 of 1');
});

test('after the cap the strong line is Still running and the step line stays', () => {
  assert.deepEqual(moveStepLabel(status('pending'), QUOTE_THREE_STEPS, MOVE_POLL_CAP_MS), {
    small: 'Step 2 of 3',
    strong: MOVE_STILL_RUNNING,
  });
  assert.deepEqual(moveStepLabel(status('waiting'), null, MOVE_POLL_CAP_MS), {
    small: 'Step 1 of 2',
    strong: MOVE_STILL_RUNNING,
  });
  // Just before the cap the step name is still on the strong line.
  assert.deepEqual(moveStepLabel(status('pending'), QUOTE_THREE_STEPS, MOVE_POLL_CAP_MS - 1), {
    small: 'Step 2 of 3',
    strong: 'Pending',
  });
});

test('the cadence and cap numbers match the issue', () => {
  assert.equal(MOVE_POLL_INTERVAL_MS, 3_000);
  assert.equal(MOVE_POLL_CAP_MS, 600_000);
  assert.equal(MOVE_POLL_CAP_TICKS, 200);
  assert.equal(MOVE_STILL_RUNNING, 'Still running');
});
