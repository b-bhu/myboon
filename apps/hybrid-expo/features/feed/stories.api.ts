import type {
  MarketCandle,
  StoryMarket,
  StoryMarker,
} from '@myboon/shared/stories';
import type { StoryDetail, StoryEvent, StoryPagination, StorySummary } from '@/features/feed/feed.types';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';

interface StoriesResponse {
  stories: unknown;
  nextCursor?: unknown;
  editionId?: unknown;
}

interface StoryDetailResponse {
  story: unknown;
  events: unknown;
  pagination?: unknown;
}

const DEFAULT_STORY_EVENT_LIMIT = 20;

export class StoryRequestError extends Error {
  constructor(readonly status: number) {
    super(`Story request failed (${status})`);
  }
}

export async function fetchStories(options?: { signal?: AbortSignal }): Promise<StorySummary[]> {
  return (await fetchStoriesPage(options)).stories;
}

export async function fetchStoriesPage(options?: { signal?: AbortSignal; cursor?: string | null; ranked?: boolean }) {
  const discovery = options?.ranked ? '&discovery=ranked' : '';
  const suffix = options?.cursor ? '&cursor=' + encodeURIComponent(options.cursor) : '';
  const response = await fetchWithTimeout(`${resolveApiBaseUrl()}/stories?markets=spot${discovery}${suffix}`, { signal: options?.signal });
  if (!response.ok) throw new Error(`Stories request failed (${response.status})`);

  const payload = (await response.json()) as StoriesResponse;
  if (!payload || !Array.isArray(payload.stories)) {
    throw new Error('Invalid Stories response');
  }

  const stories = payload.stories.flatMap((value) => {
    const story = parseStorySummary(value);
    return story ? [story] : [];
  });
  const cursor = payload.nextCursor;
  if (cursor != null && (!nonEmptyString(cursor) || cursor === options?.cursor)) throw new Error('Invalid Stories cursor');
  const editionId = options?.ranked ? payload.editionId : undefined;
  if (editionId != null && !nonEmptyString(editionId)) throw new Error('Invalid Stories edition');
  return { stories, nextCursor: cursor ?? null, ...(editionId ? { editionId } : {}) };
}

export async function fetchStoryDetail(
  storySlug: string,
  limit = DEFAULT_STORY_EVENT_LIMIT,
  offset = 0,
  options?: { readonly signal?: AbortSignal },
): Promise<StoryDetail> {
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));
  const safeOffset = Math.min(10_000, Math.max(0, Math.floor(offset)));
  const response = await fetchWithTimeout(
    `${resolveApiBaseUrl()}/stories/${encodeURIComponent(storySlug)}?limit=${safeLimit}&offset=${safeOffset}&markets=spot`,
    { signal: options?.signal },
  );
  if (!response.ok) throw new StoryRequestError(response.status);

  const payload = (await response.json()) as StoryDetailResponse;
  const story = parseStorySummary(payload?.story);
  if (!story || !Array.isArray(payload?.events)) {
    throw new Error('Invalid Story response');
  }

  const events = payload.events.flatMap((value) => {
    const event = parseStoryEvent(value);
    return event ? [event] : [];
  });
  const pagination = parseStoryPagination(payload.pagination, story, events.length, safeLimit, safeOffset);

  return { story, events, pagination };
}

function parseStoryPagination(
  value: unknown,
  story: StorySummary,
  eventCount: number,
  fallbackLimit: number,
  fallbackOffset: number,
): StoryPagination {
  if (isRecord(value)) {
    const limit = nonNegativeInteger(value.limit) && value.limit > 0 ? value.limit : fallbackLimit;
    const offset = nonNegativeInteger(value.offset) ? value.offset : fallbackOffset;
    const total = nonNegativeInteger(value.total) ? value.total : story.eventCount;
    const nextOffset = nonNegativeInteger(value.nextOffset) ? value.nextOffset : null;
    return {
      limit,
      offset,
      total,
      hasMore: value.hasMore === true && nextOffset !== null,
      nextOffset,
    };
  }

  const nextOffset = fallbackOffset + eventCount;
  const hasMore = nextOffset < story.eventCount;
  return {
    limit: fallbackLimit,
    offset: fallbackOffset,
    total: story.eventCount,
    hasMore,
    nextOffset: hasMore ? nextOffset : null,
  };
}

export function parseStorySummary(value: unknown): StorySummary | null {
  if (!isRecord(value)) return null;
  if (
    !nonEmptyString(value.storySlug)
    || !nonEmptyString(value.name)
    || !nonEmptyString(value.latestDevelopment)
    || !nonEmptyString(value.updatedAt)
    || typeof value.eventCount !== 'number'
    || !Number.isInteger(value.eventCount)
    || value.eventCount < 1
    || !Number.isFinite(Date.parse(value.updatedAt))
  ) {
    return null;
  }

  return {
    ...(nonEmptyString(value.entityId) ? { entityId: value.entityId } : {}),
    ...(typeof value.score === 'number' && value.score >= 0 && value.score <= 1 ? { score: value.score } : {}),
    ...(nonNegativeInteger(value.rank) && value.rank > 0 ? { rank: value.rank } : {}),
    ...(nonEmptyString(value.selectedItemId) ? { selectedItemId: value.selectedItemId } : {}),
    ...(nonEmptyString(value.reason) ? { reason: value.reason } : {}),
    storySlug: value.storySlug.trim(),
    name: value.name.trim(),
    latestDevelopment: value.latestDevelopment.trim(),
    eventCount: value.eventCount,
    updatedAt: value.updatedAt,
    imageUrl: httpUrlOrNull(value.imageUrl),
    imageKind: imageKindOrNull(value.imageKind),
    imageAttribution: optionalString(value.imageAttribution),
    markets: parseStoryMarkets(value.markets),
  };
}

/**
 * The story's linked spot and perpetual markets. A missing or non-array value
 * gives `[]`; a malformed entry is dropped, never the story.
 */
function parseStoryMarkets(value: unknown): StoryMarket[] {
  if (!Array.isArray(value)) return [];
  const parsed = new Map<string, StoryMarket>();
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    if (
      !nonEmptyString(entry.symbol)
      || !nonEmptyString(entry.displaySymbol)
      || !nonEmptyString(entry.displayName)
      || (entry.rank !== 1 && entry.rank !== 2 && entry.rank !== 3)
    ) {
      continue;
    }
    const symbol = entry.symbol.trim();
    if (!/^(?:coin:[a-z0-9][a-z0-9-]{0,63}|(?:xyz:)?[A-Za-z0-9]{1,24})$/.test(symbol)) continue;
    const price = finiteOrNull(entry.price);
    const market: StoryMarket = {
      symbol,
      ...(nonEmptyString(entry.attribution) ? { attribution: entry.attribution.trim() } : {}),
      displaySymbol: entry.displaySymbol.trim(),
      displayName: entry.displayName.trim(),
      rank: entry.rank,
      price,
      // The server nulls a change and its stamp whenever the price is stale.
      change24hPct: price === null ? null : finiteOrNull(entry.change24hPct),
      asOf: price === null ? null : isoOrNull(entry.asOf),
    };
    // A repeated symbol keeps its lowest-rank row.
    const existing = parsed.get(market.symbol);
    if (existing && existing.rank <= market.rank) continue;
    parsed.set(market.symbol, market);
  }
  return [...parsed.values()].sort((a, b) => a.rank - b.rank).slice(0, 3);
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isoOrNull(value: unknown): string | null {
  return nonEmptyString(value) && Number.isFinite(Date.parse(value)) ? value.trim() : null;
}

/** Read the exact instrument used by the quote, cache and marker window. */
export async function fetchStoryMarketCandles(
  symbol: string,
  options?: { readonly signal?: AbortSignal; interval?: string; count?: number },
): Promise<MarketCandle[]> {
  const spot = symbol.startsWith('coin:');
  const path = spot ? '/market/story-candles?instrumentId=' : '/market/hyperliquid/candles?symbol=';
  const response = await fetchWithTimeout(
    `${resolveApiBaseUrl()}${path}${encodeURIComponent(symbol)}&interval=${options?.interval ?? '1h'}&count=${options?.count ?? 24}`,
    { signal: options?.signal },
  );
  if (!response.ok) throw new Error(`Candles request failed (${response.status})`);

  const payload = (await response.json()) as { symbol: string; interval: string; candles: MarketCandle[] } | null;
  if (!payload || !Array.isArray(payload.candles)) {
    throw new Error('Invalid Candles response');
  }
  if (payload.symbol !== symbol || payload.interval !== (options?.interval ?? '1h')) throw new Error('Wrong instrument');
  return payload.candles;
}

/** Passive quote refresh reads just the linked coins, without reloading the Story or its timeline. */
export async function fetchStoryQuotes(keys: string[], signal: AbortSignal) {
  const response = await fetchWithTimeout(
    `${resolveApiBaseUrl()}/market/snapshots?assets=${encodeURIComponent(keys.join(','))}`, { signal });
  if (!response.ok) throw new Error(`Story prices unavailable (${response.status})`);
  const data = await response.json() as { items?: unknown };
  if (!Array.isArray(data?.items)) throw new Error('Invalid Story quotes');
  const prices = new Map<string, Pick<StoryMarket, 'price' | 'asOf' | 'change24hPct'>>();
  for (const item of data.items) {
    if (!isRecord(item) || item.stale !== false || !nonEmptyString(item.assetKey) || !keys.includes(item.assetKey)) continue;
    const price = finiteOrNull(item.priceUsd);
    const asOf = isoOrNull(item.asOf);
    if (price && price > 0 && asOf && Date.parse(asOf) <= Date.now()) {
      prices.set('coin:' + item.assetKey, { price, asOf, change24hPct: finiteOrNull(item.change24hPct) });
    }
  }
  return prices;
}

function parseStoryEvent(value: unknown): StoryEvent | null {
  if (!isRecord(value)) return null;
  if (
    !nonEmptyString(value.text)
    || !nonEmptyString(value.eventAt)
    || !Number.isFinite(Date.parse(value.eventAt))
  ) {
    return null;
  }

  return {
    ...(nonEmptyString(value.id) ? { id: value.id } : {}),
    text: value.text.trim(),
    eventAt: value.eventAt,
    imageUrl: httpUrlOrNull(value.imageUrl),
    imageKind: imageKindOrNull(value.imageKind),
    imageAttribution: optionalString(value.imageAttribution),
  };
}

function httpUrlOrNull(value: unknown): string | null {
  if (!nonEmptyString(value)) return null;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function imageKindOrNull(value: unknown): 'content' | 'source_avatar' | null {
  return value === 'content' || value === 'source_avatar' ? value : null;
}

function optionalString(value: unknown): string | null {
  return nonEmptyString(value) ? value.trim() : null;
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function nonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pairedMarkers(markers: Map<string, StoryMarker>) {
  const rows = [...markers.values()];
  const paired = new Set(rows.filter(m => m.updateId && m.developmentId).map(m => m.developmentId));
  return rows.filter(m => m.updateId || !m.developmentId || !paired.has(m.developmentId));
}

export async function fetchMarkers(slug: string, instrumentId: string, from: string, to: string, signal: AbortSignal,
  preview?: (newest: StoryMarker[]) => void) {
  const query = new URLSearchParams({ instrumentId, from, to });
  const seen = new Set<string>();
  const markers = new Map<string, StoryMarker>();
  do {
    const response = await fetchWithTimeout(resolveApiBaseUrl() + '/stories/' + encodeURIComponent(slug) + '/markers?' + query, { signal });
    if (!response.ok) throw new Error('Markers unavailable');
    const page: { items: StoryMarker[]; nextCursor: string | null } = await response.json();
    if (signal.aborted) throw new Error('Marker request canceled');
    for (const marker of page.items) {
      if (marker.id && marker.text && Date.parse(marker.occurredAt) >= Date.parse(from) && Date.parse(marker.occurredAt) < Date.parse(to))
        markers.set(marker.id, marker);
    }
    if (!page.nextCursor) break;
    if (seen.has(page.nextCursor)) throw new Error('Bad continuation');
    // Publish once so group anchors stay put while the rest of the pages arrive.
    if (!seen.size && markers.size) preview?.(pairedMarkers(markers));
    seen.add(page.nextCursor);
    query.set('cursor', page.nextCursor);
  } while (!signal.aborted);
  if (signal.aborted) throw new Error('Marker request canceled');
  return pairedMarkers(markers);
}
