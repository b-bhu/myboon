import { listCatalogEvents } from './catalog';
import { fixtureStart, verifiedSportsStatus } from './discoverHome';
import { collect, kickoff, type Match } from './model';
import { eligibleFor, type Competition } from './sportsDirectory';

export const competitionTabs = ['Matches', 'Season markets', 'Results'] as const;
export type CompetitionTab = typeof competitionTabs[number];
export type Fixture = {
  event: Match;
  start: number;
  status: 'Live' | 'Scheduled' | 'Postponed' | 'Unconfirmed' | 'Finished';
  finish: number;
};

const pad = (value: number) => String(value).padStart(2, '0');
export function localDay(timestamp: number) {
  const date = new Date(timestamp);
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

export function midnight(value?: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return localDay(date.getTime()) === value ? date : null;
}

// Advance a local calendar day. Across a DST change this can be 23 or 25 hours.
export function shiftDay(day: string, delta: number) {
  const date = midnight(day)!;
  return localDay(date.setDate(date.getDate() + delta));
}

export function dateLabel(day: string, now: number) {
  const today = localDay(now);
  if (day === today) return 'Today';
  if (day === shiftDay(today, 1)) return 'Tomorrow';
  return midnight(day)!.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function fixture(event: Match, now: number): Fixture | null {
  const sport = event.sports;
  if (!sport.gameId && !sport.sportsradarMatchId && !event.markets.some(m =>
    m.sports.sportsMarketType === 'moneyline' || m.sports.gameId ||
    (m.sports.sportsMarketType && (m.sports.gameStartTime || sport.teams.length >= 2)))) return null;
  const primary = fixtureStart(event);
  const start = Number.isFinite(primary) ? primary :
    kickoff(event.markets.find(m => m.sports.gameStartTime)?.sports.gameStartTime);
  const finish = kickoff(event.schedule.finishedAt);
  const status = sport.gameStatus?.trim().toLowerCase() ?? '';
  const verified = verifiedSportsStatus(event, now);
  // A closed or archived contract says nothing about the final whistle.
  const phase: Fixture['status'] = /postpon|cancel|abandon|suspend|delay/.test(status) ? 'Postponed'
    : event.state.ended || finish <= now || ['final', 'finished', 'ended', 'ft'].includes(status) ? 'Finished'
    : !Number.isFinite(start) ? 'Unconfirmed'
    : verified === 'live' ? 'Live'
    : event.state.active && verified !== 'closed' && start > now ? 'Scheduled' : 'Unconfirmed';
  return { event, start, status: phase, finish: Number.isFinite(finish) ? finish : start };
}

export function competitionRows(events: Match[], now: number) {
  const games: Fixture[] = [];
  const titles: Match[] = [];
  const unconfirmed: Fixture[] = [];
  for (const event of new Map(events.map(item => [item.id, item])).values()) {
    if (event.parentEventId) continue;
    const match = fixture(event, now);
    if (!match) {
      if (!event.state.archived && event.markets.some(m => !m.state.archived)) titles.push(event);
    } else if (match.status === 'Postponed' || match.status === 'Unconfirmed') unconfirmed.push(match);
    else games.push(match);
  }
  const startOrder = (a: Fixture, b: Fixture) => (a.start || Infinity) - (b.start || Infinity)
    || a.event.id.localeCompare(b.event.id);
  games.sort(startOrder);
  unconfirmed.sort(startOrder);
  const results = games.filter(g => g.status === 'Finished').sort((a, b) =>
    (b.finish || -Infinity) - (a.finish || -Infinity) || a.event.id.localeCompare(b.event.id));
  return { games, results, titles, unconfirmed };
}

export function competitionSelection(rows: ReturnType<typeof competitionRows>, now: number,
  requestedDate?: string | null, requestedTab?: string | null) {
  const active = rows.games.find(row => row.status === 'Live') ?? rows.games.find(row => row.status === 'Scheduled');
  const explicit = requestedDate && midnight(requestedDate) ? requestedDate : null;
  const date = explicit || localDay(active?.start ?? now);
  const link = requestedTab?.toLowerCase();
  const retainDate = !!explicit && link === 'matches';
  const supported = competitionTabs.filter(tab => tab === 'Matches' ? !!(rows.games.length || rows.unconfirmed.length || retainDate)
    : tab === 'Results' ? rows.results.length > 0 : rows.titles.length > 0);
  const supplied = supported.find(tab => tab.toLowerCase() === link || (tab === 'Season markets' && link === 'season'));
  const tab: CompetitionTab = supplied ?? (explicit && supported.includes('Matches') || active ? 'Matches'
    : rows.results.length ? 'Results' : rows.titles.length ? 'Season markets' : 'Matches');
  return { date, tab, supported };
}

/** The SDK bounds narrow the request. The actual game time is still checked
 * on each root. A prop whose parent isn't on this page never becomes a game. */
export async function readMatchday(
  competition: Competition, day: string, next: boolean, signal: AbortSignal, now = Date.now(),
): Promise<Match[]> {
  const start = midnight(day);
  if (!start) throw Error('Invalid matchday');
  const end = midnight(shiftDay(day, 1))!;
  if (!competition.seriesId && !competition.tagId) return [];
  const events = new Map<string, Match>();
  const seen = new Set<string>();
  const source = listCatalogEvents({
    ...(competition.seriesId ? { seriesIds: [competition.seriesId] } : { tagIds: [competition.tagId!] }),
    startTimeMin: next ? end : start,
    startTimeMax: next ? undefined : new Date(end.getTime() - 1),
    closed: 'any', order: 'startTime', ascending: true, pageSize: 60,
  }, { signal });
  for await (const page of source) {
    if (signal.aborted) throw Error('Cancelled matchday');
    const batch = new Map(page.items.map(e => [e.id, e]));
    const missing = new Set<number>();
    for (const event of page.items) {
      if (event.parentEventId && !batch.has(event.parentEventId) && !seen.has(event.parentEventId)) {
        const id = Number(event.parentEventId);
        if (Number.isSafeInteger(id) && id > 0) missing.add(id);
      }
    }
    if (missing.size) {
      const parents = await collect(listCatalogEvents({ ids: [...missing], closed: 'any', pageSize: missing.size }, { signal }));
      for (const root of parents) if (missing.has(Number(root.id))) batch.set(root.id, root);
    }
    for (const event of batch.values()) {
      seen.add(event.id);
      if (!eligibleFor(event, { competition })) continue;
      const game = fixture(event, now);
      if (!game || !Number.isFinite(game.start)) continue;
      if (next ? game.start < end.getTime() || ['Postponed', 'Unconfirmed'].includes(game.status)
        : game.start < start.getTime() || game.start >= end.getTime()) continue;
      events.set(event.id, event);
    }
    if (next && events.size) break;
    if (page.limitReached) throw Error('Incomplete matchday');
  }
  return [...events.values()].sort((a, b) => fixture(a, now)!.start - fixture(b, now)!.start);
}
