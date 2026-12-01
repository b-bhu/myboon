/**
 * orderFillProgress — the open-order fill bar numbers (#847, wallet.html frame
 * "8. App views > Polymarket · Orders" at d39cd349): percent from
 * size_matched / original_size, clamped 0..100 and the "{n}% filled" caption.
 * The frame's Lakers order is the worked example: 15 of 60 sh → 25% filled.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { orderFillProgress } from './order-fill-progress';

test('a zero fill still shows the bar at 0% filled', () => {
  assert.deepEqual(orderFillProgress({ original_size: '40', size_matched: '0' }), {
    percent: 0,
    label: '0% filled',
  });
});

test('size_matched 15 of original_size 60 is 25% filled', () => {
  assert.deepEqual(orderFillProgress({ original_size: '60', size_matched: '15' }), {
    percent: 25,
    label: '25% filled',
  });
});

test('equal sizes are 100% filled', () => {
  assert.deepEqual(orderFillProgress({ original_size: '40', size_matched: '40' }), {
    percent: 100,
    label: '100% filled',
  });
});

test('size_matched above original_size clamps to 100% filled', () => {
  assert.deepEqual(orderFillProgress({ original_size: '40', size_matched: '55' }), {
    percent: 100,
    label: '100% filled',
  });
});

test('fractions round with Math.round (50.4 down, 50.5 up)', () => {
  assert.deepEqual(orderFillProgress({ original_size: '250', size_matched: '126' }), {
    percent: 50,
    label: '50% filled',
  });
  assert.deepEqual(orderFillProgress({ original_size: '200', size_matched: '101' }), {
    percent: 51,
    label: '51% filled',
  });
});

test('missing, non-numeric or non-positive sizes return null', () => {
  assert.equal(orderFillProgress({}), null);
  assert.equal(orderFillProgress({ original_size: '40' }), null);
  assert.equal(orderFillProgress({ size_matched: '0' }), null);
  assert.equal(orderFillProgress({ original_size: 'abc', size_matched: '15' }), null);
  assert.equal(orderFillProgress({ original_size: '40', size_matched: '' }), null);
  assert.equal(orderFillProgress({ original_size: '0', size_matched: '0' }), null);
  assert.equal(orderFillProgress({ original_size: '-5', size_matched: '2' }), null);
});
