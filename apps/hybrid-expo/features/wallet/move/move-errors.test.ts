/**
 * The "Not possible" small line for a failed Move quote.
 *
 * Run: cd apps/hybrid-expo && pnpm exec tsx --test features/wallet/move/move-errors.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { moveNotPossibleLine } from './move-errors';

describe('moveNotPossibleLine', () => {
  it('shrinks the swap-impact sentence so the one-line tile shows the reason', () => {
    const line = moveNotPossibleLine(
      'Bridge swap impact is 0.150% (about $0.75); it must stay below 0.10% or cost under $0.25. Try a smaller amount.',
    );
    assert.equal(line, 'Not possible · Cost 0.150% too high');
    assert.ok(line.length <= 40, 'fits the tile that cut "Bridge swap impact is 0.…" at 40 characters');
  });

  it('passes every other message through', () => {
    assert.equal(moveNotPossibleLine('Minimum withdrawal is $2.00 USDC.'), 'Not possible · Minimum withdrawal is $2.00 USDC.');
    assert.equal(moveNotPossibleLine(null), 'Not possible · ');
    assert.equal(moveNotPossibleLine(undefined), 'Not possible · ');
  });
});
