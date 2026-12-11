import assert from 'node:assert/strict';
import test from 'node:test';
import { SwapExecutionError, SwapOrderExpiredError, SwapPriceChangedError } from './swap.errors';
import { AUTO_SLIPPAGE_FLOOR_BPS, autoSlippageFloorBps, shouldRetrySwapBlock } from './swap.slippage';

const coded = (code: string) => Object.assign(new Error(`raw ${code} text`), { code });

test('Auto raises a provider tolerance below the floor by asking for the quote again at 50 bps', () => {
  assert.equal(AUTO_SLIPPAGE_FLOOR_BPS, 50);
  assert.equal(autoSlippageFloorBps(24), 50);
  assert.equal(autoSlippageFloorBps(0), 50);
  assert.equal(autoSlippageFloorBps(49), 50);
});

test('a tolerance at the floor or above stands, and an undefined quote value is left alone', () => {
  assert.equal(autoSlippageFloorBps(50), null);
  assert.equal(autoSlippageFloorBps(300), null);
  assert.equal(autoSlippageFloorBps(5000), null);
  assert.equal(autoSlippageFloorBps(undefined), null);
});

test('a blocked prepare retries once: a price change and a near-expiry order, nothing else', () => {
  // The price moved past what the person saw, in any of its three shapes.
  for (const priceChanged of [new SwapPriceChangedError(), coded('PRICE_CHANGED'), coded('SIMULATED_OUTPUT_BELOW_MINIMUM')])
    assert.equal(shouldRetrySwapBlock(priceChanged, false), true, String((priceChanged as { code?: string }).code ?? ''));

  // An order too close to expiry.
  assert.equal(shouldRetrySwapBlock(new SwapOrderExpiredError(), false), true);
  assert.equal(shouldRetrySwapBlock(coded('ORDER_EXPIRED'), false), true);

  // Everything else is final.
  assert.equal(shouldRetrySwapBlock(coded('UPSTREAM_UNAVAILABLE'), false), false);
  assert.equal(shouldRetrySwapBlock(coded('SIMULATION_DATA_UNAVAILABLE'), false), false);
  assert.equal(shouldRetrySwapBlock(coded('INSUFFICIENT_SOL_FOR_FEES'), false), false);
  assert.equal(shouldRetrySwapBlock(coded('WRONG_FEE_PAYER'), false), false);
  assert.equal(shouldRetrySwapBlock(coded('ORDER_BELOW_MINIMUM'), false), false);
  assert.equal(shouldRetrySwapBlock(new SwapExecutionError('Price moved beyond the reviewed slippage limit.', 6001), false), false);
  assert.equal(shouldRetrySwapBlock(new Error('The order does not match the swap on screen.'), false), false);
  assert.equal(shouldRetrySwapBlock(new Error('boom'), false), false);
  assert.equal(shouldRetrySwapBlock('a string', false), false);
  assert.equal(shouldRetrySwapBlock(null, false), false);
});

test('a second blocked prepare of the same kind never retries: the failure is shown instead', () => {
  assert.equal(shouldRetrySwapBlock(new SwapPriceChangedError(), true), false);
  assert.equal(shouldRetrySwapBlock(new SwapOrderExpiredError(), true), false);
  assert.equal(shouldRetrySwapBlock(coded('SIMULATED_OUTPUT_BELOW_MINIMUM'), true), false);
});
