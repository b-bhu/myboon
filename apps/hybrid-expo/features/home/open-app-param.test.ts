/**
 * #866: the `openApp` route param helper. A market screen returns to Home
 * with `openApp=<app id>` and the Wallet opens that app's view once; the
 * param is then cleared so going back does not reopen it.
 *
 * Covered: each known app id maps to one select action; an unknown, empty
 * or missing value maps to nothing.
 *
 * Run: pnpm --filter hybrid-expo test:wallet
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { openAppSelect } from './open-app-param';

test('each known app id maps to one select action', () => {
  for (const app of ['polymarket', 'phoenix', 'pacifica', 'meteora', 'spot'] as const) {
    assert.deepEqual(openAppSelect(app), { type: 'select', app });
  }
});

test('an unknown app id maps to nothing', () => {
  assert.equal(openAppSelect('orca'), null);
  assert.equal(openAppSelect('Polymarket'), null);
});

test('an empty or missing param maps to nothing', () => {
  assert.equal(openAppSelect(''), null);
  assert.equal(openAppSelect(undefined), null);
});
