import { searchCatalog, type Match, type Team } from './catalog';
import { client } from './client';

// The preview has exact SDK selections. Keep the primary-contract adapter
// below for the legacy Discover sheet only.
export * from './universalSearch';

export interface PolymarketSearchEvent {
  id: string;
  slug: string;
  detailSlug: string;
  title: string;
  image: string | null;
  active: boolean | null;
  endDate: string | null;
  volume24h: number | null;
  marketCount: number;
  kind: 'sports' | 'prediction';
  outcomes: { label: string; price: number | null }[];
}

export interface PolymarketSearchTag {
  id: string;
  slug: string;
  label: string;
}

export interface PolymarketSearchTeam {
  id: string;
  name: string;
  league: string | null;
  logo: string | null;
  abbreviation: string | null;
  alias: string | null;
}

export interface PolymarketSearchResponse {
  query: string;
  page: number;
  hasMore: boolean;
  events: PolymarketSearchEvent[];
  tags: PolymarketSearchTag[];
  teams: PolymarketSearchTeam[];
}

// Discover routes fixtures by event slug, but its general detail reads a market slug.
function searchEvents(events: Match[]): PolymarketSearchEvent[] {
  return events.flatMap((event): PolymarketSearchEvent[] => {
    const { id, slug, title } = event;
    if (!slug || !title) return [];
    const markets = event.markets.filter(m => !m.state.closed && !m.state.archived && m.state.active !== false);
    const main = markets.find(m => m.slug === slug) ?? markets.find(m => m.slug);
    if (!main?.slug) return [];
    const sports = markets.some(m => m.sports.sportsMarketType)
      || /^(?:epl|ucl|cric|crint|ipl|nba|nfl|nhl|mlb|wnba|f1)-/.test(slug);
    const volume = event.metrics.volume24hr;
    return [{
      id, slug, title,
      detailSlug: main.slug,
      kind: sports ? 'sports' : 'prediction',
      image: event.image ?? event.icon ?? null,
      active: event.state.active ?? null,
      endDate: event.schedule.endDate ?? main.state.endDate ?? null,
      volume24h: volume == null
        ? (markets.reduce((sum, m) => sum + Number(m.metrics.volume24hr ?? 0), 0) || null)
        : Number(volume),
      marketCount: markets.length,
      outcomes: [main.outcomes.yes, main.outcomes.no].map(({ label, price }) => ({
        label, price: price == null ? null : Number(price),
      })),
    }];
  });
}

async function searchTeams(events: Match[], query: string, signal?: AbortSignal) {
  const needle = query.toLowerCase();
  const teams = new Map<string, PolymarketSearchTeam>();
  function add(team: Team) {
    if (!team.name || ![team.name, team.alias, team.abbreviation].some(s => s?.toLowerCase().includes(needle))) return;
    const id = String(team.id);
    teams.set(id, {
      id, name: team.name, league: team.league ?? null, logo: team.logo ?? null,
      abbreviation: team.abbreviation ?? null, alias: team.alias ?? null,
    });
  }
  // Some season markets have named outcomes but no embedded teams.
  const names = new Map<string, Set<string>>();
  for (const event of events) {
    event.sports.teams.forEach(add);
    const league = event.sports.sport?.sport ?? event.slug?.split('-')[0] ?? '';
    const knownLeague = /^(?:epl|ucl|uel|efl|lal|bun|sea|lig|mls|nba|wnba|nfl|nhl|mlb|ipl|cr[a-z]+)$/.test(league);
    if (!knownLeague && !event.sports.sport && !event.tags.some(t => t.slug === 'sports')
      && !event.markets.some(m => m.sports.sportsMarketType)) continue;
    for (const { groupItemTitle: name } of event.markets) {
      if (!name || /^draw\b/i.test(name) || !name.toLowerCase().includes(needle)) continue;
      const hints = names.get(name) ?? new Set<string>();
      if (knownLeague || event.sports.sport) hints.add(league);
      names.set(name, hints);
    }
  }
  for (const team of teams.values()) names.delete(team.name);
  if (names.size && !signal?.aborted) {
    const requested = [...names.keys()].slice(0, 10);
    const page = await client.listTeams({ name: requested, pageSize: 100 }, { signal })
      .firstPage().catch(() => null);
    for (const team of page?.items ?? []) {
      const match = requested.find(name => name.toLowerCase() === team.name?.toLowerCase());
      const hints = match && names.get(match);
      if (hints && (!hints.size || hints.has(team.league?.toLowerCase() ?? ''))) add(team);
    }
  }
  return [...teams.values()].slice(0, 10);
}

export async function fetchPolymarketSearch(query: string, signal?: AbortSignal): Promise<PolymarketSearchResponse> {
  const q = query.trim().replace(/\s+/g, ' ');
  // A stale search must never replace the results of a newer query.
  function checkCancelled() {
    if (signal?.aborted) throw Object.assign(new Error('Search cancelled'), { name: 'AbortError' });
  }
  checkCancelled();
  try {
    const { events, tags, hasMore } = await searchCatalog(q, { closed: false, pageSize: 10, signal });
    const teams = await searchTeams(events, q, signal);
    checkCancelled();
    return {
      query: q, page: 1, hasMore,
      events: searchEvents(events),
      tags: tags.flatMap(({ id, slug, label }) => slug && label ? [{ id, slug, label }] : []),
      teams,
    };
  } catch (error) {
    checkCancelled();
    throw error;
  }
}
