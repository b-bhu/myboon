import test from 'node:test';
import assert from 'node:assert/strict';
import type { MeteoraLiquidityActivity, MeteoraLiquidityEvent, MeteoraPoolTrade } from '@myboon/shared/meteora/discovery';
import { activityFeed, activityPath, liquidityRow, tradeRow } from './meteora.activity';

const pair = { pool: 'tier', x: { address: 'x', symbol: 'SOL' }, y: { address: 'y', symbol: 'USDC' } };
const now = 90_000;
const trade: MeteoraPoolTrade = {
  txHash: 'sig', trader: '123456789', at: new Date(30_000).toISOString(), side: 'sell',
  paid: { mint: 'y', amount: '52' }, received: { mint: 'x', amount: '1' },
  baseAmount: 52, quoteAmount: 1, priceUsd: 52, valueUsd: 52,
};
const event: MeteoraLiquidityEvent = {
  id: 'hash:0:1', signature: 'hash', at: null, slot: 1, positionAddress: 'position', kind: 'deposit',
  owner: 'ownerAddress', actor: 'relayAddress', amountX: '0', amountY: '0.000001', mintX: 'x', mintY: 'y', valueUsd: 12,
};

test('token flow follows mints in both orientations and legacy rows retain price, age, trader and signature', () => {
  for (const p of [pair, { ...pair, x: pair.y, y: pair.x }]) {
    assert.equal(tradeRow(p, trade, now).title, '52 USDC → 1 SOL');
    assert.equal(tradeRow(p, { ...trade, paid: trade.received, received: trade.paid }, now).title, '1 SOL → 52 USDC');
  }
  assert.deepEqual(tradeRow(pair, { ...trade, paid: undefined, received: undefined }, now), {
    title: 'Direction unavailable', value: '$52.00', detail: 'At $52.00 · 1234…6789', signature: 'sig', age: '1m ago',
  });
  assert.equal(tradeRow(pair, { ...trade, paid: { mint: 'unknown', amount: '1' } }, now).title, 'Direction unavailable');
});

test('wallet labels require owner proof, single-sided amounts and USD signs follow pool direction', () => {
  for (const classification of ['entered', 'added', 'reduced', 'exited'] as const) {
    const deposit = classification === 'entered' || classification === 'added';
    const row = liquidityRow(pair, { ...event, classification, kind: deposit ? 'deposit' : 'withdrawal' }, now);
    assert.equal(row.title.toLowerCase(), classification);
    assert.equal(row.value, deposit ? '+$12.00' : '−$12.00');
    assert.equal(row.detail, '0.000001 USDC');
    assert.equal(row.identity, 'owne…ress');
    assert.equal(row.signature, event.signature);
  }
  const actor = liquidityRow(pair, { ...event, classification: 'entered', owner: null, valueUsd: null }, now);
  assert.equal(actor.title, 'Deposit');
  assert.equal(actor.identity, 'Actor rela…ress');
  assert.equal(actor.value, '—');
  const anonymous = liquidityRow(pair, { ...event, owner: null, actor: null, kind: 'withdrawal' }, now);
  assert.equal(anonymous.title, 'Withdrawal');
  assert.equal(anonymous.identity, '—');
});

test('late pool and tab responses cannot populate an unrelated feed. Empty, partial and stale stay distinct', () => {
  const tab = 'Liquidity activity';
  const body: MeteoraLiquidityActivity = {
    poolAddress: pair.pool, partial: false, events: [], stale: false, asOf: new Date(0).toISOString(),
  };
  assert.equal(activityFeed(pair, tab, body, now)?.empty, 'No recent liquidity changes');
  assert.equal(activityFeed(pair, tab, { ...body, partial: true }, now)?.empty, 'No verified events in this partial scan');
  assert.equal(activityFeed(pair, tab, { ...body, stale: true, events: [event] }, now)?.stale, '1m ago');
  assert.equal(activityFeed(pair, tab, { ...body, poolAddress: 'other' }, now), null);
  assert.equal(activityFeed(pair, 'Recent trades', body, now), null);
  assert.equal(activityFeed(pair, tab, null, now), null);
  assert.notEqual(activityPath(pair.pool, tab), activityPath('other', tab));
  assert.notEqual(activityPath(pair.pool, tab), activityPath(pair.pool, 'Recent trades'));
  const trades = activityFeed(pair, 'Recent trades', {
    status: 'ok', fetchedAt: 0, stale: true, trades: Array(7).fill(trade),
  }, now);
  assert.equal(trades?.rows.length, 6);
  assert.equal(trades?.stale, '1m ago');
});
