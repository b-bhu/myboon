import assert from 'node:assert/strict';
import test from 'node:test';
import {
  describeSwapError,
  isNoRouteError,
  plainSwapError,
  SwapExecutionError,
  SwapOrderExpiredError,
  warnSwapError,
} from './swap.errors';

const coded = (code: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(`raw ${code} text`), { code, ...extra });
const sentence = (kind: Parameters<typeof plainSwapError>[0]) => {
  const { reason, action } = plainSwapError(kind);
  return `${reason} ${action}`.trim();
};

test('the kinds read as the sentences in the spec table', () => {
  assert.equal(sentence('price-changed'), 'Price changed. Tap to see the new price.');
  assert.equal(sentence('order-expired'), 'Quote expired. Tap to get a new quote.');
  assert.equal(sentence('slippage'), 'Price moved too much. Nothing was spent. Try again or raise slippage.');
  assert.equal(plainSwapError('no-sol').reason, 'Add a little SOL for network fees.');
  assert.equal(sentence('unavailable'), 'Swaps are unavailable right now. Try again in a minute.');
  assert.equal(plainSwapError('checking').reason, 'Checking your swap…');
  assert.equal(sentence('other'), "This swap couldn't be built. Try a different amount.");
});

test('a closed or rejected wallet popup is quiet, only at the wallet step', () => {
  for (const message of ['User rejected the request.', 'Request declined', 'The user cancelled', 'Popup closed by user']) {
    const result = describeSwapError(new Error(message), 'sign');
    assert.equal(result.kind, 'rejected');
    assert.equal(result.reason, '');
    assert.equal(result.action, '');
  }
  assert.equal(describeSwapError(Object.assign(new Error('x'), { code: 4001 }), 'sign').kind, 'rejected');
  assert.equal(describeSwapError(new Error('Order cancelled upstream'), 'build').kind, 'other');
});

test('checker and simulation refusals become plain kinds, never their own words', () => {
  assert.equal(describeSwapError(coded('SIMULATED_OUTPUT_BELOW_MINIMUM')).kind, 'price-changed');
  assert.equal(describeSwapError(coded('SIMULATION_DATA_UNAVAILABLE')).kind, 'unavailable');
  assert.equal(describeSwapError(coded('SIMULATION_FAILED', { details: { err: { InstructionError: [3, { Custom: 6001 }] } } })).kind, 'slippage');
  assert.equal(describeSwapError(coded('SIMULATION_FAILED', { details: { err: 'InsufficientFundsForFee' } })).kind, 'no-sol');
  assert.equal(describeSwapError(coded('SIMULATION_FAILED', { details: { err: { InstructionError: [0, 'Custom'] } } })).kind, 'other');
  for (const code of ['WRONG_FEE_PAYER', 'UNEXPECTED_REQUIRED_SIGNER', 'UNEXPECTED_WALLET_BALANCE_DECREASE', 'SIMULATED_INPUT_OUTSIDE_BOUNDS', 'SIGNED_TRANSACTION_MISMATCH', 'MALFORMED_TRANSACTION']) {
    const result = describeSwapError(coded(code), 'build');
    assert.equal(result.kind, 'other');
    assert.ok(!/raw|WRONG|MALFORMED/.test(`${result.reason} ${result.action}`));
  }
});

test('server and network failures map to the table', () => {
  assert.equal(describeSwapError(coded('INSUFFICIENT_SOL_FOR_FEES')).kind, 'no-sol');
  for (const code of ['UPSTREAM_UNAVAILABLE', 'UPSTREAM_RATE_LIMITED', 'RATE_LIMITED', 'TRADING_PAUSED', 'NETWORK_ERROR', 'ORDER_UNAVAILABLE', 'NETWORK_FEE_TOO_HIGH'])
    assert.equal(describeSwapError(coded(code)).kind, 'unavailable', code);
  assert.equal(describeSwapError(Object.assign(new Error('boom'), { status: 503 })).kind, 'unavailable');
  assert.equal(describeSwapError(new Error('boom')).kind, 'other');
  assert.equal(describeSwapError('a string').kind, 'other');
  assert.equal(describeSwapError(null).kind, 'other');
});

test('a swap that failed after sending says slippage only for the slippage code', () => {
  assert.equal(describeSwapError(new SwapExecutionError('Price moved beyond the reviewed slippage limit.', 6001), 'send').kind, 'slippage');
  assert.equal(describeSwapError(new SwapExecutionError('The transaction failed on Solana.', null), 'send').kind, 'other');
});

test('no route is only for a quote and only for refusals about the pair or amount', () => {
  assert.equal(isNoRouteError(coded('ORDER_BELOW_MINIMUM')), true);
  const refused = Object.assign(new Error('Jupiter request failed (422).'), { code: 'UPSTREAM_UNAVAILABLE', status: 502 });
  assert.equal(isNoRouteError(refused), true);
  assert.equal(describeSwapError(refused, 'quote').kind, 'no-route');
  assert.equal(describeSwapError(refused, 'build').kind, 'unavailable');
  assert.equal(describeSwapError(coded('UPSTREAM_RATE_LIMITED'), 'quote').kind, 'unavailable');
  assert.equal(isNoRouteError(new Error('Jupiter request failed (503).')), false);
});

test('an order that ran out before signing says the quote expired, not the price changed', () => {
  const expired = describeSwapError(new SwapOrderExpiredError('The order is too close to expiry to sign.'), 'build');
  assert.equal(expired.kind, 'order-expired');
  assert.equal(expired.reason, 'Quote expired.');
  assert.equal(expired.action, 'Tap to get a new quote.');
  assert.equal(expired.retryable, true);
  assert.equal(describeSwapError(coded('ORDER_EXPIRED')).kind, 'order-expired');
  assert.equal(describeSwapError(coded('ORDER_EXPIRED'), 'quote').kind, 'order-expired');
  // The surviving price change keeps today's copy.
  assert.equal(describeSwapError(coded('SIMULATED_OUTPUT_BELOW_MINIMUM')).kind, 'price-changed');
  assert.equal(describeSwapError(coded('PRICE_CHANGED')).kind, 'price-changed');
});

test('raw details go to console.warn only', () => {
  const calls: unknown[][] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => { calls.push(args); };
  try {
    warnSwapError('order', coded('NETWORK_ERROR', { status: 0 }));
  } finally {
    console.warn = original;
  }
  assert.equal(calls.length, 1);
  assert.match(String(calls[0][0]), /order failed/);
  assert.equal((calls[0][1] as { code: string }).code, 'NETWORK_ERROR');
});
