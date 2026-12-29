import { listCatalogEvents } from './catalog';
import { civicEvents, sourceTags, type CivicCursor } from './civic';
import { categories, topicTags } from './moreDirectory';
import { placeholder, type Match } from './model';
import { politicalScope, type Topic } from './politicsHub';
import { eligibleFor, type Competition } from './sportsDirectory';
import { calendarGroup, type SearchGroup } from './universalSearch';
import { worldStories, worldTag, type WorldTopic } from './worldStories';

export type PersonalScope = 'Discover' | 'Politics' | 'World' | 'More';
export type Follow = { type: 'league' | 'topic' | 'city'; id: string; name: string };
export const followKey = (item: Follow) => item.type + ':' + item.id;
export const leagueFollow = ({ key, name }: Competition): Follow => ({ type: 'league', id: key, name });

// Only persisted IDs are used for lookup. Civic topics are curated unions of
// source tags, so their names and the localized labels can change independently.
const politics: Record<string, Exclude<Topic, 'Overview'>> = {
  elections: 'Elections', us: 'US politics', global: 'Global politics', government: 'Government',
  geopolitics: 'Geopolitics', opinion: 'Public opinion',
};
const world: Record<string, WorldTopic> = {
  trade: 'Trade & sanctions', geopolitics: 'Geopolitics', energy: 'Energy & shipping',
  economy: 'Global economy', climate: 'Climate & environment', conflict: 'Conflict & security', elections: 'Elections',
};
function topics(section: string, entries: Record<string, string>): Follow[] {
  return Object.entries(entries).map(([id, name]) => ({ type: 'topic', id: section + ':' + id, name }));
}
export const followTopics = [
  ...topics('Politics', politics), ...topics('World', world),
  ...categories.flatMap(category => topics(category,
    Object.fromEntries(Object.entries(topicTags(category)).map(([name, slug]) => [slug, name])))),
];
export const sourceTopic = (section?: string, label?: string | null) =>
  followTopics.find(t => t.id.startsWith(section + ':') && t.name === label);

export function inPersonalView(item: Follow, scope: PersonalScope) {
  if (scope === 'Discover') return true;
  if (scope === 'More') return item.type === 'city' ||
    (item.type === 'topic' && categories.some(category => item.id.startsWith(category + ':')));
  return item.type === 'topic' && item.id.startsWith(scope + ':');
}

type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};
export function validFollows(value: unknown): Follow[] {
  if (!Array.isArray(value)) throw Error('Invalid Following preferences');
  const unique = new Map<string, Follow>();
  for (const item of value) {
    if (!item || typeof item.id !== 'string') continue;
    const { id, type, name } = item;
    if (type === 'topic') {
      const topic = followTopics.find(t => t.id === id);
      if (topic) unique.set(followKey(topic), topic);
    } else if (typeof name === 'string' && name.trim() &&
        ((type === 'league' && /^(?:series|league)-[1-9]\d*(?:-[a-z\d_-]+)?$/i.test(id)) ||
        (type === 'city' && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))))) {
      unique.set(followKey(item), { id, type, name: name.trim() });
    }
  }
  return [...unique.values()];
}

const storageKey = (wallet: string | null) =>
  'myboon:polymarket:follows:v1:' + (wallet ? 'wallet:' + wallet.toLowerCase() : 'guest');
const writing = new Map<string, Promise<void>>();
export async function readFollows(store: Storage, wallet: string | null) {
  const key = storageKey(wallet);
  await writing.get(key);
  const raw = await store.getItem(key);
  return raw == null ? [] : validFollows(JSON.parse(raw));
}

// Queue changes by profile. A remount can happen before the previous write
// finishes. Retrying the same explicit intent must never toggle it twice.
export async function setFollow(store: Storage, wallet: string | null, item: Follow, on: boolean) {
  const key = storageKey(wallet);
  const task = (writing.get(key) ?? Promise.resolve()).then(async () => {
    const current = validFollows(JSON.parse(await store.getItem(key) ?? '[]'));
    const rest = current.filter(row => followKey(row) !== followKey(item));
    const next = on ? validFollows([...rest, item]) : rest;
    await store.setItem(key, JSON.stringify(next));
    return next;
  });
  const tail = task.then(() => {}, () => {});
  writing.set(key, tail);
  try { return await task; } finally { if (writing.get(key) === tail) writing.delete(key); }
}

// A city must be both a named venue tag and the subject of a recurring
// weather series. Never infer a place from the question or from a team.
export function weatherCities(events: Match[]) {
  const cities: Follow[] = [];
  for (const event of events) {
    if (!event.tags.some(tag => tag.slug === 'weather')) continue;
    for (const series of event.series) {
      const slug = series.slug?.match(/^(.+)-daily-weather$/)?.[1];
      const tag = slug && event.tags.find(t => t.slug === slug);
      if (tag && tag.id && tag.label) cities.push({ type: 'city', id: String(tag.id), name: tag.label });
    }
  }
  return validFollows(cities).sort((a, b) => a.name.localeCompare(b.name));
}

export type FollowingPage = { items: Match[]; cursor?: CivicCursor };
type Filters = NonNullable<Parameters<typeof listCatalogEvents>[0]>;
export async function readPage(filters: Filters, signal: AbortSignal, cursor?: CivicCursor): Promise<FollowingPage> {
  const query = listCatalogEvents({ pageSize: 24, order: 'volume24hr', ascending: false, closed: false, ...filters }, { signal });
  const page = await (cursor ? query.from(cursor) : query).firstPage();
  if (signal.aborted || page.limitReached || (page.hasMore && (!page.nextCursor || page.nextCursor === cursor))) {
    throw Error('Incomplete Following page');
  }
  return { items: page.items, cursor: page.hasMore ? page.nextCursor : undefined };
}

export type FeedSource = { key: string; name: string; filters: Filters; matches: (item: Match) => boolean };
export function feedSources(list: Follow[], directory: Competition[]) {
  const sources = new Map<string, FeedSource>();
  function add(key: string, name: string, filters: Filters, matches: FeedSource['matches']) {
    const previous = sources.get(key);
    sources.set(key, { key, name, filters, matches: previous ? e => previous.matches(e) || matches(e) : matches });
  }
  for (const item of list) {
    const key = followKey(item);
    if (item.type === 'league') {
      const competition = directory.find(c => c.key === item.id);
      if (!competition) continue;
      const { seriesId, tagId, titleTags } = competition;
      add(key, item.name, seriesId ? { seriesIds: [seriesId] } : tagId ? { tagIds: [tagId] } : { tagSlug: 'games' },
        event => eligibleFor(event, { competition }));
      if (seriesId && titleTags?.length) {
        add(key + ':season', item.name + ' season markets', { tagIds: titleTags, excludeTagIds: [100639] },
          event => eligibleFor(event, { competition }));
      }
    } else if (item.type === 'city') {
      add(key, item.name, { tagIds: [Number(item.id)] }, e => sourceTags(e).has('weather') &&
        e.tags.some(tag => String(tag.id) === item.id));
    } else {
      const [section, id] = item.id.split(':');
      if (section === 'Politics') {
        const tagSlug = id === 'elections' ? 'elections' : 'politics';
        add(tagSlug, id === 'elections' ? 'Elections' : 'Politics', { tagSlug }, e =>
          civicEvents([e], Date.now()).some(row => politicalScope(row, politics[id])));
      } else if (section === 'World') {
        add('world', 'World', { tagSlug: worldTag }, e =>
          worldStories(civicEvents([e], Date.now())).some(row => row.topics.includes(world[id])));
      } else add(key, item.name, { tagSlug: id }, e => sourceTags(e).has(id));
    }
  }
  return [...sources.values()];
}

export type SourceRead = { page?: FollowingPage; pending?: 'refresh' | 'more'; failed?: 'refresh' | 'more'; at?: number };
export function followedEvents(sources: FeedSource[], reads: Map<string, SourceRead>, now: number) {
  const groups = new Map<string, { group: SearchGroup; stale: boolean }>();
  for (const { key, matches } of sources) {
    const read = reads.get(key);
    if (!read?.page) continue;
    const stale = !!read.failed || read.pending === 'refresh' || now - (read.at ?? 0) >= 90_000;
    for (const event of read.page.items) {
      if (!event.id || !matches(event)) continue;
      const previous = groups.get(event.id);
      if (previous && (!previous.stale || stale)) continue;
      const markets = event.markets.filter(m => !placeholder(m));
      const group = calendarGroup({ ...event, markets }, 'Everywhere', new Date(now));
      if (group?.lines.length) groups.set(event.id, { group, stale });
    }
  }
  return [...groups.values()];
}
