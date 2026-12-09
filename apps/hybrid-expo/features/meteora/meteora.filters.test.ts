/**
 * Unit tests for the Pools filter state (#1092).
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * React-free, react-native-free — imports only meteora.filters.ts, the
 * MeteoraPoolSummary shape through meteora.rows.ts, and shared types.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  METEORA_LIQUIDITY_CHOICES,
  METEORA_LIQUIDITY_FLOOR_DEFAULT,
  meteoraDefaultFilters,
  meteoraFilterCount,
  meteoraFilterQueryOptions,
  meteoraIsSmallPool,
  meteoraPoolsFeeTiers,
} from './meteora.filters';
import { meteoraToRow } from './meteora.rows';

import type { MeteoraPoolSummary } from '@myboon/shared/meteora';

function pool(overrides: Partial<MeteoraPoolSummary> = {}): MeteoraPoolSummary {
  return {
    address: 'pool-a',
    pair: 'SOL / USDC',
    tokenX: { address: 'x', name: 'X', symbol: 'X', decimals: 9, iconUrl: null, verified: true },
    tokenY: { address: 'y', name: 'Y', symbol: 'Y', decimals: 6, iconUrl: null, verified: true },
    currentPrice: '1',
    tvlUsd: '1000000',
    volume24hUsd: '10',
    fees24hUsd: '1',
    feeTvl24hPct: '0.01',
    windows: {
      '1h': { fees: null, volume: null, feeTvl: null },
      '2h': { fees: null, volume: null, feeTvl: null },
      '4h': { fees: null, volume: null, feeTvl: null },
      '24h': { fees: '1', volume: '10', feeTvl: '0.01' },
    },
    baseFeePct: '0.04',
    dynamicFeePct: null,
    apr24hPct: null,
    apy24hPct: null,
    binStep: 4,
    hasFarm: false,
    tags: [],
    approvedByMeteora: true,
    ...overrides,
  };
}

describe('METEORA_LIQUIDITY_FLOOR_DEFAULT', () => {
  it('is the one $100k constant (decided 8 Dec 2026) and no choice hardcodes it', () => {
    assert.equal(METEORA_LIQUIDITY_FLOOR_DEFAULT, 100_000);
    const floorsWithChoices = METEORA_LIQUIDITY_CHOICES
      .filter((choice) => choice.floor !== null)
      .map((choice) => choice.floor);
    assert.ok(floorsWithChoices.includes(METEORA_LIQUIDITY_FLOOR_DEFAULT));
    assert.ok(new Set(floorsWithChoices).size >= 3);
  });
});

describe('METEORA_LIQUIDITY_CHOICES', () => {
  it('offers the mock chips in mock order (#pools-filters), All sizes last', () => {
    assert.deepEqual(
      METEORA_LIQUIDITY_CHOICES.map((choice) => choice.label),
      ['$10k', '$50k', '$100k', 'All sizes'],
    );
    assert.deepEqual(
      METEORA_LIQUIDITY_CHOICES.map((choice) => choice.floor),
      [10_000, 50_000, METEORA_LIQUIDITY_FLOOR_DEFAULT, null],
    );
  });
});

describe('meteoraDefaultFilters', () => {
  it('is the $100k floor with every tier and pool inside', () => {
    assert.deepEqual(meteoraDefaultFilters(), { minTvlUsd: 100_000, feeTiers: [], farmOnly: false });
  });

  it('returns a fresh state every call — mutating one never leaks into the next', () => {
    const first = meteoraDefaultFilters();
    first.minTvlUsd = null;
    first.feeTiers.push('0.04');
    first.farmOnly = true;
    assert.deepEqual(meteoraDefaultFilters(), { minTvlUsd: 100_000, feeTiers: [], farmOnly: false });
  });
});

describe('meteoraFilterCount', () => {
  it('is 0 at the default — no badge on the filter button', () => {
    assert.equal(meteoraFilterCount(meteoraDefaultFilters()), 0);
  });

  it('counts "All sizes" alone as 1', () => {
    assert.equal(meteoraFilterCount({ ...meteoraDefaultFilters(), minTvlUsd: null }), 1);
  });

  it('counts a smaller floor as 1 — the floor applied, not the default', () => {
    assert.equal(meteoraFilterCount({ ...meteoraDefaultFilters(), minTvlUsd: 10_000 }), 1);
  });

  it('keeps the default floor silent, so only chosen filters count', () => {
    assert.equal(meteoraFilterCount({
      ...meteoraDefaultFilters(),
      minTvlUsd: METEORA_LIQUIDITY_FLOOR_DEFAULT,
    }), 0);
  });

  it('counts the fee tiers once whatever the selection, and farm-only once', () => {
    assert.equal(meteoraFilterCount({ ...meteoraDefaultFilters(), feeTiers: ['0.04'] }), 1);
    assert.equal(meteoraFilterCount({
      ...meteoraDefaultFilters(),
      feeTiers: ['0.01', '0.04', '0.1'],
    }), 1);
    assert.equal(meteoraFilterCount({ ...meteoraDefaultFilters(), farmOnly: true }), 1);
  });

  it('sums independent groups (All sizes + two tiers + farm = 3)', () => {
    assert.equal(meteoraFilterCount({ minTvlUsd: null, feeTiers: ['0.01', '0.04'], farmOnly: true }), 3);
  });
});

describe('meteoraPoolsFeeTiers', () => {
  it('lists the tiers present among the pools, ascending, one chip per percent', () => {
    const tiers = meteoraPoolsFeeTiers([
      pool({ baseFeePct: '0.1' }),
      pool({ baseFeePct: '0.04' }),
      pool({ baseFeePct: '0.01' }),
      pool({ baseFeePct: '0.04' }),
    ]);
    assert.deepEqual(tiers, ['0.01', '0.04', '0.1']);
  });

  it('skips pools whose tier the API did not offer and normalises the shape', () => {
    const tiers = meteoraPoolsFeeTiers([
      pool({ baseFeePct: null }),
      pool({ baseFeePct: '0.040' }),
    ]);
    assert.deepEqual(tiers, ['0.04']);
  });
});

describe('meteoraIsSmallPool', () => {
  it('flags only pools under the default floor', () => {
    assert.equal(meteoraIsSmallPool(pool({ tvlUsd: '99999' })), true);
    assert.equal(meteoraIsSmallPool(pool({ tvlUsd: '0' })), true);
    assert.equal(meteoraIsSmallPool(pool({ tvlUsd: '100000' })), false);
    assert.equal(meteoraIsSmallPool(pool({ tvlUsd: '100000.01' })), false);
  });

  it('says nothing about a pool whose TVL the API did not give', () => {
    assert.equal(meteoraIsSmallPool(pool({ tvlUsd: null })), false);
  });
});

describe('meteoraFilterQueryOptions', () => {
  it('sends the default floor as a real request option, nothing else', () => {
    assert.deepEqual(meteoraFilterQueryOptions(meteoraDefaultFilters()), {
      minTvlUsd: '100000',
      feeTiers: undefined,
      farmOnly: false,
    });
  });

  it('"All sizes" drops the floor; tiers and farm ride in', () => {
    const options = meteoraFilterQueryOptions({
      minTvlUsd: null,
      feeTiers: ['0.04', '0.1'],
      farmOnly: true,
    });
    assert.equal(options.minTvlUsd, undefined);
    assert.deepEqual(options.feeTiers, ['0.04', '0.1']);
    assert.equal(options.farmOnly, true);
  });

  it('never sends an empty feeTiers array — absent means every tier', () => {
    const options = meteoraFilterQueryOptions(meteoraDefaultFilters());
    assert.equal(options.feeTiers, undefined);
  });
});

describe('meteoraToRow Small and New words', () => {
  it('marks a row "Small" only from the screen mark, "New" from the pool tags', () => {
    const row = meteoraToRow(pool({ tags: ['new'] }), new Map(), { isSmallPool: true });
    assert.equal(row.isSmall, true);
    assert.equal(row.isNew, true);
  });

  it('leaves the row without the words when no mark and no tag', () => {
    const row = meteoraToRow(pool(), new Map(), {});
    assert.equal(row.isSmall, false);
    assert.equal(row.isNew, false);
  });

  it('keeps the New word unconditional — it is the pool page look, not the filter', () => {
    const row = meteoraToRow(pool({ tags: ['new'] }), new Map(), {});
    assert.equal(row.isNew, true);
    assert.equal(row.isSmall, false);
  });
});
