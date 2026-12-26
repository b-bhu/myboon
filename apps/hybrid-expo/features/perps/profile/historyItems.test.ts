import assert from 'node:assert/strict';
import test from 'node:test';
import type { EventRow } from './contract';
import { historyItems } from './historyItems';

const base = { symbol: 'BTC', liquidity: 'taker', subaccountIndex: 0 } as const;
const open = {
  ...base,
  id: 'a',
  type: 'fill',
  timestamp: 1000,
  action: 'open',
  side: 'buy',
  from: null,
  to: 'long',
  quantity: '0.0004',
  priceUsd: '49480',
  grossUsd: '19.792',
  impactUsd: '0',
} as const;
const close = {
  ...open,
  id: 'b',
  timestamp: 2000,
  action: 'close',
  side: 'sell',
  from: 'long',
  to: null,
  priceUsd: '49497',
  grossUsd: '19.7988',
  impactUsd: '0.006800',
} as const;
const fee = {
  ...base,
  id: 'b:fee',
  type: 'trading_fee',
  fillId: 'b',
  timestamp: 2000,
  impactUsd: '-0.006930',
} as const;
const entryFee = { ...fee, id: 'a:fee', fillId: 'a', timestamp: 1000, impactUsd: '-0.006928' };
test('complete round trips use exact signed exchange fees and retain separate funding', () => {
  const rows: EventRow[] = [
    close,
    fee,
    { ...base, id: 'f', type: 'funding', timestamp: 1500, impactUsd: '-1' },
    open,
    entryFee,
  ];
  const items = historyItems(rows, true);
  assert.equal(items.length, 2);
  assert.equal(items[0].afterFees, '-0.007058');
  assert.equal(items[1].row.type, 'funding');
  assert.equal(historyItems([close, { ...fee, impactUsd: '0.000001' }, open], true)[0].afterFees, '0.006801');
});
test('page boundary fees, ambiguous fees and unrelated records remain recoverable', () => {
  assert.equal(historyItems([close, fee, open], false).length, 2);
  assert.equal(historyItems([close, fee, open, entryFee], true).length, 1);
  assert.equal(historyItems([fee], true).length, 1);
  assert.equal(historyItems([close, fee, { ...fee, id: 'duplicate' }, open], true).length, 4);
});
test('isolation, market, size, direction, ties and intermediate fills prevent false pairing', () => {
  for (const change of [
    { subaccountIndex: 1 },
    { symbol: 'SOL' },
    { quantity: '0.1' },
    { to: 'short' },
    { timestamp: 2000 },
  ]) {
    assert.equal(historyItems([close, { ...open, ...change }], true).length, 2);
  }
  for (const action of ['flip', 'reduce', 'increase']) {
    assert.equal(
      historyItems([close, { ...open, action, timestamp: 1500, id: 'middle' }, open], true).length,
      3,
    );
  }
});
