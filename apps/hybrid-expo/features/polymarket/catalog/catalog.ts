import { client, protocolVersions } from './client';
import { competitions, discoveryFilters, leagueTags } from './config';
import { searchRoots, type CatalogStatus } from './discovery';
import { collect, fixtures, type Match } from './model';
import { isCurrentRound } from './rounds';

export { competitions } from './config';
export * from './model';
export * from './family';
export * from './rounds';

export async function leagues() {
  const all = await client.listSports();
  return competitions.flatMap(({ code }) => all.filter(l => l.sport === code));
}

export const sports = () => client.listSports();

export function tags(filters: Parameters<typeof client.listTags>[0] = {}) {
  return client.listTags(filters);
}

export function relatedTags(slug: string, status: 'active' | 'closed' | 'all' = 'active') {
  return client.fetchRelatedTagResources({ slug, status, omitEmpty: true });
}

export function series(filters: Parameters<typeof client.listSeries>[0] = {}) {
  return client.listSeries({ excludeEvents: true, ...filters });
}

// Preserve SDK cursors and fetch a page only when the caller requests one.
export function listCatalogEvents(
  filters: Parameters<typeof client.listEvents>[0] = {},
  options?: Parameters<typeof client.listEvents>[1],
) {
  return client.listEvents({ version: protocolVersions(), ...filters }, options);
}

export async function schedule(
  code: string,
  results = false,
  options: { tagSlug?: string; endDateMin?: Date; endDateMax?: Date; signal?: AbortSignal } = {},
) {
  const slug = options.tagSlug ?? leagueTags.get(code);
  if (!slug) throw Error('Unknown league');
  const request = { signal: options.signal };
  const tag = await client.fetchTag({ slug }, request);
  const now = Date.now();
  const day = 86_400_000;
  // Bound only the fixture window, not the catalog. End dates may trail kickoff
  // by days (Test cricket), so display order comes from gameStartTime.
  const [markets, teams] = await Promise.all([
    collect(
      client.listMarkets({
        tagId: Number(tag.id),
        closed: results,
        version: protocolVersions(),
        sportsMarketTypes: ['moneyline'],
        order: 'endDate',
        ascending: !results,
        pageSize: 100,
        endDateMin: options.endDateMin ?? new Date(now - (results ? discoveryFilters.windowDays : 1) * day),
        endDateMax: options.endDateMax ?? new Date(now + (results ? 0 : discoveryFilters.windowDays) * day),
      }, request),
    ),
    collect(client.listTeams({ league: [code], pageSize: 100 }, request)).catch(error => {
      if (options.signal?.aborted) throw error;
      return [];
    }),
  ]);
  const rows = fixtures(markets, teams);
  return results ? rows.reverse() : rows;
}

type SearchRequest = Parameters<typeof client.search>[0];
export type CatalogSearchOptions = Pick<SearchRequest, 'cursor' | 'pageSize' | 'eventsTag'> & {
  closed?: CatalogStatus;
  signal?: AbortSignal;
  seen?: ReadonlySet<string>;
  /** Search needs the matched prop as well as its fixture header. */
  retainFixtureHits?: boolean;
};

export async function searchCatalog(q: string, options: CatalogSearchOptions = {}) {
  const { closed = false, cursor, pageSize = 15, signal, seen } = options;
  q = q.trim();
  if (q.length < 2) return { events: [], tags: [], nextCursor: undefined, hasMore: false };

  const page = await client.search({
    q,
    cursor,
    pageSize,
    eventsTag: options.eventsTag,
    eventsStatus: closed === 'any' ? undefined : closed ? 'closed' : 'active',
    keepClosedMarkets: closed ? 1 : 0,
    optimized: false,
    searchProfiles: false,
    searchTags: true,
  }, { signal }).firstPage();

  const { items, hasMore, nextCursor } = page;
  const events = await searchRoots(items.events, closed, seen, ids =>
    collect(listCatalogEvents({ ids, closed: 'any', pageSize: ids.length }, { signal })),
    options.retainFixtureHits,
    signal,
  );
  const more = hasMore && !!nextCursor && nextCursor !== cursor && !page.limitReached;
  return {
    events, tags: items.tags, nextCursor: more ? nextCursor : undefined, hasMore: more,
    limitReached: page.limitReached || (hasMore && !more),
  };
}

// The football preview needs one page. Full search uses searchCatalog's cursor.
export async function searchMatches(q: string, closed: CatalogStatus = false, signal?: AbortSignal) {
  const page = await searchCatalog(q, { closed, signal, eventsTag: ['Soccer'], pageSize: 35 });
  return page.events.filter(event =>
    competitions.some(l => l.code === event.sports.sport?.sport) &&
    event.markets.some(m => m.sports.sportsMarketType === 'moneyline'),
  );
}

/** Resolve by the SDK series and time window. Never infer a slug from the device clock. */
export async function currentRound(slug: string, now = new Date(), signal?: AbortSignal): Promise<Match | null> {
  const { items } = await client.listSeries({ slug: [slug], excludeEvents: true }, { signal }).firstPage();
  const seriesId = Number(items.find(item => item.slug === slug)?.id);
  if (!Number.isSafeInteger(seriesId) || seriesId <= 0) return null;
  const rounds = await listCatalogEvents({
    seriesIds: [seriesId],
    closed: false,
    startTimeMax: now,
    endDateMin: now,
    order: 'endDate',
    ascending: true,
    pageSize: 3,
  }, { signal }).firstPage();
  return rounds.items.find(event => isCurrentRound(event, now)) ?? null;
}
