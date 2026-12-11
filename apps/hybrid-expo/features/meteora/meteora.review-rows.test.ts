import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MeteoraPoolDetail } from '@myboon/shared/meteora';

import type { MeteoraPhaseTwoPreview } from './meteora.form';
import { reviewRows } from './meteora.review-rows';

const pool = {
  tokenX: { symbol: 'SOL' },
  tokenY: { symbol: 'USDC' },
} as unknown as MeteoraPoolDetail;

const preview: MeteoraPhaseTwoPreview = {
  id: 'quote-1',
  kind: 'position',
  createdAt: new Date(0).toISOString(),
  expiresAt: new Date(0).toISOString(),
  currentPrice: '57.87',
  transactionCount: 1,
  executableMinPrice: '55.89',
  executableMaxPrice: '59.88',
  binCount: 69,
  costs: [
    { label: 'Position rent', value: '0.0419 SOL', refundable: true },
    { label: 'Token account rent', value: '0.0020 SOL' },
    { label: 'Maximum network fee', value: '0.00001 SOL' },
    { label: 'Total native required', value: '0.0439 SOL' },
  ],
  warnings: [],
  canExecute: true,
  walletAddress: 'wallet-1',
  network: 'mainnet-beta',
};

const base = {
  pool,
  preview,
  strategy: 'spot' as const,
  amountX: '0.10',
  amountY: '6.18',
  addMode: false,
  setAside: '0.0439 SOL',
  comesBack: '0.0419',
};

function row(rows: ReturnType<typeof reviewRows>, key: string) {
  const found = rows.find((entry) => entry.key === key);
  assert.ok(found, `row ${key} is missing`);
  return found;
}

function values(rows: ReturnType<typeof reviewRows>) {
  return rows.map((entry) => ({ label: entry.label, value: entry.value, sub: entry.sub }));
}

test('"You put in" is the single deposited token, as typed', () => {
  const rows = reviewRows({ ...base, amountX: '', amountY: '2.00' });
  assert.equal(row(rows, 'you-put-in').value, '2.00 USDC');
});

test('"You put in" joins two deposited tokens with " + " in X then Y order', () => {
  const rows = reviewRows(base);
  assert.equal(row(rows, 'you-put-in').value, '0.10 SOL + 6.18 USDC');
});

test('"You put in" leaves out tokens whose amount is not above zero', () => {
  const rows = reviewRows({ ...base, amountX: '0', amountY: '6.18' });
  assert.equal(row(rows, 'you-put-in').value, '6.18 USDC');
});

test('add mode keeps the amounts and shows just the Spot shape', () => {
  const rows = reviewRows({ ...base, addMode: true });
  assert.equal(row(rows, 'you-put-in').value, '0.10 SOL + 6.18 USDC');
  assert.equal(row(rows, 'shape').value, 'Spot');
});

test('"Range" is the executable range through the range price format', () => {
  const rows = reviewRows(base);
  assert.equal(row(rows, 'range').value, '55.89 – 59.88');
});

test('"Shape" adds the bin count when known, or shows the shape alone', () => {
  const withCount = reviewRows(base);
  assert.equal(row(withCount, 'shape').value, 'Spot · 69 bins');
  const withoutCount = reviewRows({ ...base, preview: { ...preview, binCount: undefined } });
  assert.equal(row(withoutCount, 'shape').value, 'Spot');
  const curve = reviewRows({ ...base, strategy: 'curve', preview: { ...preview, binCount: undefined } });
  assert.equal(row(curve, 'shape').value, 'Curve');
});

test('cost rows keep the app labels and values; the total row is not repeated', () => {
  const rows = reviewRows(base);
  const costRows = rows.filter((entry) => entry.key.startsWith('cost-'));
  assert.deepEqual(values(costRows), [
    { label: 'Position rent', value: '0.0419 SOL', sub: 'comes back' },
    { label: 'Token account rent', value: '0.0020 SOL', sub: undefined },
    { label: 'Maximum network fee', value: '0.00001 SOL', sub: undefined },
  ]);
});

test('the refundable row carries the dim "comes back" sub and the row order holds', () => {
  const rows = reviewRows(base);
  assert.deepEqual(rows.map((entry) => entry.key), [
    'you-put-in',
    'range',
    'shape',
    'cost-Position rent',
    'cost-Token account rent',
    'cost-Maximum network fee',
    'set-aside',
  ]);
});

test('"Set aside" is the caller-provided total and refundable sum', () => {
  const rows = reviewRows(base);
  const setAside = row(rows, 'set-aside');
  assert.equal(setAside.value, '0.0439 SOL');
  assert.equal(setAside.sub, '0.0419 comes back');
});

test('the empty-cost case lists no cost rows; the rest of the order holds', () => {
  const rows = reviewRows({ ...base, costs: [], setAside: null, comesBack: null });
  assert.deepEqual(rows.map((entry) => entry.key), ['you-put-in', 'range', 'shape']);
  assert.ok(!rows.some((entry) => entry.key === 'set-aside'));
  assert.ok(!rows.some((entry) => entry.key.startsWith('cost-')));
});
