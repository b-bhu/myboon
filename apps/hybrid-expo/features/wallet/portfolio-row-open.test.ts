/**
 * Pure helper test for Portfolio row taps (issue #774).
 *
 * portfolioRowOpen is the one decider for an app row press: with onSelectApp
 * passed, each known app key dispatches `select` and the row opens the
 * Wallet app view; without it — or for a key the Wallet has no app view for
 * — the row keeps its legacy route.
 *
 * Run: pnpm --filter hybrid-expo test:wallet
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { portfolioRowOpen } from './portfolio-row-open';

describe('portfolioRowOpen', () => {
  it('with onSelectApp, every app-view key returns select', () => {
    for (const app of ['polymarket', 'phoenix', 'pacifica', 'meteora', 'spot']) {
      assert.deepEqual(portfolioRowOpen(app, true), { type: 'select', app });
    }
  });

  it('without onSelectApp, the same keys return legacy', () => {
    for (const app of ['polymarket', 'phoenix', 'pacifica', 'meteora', 'spot']) {
      assert.deepEqual(portfolioRowOpen(app, false), { type: 'legacy' });
    }
  });

  it('an unknown key, the empty string or orca return legacy even with onSelectApp', () => {
    for (const app of ['unknown', '', 'orca']) {
      assert.deepEqual(portfolioRowOpen(app, true), { type: 'legacy' });
    }
  });
});
