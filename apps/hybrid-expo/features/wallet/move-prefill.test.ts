/**
 * Pure test for the Move panel's prefill input (issue #820).
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/move-prefill.test.ts
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyMovePrefill, clearMovePrefillSide, type MovePrefill } from './move-prefill';

/** The #813 default body: From = Solana, To = Base, nothing selected or tagged. */
const DEFAULT_STATE = {
  from: { chain: 'solana', selectedRow: null, prefilled: false },
  to: { chain: 'base', selectedRow: null, prefilled: false },
};

/** The app view's prefill arrives as a string, so out-of-scope names can reach
 * the panel despite the narrow type. Cast keeps the guard honest and testable. */
function outside(target: string): MovePrefill {
  return { to: target } as MovePrefill;
}

test('To = Phoenix: Solana with Phoenix selected and tagged; From keeps the #813 default', () => {
  assert.deepEqual(applyMovePrefill({ to: 'phoenix' }), {
    from: DEFAULT_STATE.from,
    to: { chain: 'solana', selectedRow: 'phoenix', prefilled: true },
  });
});

test('From = Meteora: Solana with Meteora selected and tagged; To keeps the #813 default', () => {
  assert.deepEqual(applyMovePrefill({ from: 'meteora' }), {
    from: { chain: 'solana', selectedRow: 'meteora', prefilled: true },
    to: DEFAULT_STATE.to,
  });
});

test('To = Base: the Base dial, no app row, tagged', () => {
  assert.deepEqual(applyMovePrefill({ to: 'base' }), {
    from: DEFAULT_STATE.from,
    to: { chain: 'base', selectedRow: null, prefilled: true },
  });
});

test('Polymarket, Polygon, unknown and no prefill all keep the #813 default, untagged', () => {
  assert.deepEqual(applyMovePrefill(undefined), DEFAULT_STATE);
  assert.deepEqual(applyMovePrefill({}), DEFAULT_STATE);
  assert.deepEqual(applyMovePrefill(outside('polymarket')), DEFAULT_STATE);
  assert.deepEqual(applyMovePrefill(outside('polygon')), DEFAULT_STATE);
  assert.deepEqual(applyMovePrefill(outside('jupiter')), DEFAULT_STATE);
});

test('clearMovePrefillSide: the person changing a side drops its tag; what they picked stays', () => {
  // MovePanel applies the person's dial change and clears the tag in one update.
  const dialled = clearMovePrefillSide({ chain: 'base', selectedRow: null, prefilled: true });
  assert.deepEqual(dialled, { chain: 'base', selectedRow: null, prefilled: false });

  // A side the person has not touched keeps its tag; clearing one side leaves
  // the other side's flag alone.
  const state = applyMovePrefill({ from: 'phoenix', to: 'pacifica' });
  assert.deepEqual(clearMovePrefillSide(state.from), { chain: 'solana', selectedRow: 'phoenix', prefilled: false });
  assert.equal(state.to.prefilled, true);
});
