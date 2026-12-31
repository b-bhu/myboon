import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Connection, PublicKey } from '@solana/web3.js';
import { MeteoraSdkClient } from '@myboon/shared/meteora';
import { MeteoraDataApiClient } from '@myboon/shared/meteora/data-api';
import { loadPools, poolBars } from './meteora-pools';

const sol = { symbol: 'SOL', address: 'So11111111111111111111111111111111111111112', decimals: 9, is_verified: true };
const usdc = { symbol: 'USDC', address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6, is_verified: true };
const usdt = { symbol: 'USDT', address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', decimals: 6, is_verified: true };
const main = {
  address: '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6', token_x: sol, token_y: usdc,
  tvl: 1300000, volume: { '24h': 0 }, pool_config: { base_fee_pct: 0.04 },
};
const stable = { ...main, token_x: usdc, token_y: usdt, address: 'ARwi1S4DaiTG5DX7S4M4ZsrXqpMD1MrTmbu9ue2tpmEq' };
const saved = { ...main, address: 'DQ9weJhfiU4iL5LUoeshDrm5KxDHCMiSbnnKJz7buMcf', tvl: 1000 };

function fixture(reply: (url: URL) => unknown) {
  const urls: URL[] = [];
  const client = new MeteoraDataApiClient({
    maxRetries: 0,
    fetch: async input => {
      const url = new URL(String(input));
      urls.push(url);
      const result = reply(url);
      if (!result) throw Error('Unavailable');
      return new Response(JSON.stringify(Array.isArray(result)
        ? { data: result, pages: 10, current_page: 1 } : result));
    },
  });
  return { urls, client };
}

test('an older or stale result cannot hide a valid comparison from another page', async () => {
  const { client } = fixture(() => [main, saved]);
  const { comparison, rows } = await loadPools({
    getPool: client.getPool.bind(client),
    async listPools(options) {
      const result = await client.listPools(options);
      const old = options?.query === 'USDT/USDC';
      const stale = options?.query === 'SOL/USDC';
      result.freshness = { ...result.freshness, servedAt: new Date(5000).toISOString(),
        ageMs: old ? 2000 : 0, state: stale ? 'stale' : 'fresh' };
      if (old || stale) result.data.items[0].tvlUsd = '20';
      if (stale) result.data.items[1].tvlUsd = '9999999';
      return result;
    },
  }, ['meteora:' + main.address]);
  assert.equal(rows.find(row => row.pool.address === main.address)?.pool.tvlUsd, String(main.tvl));
  assert.equal(comparison?.address, main.address);
  assert.equal(comparison?.liquidity, main.tvl);
  assert.equal(comparison?.asOf, 5000);
});

test('ranks exact mint pairs by liquidity and opens the exact tier with the real metrics', async () => {
  const { urls, client } = fixture(() => [
    { ...main, address: 'unverified', token_x: { ...sol, is_verified: false }, tvl: 9000000 },
    { ...main, address: 'another', token_x: { ...sol, address: 'otherMint' }, tvl: 8000000 },
    saved, main, stable,
  ]);
  const { rows, defaults, error } = await loadPools(client, []);
  assert.equal(error, undefined);
  assert.equal(urls.length, 3);
  assert.ok(urls.every(url => url.searchParams.get('sort_by') === 'tvl:desc' && url.searchParams.get('page') === '1'));
  assert.deepEqual(defaults, ['meteora:' + main.address]);
  assert.deepEqual(rows.map(row => row.pool.address), [main.address, stable.address, 'another']);
  assert.deepEqual(rows[0].href, { pathname: '/markets/meteora/[poolAddress]', params: { poolAddress: main.address } });
  assert.deepEqual([rows[0].liquidity, rows[0].volume, rows[0].fee], ['$1.3M', '$0', '0.04%']);
});

test('a saved tier outside the list waits until the individual pin is visible', async () => {
  const { urls, client } = fixture(url => url.pathname === '/pools/' + saved.address ? saved : [main]);
  const result = await loadPools(client, ['meteora:' + saved.address], undefined, true);
  assert.equal(result.comparison?.address, main.address);
  assert.equal(urls.length, 3);
  assert.ok(result.completeSaved);
  const completed = await result.completeSaved();
  assert.equal(urls.length, 4);
  assert.equal(completed.rows[1].pool.address, saved.address);
  assert.deepEqual(completed.comparison, result.comparison);
});

test('recovers the saved pool by address once and keeps usable data through partial failures', async () => {
  const { urls, client } = fixture(url => {
    if (url.pathname === '/pools/' + saved.address) return { ...saved, volume: null, pool_config: null };
    return url.searchParams.get('query') === 'SOL/USDC' ? [main] : null;
  });
  const id = 'meteora:' + saved.address;
  const { rows, error } = await loadPools(client, [id, id, 'other:ignored']);
  assert.equal(urls.length, 4);
  assert.ok(error);
  assert.equal(rows[1].id, id);
  assert.equal(rows[1].href.params.poolAddress, saved.address);
  assert.deepEqual([rows[1].volume, rows[1].fee], ['—', '—']);
});

test('a failed or cancelled read cannot substitute an unrelated default or start more lookups', async () => {
  const { urls, client } = fixture(() => null);
  const controller = new AbortController();
  const pending = loadPools(client, ['meteora:' + saved.address], controller.signal);
  controller.abort();
  const { rows, defaults, error } = await pending;
  assert.ok(error);
  assert.deepEqual([rows, defaults], [[], []]);
  assert.equal(urls.length, 3);
});

test('real bins follow the displayed pair direction, ignore outliers and never pad an empty series with fake bars', async () => {
  const { rows: [row] } = await loadPools(fixture(() => [stable]).client, []);
  assert.equal(row.label, 'USDT / USDC');
  assert.equal(poolBars(row, { activeBinId: 20, bins: [] }), null);
  const bars = poolBars(row, { activeBinId: 20, bins: [
    { binId: 19, price: '1', xAtomic: '1000000', yAtomic: '0' },
    { binId: 20, price: '1', xAtomic: '0', yAtomic: '2000000' },
    { binId: 50, price: '1', xAtomic: '0', yAtomic: '9000000' },
  ] });
  assert.equal(bars?.length, 31);
  assert.deepEqual(bars?.slice(14, 17), [0, 1, 0.5]);
});

test('Hermes DLMM account views retain numeric reads after Anchor removes the discriminator', async t => {
  const sdk = new MeteoraSdkClient({ rpcUrl: 'http://localhost:8899' });
  const owner = new PublicKey(sdk.programId);
  // Hermes returns a plain Uint8Array from the web3.js Buffer subarray.
  const bytes = new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 42, 1]);
  const other = { owner: new PublicKey(sol.address), data: bytes };
  const compatible = { owner, data: Buffer.from(bytes) };
  t.mock.method(Connection.prototype, 'getMultipleAccountsInfoAndContext', async () => ({
    context: { slot: 5 }, value: [{ owner, data: bytes }, other, compatible, null],
  }));
  const { value, context } = await sdk.connection.getMultipleAccountsInfoAndContext([owner]);
  assert.equal(context.slot, 5);
  assert.equal(value[0]?.data.subarray(8).readUIntLE(0, 2), 298);
  assert.equal(value[1], other);
  assert.equal(value[2], compatible);
  assert.equal(value[3], null);
});
