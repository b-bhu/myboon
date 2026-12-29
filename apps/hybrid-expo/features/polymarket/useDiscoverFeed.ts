import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { fetchPreviewSource, fetchTrendingPage, previewSources, type TrendingCursor } from './catalog/feed';
import { rankPreviews, uniquePreviews, type Preview } from './catalog/discoverHome';

type Page = { items: Preview[]; error?: boolean };
type Source = typeof previewSources[number];

export function useDiscoverFeed(enabled: boolean) {
  const [pages, setPages] = useState<Record<string, Page>>({});
  const [trending, setTrending] = useState<(Page & { cursor?: TrendingCursor; pending?: boolean }) | null>(null);
  const controllers = useRef(new Map<string, AbortController>());
  const trendingRequest = useRef<AbortController | null>(null);
  const cursors = useRef(new Set<string>());
  const load = useCallback(async (sources: Source[] = previewSources) => {
    await Promise.all(sources.map(async source => {
      const key = source.tag;
      controllers.current.get(key)?.abort();
      const controller = new AbortController();
      controllers.current.set(key, controller);
      try {
        const items = await fetchPreviewSource(source, controller.signal);
        if (!controller.signal.aborted) setPages(prev => ({ ...prev, [key]: { items } }));
      } catch {
        if (controller.signal.aborted) return;
        setPages(prev => ({
          ...prev,
          [key]: {
            // Retain last known markets, never describe an old score as live.
            items: (prev[key]?.items ?? []).map(item =>
              item.type === 'match' ? { ...item, verifiedAt: 0 } : item),
            error: true,
          },
        }));
      } finally {
        if (controllers.current.get(key) === controller) controllers.current.delete(key);
      }
    }));
  }, []);

  const loadTrending = useCallback(async (cursor?: TrendingCursor) => {
    if (cursor && trendingRequest.current) return;
    trendingRequest.current?.abort();
    const controller = new AbortController();
    trendingRequest.current = controller;
    if (!cursor) cursors.current.clear();
    setTrending(prev => ({ items: cursor ? prev?.items ?? [] : [], cursor, pending: true }));
    try {
      const page = await fetchTrendingPage(cursor, controller.signal);
      if (controller.signal.aborted) return;
      if (cursor) cursors.current.add(cursor);
      const next = page.nextCursor;
      setTrending(prev => ({
        items: rankPreviews([...(prev?.items ?? []), ...page.items]),
        cursor: next && !cursors.current.has(next) ? next : undefined,
      }));
    } catch {
      if (!controller.signal.aborted) {
        setTrending(prev => ({ items: prev?.items ?? [], cursor, error: true }));
      }
    } finally {
      if (trendingRequest.current === controller) trendingRequest.current = null;
    }
  }, []);

  const closeTrending = useCallback(() => {
    trendingRequest.current?.abort();
    trendingRequest.current = null;
    setTrending(null);
  }, []);
  useEffect(() => {
    const requests = controllers.current;
    return () => {
      for (const controller of requests.values()) controller.abort();
      trendingRequest.current?.abort();
    };
  }, []);

  const failed = previewSources.filter(source => pages[source.tag]?.error);
  const items = useMemo(() =>
    uniquePreviews(previewSources.flatMap(source => pages[source.tag]?.items ?? [])), [pages]);
  const refreshGames = useCallback(() => {
    const sports = previewSources.filter(source => source.sports && !controllers.current.has(source.tag));
    if (sports.length) void load(sports);
  }, [load]);
  useFocusedAppStateInterval(refreshGames, 30_000, { enabled, runImmediately: false });
  return { items, load, failed, trending, closeTrending, loadTrending, refreshGames };
}
