import assert from 'node:assert/strict';
import test from 'node:test';
import type { EarnResult } from '@myboon/shared/earn';
import type { MeteoraFreshness, MeteoraPoolSummary } from '@myboon/shared/meteora';
import { earnPool, measure, meteoraPool } from './pool-comparison';
import { swapPreview } from './reference';

const asset = { address: swapPreview.inputMint };
const quote = { address: swapPreview.outputMint };
const pool = { asset, quote, venue: 'orca', address: 'larger', volume24hUsd: 90, liquidityUsd: 30, feeRate: 0.0004 };
const result = (items: unknown[]) => ({ items, fetchedAt: 10000, stale: false } as EarnResult);

test('volume, TVL and fee stay on the largest exact tier and venue even with inverted quotes', () => {
  const page = result([
    { ...pool, address: 'busy', liquidityUsd: 20, volume24hUsd: 2000 },
    { ...pool, address: 'other', venue: 'raydium', liquidityUsd: 40 },
    { ...pool, address: 'bad', asset: { address: 'fake', symbol: 'SOL' }, liquidityUsd: 500 },
    { ...pool, quote: asset, asset: quote },
  ]);
  const row = earnPool('orca', page);
  assert.deepEqual(row, { venue: 'orca', address: 'larger', asOf: 10000, liquidity: 30, volume: 90, feePct: 0.04 });
  assert.equal(earnPool('raydium', page)?.address, 'other');
  assert.equal(measure(row, 'Volume / $1'), 3);
  assert.equal(earnPool('orca', { ...page, stale: true }), undefined);
  assert.equal(earnPool('orca', result([{ ...pool, quote: asset }])), undefined);
});

test('missing volume and zero liquidity cannot produce a ratio, but real zero volume is retained', () => {
  const zero = earnPool('orca', result([{ ...pool, volume24hUsd: 0 }]));
  assert.equal(measure(zero, 'Volume / $1'), 0);
  assert.equal(measure(earnPool('orca', result([{ ...pool, liquidityUsd: 0 }])), 'Volume / $1'), null);
  const sparse = earnPool('orca', result([{ ...pool, volume24hUsd: null }]));
  assert.equal(measure(sparse, '24h volume'), null);
  assert.equal(measure(sparse, 'Liquidity'), 30);
  assert.equal(measure(undefined, 'Liquidity'), null);
});

test('Meteora uses the source timestamp and refuses stale, unapproved and lookalike pools', () => {
  const fresh: MeteoraFreshness = { state:'fresh', source:'meteora_data_api', servedAt:new Date(10000).toISOString(), ageMs:1000 };
  const met = { tokenX: quote, tokenY: asset, address:'pool', approvedByMeteora:true,
    tvlUsd:'10', volume24hUsd:'60', baseFeePct:'0.04' } as MeteoraPoolSummary;
  const row = meteoraPool(met, fresh);
  assert.equal(row?.asOf, 9000);
  assert.equal(measure(row, 'Volume / $1'), 6);
  assert.equal(meteoraPool({ ...met, tvlUsd: null }, fresh), undefined);
  assert.equal(meteoraPool({ ...met, approvedByMeteora:false }, fresh), undefined);
  assert.equal(meteoraPool({ ...met, tokenX:met.tokenY }, fresh), undefined);
  assert.equal(meteoraPool(met, { ...fresh, state:'stale' }), undefined);
});
