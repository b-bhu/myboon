/**
 * moveSliderCopy tests (issue #815) — one test per acceptance item, from a
 * fixed quote: the cross-chain route line, the same-chain line, the fee split
 * (with the missing `appUsd` case), and the loading / error / quoted states.
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/move-slider-copy.test.ts
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import type { WalletMoveQuote } from '@myboon/shared/wallet-move';
import { moveChainName, moveSliderCopy } from './move-slider-copy';

const SOLANA_CHAIN_ID = 792703809;
const BASE_CHAIN_ID = 8453;

const SOLANA_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

function quoteFixture(feeOverrides?: Partial<WalletMoveQuote['fees']>, quoteOverrides?: Partial<WalletMoveQuote>): WalletMoveQuote {
  return {
    requestId: '0xquote-815',
    source: { chainId: SOLANA_CHAIN_ID, currency: SOLANA_USDC, amount: '60000000', amountUsd: '60' },
    destination: { chainId: BASE_CHAIN_ID, currency: BASE_USDC, amount: '59.87', amountUsd: '59.87' },
    fees: { executionUsd: '0.10', appUsd: '0.02', swapUsd: '0.01', ...feeOverrides },
    timeEstimateSeconds: 12,
    step: { kind: 'relay-v1' },
    ...quoteOverrides,
  };
}

// Issue #815: the idle Move slider names the route, the fees and the time.
test('quoted Solana → Base: route, fees sum and time on the small line, swipe action on the strong line', () => {
  const copy = moveSliderCopy('quoted', quoteFixture());
  assert.equal(copy.small, 'Solana → Base · $0.13 fees · ~12 s');
  assert.equal(copy.strong, 'Swipe to move $60.00 → ≈$59.87');
  assert.equal(copy.off, false);
  assert.equal(copy.retryOnTap, false);
  // The verb renames only for an app prefill (#820); the helper takes it now.
  assert.equal(moveSliderCopy('quoted', quoteFixture(), 'deposit').strong, 'Swipe to deposit $60.00 → ≈$59.87');
});

// On the same chain there is no arrow: just the chain's name.
test('quoted same-chain: the small line opens with the chain name alone', () => {
  const copy = moveSliderCopy('quoted', quoteFixture(undefined, { destination: { chainId: SOLANA_CHAIN_ID, currency: SOLANA_USDC, amount: '59.87', amountUsd: '59.87' } }));
  assert.equal(copy.small, 'Solana · $0.13 fees · ~12 s');
  // A chain outside the launch scope keeps a plain fallback until it has a name.
  assert.equal(moveChainName(8453), 'Base');
  assert.equal(moveChainName(137), 'Chain 137');
});

// The i toggle's parts are execution, app and swap; a missing appUsd reads $0.00.
test('fee split: execution, app and swap as usd, missing appUsd as $0.00, fees grouped', () => {
  const copy = moveSliderCopy('quoted', quoteFixture());
  assert.deepEqual(copy.feeSplit, { execution: '$0.10', app: '$0.02', swap: '$0.01' });

  const withoutApp = moveSliderCopy('quoted', quoteFixture({ appUsd: undefined }));
  assert.equal(withoutApp.small, 'Solana → Base · $0.11 fees · ~12 s');
  assert.deepEqual(withoutApp.feeSplit, { execution: '$0.10', app: '$0.00', swap: '$0.01' });

  const big = moveSliderCopy('quoted', quoteFixture({ executionUsd: '1234.56' }));
  assert.equal(big.small.startsWith('Solana → Base · $1,234.59 fees'), true);
});

// Loading and error keep the slider off; only a quoted move can swipe.
test('statuses: loading asks for a quote, error offers a retry tap, nothing to quote stays off', () => {
  assert.deepEqual(moveSliderCopy('loading', null), {
    small: 'Getting a quote',
    strong: '',
    feeSplit: null,
    off: true,
    retryOnTap: false,
  });
  assert.deepEqual(moveSliderCopy('error', null), {
    small: 'Quote failed',
    strong: '',
    feeSplit: null,
    off: true,
    retryOnTap: true,
  });
  // Quoted is the only swipeable status.
  assert.deepEqual(moveSliderCopy('quoted', quoteFixture()).off, false);
  // No quote yet (idle, or route_not_supported whose answer is #819's):
  // off, without a price line.
  const noQuote = moveSliderCopy('idle', null);
  assert.equal(noQuote.off, true);
  assert.equal(noQuote.retryOnTap, false);
  assert.equal(noQuote.feeSplit, null);
});
