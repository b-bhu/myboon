/**
 * Pure test for the Polymarket app view top-block figures (issue #772).
 *
 * Covers the frame's acceptance scenario ("$120.00" / "$292.00" / "+$18.40"),
 * the signed loss and zero the design's `sg` renders, the no-data glyph for
 * every null figure, an unavailable slot with no figures, no summary, and
 * the two formatters the top block shares with meteora-top.ts.
 *
 * Run: pnpm --filter hybrid-expo test:wallet
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { polymarketTopFigures, signedUsd, usd } from './polymarket-top';
import { NO_DATA } from '@/lib/format';
import type {
  AppSummary,
  PolymarketSummary,
  VenueStatus,
  WalletSummary,
} from '@myboon/shared/wallet-summary';

/** A minimal summary: every other app disconnected, Polymarket from the input. */
function summaryWithPolymarket(poly: AppSummary<PolymarketSummary>): WalletSummary {
  const emptyApp = {
    status: 'not_connected' as VenueStatus,
    valueUsd: null,
    summary: null,
  };
  return {
    solana: 'SolanaAddr',
    evm: 'EvmAddr',
    fetchedAt: '2026-11-23T00:00:00Z',
    apps: {
      polymarket: poly,
      phoenix: emptyApp,
      pacifica: emptyApp,
      meteora: emptyApp,
      spot: emptyApp,
    },
  };
}

function polymarketWith(figures: {
  cashUsd: number | null;
  openPositionsValueUsd: number | null;
  totalPnlUsd: number | null;
}): AppSummary<PolymarketSummary> {
  return {
    status: 'ok',
    valueUsd: (figures.cashUsd ?? 0) + (figures.openPositionsValueUsd ?? 0),
    summary: {
      cashUsd: figures.cashUsd,
      openPositionsValueUsd: figures.openPositionsValueUsd,
      readyToCollectUsd: null,
      totalPnlUsd: figures.totalPnlUsd,
      openPositionCount: 2,
    },
  };
}

describe('polymarketTopFigures', () => {
  it('formats the frame scenario: $120.00, $292.00 and a signed gain', () => {
    const figures = polymarketTopFigures(
      summaryWithPolymarket(
        polymarketWith({
          cashUsd: 120,
          openPositionsValueUsd: 292,
          totalPnlUsd: 18.4,
        }),
      ),
    );
    assert.deepEqual(figures, {
      cashAvailable: '$120.00',
      openPositions: '$292.00',
      totalPnl: '+$18.40',
    });
  });

  it('renders a loss with the design minus sign', () => {
    const figures = polymarketTopFigures(
      summaryWithPolymarket(
        polymarketWith({ cashUsd: 60, openPositionsValueUsd: 12, totalPnlUsd: -5.96 }),
      ),
    );
    assert.equal(figures?.totalPnl, '−$5.96');
  });

  it('renders a zero P&L signed positive, never blank (design sg)', () => {
    const figures = polymarketTopFigures(
      summaryWithPolymarket(
        polymarketWith({ cashUsd: 120, openPositionsValueUsd: 292, totalPnlUsd: 0 }),
      ),
    );
    assert.equal(figures?.totalPnl, '+$0.00');
  });

  it('shows the no-data glyph for a null figure, never $0.00', () => {
    const withNullCash = polymarketTopFigures(
      summaryWithPolymarket(
        polymarketWith({ cashUsd: null, openPositionsValueUsd: 292, totalPnlUsd: 18.4 }),
      ),
    );
    assert.equal(withNullCash?.cashAvailable, NO_DATA);
    assert.notEqual(withNullCash?.cashAvailable, '$0.00');

    const withNullOpen = polymarketTopFigures(
      summaryWithPolymarket(
        polymarketWith({ cashUsd: 120, openPositionsValueUsd: null, totalPnlUsd: 18.4 }),
      ),
    );
    assert.equal(withNullOpen?.openPositions, NO_DATA);

    const withNullPnl = polymarketTopFigures(
      summaryWithPolymarket(
        polymarketWith({ cashUsd: 120, openPositionsValueUsd: 292, totalPnlUsd: null }),
      ),
    );
    assert.equal(withNullPnl?.totalPnl, NO_DATA);
  });

  it('carries NO_DATA cells while the Polymarket slot has no figures', () => {
    const figures = polymarketTopFigures(
      summaryWithPolymarket({
        status: 'unavailable',
        valueUsd: null,
        summary: null,
        error: 'upstream failed',
      }),
    );
    assert.deepEqual(figures, {
      cashAvailable: NO_DATA,
      openPositions: NO_DATA,
      totalPnl: NO_DATA,
    });
  });

  it('gives null for no summary at all (the caller shows skeleton or banner)', () => {
    assert.equal(polymarketTopFigures(null), null);
  });
});

describe('usd / signedUsd', () => {
  it('formats money like the design helpers', () => {
    assert.equal(usd(1250.5), '$1,250.50');
    assert.equal(signedUsd(18.4), '+$18.40');
    assert.equal(signedUsd(-5.96), '−$5.96');
    assert.equal(signedUsd(0), '+$0.00');
  });
});
