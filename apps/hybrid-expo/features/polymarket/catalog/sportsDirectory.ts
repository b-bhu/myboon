import { listCatalogEvents, sports } from './catalog';
import { confirmedFinish, fixtureStart, verifiedSportsStatus } from './discoverHome';
import { assetId, kickoff, type League, type Match, type Market } from './model';
import { parseInspectionTarget } from '../polymarket.navigation';

// These are display aliases for SDK tags, never an inventory allow-list.
// Sport metadata sometimes omits the parent tag (notably NBA and MLB).
const categories = [
  ['Football', 'soccer', ['100350'], ['epl', 'ucl', 'bun', 'lal', 'sea', 'fl1']],
  ['Cricket', 'cricket', ['517'], ['crint', 'ipl']],
  ['Tennis', 'tennis', ['864'], ['atp', 'wta']],
  ['Basketball', 'basketball', ['28'], ['nba', 'wnba', 'cbb', 'cwbb']],
  ['Baseball', 'baseball', ['678'], ['mlb']],
  ['MMA', 'mma', ['279'], ['ufc', 'mma']],
  ['Hockey', 'hockey', ['100088'], ['nhl']],
  ['Rugby', 'rugby', ['102193'], ['rugby']],
  ['Badminton', 'badminton', [], ['badminton']],
  ['Esports', 'esports', ['64'], ['dota2', 'cs2', 'lol']],
  ['American football', 'football', ['450', '100351'], ['nfl', 'cfb', 'ufl']],
  ['Volleyball', 'volleyball', ['102883'], []],
  ['Table tennis', 'table-tennis', ['103767'], []],
  ['Handball', 'handball', ['102897'], []],
  ['Boxing', 'boxing', ['683'], []],
  ['Golf', 'golf', ['100219'], []],
  ['Racing', 'racing', ['434', '102166'], []],
  ['Lacrosse', 'lacrosse', ['102393'], []],
  ['Darts', 'darts', ['101437'], []],
  ['Pickleball', 'pickleball', ['102471'], []],
] as const satisfies readonly (readonly [string, string, readonly string[], readonly string[]])[];

export type Competition = {
  key: string;
  code: string;
  aliases: string[];
  sharedSeries: boolean;
  name: string;
  sport: string;
  seriesId?: number;
  tagId?: number;
  titleTags?: number[];
  image?: string;
};

export function sportName(code: string, tags: string[] = []) {
  return categories.find(([, slug, ids, codes]) =>
    codes.some(c => c === code) || tags.includes(slug) || ids.some(id => tags.includes(id)))?.[0] ?? 'Other sports';
}

function positiveId(value?: string | number | null) {
  const n = Number(value);
  return n > 0 && Number.isSafeInteger(n) ? n : undefined;
}

export function competitionsFrom(leagues: League[]) {
  const result = new Map<string, Competition>();
  for (const league of leagues) {
    const code = league.sport?.trim();
    const seriesId = positiveId(league.series);
    if (!code || (!seriesId && !positiveId(league.id))) continue;
    const key = seriesId ? 'series-' + seriesId : 'league-' + league.id;
    const name = league.name?.trim() || code.toUpperCase();
    const identity = key + ':' + name.toLowerCase();
    const tags = (league.tags ?? '').split(',').map(id => id.trim());
    const sport = sportName(code, tags);
    const ids = tags.filter(id => id !== '1' && id !== '100639'
      && !categories.some(([, , ids]) => ids.some(tag => tag === id)));
    const titleTags = ids.flatMap(id => positiveId(id) ?? []);
    const existing = result.get(identity);
    if (existing) {
      if (!existing.aliases.includes(code)) existing.aliases.push(code);
      existing.titleTags = [...new Set([...(existing.titleTags ?? []), ...titleTags])];
      continue;
    }
    result.set(identity, {
      key, code, name, sport, seriesId, sharedSeries: false, aliases: [code], titleTags,
      tagId: ids.length === 1 ? positiveId(ids[0]) : undefined,
      image: league.image || undefined,
    });
  }
  // Aliases may share a series. Other series contain distinct competitions
  // (e.g. singles and doubles) which must stay independently selectable.
  const seen = new Map<string, Competition>();
  for (const item of result.values()) {
    const other = seen.get(item.key);
    if (other) {
      other.sharedSeries = item.sharedSeries = true;
      other.key = item.key + '-' + other.code;
      item.key += '-' + item.code;
    } else seen.set(item.key, item);
  }
  // An outright may carry the league tag but no series (EPL champion).
  // Tags shared by different competitions cannot establish that identity.
  const counts = new Map<number, number>();
  for (const entry of result.values()) {
    for (const id of entry.titleTags ?? []) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const entry of result.values()) {
    entry.titleTags = entry.titleTags?.filter(id => counts.get(id) === 1);
  }
  return [...result.values()].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

export const readCompetitions = async () => competitionsFrom(await sports());

export function directorySports(directory: Competition[], events: Match[]) {
  const names = new Set([...directory.map(c => c.sport), ...events.map(eventSport)]);
  return [...categories.map(([name]) => name), 'Other sports'].filter(name => names.has(name));
}

export function eventSport(event: Match) {
  const info = event.sports.sport;
  return sportName(info?.sport ?? '', [
    ...(info?.tags?.split(',') ?? []), ...event.tags.flatMap(tag => [tag.slug ?? '', String(tag.id)]),
  ]);
}

export function competitionFor(directory: Competition[], key?: string | null) {
  if (!key) return;
  const candidates = directory.filter(c => c.key === key || c.aliases.includes(key));
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function eventInCompetition(event: Match, competition: Competition) {
  const ids = event.series.map(s => positiveId(s.id));
  const embedded = event.sports.sport;
  if (competition.sharedSeries && (ids.length || embedded)) {
    return !!embedded && competition.aliases.includes(embedded.sport);
  }
  if (competition.seriesId && ids.length) return ids.includes(competition.seriesId);
  if (competition.seriesId && embedded?.series) return positiveId(embedded.series) === competition.seriesId;
  if (embedded) return competition.aliases.includes(embedded.sport);
  return event.tags.some(tag => competition.titleTags?.includes(Number(tag.id)) ??
    (competition.tagId != null && Number(tag.id) === competition.tagId));
}

export const sections = ['Live now', 'Starting soon', 'Results', 'Tournaments'] as const;
export type Section = typeof sections[number];
export type Scope = { competition?: Competition; sport?: string };
type Filters = NonNullable<Parameters<typeof listCatalogEvents>[0]>;
type Cursor = Filters['cursor'];
export type SportsPage = { events: Match[]; cursor?: Cursor; observed: number; limited?: boolean };

export function eligibleFor(event: Match, scope: Scope) {
  if (event.parentEventId || !event.id || !event.title) return false;
  // Exact competition histories also retain archived fixtures. Their
  // sporting status is verified separately from market availability.
  if (scope.competition) return eventInCompetition(event, scope.competition);
  if (event.state.archived) return false;
  return !scope.sport || eventSport(event) === scope.sport;
}

export async function sportsPage(section: Section, scope: Scope, anchor: Date, signal: AbortSignal, cursor?: Cursor): Promise<SportsPage> {
  const { competition, sport } = scope;
  const slug = categories.find(([name]) => name === sport)?.[1];
  const category: Filters = section === 'Tournaments' && competition?.titleTags?.length
    ? { tagIds: competition.titleTags, excludeTagIds: [100639] }
    : competition?.seriesId ? { seriesIds: [competition.seriesId] }
    : competition?.tagId ? { tagIds: [competition.tagId] }
    : { tagSlug: slug ?? (section === 'Tournaments' ? 'sports' : 'games') };
  const query: Filters = section === 'Live now' ? { live: true, closed: false, order: 'startTime', ascending: true }
    : section === 'Starting soon' ? {
      closed: false, order: 'startTime', ascending: true,
      ...(competition ? {} : { startTimeMin: anchor }),
    }
    : section === 'Results' ? { closed: true, order: 'closedTime', ascending: false }
    : { closed: false, order: 'volume24hr', ascending: false };
  const result = await listCatalogEvents({ ...category, ...query, cursor, pageSize: 60 }, { signal }).firstPage();
  if (result.hasMore && !result.limitReached && (!result.nextCursor || cursor === result.nextCursor)) {
    throw Error('Sports page has no continuation');
  }
  return {
    events: result.items.filter(item => eligibleFor(item, scope)), observed: Date.now(),
    cursor: result.hasMore && !result.limitReached ? result.nextCursor : undefined,
    limited: result.limitReached,
  };
}

export function mergeEvents(previous: Match[], next: Match[]) {
  const events = new Map(previous.map(e => [e.id, e]));
  for (const event of next) events.set(event.id, event);
  return [...events.values()];
}

export function sectionFor(event: Match, now: number): Section | 'Schedule' {
  if (!event.markets.some(m => m.sports.sportsMarketType === 'moneyline')) {
    return 'Tournaments';
  }
  const state = verifiedSportsStatus(event, now);
  if (confirmedFinish(event, now)) return 'Results';
  if (state === 'live') return 'Live now';
  if (state === 'upcoming') return 'Starting soon';
  return 'Schedule';
}

export function sectionEvents(events: Match[], section: Section | 'Schedule', now: number, diverse: boolean) {
  const finish = (e: Match) => kickoff(e.schedule.finishedAt ?? e.schedule.closedTime ?? e.schedule.endDate);
  const rows = events.filter(e => sectionFor(e, now) === section);
  if (section !== 'Tournaments') rows.sort((a, b) => {
    const first = section === 'Results' ? -finish(a) : fixtureStart(a);
    const second = section === 'Results' ? -finish(b) : fixtureStart(b);
    return (Number.isFinite(first) ? first : Infinity) - (Number.isFinite(second) ? second : Infinity)
      || a.id.localeCompare(b.id);
  });
  if (!diverse || section === 'Results' || section === 'Tournaments') return rows;
  const sports = new Set<string>();
  const first: Match[] = [];
  const later: Match[] = [];
  for (const row of rows) {
    const sport = eventSport(row);
    (sports.has(sport) ? later : first).push(row);
    sports.add(sport);
  }
  return [...first, ...later];
}

export function tournamentTarget(event: Match, line: Market) {
  const side = line.outcomes.no.label === 'Yes' ? 'no' : 'yes';
  const id = assetId(line, side);
  if (!id || !line.outcomes[side].label || id === assetId(line, side === 'yes' ? 'no' : 'yes')) return null;
  return parseInspectionTarget({
    rootEventId: event.parentEventId ?? event.id, eventId: event.id, marketId: line.id,
    version: line.version, conditionId: line.conditionId, side, assetId: id,
  });
}
