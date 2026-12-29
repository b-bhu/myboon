import type { Orderbook } from '../polymarket.types';
import { fetchOrderbooks } from './reads';
import type { Market, Match } from './model';
import type { SearchGroup, SearchLine } from './universalSearch';

export const finderOptions = {
  status: { open: 'Open', live: 'Live now', pending: 'Awaiting result', resolved: 'Settled', all: 'All statuses' },
  format: { all: 'All formats', binary: 'Yes or No', multi: 'Multiple sides', fast: 'Up or Down', range: 'Numerical ranges' },
  window: { all: 'Any time', today: 'Today', tomorrow: 'Tomorrow', dates: 'Date range', weekend: 'This weekend',
    '48h': 'Next 48 hours', week: 'Next 7 days', releases: 'Upcoming releases' },
  probability: { all: 'Any chance', low: 'Below 25%', middle: '25% to 75%', high: 'Above 75%' },
  volume: { all: 'Any volume', '100000': '$100K+', '500000': '$500K+', '1000000': '$1M+', '5000000': '$5M+' },
  depth: { all: 'Any depth', '20': '20+ shares', '50': '50+ shares', '100': '100+ shares' },
  spread: { all: 'Any spread', '2': '2¢ or less', '5': '5¢ or less', '10': '10¢ or less' },
  sort: { rank: 'Best match', volume: 'Volume', soon: 'Closing soon', liquidity: 'Ask depth', tight: 'Tightest spread', chance: 'Highest chance' },
} as const;
export type FilterKey = keyof typeof finderOptions;
export const milestones = { all: 'Next milestone', event: 'Event time', close: 'Trading closes', result: 'Expected result' } as const;
export type Milestone = keyof typeof milestones;
export type Finder = { [K in FilterKey]: keyof typeof finderOptions[K] } & { from: string; to: string };
export const defaults = (allMarkets = false): Finder => ({
  status: allMarkets ? 'open' : 'all', format: 'all', window: 'all', probability: 'all',
  volume: 'all', depth: 'all', spread: 'all', sort: allMarkets ? 'volume' : 'rank', from: '', to: '',
});

const day = 86_400_000;
function dateOnly(value: string) {
  const t = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}
export function validDates(f: Finder) {
  return f.window !== 'dates' || (dateOnly(f.from) && dateOnly(f.to) && f.from <= f.to);
}

/** UTC, lower bound inclusive and upper bound exclusive. */
export function periodBounds(f: Finder, now: number): [number, number] {
  if (f.window === 'all' || f.window === 'releases') return [now, Infinity];
  const today = Math.floor(now / day) * day;
  if (f.window === 'dates') return validDates(f) ? [Date.parse(f.from), Date.parse(f.to) + day] : [NaN, NaN];
  if (f.window === '48h' || f.window === 'week') return [now, now + (f.window === '48h' ? 2 : 7) * day];
  if (f.window === 'weekend') {
    const saturday = today + (6 - (new Date(now).getUTCDay() || 7)) * day;
    return [saturday, saturday + 2 * day];
  }
  const begin = today + (f.window === 'tomorrow' ? day : 0);
  return [begin, begin + day];
}

export function inPeriod(line: SearchLine, f: Finder, now: number) {
  if (f.window === 'all') return true;
  if (f.window === 'releases') return line.release && isOpen(line) && line.eventTime >= now;
  const at = f.window === '48h' || !Number.isFinite(line.eventTime) ? line.closeTime : line.eventTime;
  const [from, until] = periodBounds(f, now);
  return at >= from && at < until;
}

export function marketFormat(event: Match, m: Market, fast: boolean): Finder['format'] {
  if (fast) return 'fast';
  if (event.markets.some(line => /\d[\d,.]*\s*(?:[-–—]|to|and)\s*\$?\d/i.test(line.groupItemTitle ?? '') ||
    /\bbetween\s+\$?[\d,.]+\s+and\s+\$?\d/i.test(line.question ?? ''))) return 'range';
  if (event.trading.negRisk || (m.sports.sportsMarketType === 'moneyline' && event.markets.filter(line =>
    line.sports.sportsMarketType === 'moneyline').length > 1)) return 'multi';
  const labels = [m.outcomes.yes.label, m.outcomes.no.label].map(label => label?.toLowerCase());
  return labels.includes('yes') && labels.includes('no') ? 'binary' : 'multi';
}

type Choice = SearchLine['choices'][number];
function isOpen(line: SearchLine) {
  return ['Live', 'Upcoming', 'Open'].includes(line.status);
}
function matches(line: SearchLine, f: Finder, now: number) {
  if (f.format !== 'all' && line.format !== f.format) return false;
  if (f.status === 'live' && line.status !== 'Live' || f.status === 'resolved' && line.status !== 'Settled' ||
    f.status === 'pending' && line.status !== 'Closed' || f.status === 'open' && !isOpen(line)) return false;
  if (f.volume !== 'all' && (line.volume === null || line.volume < Number(f.volume))) return false;
  return inPeriod(line, f, now);
}

function chanceMatches(choice: Choice, line: SearchLine, filter: Finder['probability']) {
  if (filter === 'all') return true;
  const p = choice.probability;
  if (!isOpen(line) || p == null || !choice.target) return false;
  return filter === 'low' ? p < 0.25 : filter === 'high' ? p > 0.75 : p >= 0.25 && p <= 0.75;
}

/** An absolute spread hides crossed books. Recompute it from both sides of
 * the same uncached SDK book and never add shares from deeper asks. */
export function offer(choice: Choice, book?: Orderbook) {
  const target = choice.target;
  if (!book || !target || book.assetId !== target.assetId ||
    book.conditionId?.toLowerCase() !== target.conditionId.toLowerCase() || !book.asks.length) return;
  const ask = Math.min(...book.asks.map(level => level.price));
  const bid = book.bids.length ? Math.max(...book.bids.map(level => level.price)) : null;
  if (!(ask > 0 && ask < 1) || (bid !== null && !(bid > 0 && bid < ask))) return;
  const depth = book.asks.reduce((sum, level) => sum + (level.price === ask ? level.size : 0), 0);
  if (!Number.isFinite(depth) || depth <= 0) return;
  return { ask, depth, spread: bid === null ? null : Number(((ask - bid) * 100).toFixed(8)) };
}

export function needsBooks(f: Finder) {
  return f.depth !== 'all' || f.spread !== 'all' || f.sort === 'liquidity' || f.sort === 'tight';
}

function score(line: SearchLine, choice: Choice, sort: Finder['sort']) {
  switch (sort) {
    case 'volume': return -(line.volume ?? -1);
    case 'chance': return -(isOpen(line) ? choice?.probability ?? -1 : -1);
    case 'soon': return Number.isFinite(line.closeTime) ? line.closeTime : Infinity;
    case 'liquidity': return -(choice?.quote?.depth ?? -1);
    case 'tight': return choice?.quote?.spread ?? Infinity;
    default: return 0;
  }
}

/** Re-sort the combined set after each page. Best match keeps SDK rank. */
export function orderGroups(groups: SearchGroup[], sort: Finder['sort']) {
  if (sort === 'rank') return groups;
  const compare = (a?: SearchLine, b?: SearchLine) =>
    (a ? score(a, a.choices[0], sort) : Infinity) - (b ? score(b, b.choices[0], sort) : Infinity);
  return groups.map(group => ({
    ...group, lines: group.lines.map(line => ({
      ...line, choices: [...line.choices].sort((a, b) => score(line, a, sort) - score(line, b, sort) ||
        (a.target?.assetId ?? a.label).localeCompare(b.target?.assetId ?? b.label)),
    })).sort((a, b) => compare(a, b) || a.id.localeCompare(b.id)),
  })).sort((a, b) => compare(a.lines[0], b.lines[0]) || a.id.localeCompare(b.id));
}

export async function findMarkets(groups: SearchGroup[], f: Finder, now: number, signal: AbortSignal) {
  const candidates = groups.map(group => ({
    ...group, lines: group.lines.filter(line => matches(line, f, now)).map(line => ({
      ...line, choices: line.choices.filter(choice => chanceMatches(choice, line, f.probability)),
    })).filter(line => line.choices.length),
  }));
  if (needsBooks(f)) {
    const ids = new Set<string>();
    for (const g of candidates) for (const line of g.lines) if (isOpen(line)) {
      for (const side of line.choices) if (side.target) ids.add(side.target.assetId);
    }
    const books: Record<string, Orderbook> = {};
    const assets = [...ids];
    for (let i = 0; i < assets.length; i += 50) {
      signal.throwIfAborted?.();
      Object.assign(books, await fetchOrderbooks(assets.slice(i, i + 50), undefined, signal));
    }
    for (const group of candidates) {
      group.lines = group.lines.flatMap(line => {
        const choices = line.choices.flatMap(choice => {
          const quote = choice.target && isOpen(line) ? offer(choice, books[choice.target.assetId]) : undefined;
          if (f.depth !== 'all' && (!quote || quote.depth < Number(f.depth))) return [];
          if (f.spread !== 'all' && (quote?.spread == null || quote.spread > Number(f.spread))) return [];
          return [{ ...choice, quote }];
        });
        return choices.length ? [{ ...line, choices }] : [];
      });
    }
  }
  return orderGroups(candidates.filter(g => g.failed || g.lines.length), f.sort);
}
