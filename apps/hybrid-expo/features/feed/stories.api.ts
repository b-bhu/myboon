import type {
  MarketCandle,
  StoryAssetInstrument,
  StoryAssetLink,
  StoryItemReport,
  StoryItemSource,
  StoryMarket,
  StoryMarker,
} from '@myboon/shared/stories';
import type { StoryDetail, StoryEvent, StoryPagination, StorySummary } from '@/features/feed/feed.types';
import { parseLatestDestination, type LatestDestination } from '@/features/feed/legacy-latest';
import { fetchWithTimeout, resolveApiBaseUrl } from '@/lib/api';
import { startFeedRead, tileChartScope } from './feed-trace';
export { beginFeedTrace, useFeedTraceVisit, readTileChart, tileChartConcurrency, type TraceAPI } from './feed-trace';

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
  const url = `${resolveApiBaseUrl()}/stories?markets=spot${discovery}${suffix}`;
  const feedRead = startFeedRead('stories', options?.signal);
  const response = await fetchWithTimeout(url, { signal: options?.signal, feedRead });
  if (!response.ok) throw new Error(`Stories request failed (${response.status})`);

  try {
    const payload = (await response.json()) as StoriesResponse;
    feedRead?.parsed();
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
    feedRead?.finish(stories.length ? 'success' : 'empty',
      options?.ranked ? editionId ? 'rankedEdition' : 'rankedWithoutEdition' : 'legacy');
    return { stories, nextCursor: cursor ?? null, ...(editionId ? { editionId } : {}) };
  } catch (error) {
    feedRead?.finish('invalid');
    throw error;
  }
}

export async function fetchStoryDetail(
  storySlug: string,
  limit = DEFAULT_STORY_EVENT_LIMIT,
  offset = 0,
  options?: { readonly signal?: AbortSignal },
): Promise<StoryDetail> {
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));
  const safeOffset = Math.min(10_000, Math.max(0, Math.floor(offset)));
  const url = `${resolveApiBaseUrl()}/stories/${encodeURIComponent(storySlug)}?limit=${safeLimit}&offset=${safeOffset}&markets=spot`;
  const feedRead = startFeedRead('detail', options?.signal);
  const response = await fetchWithTimeout(url, { signal: options?.signal, feedRead });
  if (!response.ok) throw new StoryRequestError(response.status);

  try {
    const payload = (await response.json()) as StoryDetailResponse;
    feedRead?.parsed();
    const story = parseStorySummary(payload?.story, Array.isArray(payload?.events) && !payload.events.length);
    if (!story || !Array.isArray(payload?.events)) {
      throw new Error('Invalid Story response');
    }

    const events = payload.events.flatMap((value) => {
      const event = parseStoryEvent(value);
      return event ? [event] : [];
    });
    const pagination = parseStoryPagination(payload.pagination, story, events.length, safeLimit, safeOffset);
    feedRead?.finish(events.length ? 'success' : 'empty');
    return { story, events, pagination };
  } catch (error) {
    feedRead?.finish('invalid');
    throw error;
  }
}

const latestUuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export async function fetchLatestDestination(latestId: string, signal: AbortSignal): Promise<LatestDestination> {
  const id = latestId.toLowerCase();
  if (!latestUuid.test(id)) throw new StoryRequestError(400);
  const response = await fetchWithTimeout(
    resolveApiBaseUrl() + '/stories/legacy/' + encodeURIComponent(id),
    { signal },
  );
  if (!response.ok) throw new StoryRequestError(response.status);
  return parseLatestDestination(await response.json());
}

/** Exact reads do not advance the offset of the paginated Story. */
export async function fetchStoryItem(slug: string, entityId: string, requestedId: string, signal: AbortSignal) {
  return (await fetchStoryItemResponse(slug, entityId, requestedId, signal)).item;
}

/** An older report can carry a fresher list of currently eligible links.
 * Never use its historical associations to populate that list. */
export async function fetchStoryItemResponse(slug: string, entityId: string, requestedId: string, signal: AbortSignal) {
  const itemId = requestedId.toLowerCase();
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(itemId)) throw new StoryRequestError(404);
  const url = resolveApiBaseUrl() + '/stories/' + encodeURIComponent(slug) + '/items/' + encodeURIComponent(itemId);
  const feedRead = startFeedRead('item', signal);
  const response = await fetchWithTimeout(url, { signal, feedRead });
  if (!response.ok) throw new StoryRequestError(response.status);
  try {
    const payload: unknown = await response.json();
    feedRead?.parsed();
    if (!isRecord(payload) || payload.storySlug !== slug || payload.entityId !== entityId) throw new StoryRequestError(404);
    const item = parseStoryEvent(payload.item);
    if (!item || item.itemId !== itemId) throw new StoryRequestError(404);
    const currentAssets = parseStoryAssets(payload.currentAssets, Date.now());
    feedRead?.finish('success');
    return { item, currentAssets };
  } catch (error) {
    feedRead?.finish('invalid');
    throw error;
  }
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

export function parseStorySummary(value: unknown, emptyDetail = false): StorySummary | null {
  if (!isRecord(value)) return null;
  if (
    !nonEmptyString(value.storySlug)
    || !nonEmptyString(value.name)
    || !nonEmptyString(value.latestDevelopment)
    || !nonEmptyString(value.updatedAt)
    || typeof value.eventCount !== 'number'
    || !Number.isInteger(value.eventCount)
    || value.eventCount < (emptyDetail ? 0 : 1)
    || !Number.isFinite(Date.parse(value.updatedAt))
  ) {
    return null;
  }

  return {
    ...(nonEmptyString(value.entityId) ? { entityId: value.entityId } : {}),
    ...(nonEmptyString(value.entityId) && value.currentAssets !== undefined ?
      { currentAssets: parseStoryAssets(value.currentAssets, Date.now()) } : {}),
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

const assetUuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const assetField = /^[A-Za-z0-9][\w.:-]{0,119}$/;

function parseStoryInstrument(value: unknown): StoryAssetInstrument | null {
  if (!isRecord(value)) return null;
  const { provider, market, instrumentId, currency, baseUnit, network, contract } = value;
  if (!nonEmptyString(instrumentId) || !assetField.test(instrumentId) ||
      !nonEmptyString(currency) || !nonEmptyString(baseUnit) || !assetField.test(baseUnit)) return null;
  if (provider === 'hyperliquid' && market === 'perp' && currency === 'USD' &&
      network === undefined && contract === undefined) return { provider, market, instrumentId, currency, baseUnit };
  if (provider !== 'coingecko' || market !== 'spot' || !/^[A-Z]{3,6}$/.test(currency) ||
      !/^[a-z0-9][a-z0-9-]*$/.test(instrumentId)) return null;
  if (network === undefined && contract === undefined) return { provider, market, instrumentId, currency, baseUnit };
  if (!nonEmptyString(network) || !nonEmptyString(contract) || !assetField.test(network) || !assetField.test(contract)) return null;
  return { provider, market, instrumentId, currency, baseUnit, network, contract };
}

/** The server already evaluated historical eligibility at its own evidence
 * cutoff. Only the current list is subject to the reader's clock. */
function parseStoryAssets(value: unknown, now?: number): StoryAssetLink[] {
  if (!Array.isArray(value)) return [];
  const links: StoryAssetLink[] = [];
  for (const raw of value) {
    if (!isRecord(raw) || !nonEmptyString(raw.assetId) || !assetUuid.test(raw.assetId) ||
        !nonEmptyString(raw.name) || !nonEmptyString(raw.symbol) || !nonEmptyString(raw.type)) continue;
    const asset = { assetId: raw.assetId.toLowerCase(), name: raw.name.trim(), symbol: raw.symbol.trim(),
      type: raw.type.trim(), instrument: parseStoryInstrument(raw.instrument) };
    if (raw.role === 'primary') links.push({ ...asset, role: 'primary' });
    if (raw.role !== 'secondary') continue;
    const { category, reason, sourceItemId } = raw;
    const observedAt = isoOrNull(raw.observedAt), expiresAt = isoOrNull(raw.expiresAt);
    if (!nonEmptyString(sourceItemId) || !assetUuid.test(sourceItemId) || !nonEmptyString(reason) ||
        (category !== 'technical' && category !== 'commercial' && category !== 'reaction') ||
        !observedAt || !expiresAt || !/(?:Z|[+-]\d\d:\d\d)$/.test(observedAt) ||
        !/(?:Z|[+-]\d\d:\d\d)$/.test(expiresAt)) continue;
    const start = Date.parse(observedAt), end = Date.parse(expiresAt);
    if (start >= end || (now !== undefined && (start > now || now >= end))) continue;
    links.push({ ...asset, role: 'secondary', category, reason: reason.trim(),
      sourceItemId: sourceItemId.toLowerCase(), observedAt, expiresAt });
  }
  const primary = links.filter(link => link.role === 'primary');
  const seen = new Set(primary.map(link => link.assetId));
  const ordered: StoryAssetLink[] = primary.length === 1 ? [...primary] : [];
  for (const link of links) {
    if (link.role !== 'secondary' || seen.has(link.assetId)) continue;
    seen.add(link.assetId);
    ordered.push(link);
    if (ordered.length === (primary.length === 1 ? 3 : 2)) break;
  }
  // One provider instrument cannot identify two different registry assets.
  return ordered.map(link => {
    const instrument = link.instrument;
    if (instrument && links.some(other => other.assetId !== link.assetId &&
        other.instrument?.provider === instrument.provider && other.instrument.instrumentId === instrument.instrumentId))
      return { ...link, instrument: null };
    return link;
  });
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
  options?: { readonly signal?: AbortSignal; interval?: string; count?: number; tracePurpose?: 'tileCandles' | 'detailChart'; traceScope?: object },
): Promise<MarketCandle[]> {
  const spot = symbol.startsWith('coin:');
  const path = spot ? '/market/story-candles?instrumentId=' : '/market/hyperliquid/candles?symbol=';
  const url = `${resolveApiBaseUrl()}${path}${encodeURIComponent(symbol)}&interval=${options?.interval ?? '1h'}&count=${options?.count ?? 24}`;
  const feedRead = options && 'traceScope' in options && options.traceScope !== tileChartScope()
    ? undefined : startFeedRead(options?.tracePurpose === 'tileCandles' ? 'tileCandles' : 'detailChart', options?.signal);
  const response = await fetchWithTimeout(url, { signal: options?.signal, feedRead });
  if (!response.ok) throw new Error(`Candles request failed (${response.status})`);

  try {
    const payload = (await response.json()) as { symbol: string; interval: string; candles: MarketCandle[] } | null;
    feedRead?.parsed();
    if (!payload || !Array.isArray(payload.candles)) {
      throw new Error('Invalid Candles response');
    }
    if (payload.symbol !== symbol || payload.interval !== (options?.interval ?? '1h')) throw new Error('Wrong instrument');
    feedRead?.finish(payload.candles.length ? 'success' : 'empty');
    return payload.candles;
  } catch (error) {
    feedRead?.finish('invalid');
    throw error;
  }
}

/** Passive quote refresh reads just the linked coins, without reloading the Story or its timeline. */
export async function fetchStoryQuotes(keys: string[], signal: AbortSignal) {
  const url = `${resolveApiBaseUrl()}/market/snapshots?assets=${encodeURIComponent(keys.join(','))}`;
  const feedRead = startFeedRead('price', signal);
  const response = await fetchWithTimeout(url, { signal, feedRead });
  if (!response.ok) throw new Error(`Story prices unavailable (${response.status})`);
  let data: { items?: unknown };
  try {
    data = await response.json() as { items?: unknown };
    feedRead?.parsed();
    if (!Array.isArray(data?.items)) throw new Error('Invalid Story quotes');
  } catch (error) {
    feedRead?.finish('invalid');
    throw error;
  }
  const prices = new Map<string, Pick<StoryMarket, 'price' | 'asOf' | 'change24hPct'>>();
  for (const item of data.items) {
    if (!isRecord(item) || item.stale !== false || !nonEmptyString(item.assetKey) || !keys.includes(item.assetKey)) continue;
    const price = finiteOrNull(item.priceUsd);
    const asOf = isoOrNull(item.asOf);
    if (price && price > 0 && asOf && Date.parse(asOf) <= Date.now()) {
      prices.set('coin:' + item.assetKey, { price, asOf, change24hPct: finiteOrNull(item.change24hPct) });
    }
  }
  feedRead?.finish(prices.size ? 'success' : 'empty');
  return prices;
}

// Match the Story API's public-link boundary even for old responses. A
// document without a public link remains an attribution, never a button.
function publicSourceLink(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || !/^https:\/\//i.test(value) ||
    /[\s\\\u0000-\u001f]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.port || url.hash ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) ||
      /\.(?:localhost|local|internal|lan|home|corp|arpa|onion)$/.test(url.hostname)) return null;
    for (const [name, id] of url.searchParams) {
      if (!/^(id|article|story|v)$/.test(name) || !/^[\w-]{1,80}$/.test(id)) return null;
    }
    return url.href;
  } catch { return null; }
}

function parseSource(value: unknown): StoryItemSource | null {
  if (!isRecord(value)) return null;
  const { kind, itemId, revision, publisher, label, link, observedAt, publishedAt, availableAt } = value;
  if ((kind !== 'original' && kind !== 'history' && kind !== 'fact' && kind !== 'followUp' &&
      kind !== 'dispute' && kind !== 'cause' && kind !== 'measurement') || !nonEmptyString(itemId) ||
      !nonEmptyString(revision) || !/^[1-9]\d*$/.test(revision) || !nonEmptyString(publisher) ||
      !nonEmptyString(label) || !nonEmptyString(observedAt) || !nonEmptyString(publishedAt) ||
      !nonEmptyString(availableAt) || ![observedAt, publishedAt, availableAt].every(isoOrNull)) return null;
  const source: StoryItemSource = { kind, itemId, revision, publisher, label, observedAt, publishedAt, availableAt,
    link: publicSourceLink(link) };
  if (kind === 'measurement') {
    const data = value.measurement;
    if (!isRecord(data) || !nonEmptyString(data.instrument) || !nonEmptyString(data.metric) ||
        typeof data.value !== 'number' || !Number.isFinite(data.value) || !nonEmptyString(data.unit) ||
        !nonEmptyString(data.period) || !nonEmptyString(data.from) || !isoOrNull(data.from) ||
        !nonEmptyString(data.through) || !isoOrNull(data.through)) return null;
    source.measurement = { instrument: data.instrument, metric: data.metric, value: data.value, unit: data.unit,
      period: data.period, from: data.from, through: data.through };
  }
  return source;
}

function parseEdition(value: Record<string, unknown>, itemId: string, revision: string) {
  const originalTitle = optionalString(value.originalTitle) ?? undefined;
  const sources: StoryItemSource[] = [];
  const fallback = { itemId, revision, originalTitle, report: null, sources,
    ...(value.itemAssets !== undefined ? { itemAssets: parseStoryAssets(value.itemAssets) } : {}) };
  if (!Array.isArray(value.sources)) return fallback;
  const original = parseSource(value.sources[0]);
  if (!original || original.kind !== 'original' || original.itemId !== itemId || original.revision !== revision) return fallback;
  sources.push(original);
  const report = value.report;
  // An explicit null can still carry independent corroboration from the
  // Story API. Malformed editions below discard all editorial citations.
  if (report === null) {
    for (const raw of value.sources.slice(1)) {
      const source = parseSource(raw);
      if (!source || (source.kind !== 'measurement' && source.kind !== 'fact') ||
          source.itemId !== itemId || source.revision !== revision ||
          Math.max(Date.parse(source.observedAt), Date.parse(source.publishedAt)) > Date.parse(source.availableAt)) continue;
      const observation = source.measurement;
      if (observation && (Date.parse(observation.from) > Date.parse(observation.through) ||
          Date.parse(observation.through) !== Date.parse(source.observedAt))) continue;
      sources.push(source);
    }
    return fallback;
  }
  if (!isRecord(report) || report.itemId !== itemId || report.revision !== revision ||
      !nonEmptyString(report.headline) || !nonEmptyString(report.summary)) return fallback;
  const copy: StoryItemReport = { itemId, revision, headline: report.headline, summary: report.summary };
  for (const field of ['context', 'interpretation', 'uncertainty', 'whatToWatch'] as const) {
    if (nonEmptyString(report[field])) copy[field] = report[field];
  }
  // Reject an edition as a unit if a citation belongs to another revision.
  // Cited history legitimately names an earlier item with its own revision.
  const evidence = [original];
  for (const raw of value.sources.slice(1)) {
    const source = parseSource(raw);
    if (!source || source.kind === 'original' || (source.kind === 'history'
      ? source.itemId === itemId || Date.parse(source.observedAt) >= Date.parse(String(value.eventAt))
      : source.itemId !== itemId || source.revision !== revision)) return fallback;
    evidence.push(source);
  }
  return { ...fallback, report: copy, sources: evidence };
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

  if (value.itemId !== undefined && (value.itemId !== value.id || !nonEmptyString(value.id))) return null;
  return {
    ...(nonEmptyString(value.id) ? { id: value.id } : {}),
    ...(nonEmptyString(value.itemId) && nonEmptyString(value.revision) && /^[1-9]\d*$/.test(value.revision)
      ? parseEdition(value, value.itemId, value.revision) : {}),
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
    const url = resolveApiBaseUrl() + '/stories/' + encodeURIComponent(slug) + '/markers?' + query;
    const feedRead = startFeedRead('markers', signal);
    const response = await fetchWithTimeout(url, { signal, feedRead });
    if (!response.ok) throw new Error('Markers unavailable');
    let page: { items: StoryMarker[]; nextCursor: string | null };
    try {
      page = await response.json();
      feedRead?.parsed();
      if (!Array.isArray(page?.items) || (page.nextCursor && seen.has(page.nextCursor))) feedRead?.finish('invalid');
    } catch (error) {
      feedRead?.finish('invalid');
      throw error;
    }
    if (signal.aborted) throw new Error('Marker request canceled');
    let accepted = false;
    try {
      for (const marker of page.items) {
        if (marker.id && marker.text && Date.parse(marker.occurredAt) >= Date.parse(from) && Date.parse(marker.occurredAt) < Date.parse(to)) {
          markers.set(marker.id, marker);
          accepted = true;
        }
      }
      feedRead?.finish(accepted ? 'success' : 'empty');
    } catch (error) {
      feedRead?.finish('invalid');
      throw error;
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
