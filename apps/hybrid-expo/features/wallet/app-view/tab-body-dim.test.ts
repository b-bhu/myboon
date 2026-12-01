/**
 * Pure test for the app view's stale tab body (issue #942, design
 * wallet.html frame "9. States > App view · stale", ".tabbody.held").
 *
 * tabBodyOpacity: the design's 60% dim while the summary is stale, full
 * strength otherwise. appViewOwnsSummary: the three apps whose summary call
 * AppView owns — Phoenix, Pacifica and Meteora — against Spot (keeps its own
 * hook call), Polymarket (not in this unit) and an unknown key.
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/app-view/tab-body-dim.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { appViewOwnsSummary, tabBodyOpacity } from './tab-body-dim';

describe('tabBodyOpacity (#942)', () => {
  it('0.6 — design ".held" — while the summary is stale', () => {
    assert.equal(tabBodyOpacity(true), 0.6);
  });

  it('1 — full strength — while loading, failed with no value, healthy or recovered', () => {
    assert.equal(tabBodyOpacity(false), 1);
  });
});

describe('appViewOwnsSummary (#942)', () => {
  const owned = ['phoenix', 'pacifica', 'meteora'];
  const notOwned = ['spot', 'polymarket', 'kamino', ''];

  it(`true for ${owned.join(', ')}`, () => {
    for (const app of owned) assert.equal(appViewOwnsSummary(app), true, app);
  });

  it(`false for ${notOwned.map((app) => JSON.stringify(app)).join(', ')}`, () => {
    for (const app of notOwned) assert.equal(appViewOwnsSummary(app), false, JSON.stringify(app));
  });
});
