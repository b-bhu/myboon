import assert from 'node:assert/strict';
import test from 'node:test';
import { positionFocus } from './meteora.position-focus';
import { positionChart } from './meteora.position-chart';

const first = { address: '1', poolAddress: 'a' };
const second = { address: '2', poolAddress: 'b' };
const third = { address: '3', poolAddress: 'b' };
const rows = [first, second, third];

test('avatar, pool and receipt select the same portfolio with no duplicate or hidden rows', () => {
  assert.deepEqual(positionFocus(rows).rows, rows);
  assert.deepEqual(positionFocus(rows, 'b').rows, [second, third, first]);
  const focused = positionFocus(rows, 'b', '3');
  assert.equal(focused.target, third);
  assert.deepEqual(focused.rows, [third, second, first]);
  assert.deepEqual(rows, [first, second, third]);
});

test('a missing receipt or mismatched pool can never focus another position', () => {
  for (const id of ['1', '4']) {
    const focus = positionFocus(rows, 'b', id);
    assert.ok(focus.missing);
    assert.equal(focus.target, undefined);
  }
  assert.equal(positionFocus(rows, 'b', '3').missing, false);
});

test('verified bins value both sides using token decimals and track the same active column', () => {
  const bins = [
    { binId: -1, x: '0', y: '1000000', poolX: '0', poolY: '5000000' },
    { binId: 0, x: '100000000', y: '0', poolX: '50000000', poolY: '0' },
  ];
  assert.deepEqual(positionChart(bins, -1, 0, 0, 9, 6, 50), {
    current: 1, marker: 75, bars: [{ own: 0.2, pool: 1 }, { own: 1, pool: 0.5 }],
  });
  assert.equal(positionChart(bins, -1, 0, 1, 9, 6, 50)?.marker, null);
  assert.equal(positionChart(bins.map(bin => ({ ...bin, x: '0', y: '0' })), -1, 0, 1, 9, 6, 50)?.empty, true);
  assert.equal(positionChart([bins[0], bins[0]], -1, 0, 1, 9, 6, 50), null);
  assert.equal(positionChart(bins, -1, 1, 1, 9, 6, 50), null);
});

test('empty explicit targets do not fall back to another position', () => {
  assert.equal(positionFocus(rows, 'b', '').missing, true);
  assert.equal(positionFocus(rows, '', '1').target, undefined);
});
