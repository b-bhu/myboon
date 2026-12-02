/**
 * move-submit tests (issue #816) — the pure submit function. The signing
 * function is mocked (device testing is Bibhu's, after merge): the signer is
 * called with the quote's untouched step; a confirmed send is the one outcome
 * that carries the Relay request id for #817's poller; a cancelled or failed
 * attempt returns without one.
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/move-submit.test.ts
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { WalletMoveQuote } from '@myboon/shared/wallet-move';
import { submitMoveQuote, type MoveSignOutcome, type MoveStepSigner } from './move-submit';

// The quote's step is Relay's whole steps array, passed through untouched by
// the API (packages/api/src/wallet-move/routes.ts): submitMoveQuote must hand
// exactly this object to the signer.
const STEP = [{ id: 'deposit', kind: 'transaction', items: [{ status: 'incomplete', data: {} }] }];

function quote(): WalletMoveQuote {
  return {
    requestId: '0x17961791284fb43dd6ebce2bfe12efd2d9e69b0e415604aaa47240de09580bd0',
    source: {
      chainId: 792703809,
      currency: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      amount: '2000000',
      amountUsd: '2.000000',
    },
    destination: {
      chainId: 8453,
      currency: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      amount: '1977768',
      amountUsd: '1.977768',
    },
    fees: { executionUsd: '0.0220', swapUsd: '0.000232' },
    timeEstimateSeconds: 12,
    step: STEP,
  };
}

/** Signer stub that records its call and resolves or throws as told. */
function mockSigner(outcome: MoveSignOutcome | Error, calls: unknown[]): MoveStepSigner {
  return async (step) => {
    calls.push(step);
    if (outcome instanceof Error) throw outcome;
    return outcome;
  };
}

test('success: the signer gets the quote\u2019s step and the result keeps the Relay request id', async () => {
  const q = quote();
  const calls: unknown[] = [];
  const result = await submitMoveQuote(q, mockSigner({ ok: true }, calls));
  assert.deepEqual(result, { ok: true, requestId: '0x17961791284fb43dd6ebce2bfe12efd2d9e69b0e415604aaa47240de09580bd0' });
  assert.equal(calls.length, 1);
});

test('the mocked signer is called with the quote\u2019s untouched step', async () => {
  const q = quote();
  const calls: unknown[] = [];
  await submitMoveQuote(q, mockSigner({ ok: true }, calls));
  assert.strictEqual(calls[0], q.step);
});

test('cancel: reason "cancelled" and no request id to keep', async () => {
  const result = await submitMoveQuote(quote(), () => Promise.resolve({ ok: false, reason: 'cancelled' }));
  assert.deepEqual(result, { ok: false, reason: 'cancelled' });
  assert.equal('requestId' in result, false);
});

test('failure: a signing or submit throw is reason "failed" and carries no request id', async () => {
  const result = await submitMoveQuote(quote(), () => Promise.reject(new Error('boom')));
  assert.deepEqual(result, { ok: false, reason: 'failed' });
  assert.equal('requestId' in result, false);
});
