import type { Market, Match, Side } from './model';
import { kickoff } from './model';
import { isFastRound } from './rounds';

const aliases = new Map(Object.entries({
  btc: 'bitcoin', xbt: 'bitcoin', eth: 'ethereum', ether: 'ethereum', sol: 'solana',
  lfc: 'liverpool', liv: 'liverpool', efc: 'everton', eve: 'everton', spurs: 'tottenham', utd: 'united',
  soccer: 'football', spreads: 'spread', handicap: 'spread', moneyline: 'winner', win: 'winner',
  totals: 'total', goals: 'goal', draws: 'draw', gop: 'republican', dems: 'democrat',
  usa: 'us', elections: 'election', above: 'over', below: 'under', higher: 'up', lower: 'down',
  nz: 'zealand', aus: 'australia', nvda: 'nvidia', tech: 'technology', ht: 'halftime',
}));
const ignored = new Set('a an the will is does do on of in at by to for and or fc vs v utc'.split(' '));
const selectors = new Set('over under up down yes no draw winner total team goal match spread halftime'.split(' '));

function terms(raw: string) {
  const text = raw.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/\b(?:[a-z]\.){2,}[a-z]?\.?/g, word => word.replace(/\./g, ''))
    .replace(/\b(?:english )?premier league\b/g, 'epl').replace(/\bchampions league\b/g, 'ucl')
    .replace(/\bu\.s\.(?:a\.)?/g, 'us ').replace(/\b(?:first|1st) half\b/g, 'halftime')
    .replace(/\b(\d{4})-(\d\d)-(\d\d)\b/g, '$1 $2 $3')
    .replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/\b(\d+(?:\.\d+)?)k\b/g, (_, n) => String(Number(n) * 1000))
    .replace(/\b(\d+)[ -]*(min(?:ute)?s?|m|hours?|hrs?|h|days?|d)\b/g, (_, n, unit) =>
      String(Number(n) * (unit[0] === 'h' ? 60 : unit[0] === 'd' ? 1440 : 1)) + 'min')
    .replace(/−/g, '-').replace(/([+-])\s+(?=\d)/g, '$1');
  return (text.match(/[+-]?\d+(?:\.\d+)?(?:min)?|[\p{L}]+/gu) ?? [])
    .filter(word => !ignored.has(word))
    .map(word => aliases.get(word) ?? (/^[+-]?\d+(?:\.\d+)?$/.test(word)
      ? (word.startsWith('+') ? '+' : '') + String(Number(word)) : word));
}

function windowText(event: Match) {
  const start = kickoff(event.schedule.startTime);
  const duration = (kickoff(event.schedule.endDate) - start) / 60_000;
  if (!Number.isFinite(start) || !(duration > 0)) return '';
  const at = new Date(start);
  return [duration + 'min', at.toISOString().slice(0, 10), at.toUTCString()].join(' ');
}

export function searchTerms(query: string) {
  const words = terms(query);
  const directions = new Set(words.filter(w => ['yes', 'no', 'over', 'under', 'up', 'down'].includes(w)));
  const direction = directions.size === 1 ? [...directions][0] : undefined;
  const spread = words.find(word => /^[+-]\d/.test(word));
  const interval = words.find(word => word.endsWith('min') && /^\d/.test(word));
  const date = query.match(/\b\d{4}-\d\d-\d\d\b/)?.[0];
  const time = query.match(/\b\d\d?:\d\d\b/)?.[0]?.padStart(5, '0');
  const priceTarget = /\$\s*\d|\d+k\b|\b(?:above|below)\s*\d/i.test(query);
  // Search the SDK for the entity. Line and outcome vocabulary is often
  // absent from titles, but appears on the exact market inside the family.
  const entity = words.filter(w => !selectors.has(w) && !/^[+-]?\d/.test(w));
  const seed = (interval ? entity[0] : entity.join(' ')) || query.trim();
  const sdkQuery = seed === 'epl' ? 'Premier League' : seed === 'ucl' ? 'Champions League' : seed;
  const lineQuery = words.some(w => selectors.has(w) || /^[+-]?\d/.test(w));
  return { words, direction, spread, interval, sdkQuery, lineQuery, date, time, priceTarget };
}

type Terms = ReturnType<typeof searchTerms>;

/** The SDK often names only the conceding team and line in the question.
 * Resolve the handicap by its named team, never by a fixed outcome index. */
export function searchLabels(market: Market): [string, string] {
  const labels: [string, string] = [market.outcomes.yes.label, market.outcomes.no.label];
  if (!/spread|handicap/i.test(market.sports.sportsMarketType ?? '') || labels.some(l => /[+-]\d/.test(l))) return labels;
  const question = market.question?.split(':').at(-1) || market.groupItemTitle;
  const named = question?.match(/^\s*(.+?)\s*\(([+−-]\d+(?:\.\d+)?)\)\s*$/);
  if (!named) return labels;
  const amount = Number(named[2].replace('−', '-'));
  if (!amount || (market.sports.line != null && Number(market.sports.line) !== amount)) return labels;
  const team = terms(named[1]).filter(w => w !== 'halftime').join(' ');
  const names = labels.map(l => terms(l).join(' '));
  if (!team || !names.includes(team) || names[0] === names[1] || names.some(n => !n || n === 'yes' || n === 'no')) return labels;
  for (const index of [0, 1]) {
    const value = names[index] === team ? amount : -amount;
    labels[index] += ' ' + (value > 0 ? '+' : '') + value;
  }
  return labels;
}

export function matchedSides(input: Terms, root: Match, event: Match, market: Market): Side[] {
  const { words, direction, spread, interval } = input;
  const fast = isFastRound(event);
  const type = market.sports.sportsMarketType ?? '';
  const name = [market.question, market.groupItemTitle, type, market.sports.line].join(' ');
  const teamTotal = /team[ _-]*total/i.test(name);
  const sides: Side[] = ['yes', 'no'];
  if (!words.length) return sides;
  if (interval && (!fast || !windowText(event).startsWith(interval + ' '))) return [];
  if (fast && (input.priceTarget || words.some(w => /^\d{5,}$/.test(w)))) return [];
  if (fast && (input.date || input.time)) {
    const start = kickoff(event.schedule.startTime);
    if (!Number.isFinite(start)) return [];
    const iso = new Date(start).toISOString();
    if ((input.date && input.date !== iso.slice(0, 10)) || (input.time && input.time !== iso.slice(11, 16))) return [];
  }
  if (spread && !/spread|handicap/i.test(name)) return [];
  if (input.lineQuery && /first_half/.test(type) && !words.includes('halftime')) return [];
  if (words.includes('team') && !teamTotal && words.includes('total')) return [];
  if (teamTotal && words.includes('match') && !words.includes('team')) return [];
  if (teamTotal && input.lineQuery) {
    // The question prefix names both teams. Only the suffix identifies
    // whose total this line settles on.
    const team = terms(market.groupItemTitle || market.question?.split(':').at(-1) || '');
    const teams = terms([root.title, ...root.sports.teams.map(t => t.name)].join(' '));
    if (words.some(w => !selectors.has(w) && teams.includes(w) && !team.includes(w))) return [];
  }
  const context = [
    root.title, root.slug?.replace(/-/g, ' '), root.sports.sport?.sport, event.title, event.slug?.replace(/-/g, ' '), event.category, name,
    ...root.sports.teams.flatMap(team => [team.name, team.alias, team.abbreviation]),
    ...event.tags.map(tag => tag.label), fast && windowText(event),
    type.includes('totals') ? teamTotal ? 'team total' : 'match total' : '',
  ].filter(Boolean).join(' ');
  const labels = searchLabels(market).map(terms);
  const available = new Set([...terms(context), ...labels.flat()]);
  if (!words.every((w, i) => available.has(w) || (i === words.length - 1 && /^[a-z]{3,}$/.test(w)
    && [...available].some(t => t.startsWith(w))))) return [];

  if (spread) {
    return sides.filter((_, i) => labels[i].includes(spread) && !words.some(w =>
      labels[1 - i].includes(w) && !labels[i].includes(w) && !/^\d/.test(w)));
  }
  if (direction) {
    const exact = sides.filter((_, i) => labels[i].includes(direction));
    if (exact.length) return exact;
    // A direction can be part of the question ("above $100k?") rather
    // than the side. Never turn that into an implicit Yes.
    if (direction === 'no' || direction === 'yes') return [];
  }
  const named = sides.filter((_, i) => labels[i].some(w => words.includes(w) && !labels[1 - i].includes(w)));
  return named.length === 1 ? named : sides;
}
