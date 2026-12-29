import { listCatalogEvents, type Match } from './catalog';
import { client, protocolVersions } from './client';
import { findMarkets, periodBounds, type Milestone } from './marketFinder';
import type { FinderCriteria } from './savedSearches';
import {
  calendarGroup, releaseTags, scopeTag, searchPage, type SearchCursor, type SearchGroup, type SearchLine,
} from './universalSearch';

export type CalendarCriteria = FinderCriteria & { milestone: Milestone };
export const shortcuts = { all: 'Upcoming', today: 'Today', weekend: 'This weekend', releases: 'Upcoming releases' } as const;
type Clock = Exclude<Milestone, 'all'>;
export type CalendarSource = 'search' | 'event' | 'close' | 'archive' | 'catalog' | typeof releaseTags[number];
export type CalendarPage = {
  groups: SearchGroup[]; cursor?: SearchCursor; limited?: boolean;
};
export type CalendarBlock = {
  id: string; title: string; at: number | null; clock: Clock | null; lines: SearchLine[];
};

export function calendarSources({ text, milestone, finder }: CalendarCriteria): CalendarSource[] {
  if (text.trim()) return ['search'];
  if (finder.window === 'releases') return [...releaseTags];
  if (milestone === 'result') return ['catalog'];
  const sources: CalendarSource[] = milestone === 'all' ? ['event', 'close'] : [milestone];
  // The market SDK requires an identifier for closed: 'any'. A date range
  // has two independent cursors, including when its endpoints straddle now.
  if (sources.includes('close') && (finder.window === 'dates' || finder.status === 'resolved' || finder.status === 'pending')) {
    sources.push('archive');
  }
  // Time-bounded SDK feeds can't return rows with no timestamps.
  if (finder.window === 'all') sources.push('catalog');
  return sources;
}

function bounds({ finder }: CalendarCriteria, now: number): [number, number] {
  if (finder.window === 'all' && ['pending', 'resolved'].includes(finder.status)) return [-Infinity, Infinity];
  return periodBounds(finder, now);
}

export function historical(line: SearchLine, now: number) {
  return line.status === 'Closed' || line.status === 'Settled' || line.closeTime <= now;
}

// SDK 0.24 has no expected resolution timestamp. Supply one only when
// independently sourced. Neither finishedAt nor a trading deadline qualifies.
export function milestoneFor(line: SearchLine, criteria: CalendarCriteria, now: number, expected?: number) {
  const { finder, milestone } = criteria;
  const release = finder.window === 'releases';
  const closed = historical(line, now);
  if (release && (!line.release || closed || line.eventTime < now)) return null;
  const [from, until] = bounds(criteria, now);
  const keys: Clock[] = release ? ['event'] : milestone === 'all' ? ['event', 'close', 'result'] : [milestone];
  const clocks = { event: line.eventTime, close: line.closeTime, result: expected ?? NaN };
  const known = keys.filter(k => Number.isFinite(clocks[k]));
  if (!known.length) return finder.window === 'all' ? { clock: null, at: null } : null;
  const past = finder.window === 'dates' || finder.status === 'pending' || finder.status === 'resolved';
  const allowed = known.filter(key => clocks[key] >= from && clocks[key] < until &&
    (past || (clocks[key] >= now && (!closed || (key === 'result' && line.status !== 'Settled')))));
  allowed.sort((a, b) => clocks[a] - clocks[b]);
  const clock = allowed.find(k => clocks[k] >= now) ?? allowed.at(-1);
  return clock ? { clock, at: clocks[clock] } : null;
}

export function agenda(groups: SearchGroup[], criteria: CalendarCriteria, now: number) {
  const lines = new Map<string, { group: SearchGroup; line: SearchLine }>();
  for (const group of groups) for (const line of group.lines) {
    const target = line.choices.find(side => side.target)?.target;
    const id = target ? target.version + ':' + target.conditionId.toLowerCase() : line.id;
    lines.set(id, { group, line });
  }
  const blocks = new Map<string, CalendarBlock>();
  for (const { group, line } of lines.values()) {
    const entry = milestoneFor(line, criteria, now);
    if (!entry) continue;
    const origin = line.source ?? group;
    const key = [origin.id, entry.clock, entry.at].join(':');
    const block: CalendarBlock = blocks.get(key) ?? { id: key, title: origin.title, ...entry, lines: [] };
    block.lines.push(line);
    blocks.set(key, block);
  }
  return [...blocks.values()].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.id.localeCompare(b.id));
}

/** Event end dates can be months after a child question closes. Walk the
 * market feed for deadlines, then verify those lines in their source events. */
async function deadlines(tag: string | undefined, from: Date | undefined, until: Date | undefined,
  cursor: SearchCursor, signal: AbortSignal, closed: boolean) {
  const tagId = tag ? Number((await client.fetchTag({ slug: tag }, { signal })).id) : undefined;
  const result = await client.listMarkets({
    tagId, endDateMin: from, endDateMax: until, cursor, closed, version: protocolVersions(),
    order: 'endDate', ascending: !!from, pageSize: 24,
  }, { signal }).firstPage();
  const contracts = new Map(result.items.map(line => [line.id, line]));
  const ids = [...new Set(result.items.flatMap(line => line.events.map(event => Number(event.id))))]
    .filter(id => Number.isSafeInteger(id) && id > 0);
  const items: Match[] = [];
  const included = new Set<string>();
  if (ids.length) {
    for await (const page of listCatalogEvents({ ids, closed: 'any', pageSize: 60 }, { signal })) {
      for (const event of page.items) {
        // Keep the complete event when identifying a grouped sports line or
        // range. A deadline page may contain only one of its contracts.
        for (const line of event.markets) {
          const source = contracts.get(line.id);
          if (source && source.conditionId === line.conditionId && source.version === line.version &&
            source.events.some(e => e.id === event.id)) included.add(event.id + ':' + line.id);
        }
        items.push(event);
      }
      if (page.limitReached) throw Error('Incomplete calendar details');
    }
  }
  return { ...result, items, included, missing: included.size < contracts.size };
}

export async function calendarPage(source: CalendarSource, criteria: CalendarCriteria, anchor: number,
  cursor: SearchCursor, signal: AbortSignal): Promise<CalendarPage> {
  const { finder, scope, text } = criteria;
  const now = new Date(anchor);
  // Apply the shared side, status and liquidity tests first. The calendar
  // then tests its chosen milestone, rather than the finder's event clock.
  const filters = { ...finder, window: 'all' as const, sort: 'rank' as const };
  if (source === 'search') {
    const result = await searchPage({ text, scope, topic: criteria.topic, shortcut: null, finder: filters }, cursor, signal, now);
    if (result.groups.some(group => group.failed)) throw Error('Incomplete calendar search');
    return result;
  }
  const [start, end] = bounds(criteria, anchor);
  const historicalRange = finder.window === 'dates' || finder.status === 'pending' || finder.status === 'resolved';
  const from = Number.isFinite(start) ? new Date(historicalRange ? start : Math.max(start, anchor)) : undefined;
  const until = Number.isFinite(end) ? new Date(end - 1) : undefined;
  const closed = historicalRange ? 'any' : false;
  const tag = scopeTag(scope, criteria.topic);
  const page = source === 'close' || source === 'archive'
    ? await deadlines(tag, from, until, cursor, signal, source === 'archive')
    : await listCatalogEvents({
      cursor, closed, pageSize: 18,
      ...(source === 'catalog' ? { tagSlug: tag, order: 'volume24hr', ascending: false }
        : { tagSlug: source === 'event' ? tag : source, order: 'startTime', ascending: !!from,
          startTimeMin: from, startTimeMax: until }),
    }, { signal }).firstPage();
  signal.throwIfAborted?.();
  const groups = page.items.flatMap(event => calendarGroup(event, scope, now, criteria.topic) ?? []);
  const included = 'included' in page ? page.included : undefined;
  if (included instanceof Set) {
    for (const group of groups) group.lines = group.lines.filter(line => included.has(line.id));
  }
  const more = page.hasMore && !!page.nextCursor && page.nextCursor !== cursor && !page.limitReached;
  return {
    groups: await findMarkets(groups, filters, anchor, signal),
    cursor: more ? page.nextCursor : undefined,
    limited: !!page.limitReached || (page.hasMore && !more) || ('missing' in page && !!page.missing),
  };
}
