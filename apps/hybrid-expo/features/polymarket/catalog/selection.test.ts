import assert from 'node:assert/strict';
import test from 'node:test';
import type { EventContext } from '../polymarket.types';
import { eventSelection, outcomeIndex, withLivePoint } from './selection';

const event: EventContext = {
  slug: 'election', title: 'Winner', active: true, negRisk: true,
  description: null, endDate: null, volume24h: null,
  outcomes: Array.from({ length: 59 }, (_, i) => ({
    id: String(i), conditionId: String(i), slug: 'candidate-' + i, label: 'Candidate ' + i,
    clobTokenIds: ['yes-' + i, 'no-' + i], price: 0.05,
    active: i !== 10, closed: i === 10, volume24h: null,
  })),
};

test('the election deep link and selected outcome own the chart and book without subscribing the whole slate', () => {
  const initial = eventSelection(event, 'candidate-42', null, null);
  assert.equal(initial.tabIndex, 42);
  assert.deepEqual(initial.watched, ['yes-42', 'no-42']);
  const selected = eventSelection(event, 'candidate-42', '35', '35');
  assert.deepEqual(selected.watched, ['yes-35', 'no-35']);
  assert.equal(selected.pick, selected.tab);
  const reordered = { ...event, outcomes: [...event.outcomes].reverse() };
  const browsing = eventSelection(reordered, 'candidate-42', '20', '35');
  assert.equal(browsing.tab?.id, '20');
  assert.equal(browsing.pick?.id, '35');
  assert.deepEqual(browsing.watched, ['yes-20', 'no-20', 'yes-35', 'no-35']);
  const closed = eventSelection(event, 'candidate-10', '10', 'removed');
  assert.equal(closed.tab?.id, '10');
  assert.equal(closed.pick, undefined);
  assert.deepEqual(closed.watched, []);
});

test('refreshing a fixture preserves the exact asset, even for two teams on one condition', () => {
  const teams = [{ clobTokenIds: ['a'] }, { clobTokenIds: ['b'] }];
  assert.equal(outcomeIndex(teams, 'b'), 1);
  assert.equal(outcomeIndex(teams.reverse(), 'b'), 0);
  assert.equal(outcomeIndex(teams, 'missing'), null);
  assert.equal(outcomeIndex(teams, null), null);
});

test('live chart observations preserve historical points and reject stale or missing values', () => {
  const points = [{ t: 123, p: 0.02 }];
  assert.deepEqual(withLivePoint(points, 0, 124), [...points, { t: 124, p: 0 }]);
  assert.deepEqual(withLivePoint(points, 0.42, 123), [{ t: 123, p: 0.42 }]);
  assert.equal(withLivePoint(points, 0.4, 122), points);
  assert.equal(withLivePoint(points, null, 124), points);
  assert.equal(withLivePoint(points, NaN, 124), points);
  assert.deepEqual(points, [{ t: 123, p: 0.02 }]);
});
