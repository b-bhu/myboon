import { useCallback, useEffect, useRef, useState } from 'react';
import type { StoryMarket } from '@myboon/shared/stories';
import { fetchStoryDetail, fetchStoryItemResponse, fetchStoryQuotes, StoryRequestError } from './stories.api';
import type { StoryDetail, StoryEvent } from './feed.types';
import { storyAssetKey, storyInstrumentSymbol } from './feed-market';
import { developmentKey, reportHistory, storyPageSize, timelinePageSize } from './story-timeline';

type Quote = Pick<StoryMarket, 'price' | 'asOf' | 'change24hPct'>;

type LoadedStory = StoryDetail & { detachedId?: string };

function binding(story: StoryDetail['story'], symbol: string) {
  const link = story.currentAssets?.find(asset => storyInstrumentSymbol(asset) === symbol);
  return link && storyAssetKey(link);
}

// A direct item read has current bindings but no fresh quotes. Keep a
// previous price only if it still belongs to the very same instrument.
function withBindings(source: StoryDetail['story'], next: StoryDetail['story']) {
  const markets = next.markets.map(market => {
    const prior = source.markets.find(candidate => candidate.symbol === market.symbol);
    if (!prior) return market;
    return binding(source, market.symbol) === binding(next, market.symbol)
      ? prior : { ...market, price: null, asOf: null, change24hPct: null };
  });
  return { ...next, markets };
}

function withNewerQuotes(detail: LoadedStory, prices: ReadonlyMap<string, Quote>, source: StoryDetail['story']) {
  const markets = detail.story.markets.map(market => {
    const quote = prices.get(market.symbol);
    if (binding(source, market.symbol) !== binding(detail.story, market.symbol)) return market;
    if (!quote?.asOf || !quote.price || quote.price <= 0 || Date.parse(quote.asOf) > Date.now()) return market;
    if (market.asOf && Date.parse(market.asOf) >= Date.parse(quote.asOf)) return market;
    return { ...market, price: quote.price, asOf: quote.asOf, change24hPct: quote.change24hPct };
  });
  return { ...detail, story: { ...detail.story, markets } };
}

function removed(error: unknown) {
  return error instanceof StoryRequestError && [400, 401, 403, 404, 410].includes(error.status);
}

// A complete response from offset zero has the same visibility rules as
// the exact read. An absent ID is definitive even if a later lookup fails.
function completeHistory(page: StoryDetail) {
  return !page.pagination.hasMore && page.events.length >= page.pagination.total;
}

type Confirmation = { story?: StoryDetail['story']; events?: StoryEvent[]; withdrawnId?: string };

/** Keep the current window and cursor while resolving an incomplete read.
 * Content and visibility changes are authoritative even for an old selection. */
function replaceConfirmed(previous: LoadedStory, { story, events, withdrawnId }: Confirmation): LoadedStory {
  const replacements = new Map(events?.map(event => [developmentKey(event), event]));
  const retained = withdrawnId ? previous.events.filter(event => event.id !== withdrawnId) : previous.events;
  return {
    ...previous,
    story: story ? withBindings(previous.story, story) : previous.story,
    events: retained.map(event => replacements.get(developmentKey(event)) ?? event),
    detachedId: previous.detachedId === withdrawnId ? undefined : previous.detachedId,
  };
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
  const requestedId = reader?.itemId?.toLowerCase();
  const [selection, setSelection] = useState<{ key: string; expanded: boolean; revision: number }>();
  const selectionRevision = useRef(0);
  const pendingMarker = useRef<{ events: StoryEvent[]; bindingsChanged: boolean } | null>(null);
  const chosenKey = useRef<string | undefined>(undefined);
  const selectEvent = useCallback((event: StoryEvent, expanded = true) => {
    const key = developmentKey(event);
    chosenKey.current = key;
    setSelection({ key, expanded, revision: ++selectionRevision.current });
  }, []);
  const [unavailable, setUnavailable] = useState(false);
  const [value, setValue] = useState<LoadedStory | null>(null);
  const latest = useRef<LoadedStory | null>(null);
  const publish = useCallback((next: LoadedStory | null) => {
    latest.current = next;
    setValue(next);
  }, []);
  // Advance the fallback before the next await. A later failure, abort or
  // selection change can then keep it without reviving withdrawn content.
  const confirm = useCallback((proof: Confirmation) => {
    if (reports && latest.current) publish(replaceConfirmed(latest.current, proof));
  }, [publish, reports]);
  const detail = value?.story.storySlug === storySlug ? value : null;
  const selectedEvent = selection && detail?.events.find(event => developmentKey(event) === selection.key);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [loading, setLoading] = useState(Boolean(storySlug));
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const quoteRequest = useRef<AbortController | null>(null);
  const cancelHistory = useCallback(() => {
    if (!request.current) return;
    request.current.abort();
    request.current = null;
    setLoading(false);
    setLoadingMore(false);
  }, []);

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
    try {
      // Rebuild the loaded window from offset zero. A new head can shift every
      // subsequent offset, so never splice a stale tail onto a refreshed head.
      const target = (previous?.events.length ?? 0) - (previous?.detachedId ? 1 : 0);
      const limit = Math.min(50, Math.max(reports ? storyPageSize : timelinePageSize, target));
      const loaded = await readPage(storySlug, limit, 0, signal);
      if (signal.aborted) return;
      const entityId = loaded.story.entityId;
      if (reports && previous?.story.entityId && entityId !== previous.story.entityId) throw new StoryRequestError(404);
      confirm(loaded);
      while (!signal.aborted && loaded.pagination.hasMore && loaded.pagination.nextOffset !== null &&
          loaded.pagination.nextOffset < target) {
        const offset = loaded.pagination.nextOffset;
        const tail = await readPage(storySlug, Math.min(50, target - offset), offset, signal);
        if (signal.aborted) return;
        if (reports && tail.story.entityId !== entityId) throw new StoryRequestError(404);
        confirm(tail);
        if (reports) loaded.story = tail.story;
        loaded.events.push(...tail.events);
        loaded.pagination = tail.pagination;
      }
      if (signal.aborted) return;
      const next: LoadedStory = reports ? { ...loaded, events: reportHistory(loaded.events) } : mergePages(loaded);
      // A reader can switch reports while an off-page read is pending. Only
      // resolve (or fail) the current choice, never the superseded one.
      while (reports) {
        const key = chosenKey.current;
        const active = previous?.events.find(item => developmentKey(item) === key);
        const id = active ? active.id : requestedId;
        let selected = active ? next.events.find(item => developmentKey(item) === key) :
          id === undefined ? next.events[0] : next.events.find(item => item.id === id);
        if (!selected && id !== undefined) {
          if (!entityId || completeHistory(next)) throw new StoryRequestError(404);
          try {
            const exact = await fetchStoryItemResponse(storySlug, entityId, id, signal);
            selected = exact.item;
            next.story = withBindings(next.story, { ...next.story, currentAssets: exact.currentAssets });
          } catch (reason) {
            if (signal.aborted) return;
            if (removed(reason)) confirm({ withdrawnId: id });
            if (chosenKey.current !== key) continue;
            throw reason;
          }
          if (signal.aborted) return;
          confirm({ events: [selected], story: next.story });
          if (chosenKey.current !== key) continue;
          next.events = reportHistory([...next.events, selected]);
          if (next.pagination.hasMore) next.detachedId = id;
        }
        if (selected && !active) selectEvent(selected);
        break;
      }
      if (previous) setRefreshRevision(revision => revision + 1);
      publish(previous ? withNewerQuotes(next, new Map(previous.story.markets.map(m => [m.symbol, m])), previous.story) : next);
    } catch (reason) {
      if (signal.aborted) return;
      if (removed(reason)) {
        publish(null);
        setUnavailable(reports && (requestedId !== undefined || !!chosenKey.current));
      }
      setError(true);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, [storySlug, publish, reports, requestedId, selectEvent, confirm]);

  useEffect(() => {
    void retry();
    return () => {
      pendingMarker.current = null;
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
    const quotesOnly = spot && keys.length > 0;
    try {
      const page = quotesOnly ? null : await readPage(storySlug, 1, 0, controller.signal);
      const prices = page ? new Map(page.story.markets.map(m => [m.symbol, m])) : await fetchStoryQuotes(keys, controller.signal);
      if (controller.signal.aborted || !latest.current) return;
      let next = latest.current;
      if (reports && page) {
        // A non-spot quote is also a Story read. An older tail cannot be
        // appended to this newer snapshot, even if fetch ignores abort.
        cancelHistory();
        if (next.story.entityId !== page.story.entityId) throw new StoryRequestError(404);
        if (completeHistory(page)) {
          if (chosenKey.current && !page.events.some(event => developmentKey(event) === chosenKey.current))
            throw new StoryRequestError(404);
          next = { ...page, story: withBindings(next.story, page.story) };
        } else {
          const marker = pendingMarker.current;
          const confirmed = replaceConfirmed(next, page);
          if (marker && marker.events === next.events) {
            // A price retry can update rows without cancelling the tap. The
            // chart aborts on unmount, but a secondary withdrawal can leave
            // it mounted, so keep changed bindings even if the item succeeds.
            const before = next.story.currentAssets ?? [];
            const after = confirmed.story.currentAssets ?? [];
            marker.bindingsChanged ||= before.length !== after.length ||
              before.some((asset, i) => storyAssetKey(asset) !== storyAssetKey(after[i]!));
            marker.events = confirmed.events;
          }
          next = confirmed;
        }
      }
      if (current()) publish(withNewerQuotes(next, prices, page?.story ?? source.story));
      else if (next !== latest.current) publish(next);
    } catch (reason) {
      if (!controller.signal.aborted && (current() || reports) && !quotesOnly && removed(reason)) {
        cancelHistory();
        publish(null);
        setUnavailable(reports && !!chosenKey.current);
        setError(true);
      }
      // Keep the last valid quote until it ages out. Price retry stays separate from timeline retry.
    } finally {
      if (quoteRequest.current === controller) quoteRequest.current = null;
    }
  }, [loading, publish, storySlug, reports, cancelHistory]);

  const loadEarlierMemories = useCallback(async () => {
    const source = latest.current;
    if (!storySlug || source?.story.storySlug !== storySlug || !source.pagination.hasMore ||
        source.pagination.nextOffset === null || request.current) return;
    if (reports) {
      quoteRequest.current?.abort();
      quoteRequest.current = null;
    }
    const controller = new AbortController();
    request.current = controller;
    setLoadingMore(true);
    setLoadMoreError(false);
    try {
      const next = await readPage(storySlug, reports ? storyPageSize : timelinePageSize,
        source.pagination.nextOffset, controller.signal);
      if (controller.signal.aborted || !latest.current) return;
      if (!reports) return publish(mergePages(latest.current, next));
      if (source.story.entityId !== next.story.entityId) throw new StoryRequestError(404);
      const detachedId = source.detachedId;
      const reached = next.events.some(event => event.id === detachedId);
      // A final tail read is not a complete snapshot. If the detached row
      // fell out of the window, revalidate it only while still selected.
      const missing = detachedId && !reached && !next.pagination.hasMore;
      if (missing && source.story.entityId) {
        const key = chosenKey.current;
        const target = source.events.find(event => event.id === detachedId);
        if (target && key === developmentKey(target)) {
          confirm(next);
          try {
            const exact = await fetchStoryItemResponse(storySlug, source.story.entityId, detachedId, controller.signal);
            next.story = withBindings(next.story, { ...next.story, currentAssets: exact.currentAssets });
            next.events.push(exact.item);
          } catch (reason) {
            if (chosenKey.current === key) throw reason;
          }
          if (controller.signal.aborted || !latest.current) return;
        }
      }
      const retained = missing ? latest.current.events.filter(event => event.id !== detachedId) : latest.current.events;
      const events = reportHistory([...retained, ...next.events]);
      publish(withNewerQuotes({ story: next.story, events, pagination: next.pagination,
        detachedId: reached || !next.pagination.hasMore ? undefined : detachedId },
        new Map(latest.current.story.markets.map(m => [m.symbol, m])), latest.current.story));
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
  }, [publish, storySlug, reports, confirm]);
  const openMarker = useCallback(async (id: string, occurredAt: string, signal: AbortSignal, onSelected?: () => void) => {
    const source = latest.current;
    if (!reports || !storySlug || source?.story.storySlug !== storySlug || signal.aborted) return false;
    const matches = (event: StoryEvent) => event.id === id && Date.parse(event.eventAt) === Date.parse(occurredAt);
    const visible = source.events.find(matches);
    if (visible) {
      selectEvent(visible);
      onSelected?.();
      return true;
    }
    // Older chart markers are hints only. Resolve the exact public item in
    // this entity, with its original source time, before selecting or scrolling.
    if (!source.story.entityId || !source.pagination.hasMore || request.current) return false;
    // Perpetual price retries return a whole Story page. An earlier retry
    // must neither supersede this tap nor restore an older asset binding.
    const cancelQuote = () => {
      quoteRequest.current?.abort();
      quoteRequest.current = null;
    };
    cancelQuote();
    // A tap on the same report (including collapse and reopen) also
    // supersedes an older marker, even before the next React commit.
    const revision = selectionRevision.current;
    const marker = { events: source.events, bindingsChanged: false };
    pendingMarker.current = marker;
    try {
      const { item, currentAssets } = await fetchStoryItemResponse(storySlug, source.story.entityId, id, signal);
      if (pendingMarker.current !== marker || signal.aborted || !matches(item) ||
          latest.current?.events !== marker.events || selectionRevision.current !== revision || request.current) return false;
      // A fresh quote request could have started while the item was loading.
      cancelQuote();
      const window = marker.events.filter(event => !source.detachedId || event.id !== source.detachedId);
      const story = latest.current.story;
      publish({ ...latest.current, story: marker.bindingsChanged ? story : withBindings(story, { ...story, currentAssets }),
        events: reportHistory([...window, item]), detachedId: id });
      selectEvent(item);
      onSelected?.();
      return true;
    } finally {
      if (pendingMarker.current === marker) pendingMarker.current = null;
    }
  }, [publish, reports, selectEvent, storySlug]);
  return { detail, selectedEvent, selectEvent, openMarker, expanded: selection?.expanded ?? false, unavailable,
    selectionRevision: selection?.revision ?? 0,
    loading: loading && !detail, error: error && !detail, refreshing: loading && !!detail,
    refreshRevision, refreshError: error && !!detail, loadingMore, loadMoreError, loadEarlierMemories, refreshMarkets, retry };
}
