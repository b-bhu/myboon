import type { FeedItem, StorySummary } from './feed.types';

export type FeedTab = 'Latest' | 'Stories' | 'Calendar' | 'Activity';

/** A removed or unknown explicit tab wins over any saved value, but opens the
 * safe landing page. Missing params alone allow a preference to be restored. */
export function resolveFeedTab(feedV5: boolean, explicit?: unknown, saved?: unknown): FeedTab {
  const value = explicit === undefined ? saved : explicit;
  switch (typeof value === 'string' && value.toLowerCase()) {
    case 'stories': return 'Stories';
    case 'calendar': return 'Calendar';
    case 'activity': return 'Activity';
    default: return feedV5 ? 'Stories' : 'Latest';
  }
}

export type FeedParams = Partial<Record<'tab' | 'updateId' | 'day' | 'eventId' | 'mint' |
  'activityEventId' | 'observed' | 'expires' | 'status' | 'widget', string>>;

export type FeedEntry = {
  tab: FeedTab;
  day?: string;
  eventId?: string;
  mint?: string;
  updateId?: string;
};

export function feedEntry(feedV5: boolean, params: FeedParams): FeedEntry | null {
  const { tab, day, eventId, activityEventId, updateId } = params;
  if (tab === undefined && !updateId) return null;
  const target = resolveFeedTab(feedV5, tab);
  if (target === 'Calendar' && (day || eventId)) {
    return { tab: target, day, eventId };
  }
  if (target === 'Activity') {
    const id = typeof activityEventId === 'string' && /^[a-zA-Z0-9_-]{1,180}$/.test(activityEventId)
      ? activityEventId : undefined;
    const mint = activityEventId !== undefined && !id ? undefined : params.mint;
    return { tab: target, mint, eventId: id };
  }
  if ((tab === undefined || (typeof tab === 'string' && tab.toLowerCase() === 'latest')) &&
      typeof updateId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(updateId)) {
    return { tab: target, updateId: updateId.toLowerCase() };
  }
  return { tab: target };
}

export function selectedStorySlug(stories: StorySummary[], slug: string | null): string | null {
  return stories.find((story) => story.storySlug === slug)?.storySlug ?? stories[0]?.storySlug ?? null;
}

// Incoming rows replace the same report, while already-read older rows stay usable.
// Offset advances by raw page length, not the deduplicated visible count.
export function mergeReports(current: FeedItem[], incoming: FeedItem[]): FeedItem[] {
  const rows = new Map(current.map((item) => [item.id, item]));
  incoming.forEach((item) => rows.set(item.id, item));
  return [...rows.values()]
    // Match the API's published_at DESC, id DESC ordering across pages.
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.id.localeCompare(a.id))
    .map((item, index) => ({ ...item, isTop: index === 0 }));
}

export function hasChanged(current: unknown, next: unknown): boolean {
  return JSON.stringify(current) !== JSON.stringify(next);
}

export function selectedToken<T extends { identity: { key: string } }>(items: T[], key: string | null): T | undefined {
  return key === null ? items[0] : items.find((item) => item.identity.key === key);
}
