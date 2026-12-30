import { useCallback, useEffect, useRef, useState } from 'react';
import type { StoryMarket } from '@myboon/shared/stories';
import { fetchStoryDetail, fetchStoryItem, fetchStoryQuotes, StoryRequestError } from './stories.api';
import type { StoryDetail, StoryEvent } from './feed.types';
import { developmentKey, reportHistory, timelinePageSize } from './story-timeline';

type Quote = Pick<StoryMarket, 'price' | 'asOf' | 'change24hPct'>;

type LoadedStory = StoryDetail & { detachedId?: string };

function withNewerQuotes(detail: LoadedStory, prices: ReadonlyMap<string, Quote>) {
  const markets = detail.story.markets.map(market => {
    const quote = prices.get(market.symbol);
    if (!quote?.asOf || !quote.price || quote.price <= 0 || Date.parse(quote.asOf) > Date.now()) return market;
    if (market.asOf && Date.parse(market.asOf) >= Date.parse(quote.asOf)) return market;
    return { ...market, price: quote.price, asOf: quote.asOf, change24hPct: quote.change24hPct };
  });
  return { ...detail, story: { ...detail.story, markets } };
}

function removed(error: unknown) {
  return error instanceof StoryRequestError && [400, 401, 403, 404, 410].includes(error.status);
}

async function readPage(slug: string, limit: number, offset: number, signal: AbortSignal) {
  const page = await fetchStoryDetail(slug, limit, offset, { signal });
  if (page.story.storySlug !== slug) throw new StoryRequestError(404);
  if (page.pagination.offset !== offset) throw new Error('Wrong story page');
  const { nextOffset, total } = page.pagination;
  if (nextOffset === null || nextOffset <= offset || nextOffset > 10_000 || nextOffset >= total) {
    page.pagination = { ...page.pagination, hasMore: false, nextOffset: null };
  }
  return page;
}

function mergePages(head: StoryDetail, tail?: StoryDetail): StoryDetail {
  const seen = new Set<string>();
  const events = (tail ? [...head.events, ...tail.events] : head.events).filter(event => {
    const key = developmentKey(event);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { story: head.story, events, pagination: tail?.pagination ?? head.pagination };
}

export function useStoryDetail(storySlug: string | undefined, reader?: { itemId?: string }) {
  const reports = !!reader;
  const requestedId = reader?.itemId;
  const [selection, setSelection] = useState<{ key: string; expanded: boolean }>();
  const chosenKey = useRef<string | undefined>(undefined);
  const selectEvent = useCallback((event: StoryEvent, expanded = true) => {
    const key = developmentKey(event);
    chosenKey.current = key;
    setSelection({ key, expanded });
  }, []);
  const [unavailable, setUnavailable] = useState(false);
  const [value, setValue] = useState<LoadedStory | null>(null);
  const latest = useRef<LoadedStory | null>(null);
  const publish = useCallback((next: LoadedStory | null) => {
    latest.current = next;
    setValue(next);
  }, []);
  const detail = value?.story.storySlug === storySlug ? value : null;
  const selectedEvent = selection && detail?.events.find(event => developmentKey(event) === selection.key);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [loading, setLoading] = useState(Boolean(storySlug));
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const quoteRequest = useRef<AbortController | null>(null);

  const retry = useCallback(async () => {
    request.current?.abort();
    quoteRequest.current?.abort();
    quoteRequest.current = null;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = storySlug ? controller : null;
    const previous = latest.current?.story.storySlug === storySlug ? latest.current : null;
    if (!previous) publish(null);
    setUnavailable(false);
    setError(false);
    setLoadMoreError(false);
    setLoadingMore(false);
    setLoading(Boolean(storySlug));
    if (!storySlug) return;
    let confirmed: StoryEvent[] = [];
    try {
      // Rebuild the loaded window from offset zero. A new head can shift every
      // subsequent offset, so never splice a stale tail onto a refreshed head.
      const target = (previous?.events.length ?? 0) - (previous?.detachedId ? 1 : 0);
      const limit = Math.min(50, Math.max(timelinePageSize, target));
      const loaded = await readPage(storySlug, limit, 0, signal);
      const entityId = loaded.story.entityId;
      if (reports && previous?.story.entityId && entityId !== previous.story.entityId) throw new StoryRequestError(404);
      if (reports && previous) confirmed = loaded.events;
      while (!signal.aborted && loaded.pagination.hasMore && loaded.pagination.nextOffset !== null &&
          loaded.pagination.nextOffset < target) {
        const offset = loaded.pagination.nextOffset;
        const tail = await readPage(storySlug, Math.min(50, target - offset), offset, signal);
        if (reports && tail.story.entityId !== entityId) throw new StoryRequestError(404);
        loaded.events.push(...tail.events);
        loaded.pagination = tail.pagination;
      }
      if (signal.aborted) return;
      const next: LoadedStory = reports ? { ...loaded, events: reportHistory(loaded.events) } : mergePages(loaded);
      if (reports) {
        const active = previous?.events.find(item => developmentKey(item) === chosenKey.current);
        const id = active ? active.id : requestedId;
        let selected = active ? next.events.find(item => developmentKey(item) === chosenKey.current) :
          id === undefined ? next.events[0] : next.events.find(item => item.id === id);
        if (!selected && id !== undefined) {
          if (!entityId) throw new StoryRequestError(404);
          selected = await fetchStoryItem(storySlug, entityId, id, signal);
          if (signal.aborted) return;
          next.events = reportHistory([...next.events, selected]);
          if (next.pagination.hasMore) next.detachedId = id;
        }
        if (selected && !active) selectEvent(selected);
      }
      if (previous) setRefreshRevision(revision => revision + 1);
      publish(previous ? withNewerQuotes(next, new Map(previous.story.markets.map(m => [m.symbol, m]))) : next);
    } catch (reason) {
      if (signal.aborted) return;
      if (removed(reason)) {
        publish(null);
        setUnavailable(reports && (requestedId !== undefined || !!chosenKey.current));
      } else if (previous && confirmed.length) {
        // A later page failing must not restore evidence already withdrawn
        // on a successfully revalidated page. Keep the prior window and cursor.
        const replacements = new Map(confirmed.map(event => [developmentKey(event), event]));
        publish({ ...previous, events: previous.events.map(event => replacements.get(developmentKey(event)) ?? event) });
      }
      setError(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [storySlug, publish, reports, requestedId, selectEvent]);

  useEffect(() => {
    void retry();
    return () => {
      request.current?.abort();
      request.current = null;
      quoteRequest.current?.abort();
      quoteRequest.current = null;
    };
  }, [retry]);

  const refreshMarkets = useCallback(async (spot: boolean, current: () => boolean = () => true) => {
    const source = latest.current;
    if (!storySlug || source?.story.storySlug !== storySlug || quoteRequest.current || loading) return;
    const controller = new AbortController();
    quoteRequest.current = controller;
    const keys = source.story.markets.filter(m => m.symbol.startsWith('coin:')).map(m => m.symbol.slice(5));
    try {
      const prices = spot && keys.length
        ? await fetchStoryQuotes(keys, controller.signal)
        : new Map((await readPage(storySlug, 1, 0, controller.signal)).story.markets.map(m => [m.symbol, m]));
      if (controller.signal.aborted || !current() || !latest.current) return;
      publish(withNewerQuotes(latest.current, prices));
    } catch (reason) {
      if (!controller.signal.aborted && current() && !spot && removed(reason)) {
        request.current?.abort();
        request.current = null;
        setLoadingMore(false);
        publish(null);
        setUnavailable(reports && !!chosenKey.current);
        setError(true);
      }
      // Keep the last valid quote until it ages out. Price retry stays separate from timeline retry.
    } finally {
      if (quoteRequest.current === controller) quoteRequest.current = null;
    }
  }, [loading, publish, storySlug, reports]);

  const loadEarlierMemories = useCallback(async () => {
    const source = latest.current;
    if (!storySlug || source?.story.storySlug !== storySlug || !source.pagination.hasMore ||
        source.pagination.nextOffset === null || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoadingMore(true);
    setLoadMoreError(false);
    try {
      const next = await readPage(storySlug, timelinePageSize, source.pagination.nextOffset, controller.signal);
      if (controller.signal.aborted || !latest.current) return;
      if (!reports) return publish(mergePages(latest.current, next));
      if (source.story.entityId !== next.story.entityId) throw new StoryRequestError(404);
      const detachedId = source.detachedId;
      const reached = next.events.some(event => event.id === detachedId);
      // If the server ran out of pages without returning the direct item,
      // verify it still exists before treating the history as complete.
      if (detachedId && !reached && !next.pagination.hasMore && source.story.entityId) {
        next.events.push(await fetchStoryItem(storySlug, source.story.entityId, detachedId, controller.signal));
        if (controller.signal.aborted || !latest.current) return;
      }
      const events = reportHistory([...latest.current.events, ...next.events]);
      publish({ story: latest.current.story, events, pagination: next.pagination,
        detachedId: reached || !next.pagination.hasMore ? undefined : detachedId });
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (removed(reason)) {
        publish(null);
        setUnavailable(reports && !!chosenKey.current);
        setError(true);
      } else setLoadMoreError(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoadingMore(false);
      }
    }
  }, [publish, storySlug, reports]);
  return { detail, selectedEvent, selectEvent, expanded: selection?.expanded ?? false, unavailable,
    loading: loading && !detail, error: error && !detail, refreshing: loading && !!detail,
    refreshRevision, refreshError: error && !!detail, loadingMore, loadMoreError, loadEarlierMemories, refreshMarkets, retry };
}
