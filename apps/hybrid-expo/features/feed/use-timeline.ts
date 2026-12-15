import AsyncStorage from '@react-native-async-storage/async-storage';
import type { TimelinePage, TimelineUpdate } from '@myboon/shared/latest-updates';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { useWallet } from '@/hooks/useWallet';
import { prefetchLatestPreviews } from './use-replay';
import { useReaderId } from './use-reader-id';
import { type Anchor, type Reading, readPosition, refreshTimeline, sampleTimeline, timeline, uniquePosts } from './timeline';

export function useReadingKey() {
  const wallet = useWallet();
  const readerId = useReaderId();
  return ['feed.visit.v1', sampleTimeline ? 'sample' : 'live', wallet.connected ? wallet.address : '', readerId].join(':');
}

export function useReading(key: string, active: boolean) {
  const [reading, setReading] = useState<Reading | null>(null);
  const current = useRef<Reading | null>(null);
  const dirty = useRef(false);
  const [failed, setFailed] = useState(false);
  const persist = useCallback(() => {
    if (!current.current || !dirty.current) return;
    dirty.current = false;
    void AsyncStorage.setItem(key, JSON.stringify(current.current))
      .then(() => setFailed(false), () => { dirty.current = true; setFailed(true); });
  }, [key]);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    AsyncStorage.getItem(key).then(raw => {
      if (alive && !dirty.current) {
        const stored = readPosition(raw);
        current.current = stored;
        setReading(previous => previous ? { ...previous, saved: stored.saved } : stored);
      }
    }, () => {
      if (alive) { setReading(readPosition(null)); setFailed(true); }
    });
    return () => { alive = false; persist(); };
  }, [key, persist, active]);
  function toggle(id: string) {
    if (!current.current || !reading) return;
    const saved = current.current.saved;
    dirty.current = true;
    current.current.saved = saved.includes(id) ? saved.filter(value => value !== id) : [id, ...saved];
    setReading({ ...reading, saved: current.current.saved });
    persist();
  }
  function remember(anchor: Anchor) {
    if (current.current) {
      dirty.current = true;
      current.current = { ...current.current, anchor };
    }
  }
  return { reading, remember, toggle, persist, failed };
}

export function useTimeline(active: boolean) {
  const [page, setPage] = useState<TimelinePage>({ updates: [], nextCursor: null });
  const [busy, setBusy] = useState<'head' | 'tail' | null>('head');
  const [error, setError] = useState<'head' | 'tail' | null>(null);
  const [newest, setNewest] = useState<string | null>(null);
  const current = useRef(page);
  const request = useRef<AbortController | null>(null);
  const holding = useRef(false);
  const pending = useRef<(() => void) | null>(null);
  const stopPreviews = useRef<(() => void) | null>(null);
  const load = useCallback(async (which: 'head' | 'tail' = 'head') => {
    const old = current.current;
    if (!active || request.current || (which === 'tail' && !old.nextCursor)) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(which);
    setError(null);
    try {
      const result = which === 'head' ? await refreshTimeline(old, controller.signal)
        : await timeline(controller.signal, old.nextCursor);
      if (controller.signal.aborted) return;
      const commit = () => {
        if (which === 'head' && old.updates.length && result.updates[0]?.id !== old.updates[0]?.id) {
          if (result.updates.length && !old.updates.some(row => row.id === result.updates[0]?.id)) {
            setNewest(previous => previous ?? old.updates[0]!.id);
          }
        }
        current.current = which === 'head' ? result : {
          updates: uniquePosts([...old.updates, ...result.updates]), nextCursor: result.nextCursor,
        };
        if (which === 'head') {
          stopPreviews.current?.();
          // Only the initial page is known to be at the top of the viewport.
          stopPreviews.current = !old.updates.length && result.updates.length
            ? prefetchLatestPreviews(result.updates) : null;
        }
        setPage(current.current);
        setError(null);
        request.current = null;
        setBusy(null);
      };
      if (holding.current) pending.current = commit;
      else commit();
    } catch {
      if (controller.signal.aborted) return;
      request.current = null;
      setBusy(null);
      setError(which);
    }
  }, [active]);
  useEffect(() => {
    if (active && !current.current.updates.length) void load();
    return () => {
      stopPreviews.current?.();
      stopPreviews.current = null;
      request.current?.abort();
      request.current = null;
      pending.current = null;
      holding.current = false;
      setBusy(null);
    };
  }, [active, load]);
  useFocusedAppStateInterval(() => { if (error !== 'tail') void load(); }, 300_000, { enabled: active });
  const release = useCallback(() => {
    holding.current = false;
    pending.current?.();
    pending.current = null;
  }, []);
  return {
    page, load, busy, error, newest, clearNew: () => setNewest(null),
    hold: () => { holding.current = true; }, release,
  };
}

export function useAnchorIndex(active: boolean, anchor: Anchor | null, { page, busy, error, load }: ReturnType<typeof useTimeline>) {
  const index = anchor ? page.updates.findIndex(post => post.id === anchor.id) : -1;
  // Probe by ID first. A withdrawn anchor should never cause a crawl
  // of every historical page.
  const [available, setAvailable] = useState<string | null>(null);
  useEffect(() => {
    if (!active || !anchor || index >= 0 || !page.nextCursor || available === anchor.id) return;
    const controller = new AbortController();
    void timeline(controller.signal, null, [anchor.id]).then(result => {
      if (!controller.signal.aborted && result.updates.some(row => row.id === anchor.id)) setAvailable(anchor.id);
    }, () => {});
    return () => controller.abort();
  }, [active, anchor, index, page.nextCursor, available]);
  useEffect(() => {
    if (active && !busy && !error && anchor && available === anchor.id && index < 0 && page.nextCursor) void load('tail');
  }, [active, busy, error, anchor, available, index, page.nextCursor, load]);
  return index;
}

export function useSavedPosts(ids: string[], active: boolean) {
  const [state, setState] = useState<{ posts?: TimelineUpdate[]; error?: boolean }>({});
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setState({});
    async function resolve() {
      const posts: TimelineUpdate[] = [];
      for (let i = 0; i < ids.length && !controller.signal.aborted; i += 30) {
        const result = await timeline(controller.signal, null, ids.slice(i, i + 30));
        posts.push(...result.updates);
      }
      if (!controller.signal.aborted) setState({ posts });
    }
    void resolve().catch(() => { if (!controller.signal.aborted) setState({ error: true }); });
    return () => controller.abort();
  }, [ids, active, retry]);
  return { ...state, retry: () => setRetry(n => n + 1) };
}
