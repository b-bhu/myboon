import { decodeIndicator } from './indicator-data';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isActivityPage, visibleSample } from './activity-data';
import { isWalletActivityResult } from './wallet-activity.api';
import type { TokenHeatmapResult } from './token-heatmap.types';

const pool = '9RqDTfwCx2SgxsvKpspQHc38HUo3B6hRd3oR9JR966Ps';
const base = 'So11111111111111111111111111111111111111112';
const quote = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const asOf = '2026-12-13T00:00:00Z';
const common = { scope: 'solana', coverage: 'sample', asOf, attribution: 'CG', nextCursor: null };
const item = { poolId: 'solana:' + pool, pool, network: 'solana', name: 'SOL / USDC', base, quote,
  volumeUsd: 33, liquidityUsd: null };

test('attention and search accept ten one-based ranks and reject a zero-ranked first pool', () => {
  const items = Array.from({ length: 10 }, (_, i) => {
    const address = '0x' + (i + 1).toString(16).padStart(40, '0');
    return { poolId: 'eth:' + address, pool: address, network: 'eth', name: 'WETH / USDC',
      base: '0x' + 'a'.repeat(40), quote: '0x' + 'b'.repeat(40), venue: 'uniswap_v3',
      rank: i + 1, rankAt: asOf, volumeUsd: 125.5, liquidityUsd: 25000, period: '24h' };
  });
  const page = { ...common, scope: 'cross-network', items };
  for (const path of ['/market/activity/attention', '/market/discovery?kind=search']) {
    assert.equal(isActivityPage(page, path), true);
    for (const rank of [0, -1, 1.5, '1']) {
      assert.equal(isActivityPage({ ...page, items: [{ ...items[0], rank }, ...items.slice(1)] }, path), false);
    }
    assert.equal(isActivityPage({ ...page, items: [item, items[9]] }, path), true);
  }
});

test('pool and liquidity pages reject wrong networks, duplicates and unknown coverage', () => {
  const path = '/market/discovery?kind=trending';
  assert.equal(isActivityPage({ ...common, items: [item] }, path), true);
  assert.equal(isActivityPage({ ...common, items: [item, item] }, path), false);
  assert.equal(isActivityPage({ ...common, items: [{ ...item, network: 'eth' }] }, path), false);
  assert.equal(isActivityPage({ ...common, items: [item] }, '/market/activity/sectors'), false);
  const events = '/market/discovery/solana/' + pool + '/liquidity';
  assert.equal(isActivityPage({ ...common, coverage: 'unsupported', items: [] }, events), true);
  assert.equal(isActivityPage({ ...common, coverage: 'page', items: [{ id: '1', kind: 'add', volumeUsd: null, observedAt: asOf }] }, events), true);
  assert.equal(isActivityPage({ ...common, items: [] }, events), false);
});

test('stale or failed heatmap reads hide prices without mutating the accepted sample', () => {
  const sample = { interval: '1h', status: 'ready', fetchedAt: asOf, tokens: [{ priceUsd: 1, priceChangePct: 2 }] } as TokenHeatmapResult;
  assert.equal(visibleSample(sample, '1h', 'offline', Date.parse(asOf))?.tokens[0].priceChangePct, null);
  assert.equal(visibleSample(sample, '1h', null, Date.parse(asOf))?.tokens[0].priceUsd, 1);
  assert.equal(visibleSample(sample, '6h', null, Date.parse(asOf)), null);
  assert.equal(visibleSample(sample, '1h', null, Date.parse(asOf) + 1_800_000), null);
});

test('public wallet transfers require provenance and a verified direction without KOL labels', () => {
  const transfer = { id: 't', wallet: pool, signature: '5'.repeat(88), mint: quote, direction: 'in', amount: null, observedAt: asOf };
  const result = { chain: 'solana', source: 'coingecko', status: 'partial', partial: true, stale: false, fetchedAt: asOf,
    nextRefreshAt: null, attribution: 'CG', coverage: { tokens: [{ address: base, symbol: 'SOL', name: 'Solana' }],
      walletCount: 1, limited: true, lookbackDays: 30 }, provenance: [{ wallet: pool, role: 'holder', seed: base }],
    streams: { trades: 'unavailable', transfers: 'ready' }, activities: [], transfers: [transfer] };
  assert.equal(isWalletActivityResult(result), true);
  for (const patch of [{ direction: 'sell' }, { wallet: quote }, { mint: null }, { amount: -1 }])
    assert.equal(isWalletActivityResult({ ...result, transfers: [{ ...transfer, ...patch }] }), false);
  assert.equal(isWalletActivityResult({ ...result, provenance: [] }), false);
});

test('sentiment may omit prior change, flows replace revisions and distinguish missing from zero', () => {
  const envelope = { ...common, provider: 'test', updatedAt: asOf, stale: false };
  const sentiment = { observedAt: asOf, value: 52, scale: '0–100' };
  assert.deepEqual(decodeIndicator('sentiment', { ...envelope, items: [sentiment] })?.items, [sentiment]);
  const first = { assetId: 'btc', tradingDate: '2026-12-11', netFlow: 0, revision: 1, currency: 'USD', status: 'preliminary' };
  const correction = { ...first, revision: 2, netFlow: -12, status: 'final' };
  const closed = { ...first, tradingDate: '2026-12-12', netFlow: null, status: 'closed' };
  assert.deepEqual(decodeIndicator('us-etf-flows', { ...envelope, items: [correction, first, closed] })?.items, [closed, correction]);
  assert.equal(decodeIndicator('us-etf-flows', { ...envelope, items: [{ ...first, status: 'missing' }] }), null);
});
