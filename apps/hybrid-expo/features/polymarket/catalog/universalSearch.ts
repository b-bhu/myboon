import { parseInspectionTarget, type PolymarketInspectionTarget } from '../polymarket.navigation';
import { listCatalogEvents, searchCatalog, type CatalogSearchOptions } from './catalog';
import { matchDetails } from './family';
import { assetId, kickoff, open, type Match, type Market } from './model';
import { isCurrentRound, isFastRound } from './rounds';
import { matchedSides, searchLabels, searchTerms } from './searchTerms';
import { findMarkets, marketFormat, type Finder } from './marketFinder';

import { categories, directoryTag, includesCategory, isCategory, type Category } from './moreDirectory';

const scopes = {
  Everywhere: '', Sports: 'sports', Crypto: 'crypto', Politics: 'politics', World: 'geopolitics',
  More: '',
} as const;
export type SearchScope = keyof typeof scopes | Category;
export const searchScopes = [...Object.keys(scopes), ...categories] as SearchScope[];
export const scopeTag = (scope: SearchScope, topic?: string) => isCategory(scope) ? directoryTag(scope, topic) : scopes[scope] || undefined;
export const releaseTags = ['releases', 'economic-releases', 'earnings', 'token-launch'] as const;
export type SearchCriteria = { text: string; scope: SearchScope; shortcut: 'Live' | 'Today' | 'Settled' | null; finder?: Finder; topic?: string };
export type SearchCursor = CatalogSearchOptions['cursor'];
export type SearchLine = {
  id: string;
  label: string;
  format: Finder['format'];
  volume: number | null;
  eventTime: number;
  closeTime: number;
  source?: { id: string; title: string };
  release: boolean;
  status: 'Open' | 'Live' | 'Suspended' | 'Closed' | 'Settled' | 'Upcoming';
  choices: { label: string; target: PolymarketInspectionTarget | null; probability: number | null;
    quote?: { depth: number; ask: number; spread: number | null } }[];
};
export type SearchGroup = {
  id: string;
  title: string;
  image?: string | null;
  fixture: boolean;
  expandedSource: boolean;
  failed: boolean;
  lines: SearchLine[];
};
type Source = { root: Match; events: Match[]; fixture: boolean };
type Terms = ReturnType<typeof searchTerms>;

function sport(event: Match) {
  return !!(event.sports.sport || event.sports.teams.length || event.tags.some(t => t.slug === 'sports') ||
    event.markets.some(m => m.sports.sportsMarketType));
}

export function inScope(event: Match, scope: SearchScope, topic?: string) {
  if (scope === 'Everywhere') return true;
  const tags = new Set([event.category, ...event.tags.flatMap(t => [t.slug, t.label]), ...event.markets.map(m => m.category)]
    .map(t => t?.toLowerCase()));
  const sports = sport(event) || tags.has('sports');
  const crypto = isFastRound(event) || tags.has('crypto') || tags.has('cryptocurrency');
  const politics = tags.has('politics') || tags.has('elections');
  const world = tags.has('world') || tags.has('geopolitics');
  if (scope === 'Sports') return sports;
  if (scope === 'Crypto') return crypto;
  if (scope === 'Politics') return politics;
  if (scope === 'World') return world;
  if (scope === 'More') return !sports && !crypto && !politics && !world;
  for (const source of event.series ?? []) if (source.slug) tags.add(source.slug.toLowerCase());
  return includesCategory(scope, tags, topic);
}

function status(root: Match, event: Match, m: Market, now: Date, closeTime: number): SearchLine['status'] {
  const resolution = m.resolution;
  if (resolution.resolutionStatus === 'resolved' || ['resolved', 'settled'].includes(resolution.umaResolutionStatus ?? '')) {
    return 'Settled';
  }
  if ([root, event].some(e => e.state.ended || e.state.closed)
    || m.state.closed || m.state.closedTime || closeTime <= now.getTime()) return 'Closed';
  if (!open(m) || m.resolution.umaResolutionStatus ||
    [root, event].some(e => !e.state.active || e.state.closed !== false || e.state.archived)) return 'Suspended';
  if (isFastRound(event)) return isCurrentRound(event, now) ? 'Live' : 'Upcoming';
  return root.state.live || event.state.live ? 'Live' : 'Open';
}

// Reject partial dates and local timestamps: neither identifies a UTC instant.
function instant(value?: string | null) {
  return value && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d(?::?\d\d)?)$/i.test(value)
    ? kickoff(value) : NaN;
}

function groupLines(source: Source, criteria: SearchCriteria, terms: Terms, now: Date, expandedSource = false) {
  const { root, events, fixture } = source;
  const lines = new Map<string, SearchLine>();
  for (const event of events) {
    for (const m of event.markets) {
      const sides = matchedSides(terms, root, event, m);
      if (!sides.length) continue;
      const eventTime = [m.sports.gameStartTime, event.schedule.startTime, root.schedule.startTime]
        .map(instant).find(Number.isFinite) ?? NaN;
      // Some live sports contracts repeat kickoff as endDate. A separate
      // deadline or an explicit closure still wins over a live event flag.
      const playing = fixture && (event.state.live || root.state.live) && open(m);
      const ends = [m.state.endDate, event.schedule.endDate, root.schedule.endDate]
        .map(instant).filter(at => Number.isFinite(at) && !(playing && at === eventTime));
      const closeTime = ends.length ? Math.min(...ends) : NaN;
      const state = status(root, event, m, now, closeTime);
      if (criteria.shortcut === 'Settled' && state !== 'Settled') continue;
      if (criteria.shortcut === 'Live' && state !== 'Live') continue;
      const at = Number.isFinite(eventTime) ? eventTime : closeTime;
      if (criteria.shortcut === 'Today' && Math.floor(at / 86_400_000) !== Math.floor(now.getTime() / 86_400_000)) continue;
      const fast = isFastRound(event);
      const labels = searchLabels(m);
      const choices = sides.map(side => {
        const outcome = m.outcomes[side];
        const asset = assetId(m, side);
        const opposite = assetId(m, side === 'yes' ? 'no' : 'yes');
        const identity = {
          rootEventId: event.parentEventId ?? event.id, eventId: event.id, marketId: m.id,
          conditionId: m.conditionId, version: m.version, side, assetId: asset, roundSlug: fast ? event.slug : undefined,
        };
        const target = asset && asset !== opposite && outcome.label?.trim() && (!fast || event.slug)
          && (!event.version || event.version === m.version) ? parseInspectionTarget(identity) : null;
        const p = !outcome.price?.trim() ? NaN : Number(outcome.price);
        return { label: labels[side === 'yes' ? 0 : 1]?.trim() || 'Outcome unavailable', target, probability: p >= 0 && p <= 1 ? p : null };
      });
      const title = m.question || m.groupItemTitle || event.title || 'Question unavailable';
      const detail = m.groupItemTitle && !title.includes(m.groupItemTitle) ? m.groupItemTitle : '';
      const id = event.id + ':' + m.id;
      const date = fast && Number.isFinite(at) ? new Date(at).toUTCString() : '';
      const volume = Number(m.metrics.volumeNum ?? m.metrics.volume ?? NaN);
      lines.set(id, {
        id, label: [title, detail, date].filter(Boolean).join('\n'), status: state, choices, eventTime, closeTime,
        volume: Number.isFinite(volume) && volume >= 0 ? volume : null,
        format: marketFormat(event, m, fast),
        source: { id: event.id, title: event.title || event.slug || root.title || 'Event unavailable' },
        release: Number.isFinite(instant(event.schedule.startTime)) && event.tags.some(t => releaseTags.some(tag => tag === t.slug)),
      });
    }
  }
  return {
    id: fixture ? root.parentEventId ?? root.id : root.id,
    title: root.title || root.slug || 'Event unavailable', image: root.image || root.icon,
    fixture, expandedSource, failed: false, lines: [...lines.values()],
  } satisfies SearchGroup;
}

/** Calendar pages contain complete SDK events. Reuse the same contract
 * identities and side validation without collapsing independent fixtures. */
export function calendarGroup(event: Match, scope: SearchScope, now: Date, topic?: string) {
  if (!inScope(event, scope, topic)) return null;
  const group = groupLines({ root: event, events: [event], fixture: sport(event) },
    { text: '', scope, shortcut: null }, searchTerms(''), now);
  return { ...group, id: event.id };
}

export function mergeSearchGroups(previous: SearchGroup[], incoming: SearchGroup[]) {
  const groups = new Map(previous.map(group => [group.id, group]));
  for (const group of incoming) {
    const old = groups.get(group.id);
    // A completed fixture read supersedes partial hits, including stale
    // prices which no longer pass the user's criteria.
    if (group.expandedSource && !group.failed) {
      if (group.lines.length) groups.set(group.id, group);
      else groups.delete(group.id);
      continue;
    }
    if (old?.expandedSource && !old.failed) continue;
    if (!old) groups.set(group.id, group);
    else {
      const lines = new Map(old.lines.map(line => [line.id, line]));
      for (const line of group.lines) lines.set(line.id, line);
      groups.set(group.id, { ...group, lines: [...lines.values()], expandedSource: old.expandedSource || group.expandedSource });
    }
  }
  return [...groups.values()];
}

async function rawFamily(id: string, criteria: SearchCriteria, signal: AbortSignal, now: Date) {
  const { root, children } = await matchDetails({ id }, undefined, signal);
  if (root.id !== id || root.parentEventId) throw Error('Could not verify fixture');
  return groupLines({ root, events: [root, ...children], fixture: true }, criteria, searchTerms(criteria.text), now, true);
}

export async function searchFamily(id: string, criteria: SearchCriteria, signal: AbortSignal, now = new Date()) {
  const group = await rawFamily(id, criteria, signal, now);
  if (!criteria.finder) return group;
  const matches = await findMarkets([group], criteria.finder, now.getTime(), signal);
  return matches[0] ?? { ...group, lines: [] };
}

export async function searchPage(criteria: SearchCriteria, cursor: SearchCursor, signal: AbortSignal, now = new Date()) {
  const { scope, shortcut, text, finder } = criteria;
  const terms = searchTerms(text);
  const pageSize = 8;
  const tagSlug = scopeTag(scope, criteria.topic);
  const typed = !!text.trim();
  // Text search ranks current windows and omits older rounds. Request the
  // UTC start window directly, then verify the exact duration, date and side.
  const dated = terms.date && (terms.interval || terms.time) && !terms.priceTarget;
  const start = dated ? Date.parse(terms.date + 'T' + (terms.time ?? '00:00') + ':00Z') : NaN;
  if (dated && !Number.isFinite(start)) return { groups: [], cursor: undefined };
  const asset = terms.words.find(w => ['bitcoin', 'ethereum', 'solana', 'xrp'].includes(w));
  // The SDK search and event endpoints own their own opaque cursors. Text
  // searches retain settled children even if the parent game is still open.
  const page = dated
    ? await listCatalogEvents({
        cursor, pageSize: 30, tagSlug: asset ?? 'crypto', closed: 'any',
        startTimeMin: new Date(start), startTimeMax: new Date(start + (terms.time ? 60_000 : 86_400_000)),
      }, { signal }).firstPage()
    : typed
    ? await searchCatalog(terms.sdkQuery, { cursor, signal, pageSize, closed: 'any', retainFixtureHits: true })
    : await listCatalogEvents({
        cursor, pageSize, tagSlug, order: finder?.sort === 'soon' ? 'endDate' : finder ? 'volume' : 'volume24hr',
        ascending: finder?.sort === 'soon',
        closed: shortcut === 'Settled' || finder?.status === 'resolved' ? 'any' :
          finder?.status === 'pending' || finder?.status === 'all' ? 'any' : false,
        live: (shortcut === 'Live' || finder?.status === 'live') && scope === 'Sports' ? true : undefined,
      }, { signal }).firstPage();
  signal.throwIfAborted?.();
  const hits = 'events' in page ? page.events : page.items;
  const byId = new Map(hits.map(hit => [hit.id, hit]));
  const sources = new Map<string, Source>();
  for (const event of hits) {
    const fixture = sport(event);
    const id = fixture ? event.parentEventId ?? event.id : event.id;
    const root = byId.get(id) ?? event;
    if ((typed || !tagSlug) && !inScope(root, scope, criteria.topic) && !inScope(event, scope, criteria.topic)) continue;
    const group = sources.get(id) ?? { root, events: [], fixture };
    group.events.push(event);
    sources.set(id, group);
  }

  // Most searches need just the SDK page. Only prop-specific requests need
  // the family up front. Other fixtures are hydrated on View markets.
  const groups = await Promise.all([...sources.entries()].map(async ([id, source]): Promise<SearchGroup> => {
    const group = groupLines(source, criteria, terms, now);
    // Missing batch results must not hide a direct SDK hit or force another
    // request for every missing family. The row offers its own retry.
    if (typed && source.fixture && source.root.id !== id) return { ...group, failed: true };
    if (!source.fixture || !terms.lineQuery) return group;
    try {
      const family = await rawFamily(id, criteria, signal, now);
      return family;
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
      return { ...group, failed: true };
    }
  }));
  signal.throwIfAborted?.();
  const limited = !!page.limitReached || (page.hasMore && (!page.nextCursor || page.nextCursor === cursor));
  return {
    groups: finder ? await findMarkets(groups, finder, now.getTime(), signal) : groups.filter(g => g.failed || g.lines.length),
    limited, cursor: page.hasMore && !limited ? page.nextCursor : undefined,
  };
}
