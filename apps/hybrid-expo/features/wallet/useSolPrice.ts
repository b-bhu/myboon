import { useEffect, useState, useRef } from 'react';
import type { MarketHistory } from '@myboon/shared/market-data';
import { subscribeHistory } from '../feed/use-replay';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { solRequest, solSeries, type Period } from './token-history';

type Series = ReturnType<typeof solSeries>;
type Result = { period: Period; data?: Series; error?: boolean };

// The feed treats 404 as absent. For this chart only an empty success means absent.
async function read(path: string, signal: AbortSignal): Promise<MarketHistory> {
  const response = await fetchWithTimeout(resolveApiBaseUrl() + path, { signal });
  if (!response.ok) throw new Error('SOL history unavailable');
  return response.json();
}

export function useSolPrice(period: Period, active: boolean, refreshKey: number) {
  const [version, retry] = useState(0);
  const cache = useRef(new Map<Period, Series>());
  const [result, set] = useState<Result>();
  useEffect(() => {
    if (!active) return;
    let current = true;
    const request = solRequest(period, Date.now());
    const subscription = subscribeHistory(
      request.path,
      'overview:' + version + ':' + refreshKey,
      undefined,
      read,
    );
    set((prev) => (prev?.period === period ? prev : { period, data: cache.current.get(period) }));
    subscription.promise
      .then((data) => {
        if (!current) return;
        if (!data) throw new Error('Missing history');
        const series = solSeries(data, request);
        cache.current.set(period, series);
        set({ period, data: series });
      })
      .catch(() => {
        if (current)
          set((prev) => ({ period, error: true, data: prev?.period === period ? prev.data : undefined }));
      });
    return () => {
      current = false;
      subscription.release();
    };
  }, [period, active, refreshKey, version]);
  return { ...(result?.period === period ? result : {}), retry: () => retry((n) => n + 1) };
}
