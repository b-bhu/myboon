import { useEffect, useMemo, useRef, useState } from 'react';
import type { TimelineAsset, TimelineUpdate } from '@myboon/shared/latest-updates';
import type { MarketHistory, ReplayActivity } from '@myboon/shared/market-data';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { validActivity, validIntent, validateHistory, type ReplayLine, type Window } from './inline-replay';
import { postAssets } from './timeline';

export async function readFeed<T>(path: string, signal: AbortSignal): Promise<T | null> {
  const response = await fetchWithTimeout(resolveApiBaseUrl() + path, { signal });
  if ([204, 400, 404, 422].includes(response.status)) return null;
  if (!response.ok) throw new Error('Read unavailable');
  return response.json();
}

// Public market reads only. A card and its detail may overlap or hand off in one commit.
type Request<T> = {
  controller: AbortController; promise: Promise<T | null>; value?: T | null; readers: number; expires: number; publication?: boolean;
};
function marketCache<T>() {
  const entries = new Map<string, Request<T>>();
  function peek(path: string, identity: string) {
    const entry = entries.get(path + identity);
    return entry && entry.expires > Date.now() ? entry.value : undefined;
  }
  function subscribe(path: string, identity: string, publication?: (data: T | null) => T | null) {
    const key = path + identity;
    for (const [id, entry] of entries) if (entry.expires <= Date.now()) entries.delete(id);
    let entry = entries.get(key);
    if (!entry) {
      const controller = new AbortController();
      const promise = readFeed<T>(path, controller.signal);
      const pending: Request<T> = { controller, promise, readers: 0, expires: Infinity };
      entries.set(key, pending);
      entry = pending;
      promise.then(value => {
        if (entries.get(key) !== pending) return;
        pending.value = value;
        // Closed publication windows are fixed. Keep a bounded set across
        // feed remounts, in memory only. Never evict a pending request.
        if (publication?.(value)) {
          pending.publication = true;
          pending.expires = Date.now() + 30 * 60_000;
          const saved = Array.from(entries).filter(([, request]) => request.publication);
          if (saved.length > 32) entries.delete(saved[0]![0]);
          return;
        }
        pending.expires = Date.now() + 60_000;
      }, () => {
        if (entries.get(key) === pending) entries.delete(key);
      });
    }
    entry.readers++;
    return { promise: entry.promise, release: () => {
      if (--entry.readers !== 0 || entry.expires !== Infinity) return;
      void Promise.resolve().then(() => {
        if (entry.readers === 0 && entry.expires === Infinity) {
          entry.controller.abort();
          if (entries.get(key) === entry) entries.delete(key);
        }
      });
    } };
  }
  return { peek, subscribe };
}
const histories = marketCache<MarketHistory>();
const activities = marketCache<ReplayActivity>();
export const subscribeHistory = histories.subscribe;

type Status = 'loading' | 'ready' | 'absent' | 'error';
type Result = { history?: MarketHistory | null; activity?: ReplayActivity | null; error?: boolean; activityError?: boolean };

function replayReads(id: string, publishedAt: string, assets: TimelineAsset[], view: Window, preview: boolean) {
  // Since can gain a new closed candle even within the cache lifetime.
  const through = view === 'since' ? Math.floor(Date.now() / 3_600_000) : null;
  return (preview ? assets.slice(0, 1) : assets).filter(asset => validIntent(asset, publishedAt)).map(asset => {
    const key = encodeURIComponent(asset.assetKey);
    const identity = JSON.stringify([publishedAt, asset.chart, asset.instrumentId, through]);
    const path = '/market/history?updateId=' + encodeURIComponent(id) + '&assetKey=' + key + '&view=' + view;
    const activityPath = '/latest-updates/' + encodeURIComponent(id) + '/activity?assetId=' + key + '&view=' + view;
    const validate = (data: MarketHistory | null) => data && validateHistory(asset, publishedAt, view, data);
    const cached = histories.peek(path, identity);
    const history = cached === undefined ? undefined : validate(cached);
    const activity = history && !preview ? activities.peek(activityPath, identity) : undefined;
    const initial: Result = { history };
    if (history && activity !== undefined) initial.activity = activity && validActivity(history, activity) ? activity : null;
    const subscribe = () => subscribeHistory(path, identity, view === 'at' ? validate : undefined);
    return { asset, identity, subscribe, activityPath, validate, initial };
  });
}

export function prefetchLatestPreviews(posts: TimelineUpdate[]) {
  // Only the first row is known to be visible on initial entry. Let FlatList
  // decide which later rows need a request, especially on smaller screens.
  const first = posts[0];
  const preview = first && replayReads(first.id, first.publishedAt, postAssets(first), 'at', true)[0];
  return preview ? preview.subscribe().release : () => {};
}

export function useReplay(post: TimelineUpdate | undefined, active: boolean, view: Window, preview = false) {
  // Timeline refreshes can replace a post without changing any market inputs.
  const serializedAssets = useMemo(() => JSON.stringify(post ? postAssets(post) : []), [post]);
  const assets = useMemo<TimelineAsset[]>(() => JSON.parse(serializedAssets), [serializedAssets]);
  // Reselecting a window reads its warm values synchronously. Recheck freshness on focus.
  // A measured preview needs its footprint even before FlatList reports visibility.
  // Only active subscribers start reads below.
  const reads = useMemo(() => replayReads(post?.id ?? '', post?.publishedAt ?? '', assets, view, preview)
    .filter(read => preview || active || read.initial.history),
    [post?.id, post?.publishedAt, assets, view, preview, active]);
  const [snapshot, setSnapshot] = useState<{ reads: typeof reads; results: Record<string, Result> }>();
  const failures = useRef(new Map<string, () => void>());
  useEffect(() => {
    if (!active) return;
    let live = true;
    const release: (() => void)[] = [];
    const failed = failures.current;
    for (const { asset, subscribe, identity, activityPath, validate, initial } of reads) {
      const key = asset.assetKey;
      const update = (value: Result) => {
        if (!live) return;
        setSnapshot(previous => {
          const results = previous?.reads === reads ? previous.results : {};
          return { reads, results: { ...results, [key]: { ...(results[key] ?? initial), ...value } } };
        });
      };
      const loadActivity = (history: MarketHistory) => {
        const sub = activities.subscribe(activityPath, identity);
        release.push(sub.release);
        sub.promise.then(data => {
          update({ activity: data && validActivity(history, data) ? data : null });
        }, () => {
          if (!live) return;
          failed.set(key, () => { update({ activityError: false }); loadActivity(history); });
          update({ activityError: true });
        });
      };
      const loadHistory = () => {
        const sub = subscribe();
        release.push(sub.release);
        sub.promise.then(data => {
          if (!live) return;
          const history = validate(data);
          update({ history });
          if (history && !preview) loadActivity(history);
        }, () => {
          if (!live) return;
          failed.set(key, () => { update({ error: false }); loadHistory(); });
          update({ error: true });
        });
      };
      if (initial.history === undefined) loadHistory();
      else if (initial.history && !preview && initial.activity === undefined) loadActivity(initial.history);
    }
    return () => { live = false; failed.clear(); release.forEach(stop => stop()); };
  }, [active, reads, preview]);

  const states: Record<string, { history: Status; activity: Status }> = {};
  for (const asset of assets) states[asset.assetKey] = { history: 'absent', activity: 'absent' };
  const lines: ReplayLine[] = [];
  for (const { asset, initial } of reads) {
    const value = (snapshot?.reads === reads && snapshot.results[asset.assetKey]) || initial;
    const { history, activity } = value;
    if (history) lines.push({ asset, history, activity });
    states[asset.assetKey] = {
      history: value.error ? 'error' : history ? 'ready' : history === null ? 'absent' : 'loading',
      activity: value.activityError ? 'error' : activity ? 'ready' : !history || preview || activity === null ? 'absent' : 'loading',
    };
  }
  const retry = () => {
    const pending = Array.from(failures.current.values());
    failures.current.clear();
    pending.forEach(load => load());
  };
  const loading = Object.values(states).some(state => state.history === 'loading');
  const error = Object.values(states).some(state => state.history === 'error' || state.activity === 'error');
  return { assets, lines, states, loading, error, retry };
}
