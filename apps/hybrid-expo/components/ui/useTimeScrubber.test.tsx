import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { clampTime, stepTime, timeAtPosition, useTimeScrubber } from './useTimeScrubber';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test('position mapping clamps boundaries and snaps to sorted available instants', () => {
  const times = [0, 10, 30, 40];
  assert.equal(clampTime(-1, { start: 0, end: 40 }), 0);
  assert.equal(timeAtPosition(-5, 100, { start: 0, end: 40 }, times), 0);
  assert.equal(timeAtPosition(25, 100, { start: 0, end: 40 }, times), 10);
  assert.equal(timeAtPosition(100, 100, { start: 0, end: 40 }, times), 40);
  assert.equal(timeAtPosition(10, 0, { start: 0, end: 40 }, times), null);
});

test('keyboard stepping moves through available instants and returns to latest', () => {
  const times = [10, 20, 40];
  assert.equal(stepTime(times, 40, -1), 20);
  assert.equal(stepTime(times, 20, 1), null);
  assert.equal(stepTime(times, null, -1), 20);
  assert.equal(stepTime([], null, 1), null);
});

test('hook begins, moves, cancels, ends and clears on a changed window', () => {
  let tree!: ReactTestRenderer;
  let api!: ReturnType<typeof useTimeScrubber>;
  function Harness({ end = 40, resetKey = 'wallet' }: { end?: number; resetKey?: string }) {
    api = useTimeScrubber({
      times: end === 40 ? [0, 10, 30, 40] : [0, 20, 60],
      bounds: { start: 0, end },
      width: 100,
      resetKey,
    });
    return React.createElement('scrubber');
  }
  act(() => {
    tree = create(React.createElement(Harness));
  });
  act(() => api.begin(70));
  assert.equal(api.selectedTime, 30);
  act(() => api.move(100));
  assert.equal(api.selectedTime, 40);
  act(() => api.cancel());
  assert.equal(api.selectedTime, null);
  act(() => api.begin(30));
  act(() => api.end());
  assert.equal(api.selectedTime, null);
  act(() => tree.update(React.createElement(Harness, { end: 60, resetKey: 'new-wallet' })));
  assert.equal(api.selectedTime, null);
  act(() => tree.unmount());
});
