/**
 * Unit tests for the Pools screen's "Top fees · 24h" carousel (#1094): the
 * show and hide rules, the five-pool ordering and the page-bar index.
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * Pure — imports only meteora.carousel.ts (which imports the Feed's pure
 * carouselIndex helper and the shared Meteora types). No React Native, no
 * fetching.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  METEORA_CAROUSEL_HINT,
  METEORA_CAROUSEL_SIZE,
  METEORA_CAROUSEL_SORT,
  METEORA_CAROUSEL_TITLE,
  meteoraCarouselPageIndex,
  meteoraCarouselPools,
  meteoraCarouselVisible,
} from './meteora.carousel';

import type { MeteoraPoolSummary } from '@myboon/shared/meteora';

function poolFixture(overrides: Partial<MeteoraPoolSummary> = {}): MeteoraPoolSummary {
  return {
    address: 'pool-1',
    pair: 'SOL / USDC',
    tokenX: { address: 'x', symbol: 'SOL', name: 'Solana', decimals: 9, iconUrl: null, verified: true },
    tokenY: { address: 'y', symbol: 'USDC', name: 'USD Coin', decimals: 6, iconUrl: null, verified: true },
    currentPrice: '59.88',
    tvlUsd: '3680000',
    volume24hUsd: '3900000',
    fees24hUsd: '1150',
    feeTvl24hPct: '0.031',
    windows: {
      '1h': { fees: '40', volume: '61000', feeTvl: '0.011' },
      '2h': { fees: '1100', volume: '2900000', feeTvl: '0.03' },
      '4h': { fees: '420', volume: '1250000', feeTvl: '0.016' },
      '24h': { fees: '1150', volume: '3900000', feeTvl: '0.031' },
    },
    baseFeePct: '0.04',
    dynamicFeePct: '0.05',
    apr24hPct: null,
    apy24hPct: null,
    binStep: 4,
    hasFarm: false,
    tags: [],
    approvedByMeteora: true,
    ...overrides,
  };
}

describe('meteoraCarouselVisible', () => {
  it('shows on the Earning segment with a loaded list', () => {
    assert.equal(meteoraCarouselVisible({ segment: 'earning', hasQuery: false, failed: false }), true);
  });

  it('hides on the Top fees segment — the list is already sorted by fees', () => {
    assert.equal(meteoraCarouselVisible({ segment: 'topFees', hasQuery: false, failed: false }), false);
  });

  it('hides on the Favorites segment', () => {
    assert.equal(meteoraCarouselVisible({ segment: 'favorites', hasQuery: false, failed: false }), false);
  });

  it('hides while a search is active', () => {
    assert.equal(meteoraCarouselVisible({ segment: 'earning', hasQuery: true, failed: false }), false);
  });

  it('hides when the list could not load', () => {
    assert.equal(meteoraCarouselVisible({ segment: 'earning', hasQuery: false, failed: true }), false);
  });

  it('hides when every reason stacks (Top fees + search + failed load)', () => {
    assert.equal(meteoraCarouselVisible({ segment: 'topFees', hasQuery: true, failed: true }), false);
  });
});

describe('meteoraCarouselPools', () => {
  it('returns the five pools by 24h fees, highest first', () => {
    const pools = [
      poolFixture({ address: 'p-1', fees24hUsd: '1150' }),
      poolFixture({ address: 'p-2', fees24hUsd: '23100' }),
      poolFixture({ address: 'p-3', fees24hUsd: '11000' }),
      poolFixture({ address: 'p-4', fees24hUsd: '5500' }),
      poolFixture({ address: 'p-5', fees24hUsd: '5100' }),
      poolFixture({ address: 'p-6', fees24hUsd: '4600' }),
      poolFixture({ address: 'p-7', fees24hUsd: '200' }),
    ];
    assert.deepEqual(
      meteoraCarouselPools(pools).map((pool) => pool.address),
      ['p-2', 'p-3', 'p-4', 'p-5', 'p-6'],
    );
  });

  it('caps at five and keeps ties stable (Array.sort stability)', () => {
    const tied = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => poolFixture({ address: `t-${n}`, fees24hUsd: '500' }));
    assert.deepEqual(
      meteoraCarouselPools(tied).map((pool) => pool.address),
      ['t-1', 't-2', 't-3', 't-4', 't-5'],
    );
  });

  it('sinks a pool whose 24h fees the API did not offer', () => {
    const pools = [
      poolFixture({ address: 'p-null', fees24hUsd: null }),
      poolFixture({ address: 'p-real', fees24hUsd: '500' }),
    ];
    assert.deepEqual(
      meteoraCarouselPools(pools).map((pool) => pool.address),
      ['p-real', 'p-null'],
    );
  });

  it('returns fewer than five when fewer pools match, and none when the list is empty', () => {
    const two = [
      poolFixture({ address: 'p-1', fees24hUsd: '1150' }),
      poolFixture({ address: 'p-2', fees24hUsd: '23100' }),
    ];
    assert.equal(meteoraCarouselPools(two).length, 2);
    assert.deepEqual(meteoraCarouselPools([]), []);
  });

  it('never mutates the input list', () => {
    const pools = [
      poolFixture({ address: 'p-1', fees24hUsd: '1150' }),
      poolFixture({ address: 'p-2', fees24hUsd: '23100' }),
    ];
    const snapshot = [...pools];
    meteoraCarouselPools(pools);
    assert.deepEqual(pools, snapshot);
  });
});

describe('meteoraCarouselPageIndex', () => {
  it('keeps the first bar at rest and tracks a snapped scroll', () => {
    const stride = 176; // 168px card + 8px gap
    assert.equal(meteoraCarouselPageIndex(0, stride, 5), 0);
    assert.equal(meteoraCarouselPageIndex(stride * 2, stride, 5), 2);
    assert.equal(meteoraCarouselPageIndex(9, stride, 5), 0);
    assert.equal(meteoraCarouselPageIndex(stride * 4 + 60, stride, 5), 4);
  });

  it('clamps the active bar into the pool count and stays at zero with no pools', () => {
    assert.equal(meteoraCarouselPageIndex(5000, 176, 5), 4);
    assert.equal(meteoraCarouselPageIndex(200, 176, 0), 0);
  });
});

describe('the carousel contract decided 8 Dec 2026 (Bibhu)', () => {
  it('is Top fees, 24h, five pools — the sort key never follows the window dropdown', () => {
    assert.equal(METEORA_CAROUSEL_SIZE, 5);
    assert.equal(METEORA_CAROUSEL_SORT, 'fee_24h:desc');
  });

  it('carries the mock title line copy once', () => {
    assert.equal(METEORA_CAROUSEL_TITLE, 'Top fees · 24h');
    assert.equal(METEORA_CAROUSEL_HINT, 'fees · fee/TVL');
  });
});
