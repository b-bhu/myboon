import test from 'node:test';
import assert from 'node:assert/strict';
import type { IntervalIntent } from './market-chart.types';
import { finishPage, pinchTarget, requestPage, resolveInterval, validIntervals } from './market-chart.interval';

const options = [1, 5, 15, 30].map(n => ({ id: String(n), label: n + 'm', durationMs: n * 60000 }));
const eligible = options.map(i => i.id);
const series = { kind: 'points' as const, data: [{ timeMs: 1, value: 0 }, { timeMs: 5, value: 1 }] };
const source = { marketKey: 'A', seriesKey: 'A.5', intervalId: '5', series };
const request: IntervalIntent = {
  marketKey: 'A', seriesKey: 'A.5', targetId: '15', requestId: 'last', focalTimeMs: 2,
  relativeX: 0.5, visibleDurationMs: 34 * 60000, atLiveEdge: false, reason: 'select',
};
const reply = { ...source, requestId: 'last', intervalId: '15', seriesKey: 'A.15' };

const resolve = (current: typeof source, intent: IntervalIntent | undefined, result: typeof reply) =>
  resolveInterval(current, intent, result, 'A.15');

test('MC1518-04 only matching replies with usable coverage can commit after a switch', () => {
  const result = resolve(source, request, reply);
  assert.deepEqual(result, { ...reply, transition: request });
  for (const change of [{ requestId: 'earlier' }, { seriesKey: 'other.15' }, { seriesKey: 'A.5' }, { intervalId: '1' }, { marketKey: 'B' }]) {
    assert.equal(resolve(source, request, { ...reply, ...change }), 'stale');
  }
  assert.equal(resolve(source, undefined, reply), 'stale');
  assert.equal(resolve({ ...source, marketKey: 'B' }, request, reply), 'stale');
  assert.equal(resolve(source, request, { ...reply, series: { kind: 'points', data: [
    { timeMs: 2, value: NaN }, { timeMs: 3, value: 0 },
  ] } }), 'unavailable');
});

test('MC1518-05 splitting and merging have separate thresholds and respect the ceiling', () => {
  const split = 34 * 0.85 * 5 * 60000;
  const merge = 34 * 5 * 60000;
  assert.deepEqual(validIntervals([...options, options[0], { id: '0', durationMs: 0, label: 'bad' }]), options);
  assert.equal(pinchTarget(options, undefined, '15', '15', split), undefined);
  assert.equal(pinchTarget(options, ['15'], '15', '15', split), undefined);
  assert.equal(pinchTarget(options, eligible, '15', '15', split)?.id, '5');
  assert.equal(pinchTarget(options, eligible, '15', '15', split + 1), undefined);
  assert.equal(pinchTarget(options, eligible, '5', '15', merge), undefined);
  assert.equal(pinchTarget(options, eligible, '5', '15', merge + 1)?.id, '15');
  assert.equal(pinchTarget(options, eligible, '5', '15', merge * 10)?.id, '15');
});

test('MC1518-06 one request per cursor, explicit retry and terminal empty page', () => {
  const page = { seriesKey: 'A', requestId: 1, cursor: 10 };
  const pending = requestPage({}, page);
  assert.equal(requestPage(pending, page), pending);
  assert.equal(finishPage(pending, { ...page, cursor: 0 }, 'success'), pending);
  const failed = finishPage(pending, page, 'error');
  const next = { ...page, requestId: 2 };
  assert.equal(requestPage(failed, next), failed);
  assert.equal(requestPage(failed, page, true), failed);
  assert.equal(requestPage(failed, { ...next, cursor: 11 }, true), failed);
  assert.equal(requestPage(failed, { ...next, seriesKey: 'B' }, true), failed);
  const retry = requestPage(failed, next, true);
  assert.equal(finishPage(retry, page, 'success'), retry);
  assert.deepEqual(finishPage(retry, next, 'success'), { exhausted: false });
  const empty = finishPage(retry, next, 'empty');
  assert.equal(requestPage(empty, page), empty);
});
