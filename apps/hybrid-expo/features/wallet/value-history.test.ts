import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { historyWindow } from './token-history';
import { balanceCoverage, historyPath, portfolioGrid } from './value-history';
import type { WalletHoldings, WalletValuePage } from '@myboon/shared/wallet-summary';
import { WALLET_PROTOCOL_IDS, type WalletSourcesState } from './wallet.types';

describe('portfolio history', () => {
  it('requests source scoped UTC windows and requires every source at each bucket', () => {
    const window = historyWindow('1D', Date.UTC(2026, 11, 21, 12));
    const path = historyPath('polymarket', '0xabc', window)!;
    assert.match(path, /evm=0xabc/);
    assert.match(path, /source=polymarket/);
    const at = new Date(window.start + window.step).toISOString();
    const page = (source: string, value: string): WalletValuePage => ({
      source: source as WalletValuePage['source'],
      coverage: 'complete',
      asOf: at,
      gaps: [],
      nextCursor: null,
      from: new Date(window.start).toISOString(),
      to: new Date(window.end).toISOString(),
      interval: '1h',
      points: [{ at, observedAt: at, valueUsd: value }],
    });
    const grid = portfolioGrid([page('spot', '2.25'), page('phoenix', '3.75')], window);
    assert.equal(grid[0]?.value, 6);
    assert.equal(grid[1]?.value, null);
    assert.equal(portfolioGrid([page('spot', '2.25'), undefined], window)[0]?.value, null);
  });
});

describe('balance coverage', () => {
  const sources: WalletSourcesState = Object.fromEntries(WALLET_PROTOCOL_IDS.map((id) => [id, {
    status: id === 'spot' ? 'resolved' : 'idle', valueUsd: id === 'spot' ? 0 : null,
    resolvedAt: id === 'spot' ? 1 : null, error: null, detail: null,
  }])) as WalletSourcesState;
  const holdings: WalletHoldings = {
    asOf: '2026-12-21T00:00:00.000Z', gaps: [], partial: false,
    items: [{ assetKey: 'spl:mint', kind: 'spl', mint: 'mint', symbol: 'UNK', quantityRaw: '1200',
      decimals: 2, valueUsd: null, priceUsd: null, move24hPct: null, quoteAt: null,
      freshness: 'missing', source: 'helius' }],
  };

  it('keeps a measured zero distinct from unknown and marks all-unpriced as unavailable', () => {
    assert.equal(balanceCoverage(0, sources, { ...holdings, items: [] }).value, 0);
    assert.equal(balanceCoverage(0, sources, holdings).value, null);
    assert.equal(balanceCoverage(0, sources, holdings).partial, true);
  });

  it('keeps the known subtotal when another held asset has no price', () => {
    const mixed = { ...sources, phoenix: { ...sources.phoenix, status: 'resolved' as const, valueUsd: 12, resolvedAt: 2 } };
    const result = balanceCoverage(12, mixed, holdings);
    assert.equal(result.value, 12);
    assert.equal(result.unpriced, 1);
    assert.equal(result.partial, true);
  });
});
