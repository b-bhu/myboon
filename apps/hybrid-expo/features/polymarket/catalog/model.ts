import type { createPublicClient } from '@polymarket/client';
import { isCurrentRound, isFastRound } from './rounds';

type Client = ReturnType<typeof createPublicClient>;
export type Match = Awaited<ReturnType<Client['fetchEvent']>>;
export type Market = Match['markets'][number];
export type Team = Match['sports']['teams'][number];
export type League = Awaited<ReturnType<Client['listSports']>>[number];

export async function collect<T>(pages: AsyncIterable<{ items: T[] }>) {
  const rows: T[] = [];
  for await (const page of pages) rows.push(...page.items);
  return rows;
}

export function kickoff(date?: string | null) {
  // Gamma sends both ISO and PostgreSQL timestamps. Hermes needs an ISO offset.
  return Date.parse(date?.replace(' ', 'T').replace(/\+(\d\d)$/, '+$1:00') ?? '');
}

export function open(m: Market) {
  return m.state.active === true && m.state.closed === false && !m.state.archived
    && m.state.acceptingOrders === true && m.state.enableOrderBook !== false;
}

export type Side = keyof Market['outcomes'];

/** Both IDs can be present, even when the two values differ. Never guess the protocol. */
export function assetId(market: Market, side: Side) {
  const outcome = market.outcomes[side];
  if (market.version === 'v2') return outcome.positionId;
  if (market.version === 'v1') return outcome.tokenId;
  return null;
}

export type EventFamily = {
  root: Match;
  requestedEventId: string;
  children: Match[];
  groups: Map<string, Market[]>;
};

function eventOpen(event: Match, now: Date) {
  if (isFastRound(event)) return isCurrentRound(event, now);
  return event.state.active === true && event.state.closed === false && !event.state.archived;
}

/** Resolve one exact contract. Closed positions still need identity for history. */
export function resolveSelection(family: EventFamily, marketId: string, side: Side, now = new Date()) {
  for (const event of [family.root, ...family.children]) {
    const market = event.markets.find(m => m.id === marketId);
    if (!market) continue;
    const asset = assetId(market, side);
    if (!market.version || !market.conditionId || !asset) return null;
    return {
      rootEventId: family.root.id,
      eventId: event.id,
      marketId: market.id,
      conditionId: market.conditionId,
      version: market.version,
      side,
      label: market.outcomes[side].label,
      marketTitle: label(market),
      assetId: asset,
      available: eventOpen(event, now) && (event === family.root || eventOpen(family.root, now)) && open(market),
    };
  }
  return null;
}

export function label(m: Market) {
  const title = m.groupItemTitle || m.question || 'Market';
  return /^Draw(?: \(|$)/i.test(title) ? 'Draw' : title;
}

export type Fixture = {
  id: string;
  slug: string;
  title: string;
  start: number;
  lines: Market[];
  teams: Team[];
  volume: number;
};

// A refreshed SDK response can reorder markets. Keep team and draw selection
// indices consistent between the feed and the corresponding detail.
export function sortMoneylines(lines: Market[], title: string) {
  const draw = lines.find(m => label(m) === 'Draw');
  // Titles may include a prefix such as "Test Match: Australia vs New Zealand".
  const position = (m: Market) => {
    const index = title.indexOf(label(m));
    return index < 0 ? Infinity : index;
  };
  lines.sort((a, b) => position(a) - position(b) || a.id.localeCompare(b.id));
  if (draw && lines.length === 3) {
    lines.splice(lines.indexOf(draw), 1);
    lines.splice(1, 0, draw);
  }
}

export function fixtures(markets: Market[], teams: Team[]): Fixture[] {
  const result = new Map<string, Fixture>();
  for (const m of markets) {
    const event = m.events[0];
    if (!event || m.sports.sportsMarketType !== 'moneyline') continue;
    let row = result.get(event.id);
    if (!row) {
      row = {
        id: event.id,
        title: event.title || event.slug || 'Match',
        slug: event.slug ?? '',
        start: kickoff(m.sports.gameStartTime ?? m.state.endDate),
        teams,
        lines: [],
        volume: 0,
      };
      result.set(row.id, row);
    }
    if (!row.lines.some((other) => other.id === m.id)) {
      row.lines.push(m);
      row.volume += Number(m.metrics.volume ?? 0);
    }
  }
  for (const row of result.values()) sortMoneylines(row.lines, row.title);
  return Array.from(result.values()).sort((a, b) => a.start - b.start);
}

export function groupName(m: Market, event: Match, root: Match) {
  const type = m.sports.sportsMarketType ?? '';
  if (type === 'moneyline') return 'Winner';
  if (type.includes('corner')) return 'Corners';
  if (type.includes('both_teams_to_score')) return 'Both score';
  if (type.includes('totals')) {
    return type.startsWith('soccer_') || root.sports?.sport?.tags?.split(',').includes('100350')
      ? 'Goals' : 'Totals';
  }
  if (type.includes('spreads')) return 'Handicap';
  if (type === 'soccer_halftime_result') return 'Half-time';
  if (type === 'soccer_first_to_score') return 'First to score';
  if (type === 'soccer_exact_score') return 'Exact score';
  if (type.includes('player') || type.includes('goalscorer')) return 'Players';
  return event.id === root.id
    ? (type ? 'Other' : 'Outcomes')
    : event.title?.replace(root.title ?? '', '').replace(/^\s*-\s*/, '') || 'Other';
}

export function placeholder(m: Market) {
  return !m.sports.sportsMarketType && m.state.negRisk === true
    && m.state.active === false && !m.state.closed && !m.state.closedTime &&
    m.resolution?.resolutionStatus !== 'resolved' && !m.resolution?.umaResolutionStatus;
}

/** Calendar cutoffs and thresholds may overlap. Only a verified negative-risk
 * slate can be presented as exclusive, and only within its own event. */
export function exclusiveSlate(event: Match, markets: Market[]) {
  return event.trading.negRisk === true && !event.trading.cumulativeMarkets &&
    markets.length > 1 && markets.every(m => m.state.negRisk === true &&
      !!m.groupItemTitle?.trim() && !!m.conditionId && !!(m.description || event.description) &&
      !!assetId(m, 'yes') && !!assetId(m, 'no') && assetId(m, 'yes') !== assetId(m, 'no'));
}

export function groupMarkets(root: Match, children: Match[]) {
  const groups = new Map<string, Market[]>();
  const ids = new Set<string>();
  for (const event of [root, ...children]) {
    if (event !== root && event.parentEventId !== root.id) continue;
    for (const m of event.markets) {
      // Inactive negative-risk candidates can still accept orders. Keep them
      // in raw SDK data, and retain paused sports lines and closed results here.
      if (ids.has(m.id) || placeholder(m)) continue;
      ids.add(m.id);
      const group = groupName(m, event, root);
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group)!.push(m);
    }
  }
  return groups;
}
