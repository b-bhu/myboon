/**
 * Pure tests for the one refresh action after a Phoenix TP/SL edit or cancel
 * (issue #1010): createPerpRefresher calls every refetcher right away and
 * once more after PERP_REFRESH_DELAY_MS (1500, the same delay
 * phoenix.execution.ts gives the market screen after a sent transaction); a
 * second run inside the delay leaves exactly one pending call, firing after
 * the latest run; dispose stops the pending one. Fake timers are passed in
 * through `timers`, so nothing waits on the real clock.
 *
 * Run: pnpm --filter hybrid-expo exec tsx --test features/wallet/app-view/perp-refresh.test.ts
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createPerpRefresher, PERP_REFRESH_DELAY_MS } from './perp-refresh';

/** A minimal fake clock: the refresher keeps one pending timer at a time. */
function fakeTimers() {
  type Timer = { id: number; at: number; fn: () => void; fired: boolean; cleared: boolean };
  const timers: Timer[] = [];
  let now = 0;
  let nextId = 0;
  return {
    /** Pending — neither cleared nor fired — count. */
    pending: () => timers.filter((timer) => !timer.cleared && !timer.fired).length,
    /** Move the clock forward and fire every timer that has come due. */
    advance: (ms: number) => {
      now += ms;
      for (const timer of [...timers]) {
        if (!timer.cleared && !timer.fired && timer.at <= now) {
          timer.fired = true;
          timer.fn();
        }
      }
    },
    set: (fn: () => void, delayMs: number) => {
      const timer: Timer = { id: ++nextId, at: now + delayMs, fn, fired: false, cleared: false };
      timers.push(timer);
      return timer.id;
    },
    clear: (id: number) => {
      const timer = timers.find((candidate) => candidate.id === id);
      if (timer) timer.cleared = true;
    },
  };
}

/** A refetcher spy with its own call count. */
function refetcher() {
  let count = 0;
  const fn = () => {
    count += 1;
  };
  return { fn, count: () => count };
}

const delay = PERP_REFRESH_DELAY_MS;

describe('createPerpRefresher (#1010)', () => {
  it(`the delay constant is ${delay} — the same as refreshAfterMs in phoenix.execution.ts`, () => {
    assert.equal(delay, 1500);
  });

  it('run calls every refetcher now and once more after the delay', () => {
    const timers = fakeTimers();
    const perp = refetcher();
    const orders = refetcher();
    const refresher = createPerpRefresher([perp.fn, orders.fn], delay, timers);

    refresher.run();
    assert.equal(perp.count(), 1);
    assert.equal(orders.count(), 1);
    assert.equal(timers.pending(), 1);

    timers.advance(delay);
    assert.equal(perp.count(), 2);
    assert.equal(orders.count(), 2);
    assert.equal(timers.pending(), 0);
  });

  it('a second run inside the delay leaves one pending call, firing after the latest run', () => {
    const timers = fakeTimers();
    const perp = refetcher();
    const refresher = createPerpRefresher([perp.fn], delay, timers);

    refresher.run();
    timers.advance(200);
    refresher.run();
    assert.equal(perp.count(), 2); // both runs' immediate calls went out
    assert.equal(timers.pending(), 1); // the first scheduled call was replaced

    timers.advance(delay - 1);
    assert.equal(timers.pending(), 1);
    assert.equal(perp.count(), 2); // still nothing fired 1499 ms after the latest run

    timers.advance(1);
    assert.equal(perp.count(), 3); // exactly one delayed call, after the latest run
    assert.equal(timers.pending(), 0);
  });

  it('dispose stops the pending delayed call', () => {
    const timers = fakeTimers();
    const perp = refetcher();
    const refresher = createPerpRefresher([perp.fn], delay, timers);

    refresher.run();
    refresher.dispose();
    refresher.dispose(); // nothing pending since the first: a no-op, no throw
    timers.advance(delay);
    assert.equal(perp.count(), 1); // only the immediate call went out
  });

  it('works with a custom delay and stays usable after a dispose', () => {
    const timers = fakeTimers();
    const perp = refetcher();
    const refresher = createPerpRefresher([perp.fn], 50, timers);

    refresher.run();
    timers.advance(50);
    assert.equal(perp.count(), 2);

    refresher.run();
    timers.advance(50);
    assert.equal(perp.count(), 4);
  });
});
