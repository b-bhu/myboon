import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { balanceCoverage, solWindow, solSeries } from './value-history';
import { portfolioScope } from './wallet.totals';
import { walletSummaryFixture, type WalletHoldings } from '@myboon/shared/wallet-summary';
import { mapWalletSummaryApps } from './wallet-summary.mapping';
import { walletSourcesFromSummary } from './wallet-sources-from-summary';
import { WALLET_PROTOCOL_IDS, type WalletSourcesState } from './wallet.types';

const now = Date.parse('2026-12-22T15:34Z');
const root = '/market/history?instrument=coin%3Asolana&';
it('requests public SOL with exact closed UTC windows and an extra comparison close', () => {
  for (const [p, start, count] of [
    ['1D', '2026-12-21T14', 25],
    ['1W', '2026-12-15T14', 169],
    ['1M', '2026-11-22T14', 721],
    ['3M', '2026-09-22T00', 91],
    ['1Y', '2025-12-21T00', 366],
  ] as const) {
    const w = solWindow(p, now);
    const h = start.endsWith('14');
    assert.equal(
      w.path,
      root +
        'interval=' +
        (h ? '1h' : '1d') +
        '&currency=USD&from=' +
        start +
        '%3A00%3A00.000Z&to=2026-12-22T' +
        (h ? '15' : '00') +
        '%3A00%3A00.000Z',
    );
    assert.equal((w.end - w.start) / w.step, count);
  }
  assert.equal(solWindow('All', now).path, root + 'currency=USD&range=all');
});
it('keeps gaps and dates for All without a 1Y fallback or shortened comparison', () => {
  const w = solWindow('All', now);
  const data = {
    instrument: 'coin:solana',
    currency: 'USD',
    from: '2023-01-01T00:00Z',
    to: '2026-12-22T00:00Z',
    asOf: '2026-12-22T15:00Z',
    interval: '1d',
    coverage: 'partial',
    attribution: 'CoinGecko',
    points: [
      { time: '2023-01-02T00:00Z', close: 100, volume: null },
      { time: '2026-12-22T00:00Z', close: 90, volume: null },
    ],
  } as const;
  const series = () => solSeries({ ...data, points: data.points.map((p) => ({ ...p })) }, w);
  assert.equal(series().delta?.toFixed(2), '-10.00');
  assert.equal(series().grid[1]?.value, null);
  const first = data.points[0];
  assert.equal(solSeries({ ...data, points: [first] }, w).delta, null);
  assert.equal(solSeries({ ...data, points: [{ ...first, close: 0 }, data.points[1]] }, w).delta, null);
  assert.throws(() => solSeries({ ...data, points: [data.points[1], first] }, w));
});
it('counts four equities once, excludes legacy and disconnects absent identities', () => {
  const mapped = mapWalletSummaryApps(walletSummaryFixture);
  const raw = walletSourcesFromSummary(mapped, 'loading');
  const project = (s: string | null, e: string | null) =>
    portfolioScope(s, e, walletSummaryFixture, raw, mapped);
  const both = project('sol', 'deposit');
  assert.ok(both.legacyFunded);
  assert.equal(both.summary?.apps.pacifica.valueUsd, null);
  assert.equal(
    both.totals.totalUsd?.toFixed(2),
    (walletSummaryFixture.apps.spot.valueUsd! + 10562.35 + 43012.4 + 8231.75).toFixed(2),
  );
  assert.equal(project(null, 'deposit').totals.totalUsd, 8231.75);
  assert.equal(project(null, null).totals.totalUsd, null);
  assert.equal(project('sol', null).sources.polymarket.status, 'idle');
});
describe('balance coverage', () => {
  const sources: WalletSourcesState = Object.fromEntries(
    WALLET_PROTOCOL_IDS.map((id) => [
      id,
      {
        status: id === 'spot' ? 'resolved' : 'idle',
        valueUsd: id === 'spot' ? 0 : null,
        resolvedAt: id === 'spot' ? 1 : null,
        error: null,
        detail: null,
      },
    ]),
  ) as WalletSourcesState;
  const holdings: WalletHoldings = {
    asOf: '2026-12-21T00:00:00.000Z',
    gaps: [],
    partial: false,
    items: [
      {
        assetKey: 'spl:mint',
        kind: 'spl',
        mint: 'mint',
        symbol: 'UNK',
        quantityRaw: '1200',
        decimals: 2,
        valueUsd: null,
        priceUsd: null,
        move24hPct: null,
        quoteAt: null,
        freshness: 'missing',
        source: 'helius',
      },
    ],
  };

  it('keeps a measured zero distinct from unknown and marks all-unpriced as unavailable', () => {
    assert.equal(balanceCoverage(0, sources, { ...holdings, items: [] }).value, 0);
    assert.equal(balanceCoverage(0, sources, holdings).value, null);
    assert.equal(balanceCoverage(0, sources, holdings).partial, true);
  });

  it('keeps the known subtotal when another held asset has no price', () => {
    const mixed = {
      ...sources,
      phoenix: { ...sources.phoenix, status: 'resolved' as const, valueUsd: 12, resolvedAt: 2 },
    };
    const result = balanceCoverage(12, mixed, holdings);
    assert.equal(result.value, 12);
    assert.equal(result.unpriced, 1);
    assert.equal(result.partial, true);
  });
});
