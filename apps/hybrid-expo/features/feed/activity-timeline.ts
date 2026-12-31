import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import type { ActivityKind, ActivityEvent, ActivityPage } from '@myboon/shared/activity-engine';
import { acceptTimeline, type TimelineState } from './activity-data';
import * as feedTrace from './feed-trace';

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
    || [e.dex, e.pool, e.mint, e.quoteMint].some(value => value != null && !nonempty(value))
    || !Array.isArray(e.facts) || !e.facts.every(f => f && nonempty(f.label) && nonempty(f.value))) return false;
  if (e.sectors != null && (e.kind !== 'sectors' || !Array.isArray(e.sectors)
    || !e.sectors.every(row => row && nonempty(row.name)
      && (row.categoryId == null || validId(row.categoryId)) && Number.isFinite(row.volumeUsd) && row.volumeUsd >= 0))) return false;
  const p = e.pressure;
  return p == null || (e.kind === 'trades' && Number.isFinite(p.buyUsd + p.sellUsd) && p.buyUsd >= 0 && p.sellUsd >= 0
    && p.buyUsd + p.sellUsd > 0 && (p.previousSellPct == null ||
      (Number.isFinite(p.previousSellPct) && p.previousSellPct >= 0 && p.previousSellPct <= 100)));
}

async function request(path: string, signal: AbortSignal, feedRead?: feedTrace.FeedRead) {
  return fetchWithTimeout(resolveApiBaseUrl() + '/market/activity/' + path, { signal, feedRead, traceHttpBody: true });
}

export async function readEvent(id: string, signal: AbortSignal): Promise<ActivityEvent | null> {
  if (!validId(id)) throw Error('Invalid event');
  const feedRead = feedTrace?.startFeedRead?.('report', signal);
  const response = await request('events/' + id, signal, feedRead);
  if (response.status === 404 || response.status === 410) {
    feedRead?.finish('empty');
    return null;
  }
  if (!response.ok) {
    feedRead?.finish('rejected');
    throw Error('Event unavailable');
  }
  try {
    const event = await response.json();
    feedRead?.parsed();
    if (!validEvent(event) || event.id !== id) throw Error('Invalid response');
    feedRead?.finish('success');
    return event;
  } catch (error) {
    feedRead?.finish('invalid');
    throw error;
  }
}

export function useActivityTimeline(active: boolean, reading: { current: boolean }, inDetail: { current: boolean }) {
  const [kind, setKind] = useState<Filter>('all');
  const [state, set] = useState<TimelineState>({});
  const current = useRef<AbortController | null>(null);

  const load = useCallback(async (cursor?: string, background = false, reload = false) => {
    if (!active || (current.current && (cursor || background))) return;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    set(old => ({ ...old, loading: cursor ? 'more' : old.page ? 'refresh' : 'initial',
      error: old.error === 'legacy' ? old.error : undefined }));
    const query = [kind !== 'all' && 'kind=' + kind, cursor && 'cursor=' + encodeURIComponent(cursor)]
      .filter(Boolean).join('&');
    const feedRead = feedTrace?.startFeedRead?.('timeline', signal);
    try {
      const response = await request('timeline' + (query ? '?' + query : ''), signal, feedRead);
      if (signal.aborted) return;
      if (!response.ok) {
        feedRead?.finish('rejected');
        set(old => ({ ...old, loading: undefined,
          error: response.status === 404 && !old.page ? 'legacy'
            : cursor ? response.status === 410 ? 'expired' : 'more' : 'retry' }));
        return;
      }
      const page: ActivityPage = await response.json();
      feedRead?.parsed();
      if (signal.aborted) return;
      if (!date(page.asOf) || typeof page.partial !== 'boolean' || !Array.isArray(page.items)
        || !page.items.every(e => validEvent(e) && (kind === 'all' || kind === e.kind))
        || (page.nextCursor !== null && (!nonempty(page.nextCursor) || cursor === page.nextCursor))) {
        throw Error('Invalid activity page');
      }
      feedRead?.finish(page.items.length ? 'success' : 'empty');
      const defer = inDetail.current || (reading.current && !reload);
      set(old => acceptTimeline(old, page, kind === 'all', defer, cursor));
    } catch {
      feedRead?.finish(signal.aborted ? 'aborted' : 'invalid');
      if (!signal.aborted) set(old => ({ ...old, loading: undefined, error: cursor ? 'more' : 'retry' }));
    } finally {
      if (current.current === controller) current.current = null;
    }
  }, [active, kind, reading, inDetail]);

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
      set(old => old.pending ? { page: old.pending, first: old.pending, overview: kind === 'all' ? old.pending : old.overview } : old);
    },
    select(next: Filter) {
      if (next === kind) return;
      current.current?.abort();
      set(old => ({ overview: old.overview }));
      setKind(next);
    },
  };
}
