import type { FeedItemStatus } from '../polymarket.types';
import { discoveryFilters, type PredictionCategory } from './config';
import { kickoff, type Match } from './model';

export type PreviewSide = {
  label: string;
  asset: string;
  price: number | null;
  logo?: string;
};

type PreviewBase = {
  id: string;
  slug: string;
  title: string;
  volume: number | null;
  outcomes: PreviewSide[];
  endDate?: string;
};

export type FixturePreview = PreviewBase & {
  type: 'match';
  sport: string;
  category: 'Sports';
  start: number;
  status: FeedItemStatus;
  score?: string;
  period?: string;
  verifiedAt: number;
  inspectFixture?: boolean;
};

export type QuestionPreview = PreviewBase & {
  type: 'binary';
  category: PredictionCategory | 'Other';
  image?: string;
  inspectQuestion?: { questionId: string; conditionId: string; version: 'v1' | 'v2' };
};

export type Preview = FixturePreview | QuestionPreview;

const scoreSentinel = /^(missing|placeholder|unknown|tbd|n\/a|na|-)$/i;
const scorePair = /^\d+\s*[-/:]\s*\d+(?:\s*\(\d+\s*[-/:]\s*\d+\))?$/;
const scoreSeries = /^bo\d+$/i;

export function verifiedScore(value?: string | null) {
  const score = value?.trim();
  if (!score) return undefined;
  const kept: string[] = [];
  let sawPair = false;
  let stripped = false;
  for (const segment of score.split('|')) {
    const entries = segment.split(',').map(part => part.trim());
    if (entries.some(part => !part)) return undefined;
    if (entries.some(part => !scorePair.test(part) && !scoreSeries.test(part) && !scoreSentinel.test(part))) {
      return undefined;
    }
    if (entries.length === 1 && scoreSeries.test(entries[0])) {
      kept.push(entries[0]);
      continue;
    }
    const firstPlaceholder = entries.findIndex(part => scoreSentinel.test(part));
    if (firstPlaceholder === -1) {
      if (!entries.every(part => scorePair.test(part))) return undefined;
      kept.push(entries.join(', '));
      sawPair = true;
      continue;
    }
    stripped = true;
    if (entries.slice(firstPlaceholder).some(part => !scoreSentinel.test(part))) continue;
    const leading = entries.slice(0, firstPlaceholder);
    if (!leading.length) continue;
    if (!leading.every(part => scorePair.test(part))) return undefined;
    kept.push(leading.join(', '));
    sawPair = true;
  }
  if (!sawPair) return undefined;
  return stripped ? kept.join('|') : score;
}

export function fixtureStart(event: Match) {
  const line = event.markets.find(m => m.sports.sportsMarketType === 'moneyline' && m.sports.gameStartTime);
  return kickoff(line?.sports.gameStartTime ?? event.schedule.startTime);
}

// No betting price, elapsed time or estimated game length proves a game is in play.
export function confirmedFinish(event: Match, now: number) {
  const status = event.sports.gameStatus?.trim().toLowerCase() ?? '';
  if (/postpon|cancel|abandon|suspend|delay/.test(status)) return false;
  return !!event.state.ended || kickoff(event.schedule.finishedAt) <= now ||
    ['final', 'finished', 'ended', 'ft'].includes(status);
}

export function verifiedSportsStatus(event: Match, now = Date.now()): FeedItemStatus {
  if (event.state.closed || event.state.ended || event.state.archived) return 'closed';
  if (!event.state.active) return 'n/a';
  if (event.state.live === true) return 'live';
  return fixtureStart(event) > now ? 'upcoming' : 'n/a';
}

export function currentStatus(item: FixturePreview, now: number, connected: boolean): FeedItemStatus {
  if (item.status === 'live' && (!connected || now - item.verifiedAt >= 60_000)) return 'n/a';
  if (item.status === 'upcoming' && now >= item.start) return 'n/a';
  return item.status;
}

export function categoryFor(tags: readonly string[]) {
  return discoveryFilters.categories.find(c => tags.includes(c.tag))?.category ?? 'Other';
}

function priority(item: Preview) {
  const i = discoveryFilters.categories.findIndex(f => f.category === item.category);
  return i < 0 ? Infinity : i;
}

export function uniquePreviews(items: Preview[]) {
  const unique = new Map<string, Preview>();
  for (const item of items) {
    const first = unique.get(item.id);
    if (!first || priority(item) < priority(first)) unique.set(item.id, item);
  }
  return [...unique.values()];
}

export function rankPreviews(items: Preview[]) {
  return uniquePreviews(items).filter(item => item.volume !== null)
    .sort((a, b) => b.volume! - a.volume! || a.id.localeCompare(b.id));
}

// Round eligibility is independent of volume. The caller prepends the exact
// current BTC contract, never a synthesized or previous round.
export function discoverHome(items: Preview[], now: number, connected: boolean) {
  const pool = uniquePreviews(items);
  const ranked = rankPreviews(pool);
  const used = new Set<string>();
  const featured: Preview[] = [];
  const fixture = ranked.find(item => item.type === 'match' && currentStatus(item, now, connected) === 'upcoming');
  if (fixture) {
    featured.push(fixture);
    used.add(fixture.id);
  }
  const categories = new Set<string>();
  for (const item of ranked) {
    if (item.type !== 'binary' || categories.has(item.category) || item.category === 'Other') continue;
    featured.push(item);
    used.add(item.id);
    categories.add(item.category);
    if (categories.size === 2) break;
  }
  const games = pool.filter((item): item is FixturePreview => item.type === 'match' && !used.has(item.id))
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const groups = new Map<string, FixturePreview[]>();
  for (const status of ['live', 'upcoming']) {
    for (const game of games) {
      if (currentStatus(game, now, connected) !== status) continue;
      const group = groups.get(game.sport) ?? [];
      if (group.length === 3) continue;
      group.push(game);
      groups.set(game.sport, group);
      used.add(game.id);
    }
  }
  const highlights: QuestionPreview[] = [];
  for (const { category } of discoveryFilters.categories) {
    const pick = ranked.find(item => item.category === category && !used.has(item.id));
    if (pick?.type !== 'binary') continue;
    highlights.push(pick);
    used.add(pick.id);
  }
  const trending = ranked.filter(item => !used.has(item.id) &&
    (item.type !== 'match' || currentStatus(item, now, connected) !== 'n/a')).slice(0, 4);
  return { featured, groups, highlights, trending };
}
