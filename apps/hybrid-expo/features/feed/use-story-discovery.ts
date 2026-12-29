import { useCallback, useEffect, useRef, useState } from 'react';
import { MOSAIC_PAGE_SIZE, storyKey } from './feed-mosaic';
import type { StorySummary } from './feed.types';
import { fetchStoriesPage } from './stories.api';

export { storyKey };
const returnAge = 30_000;

type Snapshot = {
  rows: StorySummary[];
  pageEnds: number[];
  editionId?: string;
  next: string | null;
  cursors: Set<string>;
  revision: number;
};
const empty = (): Snapshot => ({ rows: [], pageEnds: [], next: null, cursors: new Set(), revision: 0 });
type Read = 'focus' | 'refresh' | 'more';
type Failure = 'head' | 'tail' | 'expired';
type Attempt = { data: Snapshot; kind: Read; anchor?: string; through: number; budget: number; expired?: string };

// Keep the last complete list on screen until a replacement reaches the visible
// group. A retry can resume the exact cursor that failed, even mid-refresh.
export function useStoryDiscovery(active: boolean, { ranked = false, read = fetchStoriesPage, needsMore }: {
  ranked?: boolean; read?: typeof fetchStoriesPage;
  needsMore?: (replacement: Pick<Snapshot, 'rows' | 'pageEnds'>) => boolean;
} = {}) {
  const [snapshot, publish] = useState(empty);
  const [busy, setBusy] = useState<Read | null>('focus');
  const [failed, setFailed] = useState<Failure | null>(null);
  const current = useRef(snapshot);
  const request = useRef<{ controller: AbortController; kind: Read } | null>(null);
  const interrupted = useRef<Attempt | null>(null);
  const lastRead = useRef<number | null>(null);
  const opened = useRef<string | undefined>(undefined);
  const visible = useRef({ first: 0, last: 0 });

  const load = useCallback(async (kind: Read, retry = false) => {
    if (!active) return;
    if (request.current) {
      // A pull can supersede an append, but never start parallel reads.
      if (!ranked || retry || kind !== 'refresh' || request.current.kind === 'refresh') return;
      request.current.controller.abort();
    }
    const previous = current.current;
    if (kind === 'more' && !previous.next) return;
    const { first, last } = visible.current;
    // V5 tracks actual entity indices, independent of the row pattern.
    const stride = ranked ? 1 : MOSAIC_PAGE_SIZE;
    const anchor = previous.rows[first * stride];
    const begin = (mode: Read): Attempt => ({
      kind: mode, data: mode === 'more' ? previous : empty(),
      anchor: ranked ? anchor && storyKey(anchor) : opened.current ?? (first && anchor ? storyKey(anchor) : undefined),
      through: Math.min(previous.rows.length, (last + 1) * stride),
      // Legacy recency pages have no fixed edition. Bound the search there.
      budget: mode === 'more' ? 1 : previous.cursors.size + 2,
    });
    let task = (retry && interrupted.current) || begin(kind);
    interrupted.current = null;
    const controller = new AbortController();
    request.current = { controller, kind: task.kind };
    setBusy(task.kind);
    setFailed(null);
    try {
      do {
        const cursor = task.data.next;
        let page;
        try {
          page = await read({ signal: controller.signal, cursor, ranked });
          if (ranked && cursor && page.editionId !== task.data.editionId) throw new Error('Invalid Stories cursor');
          if (page.nextCursor && (task.data.cursors.has(page.nextCursor) || page.nextCursor === task.expired)) {
            throw new Error('Invalid Stories cursor');
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          if (!ranked || !cursor || task.expired || !invalidCursor(error)) throw error;
          // Abandon all staged rows. One automatic restart per failed
          // continuation, even when the replacement cursor is also stale.
          task = { ...begin('refresh'), expired: cursor };
          request.current = { controller, kind: 'refresh' };
          setBusy('refresh');
          continue;
        }
        if (controller.signal.aborted) return;
        const cursors = new Set(task.data.cursors);
        if (page.nextCursor) cursors.add(page.nextCursor);
        const rows = new Map(task.data.rows.map(row => [storyKey(row), row]));
        for (const row of page.stories) {
          if (!rows.has(storyKey(row))) rows.set(storyKey(row), row);
        }
        const ends = task.data.pageEnds;
        const advanced = rows.size > task.data.rows.length;
        task.data = { rows: Array.from(rows.values()), next: page.nextCursor, cursors, editionId: page.editionId,
          pageEnds: advanced ? [...ends, rows.size] : ends,
          revision: previous.revision + (task.kind === 'more' ? 0 : 1) };
        if (rows.size >= task.through) {
          if (!task.anchor || rows.has(task.anchor)) {
            // The anchor can be the last tile on a page. Stage enough of
            // the same edition to position it at the top of the viewport.
            if (!ranked || task.kind === 'more' || !advanced || !task.data.next || !needsMore?.(task.data)) break;
          }
          // An insertion may push the visible tile into the next page.
          if (!ranked) task.budget = Math.min(task.budget, 2);
        }
        if (!task.data.next || task.kind === 'more') break;
        // A finite ranked edition can move the anchor several pages away.
        // Only follow new cursors while they deliver new identities.
        if (ranked && page.editionId && advanced) continue;
        if (--task.budget === 0) break;
      } while (true);

      interrupted.current = null;
      if (task.kind !== 'more') {
        lastRead.current = Date.now();
        opened.current = undefined;
      }
      current.current = task.data;
      publish(task.data);
    } catch (error) {
      if (controller.signal.aborted) return;
      const invalid = (task.data.next || task.expired) && invalidCursor(error);
      interrupted.current = invalid ? null : task;
      const refreshFailed = ranked && task.kind !== 'more';
      setFailed(invalid ? 'expired' : task.data.next && !refreshFailed ? 'tail' : 'head');
    } finally {
      if (!controller.signal.aborted) { request.current = null; setBusy(null); }
    }
  }, [active, read, ranked, needsMore]);

  useEffect(() => {
    if (!active) { setBusy(null); return; }
    if (opened.current || lastRead.current === null || Date.now() - lastRead.current >= returnAge) void load('focus');
    return () => { request.current?.controller.abort(); request.current = null; };
  }, [active, load]);

  return {
    ...snapshot, busy, failed, visible, opened,
    cancelRestore: () => {
      // A new drag takes ownership of the current edition. Do not swap in
      // a replacement fetched for an anchor the reader has already left.
      const pending = request.current;
      if (!ranked || !current.current.rows.length || !pending || pending.kind === 'more') return;
      pending.controller.abort();
      request.current = null;
      opened.current = undefined;
      setBusy(null);
    },
    more: () => snapshot === current.current && load('more'),
    refresh: () => load('refresh'),
    retry: () => load('refresh', true),
  };
}

function invalidCursor(error: unknown) {
  return error instanceof Error && /Invalid Stories cursor|Stories request failed \((400|410)\)/.test(error.message);
}
