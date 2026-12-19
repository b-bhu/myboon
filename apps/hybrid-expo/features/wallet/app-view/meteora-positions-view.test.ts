/**
 * Pure test for the Meteora positions view helpers (issue #1156; frame
 * `Your Meteora > with positions` in docs/design/meteora.mock.html,
 * commit 6f2fb95c).
 *
 * Covers the cases the issue names — grouping and order, the "{n} pos"
 * header line, the range bar's fill and marker clamping inside the
 * min − ½(max−min)…max + ½(max−min) window, the why line above/below/with
 * an unknown price, and the yield text for null and out of range — plus
 * the range label and the current-price parse they rest on. No hook
 * rendering test and no UI: the tab draws what these helpers return.
 *
 * Run: cd apps/hybrid-expo && pnpm exec tsx --test
 * features/wallet/app-view/meteora-positions-view.test.ts
 * features/wallet/app-view/meteora-positions.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  groupPositionsByPool, selectPosition, positionFacts, portfolioTotal,
  poolMetaLine,
  rangeBarGeometry,
  rangeCurrentPrice,
  rangeLabel,
  rangeWhyLine,
  rangeYieldText,
  type MeteoraPoolMeta,
} from './meteora-positions-view';
import type { WalletMeteoraPosition } from '@myboon/shared/wallet-summary';

let sequence = 0;

function position(overrides: Partial<WalletMeteoraPosition>): WalletMeteoraPosition {
  sequence += 1;
  return {
    address: `pos-${sequence}`,
    poolAddress: 'pool-SOLUSDC',
    poolName: 'SOL / USDC',
    minPrice: 59.66,
    maxPrice: 61.31,
    lowerBinId: 8388608,
    upperBinId: 8388650,
    outOfRange: false,
    pnlUsd: null,
    pnlPct: null,
    feeTvl24hPct: 0.2,
    poolUnclaimedFeesUsd: null,
    ...overrides,
  };
}

const META_SOL_USDC: MeteoraPoolMeta = {
  baseFeePct: '0.04',
  currentPrice: '59.88',
  tokenXSymbol: 'SOL',
  tokenYSymbol: 'USDC',
};

describe('groupPositionsByPool', () => {
  it('groups by poolAddress in the order the list came', () => {
    const groups = groupPositionsByPool([
      position({ poolAddress: 'pool-ANT', poolName: 'ANT / USDC', minPrice: 112, maxPrice: 118 }),
      position({ poolAddress: 'pool-SOL', poolName: 'SOL / USDC' }),
      position({ poolAddress: 'pool-ANT', poolName: 'ANT / USDC', minPrice: 105, maxPrice: 111 }),
      position({ poolAddress: 'pool-STRK', poolName: 'STRK / SOL', minPrice: 0.00082, maxPrice: 0.00094 }),
    ]);
    assert.deepEqual(
      groups.map((group) => [group.poolAddress, group.poolName, group.positions.length]),
      [
        ['pool-ANT', 'ANT / USDC', 2],
        ['pool-SOL', 'SOL / USDC', 1],
        ['pool-STRK', 'STRK / SOL', 1],
      ],
    );
  });

  it('keeps each pool’s positions in list order and the first poolName', () => {
    const first = position({ poolAddress: 'pool-SOL', poolName: 'SOL / USDC' });
    const second = position({ poolAddress: 'pool-SOL', poolName: 'SOL / USDC' });
    const groups = groupPositionsByPool([first, second]);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0].positions, [first, second]);
    assert.equal(groups[0].poolName, 'SOL / USDC');
  });

  it('gives one one-position group for a single position', () => {
    const only = position({});
    const groups = groupPositionsByPool([only]);
    assert.deepEqual(groups[0].positions, [only]);
  });
});

describe('poolMetaLine', () => {
  it('reads "{fee tier} · {n} pos · now {price}" from the pool meta', () => {
    assert.equal(poolMetaLine(META_SOL_USDC, 2), '0.04% · 2 pos · now 59.88');
  });

  it('says "{n} pos" for one and two', () => {
    assert.equal(poolMetaLine(META_SOL_USDC, 1), '0.04% · 1 pos · now 59.88');
    assert.equal(poolMetaLine(META_SOL_USDC, 2), '0.04% · 2 pos · now 59.88');
  });

  it('falls back to "{n} pos" only while the meta is loading or failed', () => {
    assert.equal(poolMetaLine(null, 2), '2 pos');
  });

  it('drops the fee tier when the pool gives none', () => {
    assert.equal(
      poolMetaLine({ ...META_SOL_USDC, baseFeePct: null }, 1),
      '1 pos · now 59.88',
    );
  });

  it('drops the price when the pool gives none', () => {
    assert.equal(
      poolMetaLine({ ...META_SOL_USDC, currentPrice: null }, 2),
      '0.04% · 2 pos',
    );
  });

  it('reads four significant digits below 1 for the now price', () => {
    assert.equal(
      poolMetaLine({ baseFeePct: '0.2', currentPrice: '0.00088', tokenXSymbol: 'STRK', tokenYSymbol: 'SOL' }, 1),
      '0.2% · 1 pos · now 0.00088',
    );
  });
});

describe('rangeBarGeometry', () => {
  it('fills min..max inside the window at a quarter in, half wide', () => {
    // min − ½(max−min) = 58.835, max + ½ = 62.135; 59.66 and 61.31 land at
    // 25% and 75% of that window.
    const geometry = rangeBarGeometry(59.66, 61.31, 59.88);
    assert.ok(geometry);
    assert.equal(geometry.fillLeft, 25);
    assert.equal(geometry.fillWidth, 50);
    assert.ok(Math.abs(geometry.markerLeft! - ((59.88 - 58.835) / 3.3) * 100) < 1e-9);
  });

  it('clamps a marker for a price above the window to the right end', () => {
    // 55–58 window is 53.5…59.5; the 59.88 price sits past it.
    const geometry = rangeBarGeometry(55, 58, 59.88);
    assert.ok(geometry);
    assert.equal(geometry.markerLeft, 100);
  });

  it('clamps a marker for a price below the window to the left end', () => {
    const geometry = rangeBarGeometry(55, 58, 40);
    assert.ok(geometry);
    assert.equal(geometry.markerLeft, 0);
  });

  it('places a marker for a sub-$1 price inside its own window', () => {
    // 0.00082–0.00094 window is 0.00076…0.00100.
    const geometry = rangeBarGeometry(0.00082, 0.00094, 0.00088);
    assert.ok(geometry);
    assert.ok(Math.abs(geometry.markerLeft! - ((0.00088 - 0.00076) / 0.00024) * 100) < 1e-9);
  });

  it('leaves the marker out when the price is unknown', () => {
    const geometry = rangeBarGeometry(59.66, 61.31, null);
    assert.ok(geometry);
    assert.equal(geometry.fillLeft, 25);
    assert.equal(geometry.fillWidth, 50);
    assert.equal(geometry.markerLeft, null);
  });

  it('draws nothing when the range itself is unknown or collapsed', () => {
    assert.equal(rangeBarGeometry(null, 61.31, 59.88), null);
    assert.equal(rangeBarGeometry(59.66, null, 59.88), null);
    assert.equal(rangeBarGeometry(59.66, 59.66, 59.66), null);
    assert.equal(rangeBarGeometry(61.31, 59.66, 59.88), null);
  });
});

describe('rangeCurrentPrice', () => {
  it('parses the price string', () => {
    assert.equal(rangeCurrentPrice('59.88'), 59.88);
    assert.equal(rangeCurrentPrice(' 0.00088 '), 0.00088);
  });

  it('reads blank, unparseable and non-positive as unknown', () => {
    assert.equal(rangeCurrentPrice(null), null);
    assert.equal(rangeCurrentPrice(''), null);
    assert.equal(rangeCurrentPrice('   '), null);
    assert.equal(rangeCurrentPrice('abc'), null);
    assert.equal(rangeCurrentPrice('0'), null);
    assert.equal(rangeCurrentPrice('-1'), null);
  });
});

describe('rangeLabel', () => {
  it('joins the labelled prices with a bare en dash', () => {
    assert.equal(rangeLabel(59.66, 61.31), '59.66–61.31');
    assert.equal(rangeLabel(112, 118), '112.00–118.00');
    assert.equal(rangeLabel(0.00082, 0.00094), '0.00082–0.00094');
  });

  it('shows the no-data glyph for a null price', () => {
    assert.equal(rangeLabel(null, 61.31), '—–61.31');
    assert.equal(rangeLabel(59.66, null), '59.66–—');
  });
});

describe('rangeWhyLine', () => {
  it('names the token held when the price sits above the range', () => {
    assert.equal(
      rangeWhyLine({ minPrice: 55, maxPrice: 58, outOfRange: true }, 59.88, 'SOL', 'USDC'),
      'Price 59.88 is above your range: you hold only USDC and earn no fees.',
    );
  });

  it('names the other token when the price sits below the range', () => {
    assert.equal(
      rangeWhyLine({ minPrice: 0.00082, maxPrice: 0.00094, outOfRange: true }, 0.0008, 'STRK', 'SOL'),
      'Price 0.0008 is below your range: you hold only STRK and earn no fees.',
    );
  });

  it('shows nothing while the price is unknown (meta loading or failed)', () => {
    assert.equal(rangeWhyLine({ minPrice: 55, maxPrice: 58, outOfRange: true }, null, 'SOL', 'USDC'), null);
  });

  it('shows nothing while the pool’s token symbols are unknown', () => {
    assert.equal(rangeWhyLine({ minPrice: 55, maxPrice: 58, outOfRange: true }, 59.88, null, 'USDC'), null);
    assert.equal(rangeWhyLine({ minPrice: 55, maxPrice: 58, outOfRange: true }, 59.88, 'SOL', null), null);
  });

  it('shows nothing for an in-range or unknown flag', () => {
    assert.equal(rangeWhyLine({ minPrice: 55, maxPrice: 58, outOfRange: false }, 59.88, 'SOL', 'USDC'), null);
    assert.equal(rangeWhyLine({ minPrice: 55, maxPrice: 58, outOfRange: null }, 59.88, 'SOL', 'USDC'), null);
  });

  it('shows nothing when a known price happens to sit inside the range', () => {
    assert.equal(rangeWhyLine({ minPrice: 55, maxPrice: 58, outOfRange: true }, 57, 'SOL', 'USDC'), null);
  });

  it('shows nothing without a range to compare against', () => {
    assert.equal(rangeWhyLine({ minPrice: null, maxPrice: null, outOfRange: true }, 59.88, 'SOL', 'USDC'), null);
  });
});

describe('rangeYieldText', () => {
  it('reads "{n}% / 24h" at one decimal', () => {
    assert.equal(rangeYieldText({ outOfRange: false, feeTvl24hPct: 0.2 }), '0.2% / 24h');
    assert.equal(rangeYieldText({ outOfRange: false, feeTvl24hPct: 12.34 }), '12.3% / 24h');
    assert.equal(rangeYieldText({ outOfRange: null, feeTvl24hPct: 0.5 }), '0.5% / 24h');
  });

  it('says "no fees" instead when the position is out of range', () => {
    assert.equal(rangeYieldText({ outOfRange: true, feeTvl24hPct: 0.2 }), 'no fees');
    assert.equal(rangeYieldText({ outOfRange: true, feeTvl24hPct: null }), 'no fees');
  });

  it('shows nothing when the yield is unknown', () => {
    assert.equal(rangeYieldText({ outOfRange: false, feeTvl24hPct: null }), null);
    assert.equal(rangeYieldText({ outOfRange: null, feeTvl24hPct: null }), null);
  });
});

it('keeps an exact receipt pending across sibling positions and same-name tiers', () => {
  const target = { walletAddress: 'w', poolAddress: 'a', poolName: 'SOL / USDC', address: 'new', confirmed: true };
  const rows = [position({ poolAddress: 'a' }), position({ poolAddress: 'b', address: 'new' })];
  assert.equal(selectPosition(target, 'w', rows).state, 'indexing');
  rows.push(position({ poolAddress: 'a', address: 'new' }));
  assert.deepEqual(selectPosition(target, 'w', rows), { state: 'selected', position: rows[2] });
  assert.equal(selectPosition(target, 'other', rows).state, 'disconnected');
  assert.deepEqual(selectPosition({ ...target, address: undefined }, 'w', rows), { state: 'picker', rows: [rows[0], rows[2]] });
});

it('includes both edge bins and requires price evidence', () => {
  const row = position({ lowerBinId: -1, upperBinId: 1, activePrice: 100, minPrice: 75, maxPrice: 125 });
  for (const activeBinId of [-1, 1]) {
    assert.deepEqual(positionFacts({ ...row, activeBinId }), { price: 100, bins: 3, lower: -25, upper: 25, status: 'In range' });
  }
  assert.equal(positionFacts({ ...row, activeBinId: 2 }).status, 'Out of range');
  assert.equal(positionFacts({ ...row, activeBinId: 1, activePrice: null }).status, 'Unknown');
});

it('sums individual fees once per position and withholds incomplete totals', () => {
  const leg = { amount: '1', usd: 1 };
  const rows = ['a', 'b'].map(address => position({ address, poolAddress: 'pool', poolUnclaimedFeesUsd: 4,
    unclaimedFees: { x: leg, y: leg, totalUsd: 2 } }));
  assert.equal(portfolioTotal(rows, 'unclaimedFees'), 4);
  assert.equal(portfolioTotal(rows, 'balances'), null);
});
