import type { BrowseState } from '../navigationSession';
import { agenda } from './calendar';
import { civicEvents, type CivicEvent, type Country, type Region } from './civic';
import { client } from './client';
import { defaults } from './marketFinder';
import type { Camera } from './worldMap';
import { scopeTag, type SearchLine } from './universalSearch';

export const worldTag = scopeTag('World')!;
export const worldTabs = ['Overview', 'Map', 'Regions', 'Topics', 'Calendar'] as const;
export const worldSorts = ['Most active', 'Closing soon'] as const;

const topicTags = {
  'Trade & sanctions': ['trade', 'international-trade', 'trade-deal', 'trade-war', 'tariffs', 'sanctions'],
  Geopolitics: ['geopolitics', 'macro-geopolitics', 'diplomacy', 'foreign-policy', 'world-affairs'],
  'Energy & shipping': ['oil', 'crude-oil', 'energy', 'shipping', 'natural-gas'],
  'Global economy': ['macro', 'economy', 'global-economy', 'economics', 'inflation', 'gdp'],
  'Climate & environment': ['climate', 'climate-change', 'environment', 'weather'],
  'Conflict & security': ['war', 'security', 'military-action', 'ceasefire', 'defense', 'nato'],
  Elections: ['elections', 'election', 'global-elections', 'world-elections'],
};
export type WorldTopic = keyof typeof topicTags;
export const topics = Object.keys(topicTags) as WorldTopic[];
type Position = Pick<BrowseState, 'anchorId' | 'anchorIndex' | 'anchorOffset' | 'scrollY'>;
export type WorldView = {
  tab?: typeof worldTabs[number];
  sort?: typeof worldSorts[number];
  topic?: WorldTopic;
  region?: Region;
  country?: string;
  map?: Camera;
  query?: string;
  mapFailed?: boolean;
  trail?: { id: string; origin: Position }[];
};

const contract = (line: SearchLine) => {
  const target = line.choices.find(c => c.target)?.target;
  return target ? target.version + ':' + target.conditionId.toLowerCase() : line.id;
};

// One SDK event is one story. Keep reading identities and outcome ordering
// from the same mapper as Search, Politics and Calendar. Event updatedAt,
// descriptions and resolutionSource are not verified editorial reports.
export function worldStories(rows: CivicEvent[]) {
  const unique = new Map(rows.map(row => [row.event.id, row]));
  return [...unique.values()].map(row => {
    const lines = [...new Map(row.group.lines.map(line => [contract(line), line])).values()];
    return { ...row, group: { ...row.group, lines },
      topics: topics.filter(topic => topicTags[topic].some(tag => row.tags.has(tag))) };
  });
}
export type WorldStory = ReturnType<typeof worldStories>[number];

export function scopedStories(rows: WorldStory[], { country, region, topic, sort }: WorldView) {
  const result = rows.filter(story =>
    (!topic || story.topics.includes(topic)) && ((!country && !region) || story.countries.some(c =>
      (!country || country === c.code) && (!region || region === c.region))));
  if (sort === 'Closing soon') {
    const deadline = (line: SearchLine) => ['Open', 'Live', 'Upcoming'].includes(line.status) &&
      Number.isFinite(line.closeTime) ? line.closeTime : Infinity;
    const ordered = result.map(story => ({ ...story, group: { ...story.group,
      lines: [...story.group.lines].sort((a, b) => deadline(a) - deadline(b)) } }));
    return ordered.sort((a, b) => deadline(a.group.lines[0]) - deadline(b.group.lines[0]));
  }
  // civicPage already orders by venue volume over 24h.
  return result;
}

// For both Regions and the map. Counts cover only the pages loaded so far.
export function worldCountries(stories: WorldStory[], region?: Region) {
  const result = new Map<string, { country: Country; stories: Set<string> }>();
  for (const story of stories) for (const country of story.countries) {
    if (region && country.region !== region) continue;
    const entry = result.get(country.code) ?? { country, stories: new Set<string>() };
    entry.stories.add(story.event.id);
    result.set(country.code, entry);
  }
  return [...result.values()].sort((a, b) => a.country.name.localeCompare(b.country.name));
}

export async function readWorldStory(id: string, signal: AbortSignal, sdk = client) {
  const event = await sdk.fetchEvent({ id }, { signal });
  if (event.id !== id || signal.aborted) throw Error('Story changed');
  return worldStories(civicEvents([event], Date.now()))[0] ?? null;
}

export function relatedStories(selected: WorldStory, rows: WorldStory[]) {
  const family = selected.event.parentEventId ?? selected.event.id;
  const series = new Set(selected.event.series.map(s => s.id));
  return rows.filter(row => row.event.id !== selected.event.id).flatMap(story => {
    const { event } = story;
    const basis = (event.parentEventId ?? event.id) === family ? 'Same event family' :
      event.series.some(s => series.has(s.id)) ? 'Same series' :
        story.topics.some(topic => topicTags[topic].some(tag =>
          tag !== worldTag && story.tags.has(tag) && selected.tags.has(tag))) ? 'Shared topic' : null;
    return basis ? [{ story, basis }] : [];
  });
}

export function worldAgenda(stories: WorldStory[], now: number) {
  const origins = new Map(stories.map(story => [story.event.id as string, story]));
  const blocks = agenda(stories.map(story => story.group), {
    text: '', scope: 'World', milestone: 'all', finder: { ...defaults(), sort: 'soon' },
  }, now);
  return blocks.flatMap(block => {
    const id = block.lines[0].source?.id;
    const story = id && origins.get(id);
    if (!story || block.at == null || !block.clock) return [];
    return [{ story: { ...story, group: { ...story.group, id: block.id, lines: block.lines } },
      milestone: { time: block.at, kind: block.clock } }];
  });
}
