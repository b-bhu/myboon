import assert from 'node:assert/strict';
import test from 'node:test';
import { rangeScenario } from './meteora.range-scenario';

test('scenarios cross both edges, even when the draft is one-sided', () => {
  for (const spot of [80, 90, 100, 110, 125]) {
    const reset = rangeScenario(90, 110, spot, 0)!;
    assert.equal(reset.price, spot);
    assert.equal(reset.inRange, spot >= 90 && spot <= 110);
    assert.equal(rangeScenario(90, 110, spot, -1)?.baseShare, 1);
    assert.equal(rangeScenario(90, 110, spot, 1)?.baseShare, 0);
  }
});
test('inverted display swaps the base and quote edges', () => {
  assert.equal(rangeScenario(1 / 110, 1 / 90, 1 / 100, -1)?.baseShare, 1);
  assert.equal(rangeScenario(1 / 110, 1 / 90, 1 / 100, 1)?.baseShare, 0);
  assert.equal(rangeScenario(90, 110, NaN, 0), null);
  assert.equal(rangeScenario(90, 90, 100, 0), null);
});
