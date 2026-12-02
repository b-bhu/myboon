/**
 * Wallet app view — one refresh action after a Phoenix TP/SL edit or cancel
 * (issue #1010).
 *
 * `createPerpRefresher` calls every refetcher right away and schedules one
 * more call of all of them after `PERP_REFRESH_DELAY_MS` — the same delay
 * `refreshAfterMs: 1500` in phoenix.execution.ts gives the market screen,
 * because the server may still return the old rows right after the
 * signature. A second `run` while the delayed call is pending replaces it,
 * so one pending call is scheduled at most. `dispose` cancels the pending
 * one; AppView calls it on unmount so nothing fires after the view is gone.
 * No wait for the transaction to confirm, no polling: the refetchers (the
 * hooks' `retry` functions) keep the list already shown while they run, so
 * nothing flickers.
 */

/** One more refetch after this delay — the same as refreshAfterMs: 1500 in phoenix.execution.ts. */
export const PERP_REFRESH_DELAY_MS = 1500;

/** Clock seam for tests: fake timers are passed in, the default is the real clock. */
export interface PerpRefresherTimers {
  /** Schedule `fn` after `delayMs`; returns an opaque handle. */
  set(fn: () => void, delayMs: number): unknown;
  /** Cancel a scheduled call by its handle; a no-op when it already fired. */
  clear(handle: unknown): void;
}

/** The one refresh action AppView passes to the tabs and to usePhoenixCancel. */
export type PerpRefresher = {
  run(): void;
  dispose(): void;
};

export function createPerpRefresher(
  refetchers: (() => void)[],
  delayMs = PERP_REFRESH_DELAY_MS,
  timers: PerpRefresherTimers = { set: setTimeout, clear: clearTimeout },
): PerpRefresher {
  let pending: unknown = null;

  const runAll = () => {
    for (const refetch of refetchers) refetch();
  };

  return {
    run() {
      runAll();
      if (pending !== null) timers.clear(pending);
      pending = timers.set(() => {
        pending = null;
        runAll();
      }, delayMs);
    },
    dispose() {
      if (pending === null) return;
      timers.clear(pending);
      pending = null;
    },
  };
}
