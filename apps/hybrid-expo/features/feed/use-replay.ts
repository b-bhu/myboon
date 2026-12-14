import { useEffect, useMemo, useState } from 'react';
import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketHistory, ReplayActivity } from '@myboon/shared/market-data';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { validIntent, validateHistory, type ReplayLine, type Window } from './inline-replay';
import { postAssets } from './timeline';

// Only public historical series may be shared. Never persist market data.
type Request = { controller: AbortController; promise: Promise<MarketHistory | null>; readers: number; expires: number };
const histories = new Map<string, Request>();

export async function readFeed<T>(path: string, signal: AbortSignal): Promise<T | null> {
  const response = await fetchWithTimeout(resolveApiBaseUrl() + path, { signal });
  if ([204, 400, 404, 422].includes(response.status)) return null;
  if (!response.ok) throw new Error('Read unavailable');
  return response.json();
}

export function subscribeHistory(path: string, identity: string) {
  const key = path + identity;
  for (const [id, entry] of histories) if (!entry.readers && entry.expires < Date.now()) histories.delete(id);
  let entry = histories.get(key);
  if (!entry) {
    const controller = new AbortController();
    const promise = readFeed<MarketHistory>(path, controller.signal);
    entry = { controller, promise, readers: 0, expires: Infinity };
    histories.set(key, entry);
    promise.then(() => { entry!.expires = Date.now() + 60_000; }, () => {
      if (histories.get(key) === entry) histories.delete(key);
    });
  }
  entry.readers++;
  return { promise: entry.promise, release: () => {
    if (--entry.readers === 0 && entry.expires === Infinity) {
      entry.controller.abort();
      if (histories.get(key) === entry) histories.delete(key);
    }
  } };
}

type Result = { history?: MarketHistory | null; activity?: ReplayActivity | null; error?: boolean; activityError?: boolean };
export function useReplay(post: TimelineUpdate, active: boolean, view: Window, preview = false) {
  const assets = useMemo(() => postAssets(post), [post]);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const release: (() => void)[] = [];
    for (const asset of preview ? assets.slice(0, 1) : assets) {
      if (!validIntent(asset, post.publishedAt)) continue;
      const id = encodeURIComponent(post.id), key = encodeURIComponent(asset.assetKey);
      const slot = id + ':' + view + ':' + key;
      const update = (value: Result) => {
        if (!controller.signal.aborted) setResults(all => ({ ...all, [slot]: { ...all[slot], ...value } }));
      };
      const sub = subscribeHistory('/market/history?updateId=' + id + '&assetKey=' + key + '&view=' + view,
        JSON.stringify([post.publishedAt, asset.chart, asset.instrumentId]));
      release.push(sub.release);
      sub.promise.then(value => {
        const history = value && validateHistory(asset, post.publishedAt, view, value);
        update({ history, error: false });
        if (!history || preview || controller.signal.aborted || (attempt && results[slot]?.activity)) return;
        void readFeed<ReplayActivity>('/latest-updates/' + id + '/activity?assetId=' + key + '&view=' + view, controller.signal)
          .then(activity => update({ activity, activityError: false }), () => update({ activityError: true }));
      }).catch(() => update({ error: true }));
    }
    return () => { controller.abort(); release.forEach(stop => stop()); };
  }, [post, active, assets, view, attempt, preview]);
  const lines: ReplayLine[] = [];
  let loading = false, error = false;
  for (const asset of assets) {
    const value = results[encodeURIComponent(post.id) + ':' + view + ':' + encodeURIComponent(asset.assetKey)];
    if (validIntent(asset, post.publishedAt) && value?.history === undefined && !value?.error) loading = true;
    if (value?.history) lines.push({ asset, history: value.history, activity: value.activity });
    if (value?.error || value?.activityError) error = true;
  }
  return { assets, lines, loading, error, retry: () => retry(n => n + 1) };
}
