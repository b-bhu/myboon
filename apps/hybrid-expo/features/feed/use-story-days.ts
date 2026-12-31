import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TimelineUpdate } from '@myboon/shared/latest-updates';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { parseTimeline, uniquePosts } from './timeline';

const DAY = 86_400_000;
export function storyWindow(now: number) {
  const end = (Math.floor(now / DAY) + 1) * DAY;
  return { from: new Date(end - 14 * DAY).toISOString(), to: new Date(end).toISOString() };
}

type Scope = ReturnType<typeof storyWindow> & { entitySlug: string };
export function groupStoryDays(posts: TimelineUpdate[], scope: Scope) {
  const start = Date.parse(scope.from);
  const end = Date.parse(scope.to);
  const groups = new Map<string, { id: string; text: string }[]>();
  const ordered = uniquePosts(posts.filter(post => {
    const time = Date.parse(post.publishedAt);
    return post.entitySlug === scope.entitySlug && time >= start && time < end;
  })).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  for (const post of ordered) {
    const day = new Date(post.publishedAt).toISOString().slice(0, 10);
    const rows = groups.get(day) ?? [];
    const text = post.body.split(/\r?\n[ \t]*\r?\n/, 1)[0];
    if (text) rows.push({ id: post.id, text });
    if (rows.length) groups.set(day, rows);
  }
  return Array.from(groups, ([day, rows]) => {
    const date = new Date(day);
    const ago = (end - date.getTime()) / DAY - 1;
    return {
      day, rows,
      label: ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' :
        date.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }),
      date: date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
    };
  });
}

export async function readStoryDayPage(scope: Scope, cursor: string | null, signal: AbortSignal) {
  const query = new URLSearchParams(scope);
  if (cursor) query.set('cursor', cursor);
  const result = await fetchWithTimeout(resolveApiBaseUrl() + '/latest-updates/timeline?' + query, { signal });
  if (!result.ok) throw new Error('Story updates unavailable');
  return parseTimeline(await result.json());
}

type PageState = {
  slug: string;
  posts: TimelineUpdate[];
  loading: boolean;
  error?: 'initial' | 'more' | 'refresh';
};

/** One cursor chain per edition. Retry resumes the failed cursor, while pull
 * to refresh retains older paragraphs until the new chain has caught up. */
export function useStoryDays(slug: string, active: boolean, read = readStoryDayPage) {
  const [midnight, setMidnight] = useState(() => storyWindow(Date.now()).to);
  const [state, set] = useState<PageState>({ slug, loading: true, posts: [] });
  const request = useRef<AbortController | null>(null);
  const continuation = useRef<{ scope: Scope; cursor: string; seen: Set<string>; posts: TimelineUpdate[] } | null>(null);
  const scope = useMemo(() => ({ entitySlug: slug, ...storyWindow(Date.parse(midnight) - 1) }), [slug, midnight]);
  const load = useCallback(async (more: boolean) => {
    if (!active || !slug) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const prior = more && continuation.current?.scope === scope ? continuation.current : null;
    const seen = prior?.seen ?? new Set<string>();
    let cursor = prior?.cursor ?? null;
    let posts = prior?.posts ?? [];
    continuation.current = null;
    set(old => ({ slug, posts: old.slug === slug ? old.posts : [], loading: true }));
    try {
      do {
        const page = await read(scope, cursor, signal);
        if (signal.aborted) return;
        if (page.nextCursor && seen.has(page.nextCursor)) throw new Error('Repeated updates cursor');
        cursor = page.nextCursor;
        if (cursor) seen.add(cursor);
        const loading = !!cursor;
        const merged = uniquePosts([...posts, ...page.updates]);
        posts = merged;
        // A shorter first page on refresh must not clamp a scrolled reader.
        // On completion only the fresh chain remains, including deletions.
        set(old => ({ slug, loading, posts: loading && old.slug === slug ? uniquePosts([...merged, ...old.posts]) : merged }));
      } while (cursor && !signal.aborted);
    } catch {
      if (signal.aborted) return;
      if (cursor) continuation.current = { scope, cursor, seen, posts };
      const failedPage = !!cursor;
      set(old => ({ ...old, loading: false, error: failedPage ? 'more' : old.posts.length ? 'refresh' : 'initial' }));
    }
  }, [scope, slug, active, read]);

  useEffect(() => {
    if (!active || !slug) return;
    const to = storyWindow(Date.now()).to;
    if (to !== midnight) { setMidnight(to); return; }
    const timer = setTimeout(() => setMidnight(storyWindow(Date.now()).to), Date.parse(to) - Date.now() + 1);
    void load(false);
    return () => { clearTimeout(timer); request.current?.abort(); };
  }, [active, slug, midnight, load]);
  const days = useMemo(() => groupStoryDays(state.posts, scope), [state.posts, scope]);
  return { days, loading: state.slug !== slug || state.loading, error: state.slug === slug ? state.error : undefined,
    retry: () => load(true), refresh: () => load(false) };
}
