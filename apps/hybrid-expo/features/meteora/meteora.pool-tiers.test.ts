/**
 * Unit tests for the same-pair fee-tier grouping behind the pool rows'
 * ▾ mark (#1089).
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * Pure — imports only meteora.pool-tiers.ts and the `MeteoraPoolSummary`
 * type. No React Native, no fetching.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { hasOtherFeeTiers, poolTierGroups, poolTierKey } from './meteora.pool-tiers';

import type { MeteoraPoolSummary, MeteoraTokenSummary } from '@myboon/shared/meteora';

function token(address: string, symbol: string): MeteoraTokenSummary {
  return {
    address,
    symbol,
    name: symbol,
    decimals: 9,
    iconUrl: null,
    verified: true,
  };
}

function pool(
  address: string,
  tokenX: MeteoraTokenSummary,
  tokenY: MeteoraTokenSummary,
  overrides: Partial<MeteoraPoolSummary> = {},
): MeteoraPoolSummary {
  return {
    address,
    pair: `${tokenX.symbol} / ${tokenY.symbol}`,
    tokenX,
    tokenY,
    currentPrice: '1',
    tvlUsd: '100',
    volume24hUsd: '10',
    fees24hUsd: '1',
    feeTvl24hPct: '1',
    windows: {
      '1h': { fees: null, volume: null, feeTvl: null },
      '2h': { fees: null, volume: null, feeTvl: null },
      '4h': { fees: null, volume: null, feeTvl: null },
      '24h': { fees: '1', volume: '10', feeTvl: '1' },
    },
    baseFeePct: '0.2',
    dynamicFeePct: null,
    apr24hPct: '5',
    apy24hPct: '5',
    binStep: 10,
    hasFarm: false,
    tags: [],
    approvedByMeteora: true,
    ...overrides,
  };
}

const SOL = token('So11111111111111111111111111111111111111112', 'SOL');
const USDC = token('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USDC');

describe('poolTierGroups', () => {
  it('groups pools that share a pair, even when the display names collide (lookalike mints stay apart)', () => {
    const realSol = token('So11111111111111111111111111111111111111112', 'SOL');
    const fakeSol = token('FakeSo1111111111111111111111111111111111111', 'SOL');
    const groups = poolTierGroups([
      pool('p1', realSol, USDC),
      pool('p2', fakeSol, USDC),
    ]);
    assert.equal(groups.size, 2);
  });

  it('is order-independent: X/Y and Y/X are the same pair', () => {
    const a = pool('p1', SOL, USDC);
    const b = pool('p2', USDC, SOL);
    assert.equal(poolTierKey(a), poolTierKey(b));
    const groups = poolTierGroups([a, b]);
    assert.equal(groups.size, 1);
    assert.equal(groups.get(poolTierKey(a))?.length, 2);
  });

  it('keeps first-seen order inside each group', () => {
    const b20 = pool('bin20', SOL, USDC, { binStep: 20 });
    const b1 = pool('bin1', SOL, USDC, { binStep: 1 });
    const b50 = pool('bin50', SOL, USDC, { binStep: 50 });
    const groups = poolTierGroups([b20, b1, b50]);
    assert.deepEqual(
      groups.get(poolTierKey(b20))?.map((p) => p.address),
      ['bin20', 'bin1', 'bin50'],
    );
  });

  it('returns an empty map for an empty list', () => {
    assert.equal(poolTierGroups([]).size, 0);
  });
});

describe('hasOtherFeeTiers', () => {
  it('is true only when the pair has another listed pool (the ▾ mark)', () => {
    const sole = pool('bin1', SOL, USDC);
    const otherTier = pool('bin20', SOL, USDC, { binStep: 20 });
    const unrelated = pool('bin50', token('J1...', 'JUP'), USDC, { binStep: 50 });

    const solo = poolTierGroups([sole, unrelated]);
    assert.equal(hasOtherFeeTiers(sole, solo), false);
    assert.equal(hasOtherFeeTiers(unrelated, solo), false);

    const together = poolTierGroups([sole, otherTier, unrelated]);
    assert.equal(hasOtherFeeTiers(sole, together), true);
    assert.equal(hasOtherFeeTiers(otherTier, together), true);
    assert.equal(hasOtherFeeTiers(unrelated, together), false);
  });

  it('is false for a pool absent from the given groups', () => {
    const lone = pool('bin1', SOL, USDC);
    assert.equal(hasOtherFeeTiers(lone, poolTierGroups([])), false);
  });
});
