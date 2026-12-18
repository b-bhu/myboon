import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MeteoraPoolSummary } from '@myboon/shared/meteora';
import { matchesDiscovery, METEORA_SEGMENTS, normalizePoolSearch } from './meteora.segments';
import { meteoraDefaultFilters } from './meteora.filters';

const sol = 'So11111111111111111111111111111111111111112';
const pool = {
  tokenX: { address: sol, symbol: 'SOL' }, tokenY: { address: 'usd', symbol: 'USDC' },
  address: 'selected', tvlUsd: '100000', baseFeePct: '0.25', hasFarm: false,
} as MeteoraPoolSummary;
const saved = new Set(['selected']);
const owned = new Set([sol, 'usd']);
const filters = meteoraDefaultFilters();

test('tabs compose the same normalized search and liquidity floor', () => {
  assert.deepEqual(METEORA_SEGMENTS.map(x => x.label), ['All pairs', 'My tokens', 'Saved']);
  for (const { id } of METEORA_SEGMENTS) {
    for (const q of [' sol - usdc ', 'Sol/USDC', 'SOL USDC', sol]) {
      assert.ok(matchesDiscovery(pool, id, saved, owned, filters, normalizePoolSearch(q)));
    }
    assert.ok(!matchesDiscovery(pool, id, saved, owned, filters, 'OTHER'));
    assert.ok(!matchesDiscovery(pool, id, saved, owned, { ...filters, farmOnly: true }, ''));
    assert.ok(!matchesDiscovery(pool, id, saved, owned, { ...filters, minTvlUsd: 1e6 }, ''));
  }
});

test('saved siblings, unknown balances and same-symbol impostors stay out', () => {
  assert.ok(!matchesDiscovery({ ...pool, address: 'sibling' }, 'favorites', saved, owned, filters, ''));
  for (const mints of [undefined, new Set([sol]), new Set(['usd', 'other-sol'])]) {
    assert.ok(!matchesDiscovery(pool, 'owned', saved, mints, filters, ''));
  }
});
