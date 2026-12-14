import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchStoryDetail, fetchStoryQuotes } from './stories.api';
import type { StoryDetail } from './feed.types';

export function useStoryDetail(storySlug: string | undefined) {
  const [detail, setDetail] = useState<StoryDetail | null>(null);
  const [loading, setLoading] = useState(Boolean(storySlug));
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);
  const generation = useRef(0);
  const earlierRequest = useRef<AbortController | null>(null);
  const quoteRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const currentGeneration = ++generation.current;
    const controller = new AbortController();
    earlierRequest.current?.abort();
    earlierRequest.current = null;
    setDetail(null);
    setError(false);
    setLoadMoreError(false);
    setLoadingMore(false);
    setLoading(Boolean(storySlug));
    if (storySlug) {
      void fetchStoryDetail(storySlug, 20, 0, { signal: controller.signal }).then((result) => {
        if (!controller.signal.aborted && currentGeneration === generation.current) setDetail(result);
      }).catch(() => {
        if (!controller.signal.aborted && currentGeneration === generation.current) setError(true);
      }).finally(() => {
        if (!controller.signal.aborted && currentGeneration === generation.current) setLoading(false);
      });
    }
    return () => {
      generation.current += 1;
      controller.abort();
      earlierRequest.current?.abort();
      quoteRequest.current?.abort();
      quoteRequest.current = null;
    };
  }, [storySlug, retryVersion]);

  // Reprice only the existing instruments. A quote response cannot reorder
  // markets, replace timeline pages, or change the reader's selection.
  const refreshMarkets = useCallback(async (spot: boolean, current: () => boolean = () => true) => {
    if (!storySlug || detail?.story.storySlug !== storySlug || quoteRequest.current) return;
    const controller = new AbortController();
    quoteRequest.current = controller;
    const keys = detail.story.markets.filter(m => m.symbol.startsWith('coin:')).map(m => m.symbol.slice(5));
    try {
      const prices = spot && keys.length
        ? await fetchStoryQuotes(keys, controller.signal)
        : new Map((await fetchStoryDetail(storySlug, 1, 0, { signal: controller.signal })).story.markets.map(m => [m.symbol, m]));
      if (controller.signal.aborted || !current()) return;
      setDetail(value => {
        if (!value || value.story.storySlug !== storySlug) return value;
        const markets = value.story.markets.map(market => {
          const quote = prices.get(market.symbol);
          if (!quote?.asOf || (market.asOf && Date.parse(market.asOf) >= Date.parse(quote.asOf))) return market;
          return { ...market, price: quote.price, asOf: quote.asOf, change24hPct: quote.change24hPct };
        });
        return { ...value, story: { ...value.story, markets } };
      });
    } catch {
      // Keep the last valid quote until it ages out. Price retry stays separate from timeline retry.
    } finally {
      if (quoteRequest.current === controller) quoteRequest.current = null;
    }
  }, [detail, storySlug]);

  const loadEarlierMemories = useCallback(async () => {
    if (!storySlug || !detail?.pagination.hasMore || detail.pagination.nextOffset === null || earlierRequest.current) return;
    const controller = new AbortController();
    earlierRequest.current = controller;
    const currentGeneration = generation.current;
    setLoadingMore(true);
    setLoadMoreError(false);
    try {
      const next = await fetchStoryDetail(storySlug, 20, detail.pagination.nextOffset, { signal: controller.signal });
      if (controller.signal.aborted || currentGeneration !== generation.current) return;
      setDetail((current) => current?.story.storySlug === storySlug ? {
        story: next.story, events: [...current.events, ...next.events], pagination: next.pagination,
      } : current);
    } catch {
      if (!controller.signal.aborted && currentGeneration === generation.current) setLoadMoreError(true);
    } finally {
      if (currentGeneration === generation.current && earlierRequest.current === controller) {
        earlierRequest.current = null;
        setLoadingMore(false);
      }
    }
  }, [storySlug, detail]);
  return { detail, loading, error, loadingMore, loadMoreError, loadEarlierMemories,
    refreshMarkets, retry: () => setRetryVersion((value) => value + 1) };
}
