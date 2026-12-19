import assert from 'node:assert/strict';
import { test } from 'node:test';
import { portfolioTotal, positionFacts, rangeLabel } from '@/features/wallet/app-view/meteora-positions-view';
import { fillPositionDetails, getAllPoolPositions, needsPositionDetails } from './meteora.all-positions';
import { meteoraClient } from './meteora.client';

test('the pool picker and add lookup can reach the last page and reject repeated positions', async (t) => {
  const pages: number[] = [];
  let repeat = false;
  t.mock.method(meteoraClient, 'getPositions', async (pool: string, wallet: string, query: {
    page: number; status: string; refresh: boolean;
  }) => {
    assert.equal(pool, 'pool');
    assert.equal(wallet, 'wallet');
    assert.equal(query.status, 'open');
    assert.equal(query.refresh, true);
    pages.push(query.page);
    return {
      data: { page: query.page, total: 2, hasNext: query.page === 1,
        items: [{ address: repeat ? 'a' : String(query.page), isClosed: false }] },
      freshness: { state: 'live' },
    };
  });
  const result = await getAllPoolPositions('pool', 'wallet');
  assert.deepEqual(result.data.items.map(item => item.address), ['1', '2']);
  assert.deepEqual(pages, [1, 2]);
  repeat = true;
  await assert.rejects(getAllPoolPositions('pool', 'wallet'), /Refresh/);
});

test('hydrates legacy summary rows by position and bin range once per pool, never using aggregate fees', async (t) => {
  const rows = ['a', 'b', 'c'].map(address => ({
    address, poolAddress: 'pool', poolName: 'SOL / USDC', lowerBinId: 1, upperBinId: 70,
    minPrice: 58.042664233229594, maxPrice: 62.186868080238476, poolUnclaimedFeesUsd: 100,
    outOfRange: null, pnlUsd: null, pnlPct: null, feeTvl24hPct: null,
  }));
  const leg = { amount: '0.12', usd: 0.12 };
  const zero = { amount: '0', usd: 0 };
  const items = [...rows].reverse().map(row => ({
    ...row, minPrice: String(row.minPrice), maxPrice: String(row.maxPrice),
    activePrice: '60.123456789', activeBinId: 20, isClosed: false, isOutOfRange: false,
    balances: { x: zero, y: leg, totalUsd: leg.usd },
    unclaimedFees: { x: zero, y: zero, totalUsd: 0 },
  }));
  let reads = 0;
  t.mock.method(meteoraClient, 'getPositions', async (pool: string, wallet: string) => {
    reads++;
    assert.equal(pool, 'pool');
    assert.equal(wallet, 'wallet');
    return { data: { page: 1, total: items.length, hasNext: false, items }, freshness: { state: 'live' } };
  });
  const signal = new AbortController().signal;
  const result = await fillPositionDetails(rows, 'wallet', signal);
  assert.deepEqual(result.map(row => row.address), ['a', 'b', 'c']);
  assert.equal(result.some(needsPositionDetails), false);
  assert.equal(positionFacts(result[0]).status, 'In range');
  assert.equal(rangeLabel(result[0].minPrice, result[0].maxPrice), '58.04–62.19');
  assert.equal(portfolioTotal(result, 'balances'), 0.36);
  assert.equal(portfolioTotal(result, 'unclaimedFees'), 0);
  await fillPositionDetails(result, 'wallet', signal);
  assert.equal(reads, 1);
  items[0].balances = { x: zero, y: { amount: '0.84', usd: 0.84 }, totalUsd: 0.84 };
  const updated = await fillPositionDetails(result, 'wallet', signal, row => row.address === 'c');
  assert.equal(reads, 2);
  assert.equal(updated[2].balances?.totalUsd, 0.84);
  assert.equal(updated[0], result[0]);
  // The wallet list can omit a confirmed create before indexing. Hydrate
  // the expected position only, never a sibling or the preview amounts.
  const direct = await fillPositionDetails([], 'wallet', signal, undefined, [rows[2]]);
  assert.equal(direct.length, 1);
  assert.equal(direct[0].address, 'c');
  assert.equal(direct[0].balances?.totalUsd, 0.84);
  items[0].upperBinId++;
  assert.deepEqual(await fillPositionDetails([], 'wallet', signal, undefined, [rows[2]]), []);
  items[1].address = 'other';
  const partial = await fillPositionDetails(rows, 'wallet', signal);
  assert.deepEqual(partial.map(needsPositionDetails), [false, true, true]);
  assert.equal(portfolioTotal(partial, 'balances'), null);
});
