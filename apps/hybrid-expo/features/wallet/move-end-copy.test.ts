/**
 * moveEndCopy tests (issue #818) — one test per acceptance item, from the
 * last polled status (#817's answer shape) plus the fixed quote: the done
 * receipt with fees and the "2m 07s" elapsed, the failed step line ("money is
 * safe" for a Relay refund, "refund failed" when the refund itself failed)
 * and the retry described as a fresh-quote action, never a re-sign.
 *
 * The quote fixture carries base-unit leg amounts like the API's own
 * (packages/api/src/wallet-move/quote.test.ts): USDC's 6 decimals on both
 * launch legs, so 60 USDC in reads `60000000` and returns `59870000`.
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/move-end-copy.test.ts
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { WalletMoveQuote, WalletMoveRelayStatus, WalletMoveStatus } from '@myboon/shared/wallet-move';

import { formatMoveTook, moveEndCopy } from './move-end-copy';

const SOLANA_CHAIN_ID = 792703809;
const BASE_CHAIN_ID = 8453;
const SOLANA_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

const TWO_STEPS = [{ item: 1 }, { item: 2 }] as const;

function quoteFixture(overrides?: Partial<WalletMoveQuote>): WalletMoveQuote {
  return {
    requestId: '0xquote-818',
    source: { chainId: SOLANA_CHAIN_ID, currency: SOLANA_USDC, amount: '60000000', amountUsd: '60.000000' },
    destination: { chainId: BASE_CHAIN_ID, currency: BASE_USDC, amount: '59870000', amountUsd: '59.870000' },
    fees: { executionUsd: '0.10', appUsd: '0.02', swapUsd: '0.01' },
    timeEstimateSeconds: 12,
    step: [...TWO_STEPS],
    ...overrides,
  };
}

/** A status whose `relayStatus`, `state` and `final` the test sets; the rest is the API's shape. */
function statusFixture(relayStatus: WalletMoveRelayStatus, overrides?: Partial<WalletMoveStatus>): WalletMoveStatus {
  return {
    requestId: '0xquote-818',
    state: 'pending',
    relayStatus,
    final: false,
    txHashes: [],
    ...overrides,
  };
}

// Issue #818, done: the green receipt slider's two lines — #815's fee sum and
// the mock's "2m 07s" elapsed form over "+{received} USDC in {destination}".
test('done: receipt lines with the #815 fee sum and the 2m 07s elapsed form', () => {
  const status = statusFixture('success', { state: 'done', final: true });
  const copy = moveEndCopy(status, quoteFixture(), 127_000);
  // The whole end shape: green receipt lines, the chips' pieces, no retry.
  assert.deepEqual(copy, {
    kind: 'done',
    small: 'Done · $0.13 fees · took 2m 07s',
    // 59 870 000 base units at USDC's 6 decimals, shown for display.
    strong: '+59.87 USDC in Base',
    receipt: { sent: '60', got: '59.87 USDC' },
    retry: null,
  });
});

// Under one minute the mock still shows whole minutes: "0m 07s".
test('done: under a minute reads 0m with a zero-padded second count', () => {
  const copy = moveEndCopy(statusFixture('success', { state: 'done', final: true }), quoteFixture(), 7_000);
  assert.equal(copy?.small, 'Done · $0.13 fees · took 0m 07s');
  assert.deepEqual(formatMoveTook(60_000), '1m 00s');
  assert.deepEqual(formatMoveTook(0), '0m 00s');
});

// The receipt line replaces the chips (mock frame "Done (receipt)").
test('done: the receipt pieces are the amounts the chips line shows', () => {
  const copy = moveEndCopy(statusFixture('success', { state: 'done', final: true }), quoteFixture(), 127_000);
  assert.deepEqual(copy?.receipt, { sent: '60', got: '59.87 USDC' });
  // The destination chain's name sits on the strong line; Solana keeps its own.
  const toSolana = moveEndCopy(
    statusFixture('success', { state: 'done', final: true }),
    quoteFixture({ destination: { chainId: SOLANA_CHAIN_ID, currency: SOLANA_USDC, amount: '59870000', amountUsd: '59.87' } }),
    127_000,
  );
  assert.equal(toSolana?.strong, '+59.87 USDC in Solana');
});

// Issue #818, failed refund: the last known step, and the money is safe.
test('refund: Step n of N failed · money is safe, and the tap asks for a fresh quote', () => {
  const status = statusFixture('refund', { state: 'failed', final: true });
  const copy = moveEndCopy(status, quoteFixture(), 120_000);
  assert.equal(copy?.kind, 'failed');
  assert.equal(copy?.small, 'Step 2 of 2 failed · money is safe');
  assert.equal(copy?.strong, 'Tap to retry step 2');
  assert.deepEqual(copy?.retry, { type: 'fresh-quote' });
  assert.equal(copy?.receipt, null);
  // The quote's step count is the N; without one the mapping falls back to 2.
  const quoteless = moveEndCopy(status, null, 120_000);
  assert.equal(quoteless?.small, 'Step 2 of 2 failed · money is safe');
});

// A failed refund must not claim the money is safe — that is the decision.
test('refundFailReason: refund failed on the small line, never money is safe', () => {
  const status = statusFixture('failure', {
    state: 'failed',
    final: true,
    refundFailReason: 'the refund transfer failed; the funds stay with the solver',
  });
  const copy = moveEndCopy(status, quoteFixture(), 120_000);
  assert.equal(copy?.small, 'Step 2 of 2 failed · refund failed');
  assert.equal(copy?.small.includes('money is safe'), false);
  // The retry is still the fresh-quote action (the owner decision, option B).
  assert.deepEqual(copy?.retry, { type: 'fresh-quote' });
});

// Only an end state copies: a pending status is the poller's business (#817).
test('non-final and pending statuses are not an end: null', () => {
  assert.equal(moveEndCopy(statusFixture('submitted', { state: 'pending', final: false }), quoteFixture(), 120_000), null);
  // A final flag without a final state cannot render an end either.
  assert.equal(moveEndCopy(statusFixture('pending', { state: 'pending', final: true }), quoteFixture(), 120_000), null);
  // The done receipt without its quote has no fees or receive amount to show.
  assert.equal(moveEndCopy(statusFixture('success', { state: 'done', final: true }), null, 120_000), null);
});
