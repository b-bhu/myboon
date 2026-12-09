/**
 * Unit tests for the pool detail's More section (#1123): the fee breakdown,
 * the farm row, the token rows, the windowed turnover, the created date and
 * the meteora.ag URL.
 *
 * Run: pnpm --filter hybrid-expo test:markets
 *
 * React-free, react-native-free — imports only meteora.pool-more.ts (which
 * imports @/lib/format and the shared Meteora types).
 *
 * Mock: frame `Pool detail > more` (docs/design/meteora.mock.html, commit
 * 6c55825c) — the fee line is the mini line, the section carries the fee
 * breakdown, farm and rewards, the two tokens, turnover and the pool.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildMeteoraPoolMore,
  compactTokenAmount,
  formatCreatedDate,
  formatPoolFeePct,
  formatTurnover,
  meteoraPoolFarmValue,
  shortenAddress,
} from './meteora.pool-more';

import type { MeteoraPoolDetail, MeteoraTokenSummary } from '@myboon/shared/meteora';

const POOL_ADDRESS = '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const MET_MINT = 'MET1rryyzkYfgLYhtBmN7cU1Pu9Y5duHjJf2XbFsd7D';

function token(overrides: Partial<MeteoraTokenSummary> = {}): MeteoraTokenSummary {
  return { address: '', symbol: '', name: '', decimals: 0, iconUrl: null, verified: false, ...overrides };
}

function poolFixture(overrides: Partial<MeteoraPoolDetail> = {}): MeteoraPoolDetail {
  return {
    address: POOL_ADDRESS,
    pair: 'SOL / USDC',
    tokenX: token({ address: SOL_MINT, symbol: 'SOL', name: 'Wrapped SOL', decimals: 9, verified: true }),
    tokenY: token({ address: USDC_MINT, symbol: 'USDC', name: 'USD Coin', decimals: 6, verified: true }),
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
    dynamicFeePct: '0.0002',
    apr24hPct: null,
    apy24hPct: null,
    binStep: 4,
    hasFarm: false,
    tags: [],
    approvedByMeteora: true,
    reserveX: 'res-x',
    reserveY: 'res-y',
    tokenXAmount: '32420',
    tokenYAmount: '1540000',
    maxFeePct: '10',
    protocolFeePct: '0.004',
    collectFeeMode: 0,
    rewardMintX: null,
    rewardMintY: null,
    farmAprPct: null,
    farmApyPct: null,
    createdAt: '2024-03-30T03:27:42.000Z',
    ...overrides,
  };
}

/** Two known reward symbols, everything else unknown (null). */
const resolveRewardSymbol = (mint: string): string | null =>
  mint === JUP_MINT ? 'JUP' : mint === MET_MINT ? 'MET' : null;

describe('buildMeteoraPoolMore — fees', () => {
  it('shows the four fee breakdown rows of the mock frame', () => {
    const model = buildMeteoraPoolMore(poolFixture(), '2h');
    assert.deepEqual(model.feeRows.map((row) => [row.key, row.value]), [
      ['Base fee', '0.04%'],
      ['Dynamic fee now', '0.0002%'],
      ['Max fee', '10%'],
      ['Protocol fee', '0.004%'],
    ]);
  });

  it('renders "—" for a missing fee, keeping the other rows', () => {
    const model = buildMeteoraPoolMore(poolFixture({ dynamicFeePct: null, maxFeePct: null }), '2h');
    assert.equal(model.feeRows.find((row) => row.key === 'Dynamic fee now')?.value, '—');
    assert.equal(model.feeRows.find((row) => row.key === 'Max fee')?.value, '—');
    assert.equal(model.feeRows.find((row) => row.key === 'Base fee')?.value, '0.04%');
  });
});

describe('buildMeteoraPoolMore — farm and rewards', () => {
  it('says "no farm" for a pool without one (the acceptance checklist copy)', () => {
    const model = buildMeteoraPoolMore(poolFixture(), '2h');
    assert.deepEqual(model.farmRow, { key: 'Farm', value: 'no farm' });
  });

  it('reads the mock frame\'s "12% APR · JUP, MET" style row for a farm', () => {
    const model = buildMeteoraPoolMore(
      poolFixture({
        hasFarm: true,
        farmAprPct: '12',
        rewardMintX: JUP_MINT,
        rewardMintY: MET_MINT,
      }),
      '2h',
      resolveRewardSymbol,
    );
    assert.equal(model.farmRow.value, '12% APR · JUP, MET');
  });

  it('shows short addresses for reward mints no identity symbol is known for', () => {
    const model = buildMeteoraPoolMore(
      poolFixture({ hasFarm: true, farmAprPct: '12', rewardMintX: SOL_MINT, rewardMintY: null }),
      '2h',
    );
    assert.equal(model.farmRow.value, `12% APR · ${shortenAddress(SOL_MINT, 4)}`);
  });

  it('drops the sentinel reward mint and still names the known symbol', () => {
    const model = buildMeteoraPoolMore(
      poolFixture({
        hasFarm: true,
        farmAprPct: '12',
        rewardMintX: '11111111111111111111111111111111',
        rewardMintY: MET_MINT,
      }),
      '2h',
      resolveRewardSymbol,
    );
    assert.equal(model.farmRow.value, '12% APR · MET');
  });
});

describe('buildMeteoraPoolMore — tokens', () => {
  it('carries both tokens with verified ticks, short addresses and reserves', () => {
    const model = buildMeteoraPoolMore(poolFixture(), '2h');
    assert.deepEqual(model.tokenRows, [
      {
        symbol: 'SOL',
        verified: true,
        fullAddress: SOL_MINT,
        shortAddress: 'So11…1112',
        reserveLabel: '32.42K',
      },
      {
        symbol: 'USDC',
        verified: true,
        fullAddress: USDC_MINT,
        shortAddress: 'EPjF…Dt1v',
        reserveLabel: '1.54M',
      },
    ]);
  });

  it('shows "—" for a reserve the pool data lacks', () => {
    const model = buildMeteoraPoolMore(poolFixture({ tokenXAmount: null, tokenYAmount: null }), '2h');
    assert.deepEqual(model.tokenRows.map((row) => row.reserveLabel), ['—', '—']);
  });

  it('keeps unverified tokens unticked but listed', () => {
    const model = buildMeteoraPoolMore(
      poolFixture({ tokenX: token({ address: SOL_MINT, symbol: 'SOL', verified: false }) }),
      '2h',
    );
    assert.equal(model.tokenRows[0].verified, false);
  });
});

describe('buildMeteoraPoolMore — turnover', () => {
  it('is window volume divided by TVL, labelled with the chosen window', () => {
    const model = buildMeteoraPoolMore(poolFixture(), '2h');
    assert.deepEqual(model.turnoverRow, { key: 'Turnover, 2h (volume ÷ TVL)', value: '0.8×' });
  });

  it('follows the chosen window', () => {
    const model = buildMeteoraPoolMore(poolFixture(), '24h');
    assert.equal(model.turnoverRow.key, 'Turnover, 24h (volume ÷ TVL)');
    assert.equal(model.turnoverRow.value, formatTurnover('3900000', '3680000'));
  });

  it('shows "—" when TVL is 0 or unknown, or the window has no volume', () => {
    assert.equal(formatTurnover('100', '0'), '—');
    assert.equal(formatTurnover('100', null), '—');
    assert.equal(formatTurnover(null, '3680000'), '—');
    const model = buildMeteoraPoolMore(
      poolFixture({
        tvlUsd: '0',
        windows: {
          '1h': { fees: '40', volume: null, feeTvl: null },
          '2h': { fees: '1100', volume: null, feeTvl: null },
          '4h': { fees: '420', volume: null, feeTvl: null },
          '24h': { fees: '1150', volume: null, feeTvl: null },
        },
      }),
      '2h',
    );
    assert.equal(model.turnoverRow.value, '—');
  });
});

describe('buildMeteoraPoolMore — pool address and meteora.ag URL', () => {
  it('shows the pool\'s short address and created date', () => {
    const model = buildMeteoraPoolMore(poolFixture(), '2h');
    assert.equal(model.addressShort, '5rCf…AS6');
    assert.equal(model.createdValue, 'Mar 30, 2024');
  });

  it('builds the meteora.ag URL with the pool address and nothing else', () => {
    const model = buildMeteoraPoolMore(poolFixture(), '2h');
    assert.equal(model.explorerUrl, `https://www.meteora.ag/dlmm/${POOL_ADDRESS}`);
  });

  it('renders "—" for a missing or unusable created date', () => {
    assert.equal(formatCreatedDate(null), '—');
    assert.equal(formatCreatedDate('not-a-date'), '—');
  });
});

describe('meteoraPoolFarmValue', () => {
  it('returns "no farm" without one', () => {
    assert.equal(meteoraPoolFarmValue(poolFixture()), 'no farm');
  });

  it('falls back to "farm rewards" when a farm has no describable data at all', () => {
    assert.equal(meteoraPoolFarmValue(poolFixture({ hasFarm: true })), 'farm rewards');
  });
});

describe('formatting helpers', () => {
  it('formatPoolFeePct: keeps the frame\'s tiny fees readable', () => {
    assert.equal(formatPoolFeePct('0.04'), '0.04%');
    assert.equal(formatPoolFeePct('0.0002'), '0.0002%');
    assert.equal(formatPoolFeePct('10'), '10%');
    assert.equal(formatPoolFeePct('0'), '0%');
    assert.equal(formatPoolFeePct(null), '—');
  });

  it('shortenAddress: four chars, ellipsis, last three; short values pass through', () => {
    assert.equal(shortenAddress('7xQp3fA'), '7xQp3fA');
    assert.equal(shortenAddress(POOL_ADDRESS), '5rCf…AS6');
  });

  it('compactTokenAmount: the mock reserves without a currency glyph', () => {
    assert.equal(compactTokenAmount('32420'), '32.42K');
    assert.equal(compactTokenAmount('1540000'), '1.54M');
    assert.equal(compactTokenAmount('10.5'), '10.5');
    assert.equal(compactTokenAmount('0'), '0');
    assert.equal(compactTokenAmount(null), '—');
  });

  it('formatTurnover: one decimal and the × mark', () => {
    assert.equal(formatTurnover('27392000', '3680000'), '7.4×');
    assert.equal(formatTurnover('2900000', '3680000'), '0.8×');
  });

  it('buildMeteoraPoolMore spells an accessible summary', () => {
    const model = buildMeteoraPoolMore(poolFixture(), '2h');
    assert.match(model.accessibilityLabel, /Base fee: 0\.04%/);
    assert.match(model.accessibilityLabel, /Farm: no farm\./);
    assert.match(model.accessibilityLabel, /Turnover, 2h \(volume ÷ TVL\): 0\.8×\./);
    assert.match(model.accessibilityLabel, /Pool created Mar 30, 2024\./);
  });
});
