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

describe('scoped portfolio evidence', () => {
  const holdings: WalletHoldings = { asOf: 'invalid', items: [], gaps: [], partial: false };
  const base = () => {
    const summary = structuredClone(walletSummaryFixture);
    summary.apps.spot = { status: 'ok', valueUsd: 0, summary: { tokens: [], tokenCount: 0 } };
    summary.apps.meteora = { status: 'ok', valueUsd: 0,
      summary: { ...summary.apps.meteora.summary!, pools: [], poolCount: 0, totalPools: 0 } };
    summary.apps.phoenix = { status: 'ok', valueUsd: 0,
      summary: { ...summary.apps.phoenix.summary!, positions: [], positionCount: 0 } };
    return summary;
  };
  const scoped = (summary: typeof walletSummaryFixture) => {
    const mapped = mapWalletSummaryApps(summary);
    return portfolioScope(summary.solana, null, summary, walletSourcesFromSummary(mapped, 'idle'), mapped);
  };
  it('separates actual inventory gaps from public enrichment, even with an empty zero', () => {
    const { totals, sources } = scoped(base());
    const result = (gaps: string[]) => balanceCoverage(totals.totalUsd, sources, { ...holdings, partial: true, gaps });
    for (const gap of [
      'Market enrichment unavailable', 'Market page unavailable', 'Market page limit reached',
      'Some holdings have no public asset mapping', 'Some market changes are unavailable or stale',
      'Provider quantity differs from confirmed holdings',
    ]) {
      assert.equal(result([gap]).value, 0);
      assert.equal(result([gap]).partial, false);
    }
    for (const gap of ['Spot page limit reached', 'Unconfirmed holding identity or quantity',
      'Duplicate holding excluded', 'Unrecognized upstream problem']) {
      assert.equal(result(['Market page unavailable', gap]).partial, true);
    }
    assert.equal(result([]).partial, true);
    assert.equal(balanceCoverage(0, sources).partial, true);
    assert.equal(balanceCoverage(0, sources, holdings, { detailError: 'offline' }).partial, true);
  });
  it('distinguishes a zero mark, zero-valued position and wholly unmarked holdings through the real mapper', () => {
    const summary = base();
    const token = { ...walletSummaryFixture.apps.spot.summary!.tokens[0], balance: 0.5, valueUsd: null, priceUsd: null };
    summary.apps.spot.summary = { tokenCount: 1, tokens: [token] };
    const check = (valueUsd: string | null) => {
      const p = scoped(summary);
      return balanceCoverage(p.totals.totalUsd, p.sources, {
        ...holdings, items: [{ assetKey: 'solana:spl:' + token.mint, kind: 'spl', mint: token.mint, symbol: token.symbol,
          decimals: 6, quantityRaw: '500000', valueUsd, priceUsd: valueUsd, move24hPct: null,
          quoteAt: null, freshness: 'stale', source: 'Helius' }],
      }, { summary: p.summary });
    };
    assert.equal(check(null).value, null);
    assert.equal(check(null).hasUnpriced, true);
    summary.apps.phoenix.summary!.positionCount = 1;
    assert.equal(check(null).value, 0);
    summary.apps.phoenix.summary!.positionCount = 0;
    summary.apps.spot.summary.tokens[0] = { ...token, valueUsd: 0, priceUsd: 0 };
    assert.equal(check('0').value, 0);
    assert.equal(check('0').partial, false);
    assert.equal(check('0').staleLabel, '');
    summary.apps.spot.summary.tokens[0].balance = null;
    assert.equal(check('0').partial, true);
    summary.apps.spot.summary.tokens[0].balance = token.balance;
    summary.apps.phoenix.valueUsd = -12;
    summary.apps.meteora.valueUsd = Number.NaN;
    assert.equal(check('0').value, -12);
    assert.equal(check('0').partial, true);
    summary.apps.meteora.valueUsd = 12;
    assert.equal(check('0').value, 0);
  });
  it('checks one exact quantity per mint, including native and wrapped SOL with the same mint', () => {
    const summary = base();
    const x = { ...walletSummaryFixture.apps.spot.summary!.tokens[0], balance: 5, valueUsd: 10 };
    const native: WalletHoldings['items'][number] = {
      assetKey: 'solana:native:' + x.mint, kind: 'native', mint: x.mint, symbol: x.symbol,
      decimals: 9, quantityRaw: '5000000000', valueUsd: '10', priceUsd: '2', move24hPct: null,
      quoteAt: null, freshness: 'missing', source: 'Helius',
    };
    const wrapped = { ...native, assetKey: 'solana:spl:' + x.mint, kind: 'spl' as const, quantityRaw: '1' };
    const dust = { ...x, balance: 1e-9 };
    const check = (tokens: typeof x[], ...items: typeof native[]) => {
      summary.apps.spot = { status: 'ok', valueUsd: 10, summary: { tokenCount: tokens.length, tokens } };
      const p = scoped(summary);
      return balanceCoverage(p.totals.totalUsd, p.sources, { ...holdings, items }, { summary: p.summary });
    };
    assert.equal(check([x], native).partial, false);
    assert.equal(check([x, dust], wrapped, native).partial, false);
    assert.equal(check([x, x], native, { ...wrapped, quantityRaw: native.quantityRaw }).partial, false);
    assert.equal(check([x, x], native, native).partial, true);
    assert.equal(check([x], { ...wrapped, quantityRaw: '5', decimals: 0 }).partial, false);
    assert.equal(check([x, x], native, { ...wrapped, mint: 'Y', assetKey: 'solana:spl:Y' }).partial, true);
    assert.equal(check([x, x], native, wrapped).partial, true);
    for (const quantityRaw of ['20', '', '-1', '5.0', ' 5', '5e0', undefined]) {
      const result = check([x], { ...wrapped, quantityRaw: quantityRaw as string, decimals: 0, valueUsd: '40' });
      assert.equal(result.partial, true, String(quantityRaw));
      assert.equal(result.value, 10);
    }
    assert.equal(check([{ ...x, balance: 9007199254740992 }], {
      ...wrapped, decimals: 0, quantityRaw: '9007199254740993',
    }).partial, true);
  });
  it('dates retained zero only by contributing summary times and omits uncertain timestamps', () => {
    const { sources } = scoped(base());
    sources.meteora.status = 'stale';
    sources.phoenix.status = 'stale';
    sources.meteora.resolvedAt = now;
    sources.phoenix.resolvedAt = now - 86400000;
    const check = () => balanceCoverage(0, sources, holdings, { detailError: 'offline' });
    assert.equal(check().value, 0);
    assert.equal(check().staleLabel, 'Stale · ' + new Date(now - 86400000).toLocaleString());
    for (const bad of [0, -1, NaN, 1e99, null]) {
      sources.phoenix.resolvedAt = bad;
      assert.equal(check().staleLabel, 'Stale');
    }
    sources.phoenix.valueUsd = null;
    assert.equal(check().staleLabel, 'Stale · ' + new Date(now).toLocaleString());
  });
});
