import AsyncStorage from '@react-native-async-storage/async-storage';
import type { TimelinePage, TimelineUpdate } from '@myboon/shared/latest-updates';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { useWallet } from '@/hooks/useWallet';
import { windowMs } from './latest-groups';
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

type WindowPage = TimelinePage & { asOf: number };
const refreshMs = 300_000;
const empty: WindowPage = { updates: [], nextCursor: null, asOf: 0 };

export function useTimeline(active: boolean) {
  const [page, setPage] = useState(empty);
  const [busy, setBusy] = useState<'head' | 'tail' | null>('head');
  const [error, setError] = useState<'head' | 'tail' | null>(null);
  const current = useRef(page);
  const request = useRef<AbortController | null>(null);
  const holding = useRef(false);
  const pending = useRef<(() => void) | null>(null);
  const load = useCallback(async (which: 'head' | 'tail' = 'head') => {
    const old = current.current;
    if (!active || request.current || (which === 'tail' && !old.nextCursor)) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(which);
    setError(null);
    // Publish the initial pages progressively. Refresh an existing edition
    // atomically so a failed continuation cannot replace it with a partial one.
    const refreshing = which === 'head' && !!old.asOf;
    let snapshot = which === 'head' ? { ...empty, asOf: Date.now() } : old;
    const visited = new Set<string>();
    const publish = (value: WindowPage, done: boolean, failure: typeof error = null) => {
      const commit = () => {
        current.current = value;
        setPage(value);
        setError(failure);
        setBusy(done ? null : 'tail');
        if (done) request.current = null;
      };
      if (holding.current) pending.current = commit;
      else commit();
    };
    try {
      do {
        const cursor = snapshot.nextCursor;
        if (cursor) visited.add(cursor);
        const result: TimelinePage = !cursor
          ? await refreshTimeline(old, controller.signal, timeline, snapshot.asOf - windowMs)
          : await timeline(controller.signal, cursor);
        if (controller.signal.aborted) return;
        if (result.nextCursor && visited.has(result.nextCursor)) throw new Error('Invalid continuation');
        const asOf = sampleTimeline && result.updates.length ? Date.parse(result.updates[0]!.publishedAt) : snapshot.asOf;
        // Equal publication times may straddle pages, including the lower bound.
        const past = result.updates.some(row => Date.parse(row.publishedAt) < asOf - windowMs);
        snapshot = {
          updates: uniquePosts([...snapshot.updates, ...result.updates]).filter(row => Date.parse(row.publishedAt) >= asOf - windowMs),
          asOf, nextCursor: past ? null : result.nextCursor,
        };
        if (!refreshing || !snapshot.nextCursor) publish(snapshot, !snapshot.nextCursor);
      } while (snapshot.nextCursor);
    } catch {
      if (controller.signal.aborted) return;
      if (refreshing || !snapshot.nextCursor) publish(old, true, 'head');
      else publish(snapshot, true, 'tail');
    }
  }, [active]);
  useEffect(() => {
    if (active) {
      const { nextCursor, asOf } = current.current;
      if (!asOf || Date.now() - asOf >= refreshMs) void load();
      else if (nextCursor) void load('tail');
    }
    return () => {
      request.current?.abort();
      request.current = null;
      pending.current = null;
      holding.current = false;
      setBusy(null);
    };
  }, [active, load]);
  useFocusedAppStateInterval(() => { void load(); }, refreshMs, { enabled: active });
  const hold = useCallback(() => { holding.current = true; }, []);
  const release = useCallback(() => {
    holding.current = false;
    pending.current?.();
    pending.current = null;
  }, []);
  return { page, load, busy, error, hold, release };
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
