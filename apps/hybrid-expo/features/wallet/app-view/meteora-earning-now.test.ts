/**
 * Unit tests for the wallet's "Earning now" list helpers (issue #1157,
 * design docs/design/meteora.mock.html frame `Your Meteora > empty`):
 * the request options the list runs — the Pools screen's Earning segment
 * at its defaults (fee/TVL sort for the default window, the default
 * filters, page size nine) — and the row model meteoraToRow feeds the
 * wallet rows. React-free: importing ./useEarningNowPools touches only
 * the pure Meteora modules and the shared data-api client's constructor,
 * never the network, and the hook itself needs no rendering test (the
 * component hides loading and failure states behind `pools === null`).
 *
 * Run: cd apps/hybrid-expo && pnpm exec tsx --test
 * features/wallet/app-view/meteora-earning-now.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  earningNowColumns,
  earningNowQuery,
  earningNowRows,
  EARNING_NOW_SIZE,
} from './useEarningNowPools';
import { METEORA_DEFAULT_WINDOW } from '@/features/meteora/meteora.window';

import type { MeteoraPoolSummary, MeteoraTokenSummary } from '@myboon/shared/meteora';

function token(overrides: Partial<MeteoraTokenSummary> = {}): MeteoraTokenSummary {
  return {
    address: 'So11111111111111111111111111111111111111112',
    symbol: 'SOL',
    name: 'Wrapped SOL',
    decimals: 9,
    iconUrl: 'https://meteora.cdn/sol.png',
    verified: true,
    ...overrides,
  };
}

// The same fixture meteora.rows.test.ts uses: distinct numbers per window
// so the row proves which window it read; the 24h entries are the ones the
// wallet list shows at the default window.
function pool(overrides: Partial<MeteoraPoolSummary> = {}): MeteoraPoolSummary {
  return {
    address: 'PoolAddress111111111111111111111111111111',
    pair: 'SOL / USDC',
    tokenX: token(),
    tokenY: token({ address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', name: 'USD Coin', iconUrl: null }),
    currentPrice: '150.25',
    tvlUsd: '450000',
    volume24hUsd: '88000',
    fees24hUsd: '1200',
    feeTvl24hPct: '0.26',
    windows: {
      '1h': { fees: '12', volume: '12000', feeTvl: '0.12' },
      '2h': { fees: '23', volume: '23000', feeTvl: '0.23' },
      '4h': { fees: '45', volume: '45000', feeTvl: '0.45' },
      '24h': { fees: '1200', volume: '88000', feeTvl: '0.26' },
    },
    baseFeePct: '0.25',
    dynamicFeePct: '0.01',
    apr24hPct: '12.5',
    apy24hPct: '13.3',
    binStep: 20,
    hasFarm: false,
    tags: [],
    approvedByMeteora: true,
    ...overrides,
  };
}

describe('earningNowQuery', () => {
  it('is the Earning segment at the Pools screen defaults', () => {
    // The window and the fee/TVL sort ride together, and the sort key is
    // the server one for that window (meteora.window.ts).
    assert.equal(METEORA_DEFAULT_WINDOW, '24h');
    assert.deepEqual(earningNowQuery(), {
      page: 1,
      pageSize: 9,
      sortBy: 'fee_tvl_ratio_24h:desc',
      window: '24h',
      // meteoraFilterQueryOptions(meteoraDefaultFilters()): the $100k
      // liquidity floor, no tier whitelist, no farm-only.
      minTvlUsd: '100000',
      feeTiers: undefined,
      farmOnly: false,
    });
  });

  it('asks for nine pools — the issue page size (EARNING_NOW_SIZE)', () => {
    assert.equal(EARNING_NOW_SIZE, 9);
    assert.equal(earningNowQuery().pageSize, 9);
  });

  it('carries the default filters, not a search or a page beyond the first', () => {
    const query = earningNowQuery();
    assert.equal(query.query, undefined);
    assert.equal(query.page, 1);
  });
});

describe('earningNowColumns', () => {
  it('labels the first three with the window and TVL with "now"', () => {
    assert.deepEqual(earningNowColumns(METEORA_DEFAULT_WINDOW), [
      { label: 'Fees', sub: '24h' },
      { label: 'Fee/TVL', sub: '24h' },
      { label: 'Vol', sub: '24h' },
      { label: 'TVL', sub: 'now' },
    ]);
  });

  it('follows the window it is given (the default wins in the app)', () => {
    assert.deepEqual(earningNowColumns('2h').map((column) => column.sub), ['2h', '2h', '2h', 'now']);
  });
});

describe('earningNowRows', () => {
  it('maps a pool to the wallet row: title with spaces, the fee/bin line, cells 0-3', () => {
    const row = earningNowRows([pool()])[0];
    assert.equal(row.address, 'PoolAddress111111111111111111111111111111');
    assert.equal(row.title, 'SOL / USDC');
    assert.equal(row.feeBinLine, '0.25% · bin 20');
    assert.deepEqual(row.cells.map((cell) => cell.text), ['$1.2K', '0.26%', '$88.0K', '$450.0K']);
    // Fees and Fee/TVL read the bold primary tone; Vol and TVL are dim.
    assert.equal(row.cells[0].tone, undefined);
    assert.equal(row.cells[1].tone, undefined);
    assert.equal(row.cells[2].tone, 'dim');
    assert.equal(row.cells[3].tone, 'dim');
    assert.equal(row.cells.length, 4);
    assert.equal(row.href, '/markets/meteora/PoolAddress111111111111111111111111111111');
    assert.match(row.a11yLabel, /Open SOL USDC Meteora pool\./);
    assert.match(row.a11yLabel, /fees in the last 24h\./);
  });

  it('reads only the default window numbers (the fixture 1h cells stay hidden)', () => {
    // The 1h fixtures differ on purpose; a window mix-up shows here.
    const row = earningNowRows([pool()])[0];
    assert.notDeepEqual(row.cells.map((cell) => cell.text), ['$12.00', '0.12%', '$12.0K', '$450.0K']);
  });

  it('builds the fee/bin line from feeText and binText — no "New", Small or Farm word', () => {
    const farmed = earningNowRows([pool({ hasFarm: true, tags: ['new'] })])[0];
    assert.equal(farmed.feeBinLine, '0.25% · bin 20');
  });

  it('maps every pool in order and keeps unknown windowed numbers as the no-data glyph', () => {
    const rows = earningNowRows([pool(), pool({ address: 'PoolAddress222222222222222222222222222222', windows: {
      ...pool().windows,
      '24h': { fees: null, volume: '88000', feeTvl: '0.26' },
    } })]);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].address, 'PoolAddress222222222222222222222222222222');
    assert.equal(rows[1].cells[0].text, '—');
  });
});
