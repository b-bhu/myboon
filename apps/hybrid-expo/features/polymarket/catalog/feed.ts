import { sportForMarketSlug } from '../polymarket.navigation';
import type { FeedItem, FeedItemMatch, FeedOutcome, FeedResponse, FeedTeam } from '../polymarket.types';
import { client, protocolVersions } from './client';
import { discoveryFilters as filters, leagueTags, type PredictionCategory } from './config';
import { assetId, fixtures, kickoff, label, open, sortMoneylines, type Market, type Match, type Side } from './model';
import { categoryFor, fixtureStart, rankPreviews, uniquePreviews, verifiedScore, verifiedSportsStatus, type Preview, type PreviewSide } from './discoverHome';
import { searchRoots } from './discovery';
import { isFastRound } from './rounds';

function outcome(m: Market, side: Side, name = m.outcomes[side].label) {
  const id = assetId(m, side);
  const raw = m.outcomes[side].price;
  const price = Number(raw);
  if (!m.conditionId || !id || !name || raw == null || !Number.isFinite(price) || price < 0 || price > 1) return null;
  return { label: name, price, conditionId: m.conditionId, clobTokenIds: [id] };
}

// A two-team line is one contract. A three-way result uses the Yes asset
// of each contract, including Draw. Never display half a fixture at a page edge.
function moneylineSides(lines: Market[]): [Market, Side, string][] {
  if (!lines.length || lines.some(m => m.sports.sportsMarketType !== 'moneyline')) return [];
  const single = lines.length === 1;
  if (single && Object.values(lines[0].outcomes).some(s => /^(yes|no)$/i.test(s.label))) return [];
  if (!single && (lines.length !== 3 || !lines.some(m => label(m) === 'Draw') ||
      new Set(lines.map(m => m.conditionId)).size !== lines.length ||
      !lines.every(m => m.groupItemTitle && m.outcomes.yes.label === 'Yes' && m.outcomes.no.label === 'No'))) return [];
  return single
    ? [[lines[0], 'yes', lines[0].outcomes.yes.label], [lines[0], 'no', lines[0].outcomes.no.label]]
    : lines.map(m => [m, 'yes', label(m)]);
}

export function moneylineOutcomes(lines: Market[]): FeedOutcome[] {
  const sides = moneylineSides(lines).map(([m, side, name]) => outcome(m, side, name));
  const valid = sides.filter(s => s !== null);
  if (new Set(valid.map(s => s.label)).size !== sides.length ||
      new Set(valid.map(s => s.clobTokenIds[0])).size !== sides.length) return [];
  return valid;
}

function visible(m: Market) {
  return open(m) && !filters.blockedSlugs.some(term => m.slug?.includes(term))
    && !['proposed', 'resolved'].includes(m.resolution.umaResolutionStatus ?? '');
}

// Fetch only the markets needed for a card. A full NBA event can contain
// hundreds of player props, and an election can contain inactive candidates.
const tagIds = new Map<string, number>();

async function marketPage(tag: string, sports = false) {
  const tagId = tagIds.get(tag) ?? Number((await client.fetchTag({ slug: tag })).id);
  if (!Number.isSafeInteger(tagId) || tagId <= 0) throw Error('Invalid Polymarket tag');
  tagIds.set(tag, tagId);
  const now = Date.now();
  const day = 86_400_000;
  const { items } = await client.listMarkets({
    tagId, closed: false, version: protocolVersions(), pageSize: sports ? 48 : 24,
    ...(sports ? {
      sportsMarketTypes: ['moneyline'], order: 'endDate', ascending: true,
      endDateMin: new Date(now - day), endDateMax: new Date(now + filters.windowDays * day),
    } : { order: 'volume24hr', ascending: false, endDateMin: new Date(now) }),
  }).firstPage();
  return items;
}

async function matches({ code, limit, liveHours }: typeof filters.leagues[number]): Promise<FeedItemMatch[]> {
  const tag = leagueTags.get(code);
  if (!tag) throw Error('Unknown league: ' + code);
  const markets = await marketPage(tag, true);
  const now = Date.now();
  const rows: FeedItemMatch[] = [];
  for (const { slug, title, start, lines } of fixtures(markets, [])) {
    const sport = sportForMarketSlug(slug);
    if (!sport || !slug.startsWith(code + '-') || !Number.isFinite(start) ||
        start + liveHours * 3_600_000 <= now || !lines.every(visible)) continue;
    const outcomes = moneylineOutcomes(lines);
    // Match the existing finished-game cutoff when settlement flags lag the final score.
    if (!outcomes.length || (start <= now && outcomes.some(o => o.price >= 0.995))) continue;
    const first = lines[0];
    rows.push({
      type: 'match', slug, title, category: 'Sports', sport, tags: [tag], active: true,
      status: start <= now ? 'live' : 'upcoming', gameStartTime: new Date(start).toISOString(),
      startDate: first.state.startDate ?? null, endDate: first.state.endDate ?? null,
      image: first.image ?? null, teams: [], outcomes,
      volume: lines.reduce((sum, m) => sum + Number(m.metrics.volume24hr ?? 0), 0),
    });
  }
  const results = rows.slice(0, limit);
  if (results.length) await addTeamLogos(results, code).catch(() => undefined);
  return results;
}

function predictions(markets: Market[], category: PredictionCategory, tag?: string): FeedItem[] {
  const seen = new Set<string>();
  return markets.flatMap((m): FeedItem[] => {
    if (!visible(m) || !m.slug || !m.question || sportForMarketSlug(m.slug) || m.sports.sportsMarketType
        || kickoff(m.state.endDate) <= Date.now()
        || m.outcomes.yes.label !== 'Yes' || m.outcomes.no.label !== 'No') return [];
    const yes = outcome(m, 'yes');
    const no = outcome(m, 'no');
    if (!yes || !no || yes.clobTokenIds[0] === no.clobTokenIds[0]) return [];
    // Only the most active question per event occupies a slot in this category.
    const eventId = m.events[0]?.id;
    if (eventId && seen.has(eventId)) return [];
    if (eventId) seen.add(eventId);
    return [{
      type: 'binary', slug: m.slug, title: m.question, category, tags: tag ? [tag] : [],
      status: 'n/a', active: true, image: m.image ?? null, endDate: m.state.endDate ?? null,
      volume: Number(m.metrics.volume24hr ?? 0), price: yes.price, outcomes: [yes, no],
      clobTokenIds: [yes.clobTokenIds[0], no.clobTokenIds[0]],
    }];
  });
}

async function pinned(): Promise<FeedItem[]> {
  const { items } = await client.listMarkets({
    slug: filters.pins.map(p => p.slug), closed: false, version: protocolVersions(),
  }).firstPage();
  return filters.pins.flatMap(pin => predictions(items.filter(m => m.slug === pin.slug), pin.category));
}

async function addTeamLogos(games: FeedItemMatch[], league: string) {
  const name = [...new Set(games.flatMap(g => g.outcomes.map(o => o.label)).filter(n => n !== 'Draw'))];
  const { items: teams } = await client.listTeams({ name, league: [league], pageSize: 100 }).firstPage();
  for (const game of games) {
    const matched = game.outcomes.filter(o => o.label !== 'Draw').flatMap((o): FeedTeam[] => {
      const t = teams.find(team => team.name === o.label && team.league === league);
      return t ? [{
        name: o.label, logo: t.logo ?? null, color: t.color ?? null, ordering: t.ordering ?? null,
        alias: t.alias ?? null, abbreviation: t.abbreviation ?? null,
      }] : [];
    });
    // The UI falls back to array position. Never put a crest on the other team.
    if (matched.length === 2) game.teams = matched;
  }
}

export async function fetchFeaturedMarkets(): Promise<FeedResponse> {
  const pages = await Promise.allSettled([
    ...(filters.pins.length ? [pinned()] : []),
    ...filters.leagues.map(matches),
    ...filters.categories.map(async f => predictions(await marketPage(f.tag), f.category, f.tag)),
  ]);
  const items = new Map<string, FeedItem>();
  const counts = new Map<string, number>();
  let remaining = 80; // Existing live-price batch capacity, one asset per displayed outcome.
  for (const page of pages) {
    if (page.status !== 'fulfilled') continue;
    for (const item of page.value) {
      if (items.has(item.slug) || item.outcomes.length > remaining) continue;
      const count = counts.get(item.category) ?? 0;
      const category = filters.categories.find(c => c.category === item.category);
      if (category && count >= category.limit) continue;
      remaining -= item.outcomes.length;
      items.set(item.slug, item);
      counts.set(item.category, count + 1);
    }
  }
  if (!items.size && pages.some(p => p.status === 'rejected')) throw Error('Discovery unavailable');
  const results = [...items.values()];
  return { items: results, categories: [...counts.keys()] };
}

// Unlike market references, SDK events include the fixture's verified play
// state, sibling contracts, root identity, tags and aggregate volume.
export const previewSources = [
  ...filters.leagues.map(({ code, limit }) => ({ tag: leagueTags.get(code)!, sports: true, limit })),
  { tag: 'sports', sports: true, limit: 4 },
  ...filters.categories.map(({ tag, limit }) => ({ tag, sports: false, limit })),
];

function numeric(value: unknown) {
  if (value == null || String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function volume(event: Match, lines: Market[]) {
  const total = numeric(event.metrics.volume24hr);
  if (total !== null) return total;
  const byCondition = new Map<string, number>();
  for (const m of lines) {
    const v = numeric(m.metrics.volume24hr);
    if (m.conditionId && v !== null) byCondition.set(m.conditionId, v);
  }
  return byCondition.size ? [...byCondition.values()].reduce((a, b) => a + b, 0) : null;
}

function previewSides(event: Match, sides: [Market, Side, string][]): PreviewSide[] {
  const outcomes: PreviewSide[] = [];
  for (const [market, side, name] of sides) {
    const asset = assetId(market, side);
    if (!name || !asset || !market.conditionId || outcomes.some(o => o.asset === asset || o.label === name)) return [];
    const price = numeric(market.outcomes[side].price);
    const team = name === 'Draw' ? undefined : event.sports.teams.find(t =>
      t.name?.trim().toLowerCase() === name.trim().toLowerCase());
    outcomes.push({ label: name, asset, price: price !== null && price <= 1 ? price : null, logo: team?.logo ?? undefined });
  }
  return outcomes;
}

export function previewFor(event: Match, now: number, source?: string): Preview | null {
  if (!event.id || !event.state.active || event.state.closed !== false || event.state.archived || event.state.ended || isFastRound(event)) return null;
  const lines = event.markets.filter(m => visible(m) && m.state.closedTime == null
    && m.resolution.resolutionStatus !== 'resolved' && !m.resolution.umaResolutionStatus);
  const moneylines = [...new Map(lines.filter(m => m.sports.sportsMarketType === 'moneyline')
    .map(m => [m.conditionId, m])).values()];
  if (moneylines.length) {
    const slug = event.slug;
    if (!slug || !event.title || event.parentEventId) return null;
    const sport = event.sports.sport?.sport || sportForMarketSlug(slug);
    if (!sport) return null;
    sortMoneylines(moneylines, event.title);
    const outcomes = previewSides(event, moneylineSides(moneylines));
    if (!outcomes.length) return null;
    return {
      id: event.id, type: 'match', title: event.title, slug, sport, category: 'Sports',
      status: verifiedSportsStatus(event, now), start: fixtureStart(event), verifiedAt: now,
      score: verifiedScore(event.sports.score), period: event.sports.period || undefined,
      volume: volume(event, lines), outcomes,
      inspectFixture: !sportForMarketSlug(slug) || outcomes.some(o => o.price === null) ||
        moneylines.length !== event.markets.filter(m => m.sports.sportsMarketType === 'moneyline').length,
    };
  }
  const eventEnd = kickoff(event.schedule.endDate);
  if (event.sports.sport || event.tags.some(tag => tag.slug === 'sports') ||
      lines.some(m => m.sports.sportsMarketType) || eventEnd <= now) return null;
  const category = categoryFor([...event.tags.map(t => t.slug ?? ''), source ?? '']);
  const questions = lines.filter(m => m.question && m.slug && !(kickoff(m.state.endDate) <= now)
    && ['Yes', 'No'].every(label => [m.outcomes.yes.label, m.outcomes.no.label].includes(label)))
    .sort((a, b) => (numeric(b.metrics.volume24hr) ?? -1) - (numeric(a.metrics.volume24hr) ?? -1)
      || a.id.localeCompare(b.id));
  for (const m of questions) {
    const reversed = m.outcomes.yes.label === 'No';
    const outcomes = previewSides(event, [[m, reversed ? 'no' : 'yes', 'Yes'], [m, reversed ? 'yes' : 'no', 'No']]);
    if (!outcomes.length || !m.conditionId || !m.version) continue;
    // A preview can stay mounted past either deadline. Use the same cutoff
    // as binary detail even before the next catalog refresh arrives.
    const deadlines = [eventEnd, kickoff(m.state.endDate)].filter(Number.isFinite);
    return {
      id: event.id, type: 'binary', title: m.question!, slug: m.slug!, category,
      volume: volume(event, questions), image: m.image || event.image || undefined,
      endDate: deadlines.length ? new Date(Math.min(...deadlines)).toISOString() : undefined, outcomes,
      inspectQuestion: event.parentEventId || event.markets.length !== 1
        ? { questionId: m.id, conditionId: m.conditionId, version: m.version } : undefined,
    };
  }
  return null;
}

export type TrendingCursor = NonNullable<Parameters<typeof client.listEvents>[0]>['cursor'];

async function previewPage(tagSlug?: string, cursor?: TrendingCursor, signal?: AbortSignal) {
  const { items, hasMore, nextCursor } = await client.listEvents({
    version: protocolVersions(), closed: false, tagSlug, cursor,
    order: 'volume24hr', ascending: false, pageSize: tagSlug ? 12 : 24,
  }, { signal }).firstPage();
  const events = await searchRoots(items, false, undefined, async ids =>
    (await client.listEvents({
      ids, closed: false, version: protocolVersions(), pageSize: ids.length,
    }, { signal }).firstPage()).items);
  const now = Date.now();
  return {
    items: uniquePreviews(events.flatMap(event => previewFor(event, now, tagSlug) ?? [])),
    nextCursor: hasMore && nextCursor && nextCursor !== cursor ? nextCursor : undefined,
  };
}

// First page per source only. No preview limits or implicit drains in Trending.
export async function fetchPreviewSource(source: typeof previewSources[number], signal?: AbortSignal) {
  const page = await previewPage(source.tag, undefined, signal);
  const matching = page.items.filter(item => source.sports ? item.type === 'match' : item.type === 'binary');
  // The SDK aggregate may be absent. Apply the contract fallback before
  // taking the preview slice. Unknown volume can still populate a fixture list.
  return [...rankPreviews(matching), ...matching.filter(item => item.volume === null)].slice(0, source.limit);
}

export function fetchTrendingPage(cursor?: TrendingCursor, signal?: AbortSignal) {
  return previewPage(undefined, cursor, signal);
}
