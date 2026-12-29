import { defaults, finderOptions, milestones, validDates, type FilterKey, type Finder, type Milestone } from './marketFinder';
import { searchScopes, type SearchScope } from './universalSearch';

/** Presence of a milestone identifies the UTC calendar, including its default. */
import { isCategory, topicTags } from './moreDirectory';

export type FinderCriteria = { text: string; scope: SearchScope; finder: Finder; milestone?: Milestone; topic?: string };
export type SavedSearch = { name: string; criteria: FinderCriteria };
type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, data: string) => Promise<void>;
};
export function cleanCriteria({ text, scope, finder, milestone, topic }: FinderCriteria): FinderCriteria {
  const next = defaults();
  for (const key of Object.keys(finderOptions) as FilterKey[]) {
    const value = finder[key];
    if (typeof value !== 'string' || !Object.hasOwn(finderOptions[key], value)) throw Error('Invalid saved filter');
    Object.assign(next, { [key]: value });
  }
  if (next.window === 'dates') {
    next.from = finder.from;
    next.to = finder.to;
  }
  if (!searchScopes.includes(scope) || !validDates(next)) throw Error('Invalid saved criteria');
  if (topic && (!isCategory(scope) || !Object.hasOwn(topicTags(scope), topic))) throw Error('Invalid category topic');
  const criteria = { text: text.trim().replace(/\s+/g, ' '), scope, finder: next, ...(topic ? { topic } : {}) };
  if (milestone === undefined) return criteria;
  if (typeof milestone !== 'string' || !Object.hasOwn(milestones, milestone)) throw Error('Invalid calendar milestone');
  next.sort = 'soon';
  return { ...criteria, milestone: next.window === 'releases' ? 'all' as const : milestone };
}

export function criteriaKey(criteria: FinderCriteria) {
  const entry = cleanCriteria(criteria);
  return JSON.stringify({ ...entry, text: entry.text.toLowerCase() });
}

export function uniqueSearches(items: SavedSearch[]) {
  const unique = new Map<string, SavedSearch>();
  for (const item of items) {
    const key = criteriaKey(item.criteria);
    if (!unique.has(key)) unique.set(key, {
      name: item.name.trim().slice(0, 80) || 'Markets', criteria: cleanCriteria(item.criteria),
    });
  }
  return [...unique.values()];
}

function storageKey(wallet: string) {
  if (!wallet.trim()) throw Error('Missing wallet');
  return 'myboon:polymarket:saved-searches:v1:' + wallet.toLowerCase();
}

// The Watchlist may reuse these functions. Neither routes nor storage contain
// results, fetched quotes, clocks, token IDs or order details.
export async function loadSearches(store: Storage, wallet: string) {
  const raw = await store.getItem(storageKey(wallet));
  return raw === null ? [] : uniqueSearches(JSON.parse(raw));
}
export async function persistSearches(store: Storage, wallet: string, entries: SavedSearch[]) {
  await store.setItem(storageKey(wallet), JSON.stringify(uniqueSearches(entries)));
}
