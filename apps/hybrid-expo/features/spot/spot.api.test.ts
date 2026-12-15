import assert from 'node:assert/strict';
import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const stats = '2026-12-14T01:00:00Z';
const quote = '2026-12-14T02:00:00Z';
const fallback = '2026-12-14T03:00:00Z';

function setup(unavailable = false) {
  const requests: string[] = [];
  async function fetchWithTimeout(path: string) {
    requests.push(path);
    if (path.startsWith('/market/') && unavailable) throw Error('Unavailable');
    const data = path.startsWith('/market/') ? { items: [
      { assetKey: 'a', priceUsd: 10, asOf: quote, stale: false },
      { assetKey: 'b', priceUsd: 20, asOf: quote, stale: true },
    ] } : path.startsWith('/swap/prices') ? { prices: [
      { mint: 'b', usdPrice: 2, blockId: 11 }, { mint: 'c', usdPrice: null, blockId: null },
    ], asOf: fallback } : { items: ['a', 'b', 'c'].map((mint, i) => ({
      identity: { mint }, usdPrice: i === 2 ? null : i + 1, updatedAt: stats,
    })) };
    return { ok: true, json: async () => data };
  }
  const source = readFileSync(new URL('./spot.api.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } });
  const api = {} as typeof import('./spot.api');
  runInNewContext(outputText, { exports: api, require: () => ({
    fetchWithTimeout, resolveApiBaseUrl: () => '', apiClientSessionHeaders: () => ({}),
  }) });
  return { api, requests };
}

test('list enrichment preserves Jupiter stats and identifies the actual price source and observation', async () => {
  const result = await setup().api.fetchSpotTokens();
  assert.deepEqual(Array.from(result.items, row => [row.usdPrice, row.priceSource, row.priceAsOf, row.updatedAt]), [
    [10, 'coingecko', quote, stats], [2, 'jupiter', stats, stats], [null, null, null, stats],
  ]);
  const search = await setup(true).api.searchSpotTokens('a');
  assert.equal(search.items[0]!.priceSource, 'jupiter');
  assert.equal(search.items[0]!.usdPrice, 1);
});

test('profile keeps individual quote times and requests Jupiter only for missing prices', async () => {
  const { api, requests } = setup();
  const result = await api.fetchSpotPrices(['a', 'b', 'c', 'a']);
  assert.equal(requests.at(-1), '/swap/prices?ids=b%2Cc');
  assert.deepEqual(Array.from(result.prices, row => [row.mint, row.priceSource, row.priceAsOf, row.blockId]), [
    ['a', 'coingecko', quote, null], ['b', 'jupiter', fallback, 11], ['c', null, null, null],
  ]);
  assert.equal(result.asOf, quote);
});
