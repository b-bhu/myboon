/**
 * Unit tests for the pool detail's four numbers and window selection (#1095).
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * React-free, react-native-free — imports only meteora.pool-numbers.ts
 * (which imports @/lib/format and the shared Meteora types), the window
 * constants from meteora.window.ts and shared types.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildMeteoraPoolNumbers,
  reserveSplit, thinPool, matchesPosition,
  meteoraPoolFarmLine,
  meteoraPoolNumberLabels,
} from './meteora.pool-numbers';
import { METEORA_DEFAULT_WINDOW, METEORA_WINDOWS } from './meteora.window';

import { formatFee, formatUsdCompact, NO_DATA } from '@/lib/format';
import type { MeteoraPoolSummary, MeteoraWindow } from '@myboon/shared/meteora';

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

it('prices pool reserves in a common unit and keeps real zero separate from missing data', () => {
  const split = reserveSplit('21921.385', '456101.81', '59.3331')!;
  assert.equal(Math.round(100 * split.shareX), 74);
  assert.equal(Math.round(100 * split.shareY), 26);
  assert.equal(reserveSplit('0', '10', '4')?.shareY, 1);
  for (const bad of [null, '', 'NaN', '-1', 'Infinity']) {
    assert.equal(reserveSplit(bad, '1', '4'), null);
    assert.equal(reserveSplit('1', bad, '4'), null);
    assert.equal(reserveSplit('1', '1', bad), null);
  }
  assert.equal(reserveSplit('1', '1', '0'), null);
  assert.equal(reserveSplit('0', '0', '4'), null);
});

it('preserves the thin pool warning and isolates wallet and tier', () => {
  assert.ok(thinPool('99999'));
  assert.ok(!thinPool('100000') && !thinPool(null));
  const target = { pool: 'tier1', wallet: 'one' };
  assert.ok(matchesPosition('tier1', 'one', target));
  assert.ok(!matchesPosition('tier2', 'one', target));
  assert.ok(!matchesPosition('tier1', 'two', target));
});

describe('meteoraPoolNumberLabels', () => {
  it('carries the chosen window on the three windowed labels (mock: 2h)', () => {
    assert.deepEqual(meteoraPoolNumberLabels('2h'), ['Fees 2h', 'Fee/TVL 2h', 'Volume 2h', 'TVL now']);
  });

  it('labels TVL "now" for every offered window — it is never windowed', () => {
    for (const window of METEORA_WINDOWS) {
      assert.equal(meteoraPoolNumberLabels(window)[3], 'TVL now');
    }
  });
});

describe('buildMeteoraPoolNumbers', () => {
  it('formats the four numbers of the mock frame value for value', () => {
    const model = buildMeteoraPoolNumbers(poolFixture(), '2h');
    assert.deepEqual(model.cells, [
      { label: 'Fees 2h', value: '$1.1K' },
      { label: 'Fee/TVL 2h', value: '0.03%' },
      { label: 'Volume 2h', value: '$2.9M' },
      { label: 'TVL now', value: '$3.7M' },
    ]);
  });

  it('reads the chosen window from the pool\'s windowed metrics (#1091)', () => {
    const model = buildMeteoraPoolNumbers(poolFixture(), '1h');
    assert.equal(model.cells[0].value, formatUsdCompact('40'));
    assert.equal(model.cells[1].value, formatFee('0.011'));
    assert.equal(model.cells[2].value, formatUsdCompact('61000'));
  });

  it('defaults to the 24h window (the Pools default, decided 8 Dec 2026)', () => {
    const model = buildMeteoraPoolNumbers(poolFixture(), METEORA_DEFAULT_WINDOW);
    assert.equal(METEORA_DEFAULT_WINDOW, '24h');
    assert.deepEqual(model.cells.map((cell) => cell.label), [
      'Fees 24h',
      'Fee/TVL 24h',
      'Volume 24h',
      'TVL now',
    ]);
  });
});

describe('window selection', () => {
  const pool = poolFixture();
  const windows: MeteoraWindow[] = ['1h', '2h', '4h', '24h'];

  it('changes the three windowed numbers with the window', () => {
    const values = windows.map((window) =>
      buildMeteoraPoolNumbers(pool, window).cells.slice(0, 3).map((cell) => cell.value),
    );
    const unique = new Set(values.map((row) => row.join('|')));
    // The fixture gives every window its own numbers, so every window reads
    // differently — TVL is the only cell that must never change.
    assert.equal(unique.size, windows.length);
  });

  it('keeps TVL the same whatever the window', () => {
    const tvl = new Set(
      windows.map((window) => buildMeteoraPoolNumbers(pool, window).cells[3].value),
    );
    assert.equal(tvl.size, 1);
    assert.equal([...tvl][0], formatUsdCompact(pool.tvlUsd));
  });
});

describe('meteoraPoolFarmLine', () => {
  it('is the mock mini line when the pool has no farm: base and dynamic fee, then "no farm"', () => {
    assert.equal(
      meteoraPoolFarmLine(poolFixture()),
      'Fee 0.04% base, 0.05% now · no farm',
    );
  });

  it('says so when the pool has a farm', () => {
    assert.equal(
      meteoraPoolFarmLine(poolFixture({ hasFarm: true })),
      'Fee 0.04% base, 0.05% now · farm rewards',
    );
  });

  it('drops the dynamic-fee clause when the pool has none', () => {
    assert.equal(
      meteoraPoolFarmLine(poolFixture({ dynamicFeePct: null })),
      'Fee 0.04% base · no farm',
    );
  });
});

describe('buildMeteoraPoolNumbers — gaps', () => {
  it('renders NO_DATA for a windowed number the window record lacks', () => {
    const model = buildMeteoraPoolNumbers(
      poolFixture({
        windows: {
          '1h': { fees: null, volume: null, feeTvl: null },
          '2h': { fees: null, volume: null, feeTvl: null },
          '4h': { fees: null, volume: null, feeTvl: null },
          '24h': { fees: null, volume: null, feeTvl: null },
        },
      }),
      '24h',
    );
    assert.deepEqual(
      model.cells.map((cell) => cell.value),
      [NO_DATA, NO_DATA, NO_DATA, '$3.7M'],
    );
  });

  it('spells the accessible copy for screen readers, farm line included', () => {
    const model = buildMeteoraPoolNumbers(poolFixture(), '2h');
    assert.match(model.accessibilityLabel, /Fees in the last 2h: \$1,100\.00 US dollars\./);
    assert.match(model.accessibilityLabel, /Volume in the last 2h: \$2,900,000\.00 US dollars\./);
    assert.match(model.accessibilityLabel, /Total liquidity: \$3,680,000\.00 US dollars\./);
    assert.match(model.accessibilityLabel, /Fee 0\.04% base, 0\.05% now · no farm\./);
  });
});
