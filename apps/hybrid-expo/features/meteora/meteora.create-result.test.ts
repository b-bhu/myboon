import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createResultView } from './meteora.create-result';

const RANGE = { min: 55.89, max: 59.88, text: '55.89 – 59.88' };

function view(input: Partial<Parameters<typeof createResultView>[0]>) {
  return createResultView({
    kind: 'success',
    message: '',
    amounts: [],
    pair: 'SOL / USDC',
    range: null,
    price: null,
    addMode: false,
    ...input,
  });
}

test('create mode success: Position created strip with the one-token amounts and the pair', () => {
  const result = view({ kind: 'success', amounts: ['2.00 USDC'] });
  assert.equal(result.title, 'Position created');
  assert.equal(result.message, '2.00 USDC in SOL / USDC, live now');
  assert.equal(result.buttons, 'view-position');
});

test('create mode success: two-token amounts join with " + "', () => {
  const result = view({ kind: 'success', amounts: ['0.10 SOL', '6.18 USDC'] });
  assert.equal(result.message, '0.10 SOL + 6.18 USDC in SOL / USDC, live now');
});

test('add mode success: Liquidity added strip over the position', () => {
  const result = view({ kind: 'success', amounts: ['2.00 USDC'], addMode: true });
  assert.equal(result.title, 'Liquidity added');
  assert.equal(result.message, '2.00 USDC added to your position in SOL / USDC');
  assert.equal(result.buttons, 'view-position');
});

test('success: the range tag is In range at both edges', () => {
  assert.deepEqual(view({ kind: 'success', range: RANGE, price: 55.89 }).rangeTag, {
    label: 'In range',
    tone: 'up',
  });
  assert.deepEqual(view({ kind: 'success', range: RANGE, price: 59.88 }).rangeTag, {
    label: 'In range',
    tone: 'up',
  });
  assert.deepEqual(view({ kind: 'success', range: RANGE, price: 57.87 }).rangeTag, {
    label: 'In range',
    tone: 'up',
  });
});

test('success: the range tag is Out of range just outside the edges', () => {
  assert.deepEqual(view({ kind: 'success', range: RANGE, price: 55.88 }).rangeTag, {
    label: 'Out of range',
    tone: 'down',
  });
  assert.deepEqual(view({ kind: 'success', range: RANGE, price: 59.89 }).rangeTag, {
    label: 'Out of range',
    tone: 'down',
  });
});

test('success: an unknown price or range leaves the tag out', () => {
  assert.equal(view({ kind: 'success', range: RANGE, price: null }).rangeTag, null);
  assert.equal(view({ kind: 'success', range: null, price: 57.87 }).rangeTag, null);
  assert.equal(view({ kind: 'success' }).rangeTag, null);
});

test('cancelled: fixed Nothing changed copy with Retry and Close, no tag', () => {
  const result = view({ kind: 'cancelled', message: 'whatever the adapter said' });
  assert.equal(result.title, 'Nothing changed');
  assert.equal(result.message, 'You cancelled in your wallet. Your money is safe.');
  assert.equal(result.buttons, 'retry');
  assert.equal(result.rangeTag, null);
});

test('error: Could not finish with the thrown message', () => {
  const result = view({ kind: 'error', message: 'The transaction could not be completed' });
  assert.equal(result.title, 'Could not finish');
  assert.equal(result.message, 'The transaction could not be completed');
  assert.equal(result.buttons, 'retry');
  assert.equal(result.rangeTag, null);
});

test('partial: Partly done with the adapter message and only close-and-check', () => {
  const result = view({ kind: 'partial', message: 'Position created but indexing lagging' });
  assert.equal(result.title, 'Partly done');
  assert.equal(result.message, 'Position created but indexing lagging');
  assert.equal(result.buttons, 'close-and-check');
  assert.equal(result.rangeTag, null);
});

test('only a confirmed, addressable position can open during reconciliation', () => {
  const submitted = view({ kind: 'submitted', message: 'Waiting for the network', canViewConfirmedPosition: true });
  assert.equal(submitted.title, 'Sent, not confirmed yet');
  assert.equal(submitted.message, 'Waiting for the network');
  assert.equal(submitted.buttons, 'close-and-check');
  const syncing = view({ kind: 'syncing', message: 'Waiting for data' });
  assert.equal(syncing.title, 'Confirmed on Solana');
  assert.equal(syncing.buttons, 'close-and-check');
  const opened = view({ kind: 'syncing', amounts: ['0.001 SOL'], canViewConfirmedPosition: true });
  assert.equal(opened.buttons, 'view-position');
  assert.match(opened.message, /0.001 SOL in SOL \/ USDC/);
  assert.equal(opened.rangeTag, null);
});
