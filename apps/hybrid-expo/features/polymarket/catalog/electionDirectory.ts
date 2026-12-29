import { civicEvents, type CivicEvent } from './civic';
import { client } from './client';
import { listEventChildren } from './family';
import { exclusiveSlate, kickoff, placeholder } from './model';
import { politicalScope } from './politicsHub';
import type { SearchLine } from './universalSearch';

export const electionSorts = ['By date', 'By volume'] as const;

// Classify the office in the source event, never a candidate's current job,
// party or an office mentioned only in a related contract's description.
const offices: [string, RegExp, string[]][] = [
  ['Senate', /\bsenate\b/i, ['senate-elections', 'senate']],
  ['House', /\bhouse of representatives\b|\bUS House\b/i, ['house-elections', 'house-of-representatives', 'house-races']],
  ['Prime minister', /\bprime minister\b/i, ['prime-minister']],
  ['Vice president', /\bvice[ -]president(?:ial)?\b/i, ['vice-president']],
  ['President', /\bpresident(?:ial)?\b/i, ['president']],
  ['Governor', /\bgovernor\b|\bgubernatorial\b/i, ['governor-elections', 'governor-midterms']],
  ['Mayor', /\bmayor(?:al)?\b/i, ['mayoral-election']],
  ['Parliament', /\bparliament(?:ary)?\b|\blok sabha\b/i, ['parliament', 'parliamentary-elections']],
];

function officeFor(row: CivicEvent) {
  const type = offices.find(([, pattern]) => pattern.test(row.event.display.electionType ?? ''));
  if (type) return type[0];
  const title = row.event.title ?? '';
  const named = offices.filter(([name, pattern]) => pattern.test(name === 'President'
    ? title.replace(/\bvice[ -]president(?:ial)?\b/gi, '') : title));
  const matches = named.length ? named : offices.filter(([, , tags]) => tags.some(t => row.tags.has(t)));
  return matches.length === 1 ? matches[0][0] : undefined;
}

// A venue eventDate can be a calendar day. startTime is only a scheduled
// event timestamp. Neither a listing date nor an endDate is a voting date.
export function electionDate(row: CivicEvent) {
  const raw = row.event.schedule.eventDate;
  if (!raw) return null;
  const day = /^\d{4}-\d\d-\d\d$/.test(raw);
  if (!day && !/[T ]\d\d:\d\d.*(?:Z|[+-]\d\d(?::?\d\d)?)$/i.test(raw)) return null;
  const ms = kickoff(day ? raw + 'T00:00:00Z' : raw);
  if (!Number.isFinite(ms) || (day && new Date(ms).toISOString().slice(0, 10) !== raw)) return null;
  return ms;
}

export function electionStatus(line: SearchLine) {
  if (line.status === 'Settled') return 'Resolution confirmed';
  if (line.status === 'Closed') return 'Closed, awaiting resolution';
  return line.status === 'Open' || line.status === 'Live' ? 'Trading' : line.status;
}

export function electionRace(row: CivicEvent) {
  const markets = row.event.markets.filter(m => !placeholder(m) && !!m.question?.trim());
  const byId = new Map(markets.map(m => [row.event.id + ':' + m.id, m]));
  const lines = row.group.lines.map(line => {
    const market = byId.get(line.id);
    const yes = line.choices.find(c => /^yes$/i.test(c.label));
    return { line, name: market?.groupItemTitle?.trim(), yes };
  });
  // A tagged election can contain turnout thresholds, deadlines or runoff
  // props. Only the venue's verified exclusive slate supports a leaderboard.
  const tagged = ['main-election', 'primaries'].some(tag => row.tags.has(tag)) ||
    /\b(?:primary|nomination|presidential|parliamentary)\b/i.test(row.event.display.electionType ?? '');
  const named = /\b(?:election winner|nominee|presidential election|elected governor|mayoral election)\b/i.test(row.group.title);
  const prop = ['midterm-combos', 'midterm-conditionals', 'international-election-props', 'post-election']
    .some(tag => row.tags.has(tag)) ||
    /\b(?:turnout|vote share|seats|margin|ballot|runoff by|threshold)\b/i.test(row.group.title);
  const slate = (tagged || named) && !prop && exclusiveSlate(row.event, markets) &&
    new Set(markets.map(m => m.conditionId?.toLowerCase())).size === markets.length &&
    lines.every(entry => !!entry.name && !!entry.yes?.target &&
      entry.line.choices.some(c => !!c.target && /^no$/i.test(c.label)));
  const rank = (entry: typeof lines[number]) =>
    electionStatus(entry.line) === 'Trading' ? entry.yes?.probability ?? -1 : -2;
  if (slate) lines.sort((a, b) => rank(b) - rank(a));
  const volume = row.event.metrics.volume;
  const value = volume == null || !String(volume).trim() ? NaN : Number(volume);
  const date = electionDate(row);
  const scheduled = lines.find(entry => Number.isFinite(entry.line.eventTime))?.line.eventTime;
  return {
    row, lines, slate, office: officeFor(row), date, scheduled,
    volume: Number.isFinite(value) && value >= 0 ? value : null,
  };
}
export type ElectionRace = ReturnType<typeof electionRace>;

export function electionDirectory(rows: CivicEvent[], country?: string, office?: string,
  sort: typeof electionSorts[number] = 'By date') {
  const unique = new Map(rows.map(row => [row.event.id, row]));
  const scoped = [...unique.values()].filter(row => politicalScope(row, 'Elections', country)).map(electionRace);
  const available = new Set(scoped.flatMap(race => race.office ? [race.office] : []));
  if (office) available.add(office);
  const races = scoped.filter(race => !office || race.office === office);
  races.sort((a, b) => (sort === 'By volume'
    ? (b.volume ?? -1) - (a.volume ?? -1)
    : (a.date ?? Infinity) - (b.date ?? Infinity) || (a.scheduled ?? Infinity) - (b.scheduled ?? Infinity))
    || a.row.event.id.localeCompare(b.row.event.id));
  const spotlight = races.filter(race => race.slate && race.lines.some(entry =>
    electionStatus(entry.line) === 'Trading' && entry.yes?.probability != null))
    .sort((a, b) => (b.volume ?? -1) - (a.volume ?? -1))[0];
  return { races, spotlight, offices: [...available].sort() };
}

export async function readElection(id: string, signal: AbortSignal, sdk = client) {
  const event = await sdk.fetchEvent({ id }, { signal });
  if (event.id !== id || signal.aborted) throw Error('Election changed');
  const row = civicEvents([event], Date.now())[0];
  return row && politicalScope(row, 'Elections') ? row : null;
}

/** Independent props can be children with no election tag of their own. Only
 * follow explicit parent links, never join races on office or similar names. */
export async function electionChildren(parent: CivicEvent, signal: AbortSignal, sdk = client) {
  if (parent.event.parentEventId) return [];
  const children = await listEventChildren(parent.event, sdk, signal);
  return civicEvents([...children.values()], Date.now());
}
