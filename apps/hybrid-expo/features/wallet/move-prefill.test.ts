/**
 * Pure test for the Move panel's prefill input (issue #1049).
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/move-prefill.test.ts
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyMovePrefill, movePrefillVerb, type MovePrefill } from './move-prefill';

/** The prefill arrives from callers, so out-of-scope names can reach the
 * function despite the narrow type. The cast keeps the strings testable. */
function outside(target: string): MovePrefill {
  return { to: target } as MovePrefill;
}

test('applyMovePrefill: each app names its own prefilled side', () => {
  assert.deepEqual(applyMovePrefill({ to: 'phoenix' }), {
    from: null,
    to: { place: { kind: 'app', app: 'phoenix' }, prefilled: true },
  });
  assert.deepEqual(applyMovePrefill({ from: 'polymarket' }), {
    from: { place: { kind: 'app', app: 'polymarket' }, prefilled: true },
    to: null,
  });
  assert.deepEqual(applyMovePrefill({ from: 'pacifica', to: 'polymarket' }), {
    from: { place: { kind: 'app', app: 'pacifica' }, prefilled: true },
    to: { place: { kind: 'app', app: 'polymarket' }, prefilled: true },
  });
});

test('No prefill, and out-of-scope or unknown names, keep both side defaults', () => {
  assert.deepEqual(applyMovePrefill(undefined), { from: null, to: null });
  assert.deepEqual(applyMovePrefill({}), { from: null, to: null });
  assert.deepEqual(applyMovePrefill(outside('meteora')), { from: null, to: null });
  assert.deepEqual(applyMovePrefill(outside('polygon')), { from: null, to: null });
  assert.deepEqual(applyMovePrefill(outside('solana')), { from: null, to: null });
  assert.deepEqual(applyMovePrefill(outside('jupiter')), { from: null, to: null });
});

test('movePrefillVerb: deposit when To is prefilled, withdraw when From is, else move', () => {
  assert.equal(movePrefillVerb(applyMovePrefill({ to: 'polymarket' })), 'deposit');
  assert.equal(movePrefillVerb(applyMovePrefill({ from: 'phoenix' })), 'withdraw');
  assert.equal(movePrefillVerb(applyMovePrefill(undefined)), 'move');
  // Both prefilled is To's turn: the mock's own verb order.
  assert.equal(movePrefillVerb(applyMovePrefill({ from: 'phoenix', to: 'pacifica' })), 'withdraw');
  // The flags drive the verb, not the launch prop: a user pick on a side
  // drops that side (prefilled: false), the other side keeps its flag.
  assert.equal(movePrefillVerb({ from: { prefilled: true }, to: { prefilled: false } }), 'withdraw');
  assert.equal(movePrefillVerb({ from: null, to: { prefilled: true } }), 'deposit');
  assert.equal(movePrefillVerb({ from: null, to: null }), 'move');
});

test('The prefilled side type carries the app place the panel picks', () => {
  // The panel turns each MovePrefillSide into its Side Pick with the same
  // flag, so the prefill row stays selected until the user picks another row
  // on that side.
  const state = applyMovePrefill({ to: 'phoenix' });
  assert.ok(state.to);
  assert.deepEqual(state.to.place, { kind: 'app', app: 'phoenix' });
  assert.equal(state.to.prefilled, true);
});
