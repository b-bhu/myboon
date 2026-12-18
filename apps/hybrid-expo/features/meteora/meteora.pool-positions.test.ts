/**
 * Unit tests for the pool detail block "Your positions here" (issue #1098):
 * the pure row mapping — the range in prices (never bin numbers), the
 * "In range" / "Out of range" word, the P&L only when available, and the
 * WalletMeteoraPosition lift the existing Manage sheet takes.
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * Pure — imports only meteora.pool-positions.ts. No React Native, no
 * fetching.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  meteoraPoolPositionRows,
  meteoraPoolPositionToWallet,
  meteoraPoolRangePriceLabel,
  meteoraPoolRangeWord,
} from './meteora.pool-positions';

import type { MeteoraPosition } from '@myboon/shared/meteora';

function positionFixture(overrides: Partial<MeteoraPosition> = {}): MeteoraPosition {
  return {
    address: 'pos-1',
    minPrice: '59.66',
    maxPrice: '61.31',
    lowerBinId: 4010,
    upperBinId: 4080,
    activeBinId: 4055,
    activePrice: '59.88',
    isClosed: false,
    isOutOfRange: false,
    pnlUsd: '8.11',
    pnlPct: '1.24',
    feeTvl24hPct: '0.31',
    createdAt: null,
    closedAt: null,
    ...overrides,
  };
}

describe('meteoraPoolPositionRows', () => {
  it('shows two positions as two rows in the order the read returned them', () => {
    const rows = meteoraPoolPositionRows([positionFixture(), positionFixture({
      address: 'pos-2',
      minPrice: '55',
      maxPrice: '58',
      isOutOfRange: true,
      pnlUsd: '4.29',
    })]);

    assert.equal(rows.length, 2);
    assert.equal(rows[0].address, 'pos-1');
    assert.equal(rows[1].address, 'pos-2');
  });

  it('shows the range in prices, never the bin numbers', () => {
    const [row] = meteoraPoolPositionRows([positionFixture()]);
    assert.equal(row.rangePrice, '59.66 – 61.31');
    assert.ok(!/bin/i.test(row.rangePrice));
    assert.ok(!row.rangePrice.includes('4010'));
  });

  it('formats range prices smaller than one with significant digits', () => {
    const [row] = meteoraPoolPositionRows([positionFixture({
      minPrice: '0.00082',
      maxPrice: '0.00094',
    })]);
    assert.equal(row.rangePrice, '0.00082 – 0.00094');
  });

  it('labels the in-range word from the flag', () => {
    const [inRange] = meteoraPoolPositionRows([positionFixture({ isOutOfRange: false })]);
    const [outOfRange] = meteoraPoolPositionRows([positionFixture({ isOutOfRange: true })]);
    assert.equal(inRange.rangeWord, 'In range');
    assert.equal(outOfRange.rangeWord, 'Out of range');
  });

  it('drops the range word when Meteora gives no flag', () => {
    const [row] = meteoraPoolPositionRows([positionFixture({ isOutOfRange: null })]);
    assert.equal(row.rangeWord, null);
  });

  it('shows the signed P&L when it is available', () => {
    const [up] = meteoraPoolPositionRows([positionFixture({ pnlUsd: '8.11' })]);
    const [down] = meteoraPoolPositionRows([positionFixture({ pnlUsd: '-4.29' })]);
    const [zero] = meteoraPoolPositionRows([positionFixture({ pnlUsd: '0' })]);
    assert.equal(up.pnl, '+$8.11');
    assert.equal(up.pnlTone, 'up');
    assert.equal(down.pnl, '−$4.29');
    assert.equal(down.pnlTone, 'down');
    assert.equal(zero.pnl, '+$0.00');
    assert.equal(zero.pnlTone, 'up');
  });

  it('hides the P&L cell when Meteora sends no number', () => {
    const [row] = meteoraPoolPositionRows([positionFixture({ pnlUsd: '' })]);
    assert.equal(row.pnl, null);
    assert.equal(row.pnlTone, null);
  });

  it('excludes closed positions the read may still carry', () => {
    const rows = meteoraPoolPositionRows([
      positionFixture({ isClosed: true }),
      positionFixture({ address: 'pos-open' }),
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].address, 'pos-open');
  });

  it('maps no positions to no rows — the block hides', () => {
    assert.deepEqual(meteoraPoolPositionRows([]), []);
  });
});

describe('meteoraPoolRangePriceLabel', () => {
  it('formats prices at and above one with two decimals', () => {
    assert.equal(meteoraPoolRangePriceLabel('59.888'), '59.89');
    assert.equal(meteoraPoolRangePriceLabel('1234.5'), '1,234.50');
  });

  it('reads an absent or non-parseable price as no data', () => {
    assert.equal(meteoraPoolRangePriceLabel(''), '—');
    assert.equal(meteoraPoolRangePriceLabel('not-a-price'), '—');
    assert.equal(meteoraPoolRangePriceLabel('0'), '—');
  });
});

describe('meteoraPoolRangeWord', () => {
  it('keeps a null flag unknown', () => {
    assert.equal(meteoraPoolRangeWord(null), null);
    assert.equal(meteoraPoolRangeWord(true), 'Out of range');
    assert.equal(meteoraPoolRangeWord(false), 'In range');
  });
});

describe('meteoraPoolPositionToWallet', () => {
  it('carries the position into the Manage sheet shape, parsed and addressed', () => {
    const wallet = meteoraPoolPositionToWallet(positionFixture(), 'pool-1', 'SOL / USDC');
    assert.deepEqual(wallet, {
      address: 'pos-1',
      activeBinId: 4055,
      activePrice: 59.88,
      balances: undefined,
      unclaimedFees: undefined,
      poolAddress: 'pool-1',
      poolName: 'SOL / USDC',
      minPrice: 59.66,
      maxPrice: 61.31,
      lowerBinId: 4010,
      upperBinId: 4080,
      outOfRange: false,
      pnlUsd: 8.11,
      pnlPct: 1.24,
      feeTvl24hPct: 0.31,
      poolUnclaimedFeesUsd: null,
    });
  });

  it('keeps the unavailable legacy pool aggregate null', () => {
    const wallet = meteoraPoolPositionToWallet(
      positionFixture({ pnlUsd: '', pnlPct: '', feeTvl24hPct: '' }),
      'pool-1',
      'SOL / USDC',
    );
    assert.equal(wallet.poolUnclaimedFeesUsd, null);
    assert.equal(wallet.pnlUsd, null);
    assert.equal(wallet.pnlPct, null);
  });
});
