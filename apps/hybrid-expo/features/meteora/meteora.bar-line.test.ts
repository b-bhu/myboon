/**
 * #1164 source check: the Meteora pool detail bar's line and caption.
 *
 * `meteora.bar-line.ts` is a pure helper: `barLine` turns the screen's
 * pool state and its existing #1149 cost-banner estimate into the bar vm's
 * optional `line` / `lineLoading`, and `updatedCaption` formats the
 * while-refreshing "Updated … ago" caption. The copy is the issue's
 * (and the mock's) verbatim. Two source checks pin the wiring: the screen
 * feeds the bar with the #1149 banner's own inputs (so A and B are exactly
 * what the banner shows and no new estimate call is made) and the vm grew
 * the three optional fields.
 *
 * Run: pnpm --filter hybrid-expo test:markets
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  METEORA_BAR_REFRESH_PROMPT,
  barLine,
  updatedCaption,
} from './meteora.bar-line';

const dir = dirname(fileURLToPath(import.meta.url));

/** A MeteoraPoolDetailState-shaped input for one barLine call. */
function base(overrides: Partial<Parameters<typeof barLine>[0]> = {}): Parameters<typeof barLine>[0] {
  return {
    poolDetailState: 'loaded',
    connected: true,
    createMode: true,
    nativeReserve: '0.044',
    refundableSum: '0.042',
    estimateLoading: false,
    estimateFailed: false,
    nativeSymbol: 'SOL',
    ...overrides,
  };
}

describe('#1164 barLine: the line above Create position', () => {
  it('loaded, wallet ready, create mode, estimate priced → the mock line, A and B carried through', () => {
    assert.deepEqual(barLine(base()), {
      line: 'Needs about 0.044 SOL, 0.042 comes back when you close.',
    });
  });

  it('the numbers follow the form: a changed estimate is the line, verbatim in A and B', () => {
    const line = barLine(base({ nativeReserve: '0.05745608', refundableSum: '0.044', nativeSymbol: 'SOL' }));
    assert.equal(line.line, 'Needs about 0.05745608 SOL, 0.044 comes back when you close.');
    assert.equal(line.lineLoading, undefined);
  });

  it('estimate loading → the line is a skeleton; the button is not part of it', () => {
    // The screen's loading flag covers both in-flight reads and a not-yet-
    // keyed estimate ("positionCost null or loading", the banner's loading
    // state); both show the skeleton.
    const result = barLine(base({ estimateLoading: true }));
    assert.equal(result.line, undefined);
    assert.deepEqual(result.lineLoading, true);
  });

  it('estimate failed or unknown → no line at all', () => {
    assert.deepEqual(barLine(base({ estimateFailed: true })), {});
    assert.deepEqual(barLine(base({ estimateFailed: true, estimateLoading: true })), {});
    assert.deepEqual(
      barLine(base({ estimateFailed: true, estimateLoading: false, nativeReserve: null, refundableSum: '0' })),
      {},
    );
    assert.deepEqual(barLine(base({ nativeReserve: '', refundableSum: '0' })), {});
  });

  it('pool loading for the first time → the skeleton line', () => {
    assert.deepEqual(barLine(base({ poolDetailState: 'loading-first-time' })), { lineLoading: true });
    // The first load has no estimate yet and may still lack a wallet: the
    // skeleton shows regardless.
    assert.deepEqual(barLine(base({ poolDetailState: 'loading-first-time', connected: false })), { lineLoading: true });
  });

  it('could not load with data on screen, or the pool is not available → the refresh prompt', () => {
    assert.equal(barLine(base({ poolDetailState: 'could-not-load-with-data' })).line, METEORA_BAR_REFRESH_PROMPT);
    assert.equal(METEORA_BAR_REFRESH_PROMPT, 'Refresh the pool to continue.');
    assert.equal(barLine(base({ poolDetailState: 'not-available' })).line, 'Refresh the pool to continue.');
  });

  it('could not load with no data at all → nothing is added to that bar', () => {
    assert.deepEqual(barLine(base({ poolDetailState: 'could-not-load-no-data' })), {});
  });

  it('add mode → no line', () => {
    assert.deepEqual(barLine(base({ createMode: false })), {});
    assert.deepEqual(barLine(base({ createMode: false, poolDetailState: 'could-not-load-with-data' })).line, 'Refresh the pool to continue.');
  });

  it('no wallet → nothing; the connect bar stays the vm\'s connect branch', () => {
    assert.deepEqual(barLine(base({ connected: false })), {});
    assert.deepEqual(barLine(base({ connected: false, estimateLoading: true })), {});
  });
});

describe('#1164 updatedCaption: the while-refreshing caption', () => {
  it('under a minute → "{n}s"', () => {
    // The mock's caption: served 12s before now (the read added no age).
    const now = Date.parse('2026-12-11T10:00:00.000Z');
    assert.equal(updatedCaption({ state: 'live', source: 'meteora_data_api', servedAt: '2026-12-11T09:59:48.000Z', ageMs: 0 }, now), 'Updated 12s ago');
  });

  it('the age carries the read\'s own ageMs on top of the served time', () => {
    const now = Date.parse('2026-12-11T10:00:00.000Z');
    // Served 30s before now and the read itself carried 500ms of age.
    assert.equal(updatedCaption({ state: 'live', source: 'meteora_data_api', servedAt: '2026-12-11T09:59:30.000Z', ageMs: 500 }, now), 'Updated 30s ago');
  });

  it('over a minute → "{m}m"', () => {
    const now = Date.parse('2026-12-11T10:00:00.000Z');
    assert.equal(updatedCaption({ state: 'stale', source: 'meteora_data_api', servedAt: '2026-12-11T09:57:50.000Z', ageMs: 0 }, now), 'Updated 2m ago');
  });

  it('no freshness (the pool never loaded) → no caption', () => {
    assert.equal(updatedCaption(null, Date.now()), null);
  });
});

describe('#1164 wiring: the bar rides on the screen\'s existing estimate', () => {
  const screen = readFileSync(join(dir, 'MeteoraPoolPhaseTwoScreen.tsx'), 'utf8');
  const vmSource = readFileSync(join(dir, '../markets/detail-view-model.ts'), 'utf8');
  const sections = readFileSync(join(dir, '../markets/detail-sections.tsx'), 'utf8');

  it('the screen feeds the bar the #1149 banner\'s A and B inputs, not a new request', () => {
    // A = the banner's nativeReserve, B = its refundable sum, at the same
    // symbol the banner renders.
    assert.match(screen, /refundableSum: meteoraRefundableNativeSum\(bannerCosts, METEORA_NATIVE_SYMBOL\)/);
    assert.match(screen, /nativeReserve,\n\s+refundableSum:/);
    // No second getPositionCostEstimate call exists for the bar (one effect
    // feeds both the sheet and the bar).
    assert.equal((screen.match(/adapter\.getPositionCostEstimate!/g) ?? []).length, 1);
  });

  it('the bar vm carries the optional line fields, and other venues are untouched', () => {
    assert.match(vmSource, /line\?: string;/);
    assert.match(vmSource, /lineLoading\?: boolean;/);
    assert.match(vmSource, /footnote\?: string;/);
    // PinnedActionBarSection renders the extras only when any is set — the
    // plain bars (Polymarket, Phoenix, Pacifica) keep the single button row.
    assert.match(sections, /if \(vm\.line == null && !vm\.lineLoading && vm\.footnote == null\)/);
    // The outline skin and its text are unchanged.
    assert.match(sections, /actionBarOutlineText: \{\n    color: semantic\.text\.accentDim,\n    fontSize: 15,\n    fontWeight: '600',\n  \},/);
  });
});
