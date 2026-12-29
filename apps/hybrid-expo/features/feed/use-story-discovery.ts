import { useCallback, useEffect, useRef, useState } from 'react';
import { MOSAIC_PAGE_SIZE } from './feed-mosaic';
import type { StorySummary } from './feed.types';
import { fetchStoriesPage } from './stories.api';

export const storyKey = (row: StorySummary) => row.entityId ?? row.storySlug;
const returnAge = 30_000;

type Snapshot = {
  rows: StorySummary[];
  next: string | null;
  cursors: Set<string>;
  revision: number;
};
const empty = (): Snapshot => ({ rows: [], next: null, cursors: new Set(), revision: 0 });
type Read = 'focus' | 'refresh' | 'more';
type Failure = 'head' | 'tail' | 'expired';
type Attempt = { data: Snapshot; kind: Read; anchor?: string; through: number; budget: number };

// Keep the last complete list on screen until a replacement reaches the visible
// group. A retry can resume the exact cursor that failed, even mid-refresh.
export function useStoryDiscovery(active: boolean, { ranked = false, read = fetchStoriesPage }: {
  ranked?: boolean; read?: typeof fetchStoriesPage;
} = {}) {
  const [snapshot, publish] = useState(empty);
  const [busy, setBusy] = useState<Read | null>('focus');
  const [failed, setFailed] = useState<Failure | null>(null);
  const current = useRef(snapshot);
  const request = useRef<AbortController | null>(null);
  const interrupted = useRef<Attempt | null>(null);
  const lastRead = useRef<number | null>(null);
  const opened = useRef<string | undefined>(undefined);
  const visible = useRef({ first: 0, last: 0 });

  const load = useCallback(async (kind: Read, retry = false) => {
    if (!active || request.current) return;
    const previous = current.current;
    if (kind === 'more' && !previous.next) return;
    const { first, last } = visible.current;
    const anchor = previous.rows[first * MOSAIC_PAGE_SIZE];
    const task: Attempt = (retry && interrupted.current) || {
      kind, data: kind === 'more' ? previous : empty(),
      anchor: opened.current ?? (first && anchor ? storyKey(anchor) : undefined),
      through: Math.min(previous.rows.length, (last + 1) * MOSAIC_PAGE_SIZE),
      // Never chase a deleted anchor through the entire catalogue.
      budget: kind === 'more' ? 1 : previous.cursors.size + 2,
    };
    const controller = new AbortController();
    request.current = controller;
    setBusy(task.kind);
    setFailed(null);
    try {
      do {
        const page = await read({ signal: controller.signal, cursor: task.data.next, ranked });
        if (controller.signal.aborted) return;
        const cursors = new Set(task.data.cursors);
        if (page.nextCursor) {
          if (cursors.has(page.nextCursor)) throw new Error('Invalid Stories cursor');
          cursors.add(page.nextCursor);
        }
        const rows = new Map(task.data.rows.map(row => [storyKey(row), row]));
        for (const row of page.stories) {
          if (!rows.has(storyKey(row))) rows.set(storyKey(row), row);
        }
        task.data = { rows: Array.from(rows.values()), next: page.nextCursor, cursors,
          revision: previous.revision + (task.kind === 'more' ? 0 : 1) };
        if (rows.size >= task.through) {
          if (!task.anchor || rows.has(task.anchor)) break;
          // An insertion may push the visible tile into the next page.
          task.budget = Math.min(task.budget, 2);
        }
      } while (task.data.next && --task.budget > 0);

      interrupted.current = null;
      if (task.kind !== 'more') {
        lastRead.current = Date.now();
        opened.current = undefined;
      }
      current.current = task.data;
      publish(task.data);
    } catch (error) {
      if (controller.signal.aborted) return;
      const invalid = task.data.next && error instanceof Error &&
        /Invalid Stories cursor|Stories request failed \((400|410)\)/.test(error.message);
      interrupted.current = invalid ? null : task;
      const refreshFailed = ranked && task.kind !== 'more';
      setFailed(invalid ? 'expired' : task.data.next && !refreshFailed ? 'tail' : 'head');
    } finally {
      if (!controller.signal.aborted) { request.current = null; setBusy(null); }
    }
  }, [active, read, ranked]);

  useEffect(() => {
    if (!active) { setBusy(null); return; }
    if (opened.current || lastRead.current === null || Date.now() - lastRead.current >= returnAge) void load('focus');
    return () => { request.current?.abort(); request.current = null; };
  }, [active, load]);

  return {
    ...snapshot, busy, failed, visible, opened,
    more: () => load('more'),
    refresh: () => load('refresh'),
    retry: () => load('refresh', true),
  };
}
