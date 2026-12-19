import type { MeteoraPoolBinLiquidity, MeteoraSdkClient } from '@myboon/shared/meteora';

export interface PoolDepth {
  activeBinId: number;
  bins: readonly MeteoraPoolBinLiquidity[];
}

const RADIUS = 34;
const FRESH_MS = 30_000;
const MAX_AGE_MS = 120_000;
const MAX_POOLS = 32;

export async function readPoolDepth(
  sdk: Pick<MeteoraSdkClient, 'getBinsAroundActiveBin'>,
  address: string,
): Promise<PoolDepth> {
  // @meteora-ag/dlmm 1.9.13 includes one extra bin on each side. Use the
  // active bin returned by this same read, never the form's earlier price.
  const depth = await sdk.getBinsAroundActiveBin(address, RADIUS - 1, RADIUS - 1);
  const { activeBinId, bins } = depth;
  if (!Number.isSafeInteger(activeBinId) || bins.length !== RADIUS * 2 + 1
    || bins.some((bin, i) => bin.binId !== activeBinId - RADIUS + i)) {
    throw new Error('The pool depth window is incomplete. Refresh to try again.');
  }
  return depth;
}

type Entry = { data: PoolDepth | null; fetchedAt: number; error: Error | null; refreshAt: number };

export function createPoolDepthCache(now = Date.now) {
  const entries = new Map<string, Entry>();
  const pending = new Map<string, Promise<void>>();

  function snapshot(address: string) {
    const entry = entries.get(address);
    const time = now();
    const age = entry ? time - entry.fetchedAt : Infinity;
    const data = entry && age < MAX_AGE_MS ? entry.data : null;
    const error = entry?.error ?? null;
    return {
      data, error,
      // Regular refreshes are silent. Warn only when falling back after a failed read.
      stale: data !== null && !!error,
      loading: !data && !error,
      refreshIn: entry && !pending.has(address) ? Math.max(0, entry.refreshAt - time) : 0,
      expiresIn: data ? MAX_AGE_MS - age : null,
    };
  }

  function load(address: string, read: (address: string) => Promise<PoolDepth>, force = false) {
    const inflight = pending.get(address);
    if (inflight) return inflight;
    if (!force && snapshot(address).refreshIn > 0) return Promise.resolve();
    const previous = entries.get(address);
    if (previous?.error && !snapshot(address).data) entries.set(address, { ...previous, error: null });
    const job = Promise.resolve().then(() => read(address)).then(
      data => ({ data, fetchedAt: now(), error: null }),
      () => ({
        data: previous?.data ?? null, fetchedAt: previous?.fetchedAt ?? 0,
        error: new Error('Could not refresh pool depth.'),
      }),
    ).then(result => {
      const time = now();
      if (time - result.fetchedAt >= MAX_AGE_MS) result.data = null;
      entries.delete(address);
      if (entries.size >= MAX_POOLS) entries.delete(entries.keys().next().value!);
      // Back off failed automatic reads too. Explicit Retry bypasses this window.
      entries.set(address, { ...result, refreshAt: time + FRESH_MS });
    }).finally(() => pending.delete(address));
    pending.set(address, job);
    return job;
  }

  return { load, snapshot };
}

// Keep display data out of the execution adapter's transaction caches.
// A different adapter (e.g. a test network) never inherits another's bins.
const caches = new WeakMap<object, ReturnType<typeof createPoolDepthCache>>();
export function poolDepthCache(adapter: object) {
  let cache = caches.get(adapter);
  if (!cache) {
    cache = createPoolDepthCache();
    caches.set(adapter, cache);
  }
  return cache;
}
