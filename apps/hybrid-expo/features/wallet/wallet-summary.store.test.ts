/**
 * wallet-summary.store tests (#1137): in-flight sharing, fresh-answer reuse on
 * an injected clock, pair isolation (an identity change never travels across),
 * the trust rule on a failed refetch, and the wallet-changed double refetch on
 * injected timers. Injected fetch/clock/timers/bus; no React, no server.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { walletSummaryFixture } from '@myboon/shared/wallet-summary';
import { mapWalletSummaryApps } from './wallet-summary.mapping';
import { portfolioScope } from './wallet.totals';
import { walletSourcesFromSummary } from './wallet-sources-from-summary';
import { phoenixCash } from './phoenix-cash';

import {
  WALLET_SUMMARY_FRESH_MS,
  WALLET_SUMMARY_REFRESH_AGAIN_MS,
  createWalletSummaryStore,
  walletSummaryPairKey,
  type WalletSummaryRecord,
  type WalletSummaryStoreDeps,
} from './wallet-summary.store';

/** A deferred fetch: the test answers each call in order, then counts them. */
interface PendingCall {
  url: string;
  resolve: (response: Response) => void;
  reject: (reason: unknown) => void;
}

function makeDeferredFetch() {
  const calls: PendingCall[] = [];
  const fetch = (url: RequestInfo | URL, _init?: RequestInit): Promise<Response> =>
    new Promise<Response>((resolve, reject) => {
      calls.push({ url: String(url), resolve, reject });
    });
  return { calls, fetch };
}

/** One-shot timers the test fires explicitly; a fired or cleared one is gone. */
function makeTimers() {
  interface Timer {
    fn: () => void;
    ms: number;
    done: boolean;
  }
  const queue: Timer[] = [];
  const setTimer = (fn: () => void, ms: number): unknown => {
    const timer: Timer = { fn, ms, done: false };
    queue.push(timer);
    return timer;
  };
  const clearTimer = (handle: unknown): void => {
    (handle as Timer).done = true;
  };
  const pending = (): Timer[] => queue.filter((timer) => !timer.done);
  const fire = (timer: Timer): void => {
    timer.done = true;
    timer.fn();
  };
  return { setTimer, clearTimer, pending, fire };
}

/** A local wallet-changed bus standing in for ./wallet.refresh. */
function makeBus() {
  const listeners: (() => void)[] = [];
  const subscribe = (listener: () => void): (() => void) => {
    listeners.push(listener);
    return () => {
      const at = listeners.indexOf(listener);
      if (at !== -1) listeners.splice(at, 1);
    };
  };
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  return { subscribe, notify, listeners };
}

function makeHarness() {
  const fetch = makeDeferredFetch();
  const timers = makeTimers();
  const bus = makeBus();
  let clockMs = 1_000_000;
  const deps: WalletSummaryStoreDeps = {
    fetch: fetch.fetch,
    now: () => clockMs,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    subscribeWalletDataChanged: bus.subscribe,
  };
  const advance = (ms: number): void => {
    clockMs += ms;
  };
  return { fetch, timers, bus, deps, clock: { advance, get now() { return clockMs; } } };
}

function okResponse(body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status: 200 });
}

function failResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status });
}

/** The one figure the tests read back out of the summary. */
function totalUsd(record: WalletSummaryRecord): number {
  if (record.summary === null) return NaN;
  const summary = record.summary as unknown as { totals?: { totalUsd?: number } };
  return summary.totals?.totalUsd ?? NaN;
}

/** Let the store's settled fetch chain run; a macrotask implies all microtasks. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test('one request per pair: a screen mounting in flight shares it, and every screen reads the same record', async () => {
  const h = makeHarness();
  const store = createWalletSummaryStore(h.deps);
  try {
    const key = walletSummaryPairKey('SolA', 'EvmB');
    let changes = 0;
    store.subscribe(key, () => {
      changes += 1;
    });

    // A screen mounts and starts the request; two more join while it runs.
    store.request(key, 'SolA', 'EvmB');
    store.request(key, 'SolA', 'EvmB');
    store.retry(key, 'SolA', 'EvmB');
    assert.equal(h.fetch.calls.length, 1);
    assert.ok(h.fetch.calls[0]!.url.includes('/wallet/summary?'));
    assert.ok(h.fetch.calls[0]!.url.includes('solana=SolA'));
    assert.ok(h.fetch.calls[0]!.url.includes('evm=EvmB'));
    assert.equal(store.get(key).loading, true);

    h.fetch.calls[0]!.resolve(okResponse({ solana: 'SolA', evm: 'EvmB', totals: { totalUsd: 19.3 } }));
    await settle();

    const record = store.get(key);
    assert.equal(record.loading, false);
    assert.equal(record.error, null);
    assert.equal(record.errorStatus, null);
    assert.equal(totalUsd(record), 19.3);
    assert.equal(record.summary, store.get(key).summary);
    assert.ok(changes >= 2);
  } finally {
    store.dispose();
  }
});

test('a screen mounting reuses a held answer younger than the cache; older ones fetch; retry always refetches', async () => {
  const h = makeHarness();
  const store = createWalletSummaryStore(h.deps);
  try {
    const key = walletSummaryPairKey('SolA', 'EvmB');
    store.request(key, 'SolA', 'EvmB');
    h.fetch.calls[0]!.resolve(okResponse({ solana: 'SolA', evm: 'EvmB', totals: { totalUsd: 19.3 } }));
    await settle();
    assert.equal(h.fetch.calls.length, 1);

    // 14 999 ms after the answer settled: the server still holds it.
    h.clock.advance(WALLET_SUMMARY_FRESH_MS - 1);
    store.request(key, 'SolA', 'EvmB');
    assert.equal(h.fetch.calls.length, 1);

    // One millisecond older: a mounting screen fetches.
    h.clock.advance(1);
    store.request(key, 'SolA', 'EvmB');
    assert.equal(h.fetch.calls.length, 2);
    assert.equal(store.get(key).loading, true);
    h.fetch.calls[1]!.resolve(okResponse({ solana: 'SolA', evm: 'EvmB', totals: { totalUsd: 19.31 } }));
    await settle();

    // A retry never reuses freshness, even a second after a good answer.
    store.retry(key, 'SolA', 'EvmB');
    assert.equal(h.fetch.calls.length, 3);
    h.fetch.calls[2]!.resolve(okResponse({ solana: 'SolA', evm: 'EvmB', totals: { totalUsd: 19.32 } }));
    await settle();
    assert.equal(totalUsd(store.get(key)), 19.32);
  } finally {
    store.dispose();
  }
});

test('a different address pair gets its own cleared record; the empty pair never fetches', async () => {
  const h = makeHarness();
  const store = createWalletSummaryStore(h.deps);
  try {
    const ab = walletSummaryPairKey('SolA', 'EvmB');
    store.request(ab, 'SolA', 'EvmB');
    h.fetch.calls[0]!.resolve(okResponse({ solana: 'SolA', evm: 'EvmB', totals: { totalUsd: 19.3 } }));
    await settle();
    assert.equal(totalUsd(store.get(ab)), 19.3);

    // An identity change lands on a new pair: its record is cleared before
    // its fetch (a value from one address never travels to another).
    const solOnly = walletSummaryPairKey('SolC', null);
    assert.equal(store.get(solOnly).summary, null);
    assert.equal(store.get(solOnly).loading, true);
    store.request(solOnly, 'SolC', null);
    assert.equal(h.fetch.calls.length, 2);
    assert.ok(h.fetch.calls[1]!.url.includes('solana=SolC'));
    assert.ok(!h.fetch.calls[1]!.url.includes('evm='));
    h.fetch.calls[1]!.resolve(okResponse({ solana: 'SolC', totals: { totalUsd: 4 } }));
    await settle();
    assert.equal(totalUsd(store.get(solOnly)), 4);

    // No addresses: no request, no error, nothing loading — on retry too.
    const emptyKey = walletSummaryPairKey(null, null);
    store.request(emptyKey, null, null);
    store.retry(emptyKey, null, null);
    assert.equal(h.fetch.calls.length, 2);
    const empty = store.get(emptyKey);
    assert.equal(empty.summary, null);
    assert.equal(empty.loading, false);
    assert.equal(empty.error, null);
  } finally {
    store.dispose();
  }
});

test('a failed refetch keeps the held summary; the retried good answer replaces it', async () => {
  const h = makeHarness();
  const store = createWalletSummaryStore(h.deps);
  try {
    const key = walletSummaryPairKey('SolA', 'EvmB');
    store.request(key, 'SolA', 'EvmB');
    h.fetch.calls[0]!.resolve(okResponse({ solana: 'SolA', evm: 'EvmB', totals: { totalUsd: 19.3 } }));
    await settle();
    const held = store.get(key).summary;

    // The server answered with a failure: its status travels with it (#780).
    store.retry(key, 'SolA', 'EvmB');
    assert.equal(store.get(key).loading, true);
    assert.equal(store.get(key).summary, held);
    h.fetch.calls[1]!.resolve(failResponse(404, { error: { message: 'Spot unavailable' } }));
    await settle();
    const failed = store.get(key);
    assert.equal(failed.summary, held);
    assert.equal(failed.loading, false);
    assert.equal(failed.error, 'Spot unavailable');
    assert.equal(failed.errorStatus, 404);

    // A good refetch clears the error and becomes the new held summary.
    store.retry(key, 'SolA', 'EvmB');
    h.fetch.calls[2]!.resolve(okResponse({ solana: 'SolA', evm: 'EvmB', totals: { totalUsd: 19.31 } }));
    await settle();
    const good = store.get(key);
    assert.notEqual(good.summary, held);
    assert.equal(totalUsd(good), 19.31);
    assert.equal(good.error, null);
    assert.equal(good.errorStatus, null);

    // A network failure carries no status (#780) and still keeps the summary.
    store.retry(key, 'SolA', 'EvmB');
    h.fetch.calls[3]!.reject(new Error('Network request failed'));
    await settle();
    const offline = store.get(key);
    assert.equal(offline.summary, good.summary);
    assert.equal(offline.error, 'Network request failed');
    assert.equal(offline.errorStatus, null);
  } finally {
    store.dispose();
  }
});

test('a wallet-changed notification refetches at once and once more 16 seconds later, then stops', async () => {
  const h = makeHarness();
  const store = createWalletSummaryStore(h.deps);
  try {
    const key = walletSummaryPairKey('SolA', 'EvmB');
    store.request(key, 'SolA', 'EvmB');
    h.fetch.calls[0]!.resolve(okResponse({ solana: 'SolA', evm: 'EvmB', totals: { totalUsd: 19.3 } }));
    await settle();
    assert.equal(h.bus.listeners.length, 1, 'the store listens on the wallet-changed bus');

    // Once at once.
    h.bus.notify();
    assert.equal(h.fetch.calls.length, 2);
    assert.equal(store.get(key).loading, true);
    let pending = h.timers.pending();
    assert.equal(pending.length, 1);
    assert.equal(pending[0]!.ms, WALLET_SUMMARY_REFRESH_AGAIN_MS);

    // A second notification while the fetch runs: shares it, one timer still.
    h.bus.notify();
    assert.equal(h.fetch.calls.length, 2);
    pending = h.timers.pending();
    assert.equal(pending.length, 1);

    h.fetch.calls[1]!.resolve(okResponse({ solana: 'SolA', evm: 'EvmB', totals: { totalUsd: 21.5 } }));
    await settle();
    assert.equal(totalUsd(store.get(key)), 21.5);

    // Once more 16 seconds later…
    assert.equal(h.timers.pending().length, 1);
    h.timers.fire(h.timers.pending()[0]!);
    assert.equal(h.fetch.calls.length, 3);
    assert.equal(store.get(key).loading, true);
    h.fetch.calls[2]!.resolve(okResponse({ solana: 'SolA', evm: 'EvmB', totals: { totalUsd: 21.6 } }));
    await settle();
    assert.equal(totalUsd(store.get(key)), 21.6);

    // …then it stops: no further timer, so no further refetch.
    assert.equal(h.timers.pending().length, 0);
  } finally {
    store.dispose();
  }
});

test('a wallet-changed refetch bypasses a fresh held answer; dispose clears everything', async () => {
  const h = makeHarness();
  const store = createWalletSummaryStore(h.deps);
  try {
    const key = walletSummaryPairKey('SolA', 'EvmB');
    store.request(key, 'SolA', 'EvmB');
    h.fetch.calls[0]!.resolve(okResponse({ solana: 'SolA', evm: 'EvmB', totals: { totalUsd: 19.3 } }));
    await settle();

    // The answer is seconds old, yet a confirmed mutation refetches at once.
    h.bus.notify();
    assert.equal(h.fetch.calls.length, 2);
    assert.equal(h.timers.pending().length, 1);

    // dispose: the pending wallet-changed timer is gone and the bus is left.
    store.dispose();
    assert.equal(h.timers.pending().length, 0);
    h.bus.notify();
    assert.equal(h.fetch.calls.length, 2);
    assert.equal(h.bus.listeners.length, 0);
    // And the records are dropped: an unknown pair reads its initial record.
    assert.equal(store.get(key).summary, null);
    assert.equal(store.get(key).loading, true);
  } finally {
    store.dispose();
  }
});

test('last subscriber leaving retires pending reads and refreshes for an old identity', async()=>{
  const h=makeHarness();
  const store=createWalletSummaryStore(h.deps);
  const key=walletSummaryPairKey('A',null);
  const leave=store.subscribe(key,()=>{});
  store.request(key,'A',null);
  leave();
  await settle();
  h.bus.notify();
  assert.equal(h.fetch.calls.length,1);
  store.subscribe(key,()=>{});
  store.request(key,'A',null);
  assert.equal(h.fetch.calls.length,2);
  h.fetch.calls[1]!.resolve(okResponse({solana:'A',totals:{totalUsd:42}}));
  await settle();
  h.fetch.calls[0]!.resolve(okResponse({solana:'A',totals:{totalUsd:10}}));
  await settle();
  assert.equal(totalUsd(store.get(key)),42);
  store.dispose();
});

test('the store publishes only the requested pair and counts signed Phoenix equity once on both wires', async () => {
  const h = makeHarness();
  const store = createWalletSummaryStore(h.deps);
  const snapshot = structuredClone(walletSummaryFixture);
  const { phoenix, ...others } = snapshot.apps;
  const otherTotal = (others.spot.valueUsd ?? 0) + (others.meteora.valueUsd ?? 0);
  const key = walletSummaryPairKey('SolA', null);
  const read = async (body: Record<string, unknown>) => {
    store.retry(key, 'SolA', null);
    h.fetch.calls.at(-1)!.resolve(okResponse(body));
    await settle();
    return store.get(key);
  };
  const legacy = { ...snapshot, solana: 'SolA', evm: null };
  try {
    const first = await read(legacy);
    assert.equal(first.error, null);
    assert.equal(phoenixCash(first.summary), null);
    for (const valueUsd of [12, -4]) {
      const payload = { ...legacy, evm: undefined };
      phoenix.valueUsd = valueUsd;
      Object.assign(phoenix.summary!, {
        equityUsd: valueUsd, quoteCollateralUsdc: 11, withdrawableUsdc: 2.5,
        collateralUsd: null, unrealizedPnlUsd: valueUsd - 11, availableMarginUsd: 6,
      });
      const record = await read(payload);
      assert.equal(record.error, null);
      assert.equal(phoenixCash(record.summary), 2.5);
      const mapped = mapWalletSummaryApps(record.summary!);
      const { totals } = portfolioScope('SolA', null, record.summary, walletSourcesFromSummary(mapped, 'loading'), mapped);
      assert.ok(Math.abs(totals.totalUsd! - (otherTotal + valueUsd)) < 1e-8);
      for (const wrong of [{ solana: 'SolB' }, { solana: undefined }, { evm: 'other' }]) {
        const failed = await read({ ...payload, ...wrong });
        assert.ok(failed.error);
        assert.equal(failed.summary, record.summary);
      }
    }
    const both = walletSummaryPairKey('SolA', 'EvmB');
    store.request(both, 'SolA', 'EvmB');
    h.fetch.calls.at(-1)!.resolve(okResponse(legacy));
    await settle();
    assert.equal(store.get(both).summary, null);
    assert.ok(store.get(both).error);
    const evmOnly = walletSummaryPairKey(null, 'EvmB');
    store.request(evmOnly, null, 'EvmB');
    h.fetch.calls.at(-1)!.resolve(okResponse({
      ...legacy, solana: null, evm: 'evmb',
      apps: { ...others, phoenix: { status: 'not_connected', valueUsd: null, summary: null } },
    }));
    await settle();
    assert.equal(store.get(evmOnly).error, null);
    assert.deepEqual(store.get(evmOnly).summary?.apps.polymarket, others.polymarket);
  } finally {
    store.dispose();
  }
});
