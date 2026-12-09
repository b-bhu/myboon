/**
 * Unit tests for the pure portfolio helpers (issue #768): each app's
 * summary line, the $1 dust filter, the Apps/Spot groups (sorted, hidden
 * statuses), and the top-5 cut. Pure scenarios only — no screen consumes
 * these helpers yet.
 *
 * Run: pnpm --filter hybrid-expo test:wallet
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { NO_DATA } from '@/lib/format';
import { walletSummaryFixture, type WalletSummary } from '@myboon/shared/wallet-summary';

import {
  appSummaryLines,
  DUST_USD,
  portfolioEmptyLine,
  portfolioRows,
  topFive,
  type PortfolioEmptyVenue,
} from './wallet-portfolio.rows';

/** Independent fixture copy, mutated per scenario. */
function scenario(): WalletSummary {
  return structuredClone(walletSummaryFixture);
}

describe('appSummaryLines', () => {
  it('polymarket line: Cash · Bets · signed P&L', () => {
    assert.equal(
      appSummaryLines(scenario()).polymarket,
      'Cash $1,250.50 · Bets $6,750.00 · +$980.75',
    );
  });

  it('phoenix line: Equity · position count · signed P&L', () => {
    assert.equal(
      appSummaryLines(scenario()).phoenix,
      'Equity $43,012.40 · 2 positions · +$512.20',
    );
  });

  it('pacifica line: Available · count (singular) · NO_DATA P&L', () => {
    assert.equal(
      appSummaryLines(scenario()).pacifica,
      `Available $9,621.40 · 1 position · ${NO_DATA}`,
    );
  });

  it('meteora line: pools count with + while hasMore · fees', () => {
    assert.equal(appSummaryLines(scenario()).meteora, '2+ pools · $18.40 fees');
  });

  it('meteora line: no + and singular pool when hasMore is false', () => {
    const s = scenario();
    const summary = s.apps.meteora.summary;
    if (!summary) throw new Error('fixture must have a meteora summary');
    summary.poolCount = 1;
    summary.hasMore = false;
    summary.unclaimedFeesUsd = 0;
    assert.equal(appSummaryLines(s).meteora, '1 pool · $0.00 fees');
  });

  it('negative P&L takes a minus sign and zero P&L a plus sign', () => {
    const s = scenario();
    const summary = s.apps.polymarket.summary;
    if (!summary) throw new Error('fixture must have a polymarket summary');
    summary.totalPnlUsd = -3;
    assert.equal(
      appSummaryLines(s).polymarket,
      'Cash $1,250.50 · Bets $6,750.00 · -$3.00',
    );
    summary.totalPnlUsd = 0;
    assert.equal(appSummaryLines(s).polymarket, 'Cash $1,250.50 · Bets $6,750.00 · +$0.00');
  });

  it('not_connected app produces no line', () => {
    const s = scenario();
    s.apps.polymarket = { status: 'not_connected', valueUsd: null, summary: null };
    const lines = appSummaryLines(s);
    assert.equal(lines.polymarket, undefined);
    assert.ok(lines.phoenix && lines.pacifica && lines.meteora);
  });
});

describe('portfolioRows', () => {
  it('apps rows sorted by value desc', () => {
    const { apps } = portfolioRows(scenario());
    assert.deepEqual(
      apps.map((row) => [row.id, row.valueUsd]),
      [
        ['phoenix', 43012.4],
        ['pacifica', 12855.9],
        ['meteora', 10562.35],
        ['polymarket', 8231.75],
      ],
    );
    assert.deepEqual(
      apps.map((row) => row.group),
      ['apps', 'apps', 'apps', 'apps'],
    );
  });

  it('spot group: one chain row, Solana, from the spot app value (#770)', () => {
    const { spot } = portfolioRows(scenario());
    assert.deepEqual(
      spot.map((row) => [row.chain, row.valueUsd]),
      [['solana', 5322.75]],
    );
    assert.ok(spot.every((row) => !('summaryLine' in row)));
    assert.deepEqual(
      spot.map((row) => row.group),
      ['spot'],
    );
  });

  it('values under $1 are hidden as dust, $1 exactly is kept', () => {
    const s = scenario();
    assert.equal(DUST_USD, 1);
    s.apps.spot.valueUsd = 0.99;
    assert.deepEqual(portfolioRows(s).spot, []);
    s.apps.spot.valueUsd = 1;
    assert.deepEqual(portfolioRows(s).spot, [{ group: 'spot', chain: 'solana', valueUsd: 1 }]);
    // A null (failed) value is not dust: the row stays so the value slot
    // can show the no-data glyph (#770).
    s.apps.spot.valueUsd = null;
    assert.deepEqual(portfolioRows(s).spot, [{ group: 'spot', chain: 'solana', valueUsd: null }]);
  });

  it('not_connected app produces no row (the rule under Rule / change)', () => {
    const s = scenario();
    s.apps.phoenix = { status: 'not_connected', valueUsd: null, summary: null };
    const { apps } = portfolioRows(s);
    assert.ok(!apps.some((row) => row.id === 'phoenix'));
  });

  it('ok app with a null value and an unavailable app produce no row', () => {
    const s = scenario();
    s.apps.phoenix.valueUsd = null;
    s.apps.meteora = { status: 'unavailable', valueUsd: null, summary: null, error: 'upstream down' };
    const { apps } = portfolioRows(s);
    assert.deepEqual(
      apps.map((row) => row.id),
      ['pacifica', 'polymarket'],
    );
  });

  it('a dust app value is hidden too', () => {
    const s = scenario();
    s.apps.polymarket.valueUsd = 0.5;
    const { apps } = portfolioRows(s);
    assert.ok(!apps.some((row) => row.id === 'polymarket'));
  });
});

describe('topFive', () => {
  it('cuts to the top 5 in order and counts the rest', () => {
    const cut = topFive([50, 40, 30, 25, 20, 15].map((valueUsd) => ({ valueUsd })));
    assert.deepEqual(
      cut.top.map((row) => row.valueUsd),
      [50, 40, 30, 25, 20],
    );
    assert.equal(cut.moreCount, 1);
  });

  it('under the limit: every row is top, moreCount 0', () => {
    const { apps } = portfolioRows(scenario());
    assert.equal(apps.length, 4);
    const cut = topFive(apps);
    assert.equal(cut.top.length, 4);
    assert.equal(cut.moreCount, 0);
  });

  it('empty group cuts to empty', () => {
    const cut = topFive([]);
    assert.deepEqual(cut.top, []);
    assert.equal(cut.moreCount, 0);
  });

  it('limit is the second argument', () => {
    const cut = topFive([50, 40, 30, 25, 20, 15].map((valueUsd) => ({ valueUsd })), 2);
    assert.deepEqual(cut.top, [{ valueUsd: 50 }, { valueUsd: 40 }]);
    assert.equal(cut.moreCount, 4);
  });
});

describe('portfolioEmptyLine (#1140)', () => {
  /** Same state for all four apps, Spot separately, as the mapped state sees it. */
  function venues(
    apps: PortfolioEmptyVenue,
    spot: PortfolioEmptyVenue,
  ): Parameters<typeof portfolioEmptyLine>[1] {
    return { polymarket: apps, phoenix: apps, pacifica: apps, meteora: apps, spot };
  }

  it('connected apps all under $1: the apps line says why nothing shows', () => {
    assert.equal(
      portfolioEmptyLine('apps', venues({ status: 'ok', valueUsd: 0.5 }, { status: 'ok', valueUsd: 19.65 })),
      'Nothing above $1 in your apps yet.',
    );
    // A stale app connected before and failed now is still connected —
    // the same rule as the header's `apps` count.
    assert.equal(
      portfolioEmptyLine('apps', venues({ status: 'stale', valueUsd: 0.5 }, { status: 'ok', valueUsd: 19.65 })),
      'Nothing above $1 in your apps yet.',
    );
  });

  it('no app connected: the apps line stays "No app balances yet."', () => {
    assert.equal(
      portfolioEmptyLine('apps', venues({ status: 'not_connected', valueUsd: null }, { status: 'ok', valueUsd: 19.65 })),
      'No app balances yet.',
    );
  });

  it('Spot holds only dust: the line names the dust line', () => {
    assert.equal(
      portfolioEmptyLine('spot', venues({ status: 'not_connected', valueUsd: null }, { status: 'ok', valueUsd: 0.99 })),
      'Nothing above $1 in Spot yet.',
    );
  });

  it('nothing held in Spot: the line stays "No spot holdings yet."', () => {
    assert.equal(
      portfolioEmptyLine('spot', venues({ status: 'ok', valueUsd: 0.5 }, { status: 'ok', valueUsd: 0 })),
      'No spot holdings yet.',
    );
    // Not connected holds nothing either.
    assert.equal(
      portfolioEmptyLine('spot', venues({ status: 'ok', valueUsd: 0.5 }, { status: 'not_connected', valueUsd: null })),
      'No spot holdings yet.',
    );
  });
});
