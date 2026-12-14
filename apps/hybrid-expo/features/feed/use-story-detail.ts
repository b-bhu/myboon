import { useCallback, useEffect, useRef, useState } from 'react';
import type { StoryMarket } from '@myboon/shared/stories';
import { fetchStoryDetail, fetchStoryQuotes, StoryRequestError } from './stories.api';
import type { StoryDetail } from './feed.types';
import { developmentKey, timelinePageSize } from './story-timeline';

type Quote = Pick<StoryMarket, 'price' | 'asOf' | 'change24hPct'>;

function withNewerQuotes(detail: StoryDetail, prices: ReadonlyMap<string, Quote>) {
  const markets = detail.story.markets.map(market => {
    const quote = prices.get(market.symbol);
    if (!quote?.asOf || !quote.price || quote.price <= 0 || Date.parse(quote.asOf) > Date.now()) return market;
    if (market.asOf && Date.parse(market.asOf) >= Date.parse(quote.asOf)) return market;
    return { ...market, price: quote.price, asOf: quote.asOf, change24hPct: quote.change24hPct };
  });
  return { ...detail, story: { ...detail.story, markets } };
}

function removed(error: unknown) {
  return error instanceof StoryRequestError && (error.status === 404 || error.status === 410);
}

async function readPage(slug: string, limit: number, offset: number, signal: AbortSignal) {
  const page = await fetchStoryDetail(slug, limit, offset, { signal });
  if (page.story.storySlug !== slug || page.pagination.offset !== offset) throw new Error('Wrong story page');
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

export function useStoryDetail(storySlug: string | undefined) {
  const [value, setValue] = useState<StoryDetail | null>(null);
  const latest = useRef<StoryDetail | null>(null);
  const publish = useCallback((next: StoryDetail | null) => {
    latest.current = next;
    setValue(next);
  }, []);
  const detail = value?.story.storySlug === storySlug ? value : null;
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
    setError(false);
    setLoadMoreError(false);
    setLoadingMore(false);
    setLoading(Boolean(storySlug));
    if (!storySlug) return;
    try {
      // Rebuild the loaded window from offset zero. A new head can shift every
      // subsequent offset, so never splice a stale tail onto a refreshed head.
      const target = previous?.events.length ?? 0;
      const limit = Math.min(50, Math.max(timelinePageSize, target));
      const loaded = await readPage(storySlug, limit, 0, signal);
      while (!signal.aborted && loaded.pagination.hasMore && loaded.pagination.nextOffset !== null &&
          loaded.pagination.nextOffset < target) {
        const offset = loaded.pagination.nextOffset;
        const tail = await readPage(storySlug, Math.min(50, target - offset), offset, signal);
        loaded.events.push(...tail.events);
        loaded.pagination = tail.pagination;
      }
      if (signal.aborted) return;
      const next = mergePages(loaded);
      if (previous) setRefreshRevision(revision => revision + 1);
      publish(previous ? withNewerQuotes(next, new Map(previous.story.markets.map(m => [m.symbol, m]))) : next);
    } catch (reason) {
      if (signal.aborted) return;
      if (removed(reason)) publish(null);
      setError(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [storySlug, publish]);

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
        setError(true);
      }
      // Keep the last valid quote until it ages out. Price retry stays separate from timeline retry.
    } finally {
      if (quoteRequest.current === controller) quoteRequest.current = null;
    }
  }, [loading, publish, storySlug]);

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
      if (!controller.signal.aborted && latest.current) publish(mergePages(latest.current, next));
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (removed(reason)) {
        publish(null);
        setError(true);
      } else setLoadMoreError(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoadingMore(false);
      }
    }
  }, [publish, storySlug]);
  return { detail, loading: loading && !detail, error: error && !detail, refreshing: loading && !!detail,
    refreshRevision, refreshError: error && !!detail, loadingMore, loadMoreError, loadEarlierMemories, refreshMarkets, retry };
}
