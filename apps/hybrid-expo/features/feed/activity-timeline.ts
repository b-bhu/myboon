import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import type { ActivityKind, ActivityEvent, ActivityPage } from '@myboon/shared/activity-engine';

export const filters = ['all', 'trades', 'wallets', 'liquidity', 'discovery', 'sectors', 'macro'] as const;
export type Filter = ActivityKind | 'all';
const validId = (id: unknown) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,180}$/.test(id);
const nonempty = (s: unknown) => typeof s === 'string' && s.trim().length > 0;
const date = (s: string) => nonempty(s) && Number.isFinite(Date.parse(s));

function validEvent(e: ActivityEvent): boolean {
  if (!e || !validId(e.id) || !date(e.observedAt) || filters.indexOf(e.kind) < 1
    || ![e.signal, e.headline, e.subject, e.summary, e.coverage, e.attribution, e.metric?.label].every(nonempty)
    || typeof e.window !== 'string' || !Number.isFinite(e.metric.value)
    || !['usd','rank','score','percent'].includes(e.metric.unit)
    || (e.metric.signed != null && typeof e.metric.signed !== 'boolean')
    || (e.symbol != null && !nonempty(e.symbol))
    || !Array.isArray(e.facts) || !e.facts.every(f => f && nonempty(f.label) && nonempty(f.value))) return false;
  if (e.sectors != null && (e.kind !== 'sectors' || !Array.isArray(e.sectors)
    || !e.sectors.every(row => row && nonempty(row.name)
      && (row.categoryId == null || validId(row.categoryId)) && Number.isFinite(row.volumeUsd) && row.volumeUsd >= 0))) return false;
  const p = e.pressure;
  return p == null || (e.kind === 'trades' && Number.isFinite(p.buyUsd + p.sellUsd) && p.buyUsd >= 0 && p.sellUsd >= 0
    && p.buyUsd + p.sellUsd > 0 && (p.previousSellPct == null ||
      (Number.isFinite(p.previousSellPct) && p.previousSellPct >= 0 && p.previousSellPct <= 100)));
}

async function request(path: string, signal: AbortSignal) {
  return fetchWithTimeout(resolveApiBaseUrl() + '/market/activity/' + path, { signal });
}

export async function readEvent(id: string, signal: AbortSignal): Promise<ActivityEvent | null> {
  if (!validId(id)) throw Error('Invalid event');
  const response = await request('events/' + id, signal);
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok) throw Error('Event unavailable');
  const event = await response.json();
  if (!validEvent(event) || event.id !== id) throw Error('Invalid response');
  return event;
}

type State = {
  page?: ActivityPage;
  pending?: ActivityPage;
  loading?: 'initial' | 'refresh' | 'more';
  error?: 'legacy' | 'retry' | 'more' | 'expired';
};

export function useActivityTimeline(active: boolean, reading: { current: boolean }) {
  const [kind, setKind] = useState<Filter>('all');
  const [state, set] = useState<State>({});
  const current = useRef<AbortController | null>(null);

  const load = useCallback(async (cursor?: string, background = false) => {
    if (!active || (current.current && (cursor || background))) return;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    set(old => ({ ...old, loading: cursor ? 'more' : old.page ? 'refresh' : 'initial',
      error: old.error === 'legacy' ? old.error : undefined }));
    const query = [kind !== 'all' && 'kind=' + kind, cursor && 'cursor=' + encodeURIComponent(cursor)]
      .filter(Boolean).join('&');
    try {
      const response = await request('timeline' + (query ? '?' + query : ''), signal);
      if (signal.aborted) return;
      if (!response.ok) {
        set(old => ({ ...old, loading: undefined,
          error: response.status === 404 && !old.page ? 'legacy'
            : cursor ? response.status === 410 ? 'expired' : 'more' : 'retry' }));
        return;
      }
      const page: ActivityPage = await response.json();
      if (signal.aborted) return;
      if (!date(page.asOf) || typeof page.partial !== 'boolean' || !Array.isArray(page.items)
        || !page.items.every(e => validEvent(e) && (kind === 'all' || kind === e.kind))
        || (page.nextCursor !== null && (!nonempty(page.nextCursor) || cursor === page.nextCursor))) {
        throw Error('Invalid activity page');
      }
      const defer = background && reading.current;
      set(old => {
        const prior = cursor ? old.page : undefined;
        const rows = new Map(prior?.items.map(item => [item.id, item]));
        for (const event of page.items) rows.set(event.id, event);
        const items = Array.from(rows.values()).sort((a,b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
        if (defer && old.page) {
          const changed = page.partial !== old.page.partial || (!page.nextCursor && items.length !== old.page.items.length)
            || items.some((item, i) => item.id !== old.page?.items[i]?.id);
          return { ...old, loading: undefined, pending: changed ? { ...page, items } : undefined };
        }
        return { pending: cursor ? old.pending : undefined,
          page: { ...page, items, partial: page.partial || !!prior?.partial } };
      });
    } catch {
      if (!signal.aborted) set(old => ({ ...old, loading: undefined, error: cursor ? 'more' : 'retry' }));
    } finally {
      if (current.current === controller) current.current = null;
    }
  }, [active, kind, reading]);

  useEffect(() => {
    if (active) void load(undefined, true);
    return () => {
      current.current?.abort();
      current.current = null;
    };
  }, [active, load]);
  useFocusedAppStateInterval(() => load(undefined, true), 300000, { enabled: active });

  return { ...state, kind, load,
    showPending() {
      set(old => old.pending ? { page: old.pending } : old);
    },
    select(next: Filter) {
      if (next === kind) return;
      current.current?.abort();
      set({});
      setKind(next);
    },
  };
}
