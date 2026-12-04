import assert from 'node:assert/strict';
import test from 'node:test';
import { amountFontSize, exchangeRate, exchangeRateValue, formatBalance, formatTook, minimumReceivedLabel, swapReceiptLine, swapSliderCopy } from './swap.display';
import type { SwapOrderResponse, SwapToken } from './swap.types';

const input: SwapToken = {
  address: 'input',
  symbol: 'IN',
  name: 'Input',
  decimals: 6,
};
const output: SwapToken = {
  address: 'output',
  symbol: 'OUT',
  name: 'Output',
  decimals: 9,
};

test('formatBalance reads atomic values exactly and follows the shared number rule', () => {
  assert.equal(formatBalance(undefined, 6), '—');
  assert.equal(formatBalance('0', 6), '0');
  assert.equal(formatBalance('123456789', 6), '123.4567');
  assert.equal(formatBalance('1', 6), '0.000001');
  assert.equal(formatBalance('2995000000', 9), '2.995');
  assert.equal(formatBalance('123456789012345678901234567890', 6), '123456789012345678901234.5678');
});

test('exchangeRate uses the shared number rule', () => {
  const order = { inputMint: input.address, outputMint: output.address, inAmountAtomic: '1000000', outAmountAtomic: '15083333' } as SwapOrderResponse;
  assert.equal(exchangeRate(order, input, output), '1 IN = 0.01508 OUT');
  assert.equal(exchangeRate(null, input, output), '—');
});

test('exchangeRateValue returns a numeric rate only for the matching pair', () => {
  const order = {
    inputMint: input.address,
    outputMint: output.address,
    inAmountAtomic: '1000000',
    outAmountAtomic: '2000000000',
  } as SwapOrderResponse;

  assert.equal(exchangeRateValue(order, input, output), 2);
  assert.equal(exchangeRateValue(order, output, input), null);
});

test('swapSliderCopy idle shows route, fees and time for a cross-chain swap', () => {
  assert.deepEqual(
    swapSliderCopy({
      state: 'idle',
      route: 'Solana → Base',
      fees: '$0.02',
      time: '~1s',
      action: 'Swipe to swap 1 SOL → 0.42 ETH',
    }),
    { small: 'Solana → Base · $0.02 fees · ~1s', strong: 'Swipe to swap 1 SOL → 0.42 ETH', feeSplit: null },
  );
});

test('swapSliderCopy idle same-chain swap shows the rate instead of fees and time', () => {
  assert.deepEqual(
    swapSliderCopy({
      state: 'idle',
      route: 'Jupiter',
      rate: '1 SOL = 142.3 USDC',
      fees: '$0.01',
      time: '~4s',
      action: 'Swipe to swap 1 SOL → 142.3 USDC',
    }),
    { small: 'Jupiter · 1 SOL = 142.3 USDC', strong: 'Swipe to swap 1 SOL → 142.3 USDC', feeSplit: null },
  );
});

test('swapSliderCopy idle without quote details falls back to the waiting line', () => {
  assert.deepEqual(
    swapSliderCopy({ state: 'idle', action: 'Swipe to swap for 142.3 USDC' }),
    { small: 'Route and fees update with the quote', strong: 'Swipe to swap for 142.3 USDC', feeSplit: null },
  );
});

test('swapSliderCopy idle exposes the fee split for the i button', () => {
  const copy = swapSliderCopy({
    state: 'idle',
    route: 'Solana → Base',
    fees: '$0.02',
    time: '~1s',
    action: 'Swipe to swap 1 SOL → 0.42 ETH',
    feeSplit: { execution: '$0.02', app: '$0.00', swap: '$0.01' },
  });
  assert.equal(copy.feeSplit, 'Exec $0.02 · App $0.00 · Swap $0.01');
});

test('swapSliderCopy pending shows the step and the step label', () => {
  assert.deepEqual(swapSliderCopy({ state: 'pending', step: 2, stepCount: 3, stepLabel: 'Confirm in your wallet' }), {
    small: 'Step 2 of 3',
    strong: 'Confirm in your wallet',
    feeSplit: null,
  });
});

test('swapSliderCopy done shows fees, time and the received amount', () => {
  assert.deepEqual(swapSliderCopy({ state: 'done', fees: '$0.02', time: '4s', received: '142.3 USDC' }), {
    small: 'Done · $0.02 fees · took 4s',
    strong: '+142.3 USDC received',
    feeSplit: null,
  });
});

test('swapSliderCopy failed shows the step and that the money is safe', () => {
  assert.deepEqual(swapSliderCopy({ state: 'failed', step: 2, stepCount: 3 }), {
    small: 'Step 2 of 3 failed · money is safe',
    strong: 'Tap to retry step 2',
    feeSplit: null,
  });
});

test('swapSliderCopy no-route shows the reason and the suggested chain', () => {
  assert.deepEqual(
    swapSliderCopy({ state: 'no-route', reason: 'Ethereum not supported yet', suggestion: 'Base' }),
    {
      small: 'No route · Ethereum not supported yet',
      strong: 'Tap to use Base',
      feeSplit: null,
    },
  );
  assert.deepEqual(swapSliderCopy({ state: 'no-route', reason: 'Ethereum not supported yet' }), {
    small: 'No route · Ethereum not supported yet',
    strong: 'Tap to switch to a supported chain',
    feeSplit: null,
  });
});

test('swapReceiptLine and formatTook build the done-state copy', () => {
  assert.equal(
    swapReceiptLine({ sent: '1 SOL', got: '142.3 USDC', time: '5:31 PM IST' }),
    'Receipt: sent 1 SOL · got 142.3 USDC · 5:31 PM IST',
  );
  assert.equal(formatTook(4200), '4s');
  assert.equal(formatTook(65000), '1m 5s');
  assert.equal(formatTook(null), '—');
  assert.equal(swapSliderCopy({ state: 'done', fees: '~0.00005 SOL', time: formatTook(4000), received: '142.3 USDC' }).small, 'Done · ~0.00005 SOL fees · took 4s');
});

function orderFixture(overrides: Partial<SwapOrderResponse>): SwapOrderResponse {
  return {
    kind: 'quote',
    requestId: 'r',
    inputMint: 'input',
    outputMint: 'output',
    taker: null,
    inAmountAtomic: '1000000',
    outAmountAtomic: '2000000000',
    minimumOutAmountAtomic: '2000000000',
    slippageBps: 50,
    ...overrides,
  } as SwapOrderResponse;
}

test('amountFontSize keeps short amounts at full size and shrinks long ones', () => {
  assert.equal(amountFontSize('0.5'), 34);
  assert.equal(amountFontSize('123456'), 34);
  assert.ok(amountFontSize('1234567890') < amountFontSize('123456789'));
  assert.ok(amountFontSize('123456789012345678') >= 16);
  assert.equal(amountFontSize('123456789012345678901234'), 16);
});

test('minimumReceivedLabel uses the server minimum when it carries a margin', () => {
  const order = orderFixture({ minimumOutAmountAtomic: '1990000000' });
  assert.equal(minimumReceivedLabel(order, 9), '1.99');
  assert.equal(minimumReceivedLabel(orderFixture({ minimumOutAmountAtomic: '4495000' }), 9), '0.004495');
});

test('minimumReceivedLabel applies the quote slippage when a keyless quote has no margin', () => {
  // 2 OUT less 0.5% is 1.99 OUT, rounded down.
  assert.equal(minimumReceivedLabel(orderFixture({ slippageBps: 50 }), 9), '1.99');
});

test('minimumReceivedLabel falls back to the 0.5% Auto default and never shows the full output', () => {
  // No slippage on the quote: 2 OUT less 0.5% is 1.99 OUT, shown as an estimate.
  assert.equal(minimumReceivedLabel(orderFixture({ slippageBps: 0 }), 9), '≈ 1.99');
  assert.equal(minimumReceivedLabel(null, 9), '—');
});
