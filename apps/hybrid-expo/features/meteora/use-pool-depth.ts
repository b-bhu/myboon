import { useIsFocused } from '@react-navigation/native';
import type { MeteoraPoolDetail } from '@myboon/shared/meteora';
import { useCallback, useEffect, useReducer, useState } from 'react';
import { AppState } from 'react-native';
import type { MeteoraPhaseTwoAdapter } from './meteora.form';
import { poolDepthCache } from './meteora.pool-depth';

export function usePoolDepth(
  pool: Pick<MeteoraPoolDetail, 'address'> | null,
  adapter: MeteoraPhaseTwoAdapter,
  visible: boolean,
) {
  const address = pool?.address;
  const cache = poolDepthCache(adapter);
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [attempt, retry] = useReducer(n => n + 1, 0);
  const read = adapter.getPoolDepth;
  const active = focused && foreground;
  // React Compiler can memoize a read from the same cache and address. Publish
  // the actual snapshot to state so a completed read always updates the chart.
  const [view, setView] = useState(() => ({
    address, cache, snapshot: address && read ? cache.snapshot(address) : null,
  }));

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => subscription.remove();
  }, []);

  const refresh = useCallback(() => {
    if (!active || !address || !read) return;
    void cache.load(address, read, true);
    retry();
  }, [active, address, read, cache]);

  useEffect(() => {
    if (!active || !address || !read) return;
    const id = address;
    const load = read;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function publish() {
      if (!cancelled) setView({ address: id, cache, snapshot: cache.snapshot(id) });
    }
    async function check() {
      const before = cache.snapshot(id);
      publish();
      if (!before.refreshIn) {
        // A slow refresh must not leave an expired snapshot visible.
        if (before.expiresIn !== null) timer = setTimeout(publish, before.expiresIn);
        await cache.load(id, load);
        clearTimeout(timer);
        if (cancelled) return;
        publish();
      }
      if (!visible) return;
      const { refreshIn, expiresIn } = cache.snapshot(id);
      timer = setTimeout(check, Math.min(refreshIn, expiresIn ?? Infinity));
    }
    // Warm once on pool open. Only the visible liquidity tab keeps refreshing.
    void check();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, read, address, cache, visible, attempt]);

  const snapshot = view.address === address && view.cache === cache && read ? view.snapshot : null;
  return {
    data: snapshot?.data ?? null,
    loading: snapshot?.loading ?? false,
    error: snapshot?.error ?? null,
    stale: snapshot?.stale ?? false,
    retry: refresh,
  };
}
