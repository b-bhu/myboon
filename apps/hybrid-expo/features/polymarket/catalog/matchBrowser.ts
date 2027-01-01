import type { PolymarketInspectionTarget as Target } from '../polymarket.navigation';
import { questionDetail, type BinaryDetail } from './details';
import { confirmedFinish } from './discoverHome';
import { matchDetails } from './family';
import { label, open, resolveSelection, sortMoneylines, type EventFamily, type Market, type Match } from './model';
import { matchedSides, searchLabels, searchTerms } from './searchTerms';
import { isFastRound } from './rounds';

export type FixtureRequest = { slug?: string; id?: string; target?: Target };
export type PublicStatus = 'Open' | 'Live' | 'Suspended' | 'Closed' | 'Resolved' | 'Unknown' | 'Upcoming';
export type FixtureLine = {
  id: string; group: string; category: string; label: string; detail: BinaryDetail; market: Market; event: Match;
  publicStatus: PublicStatus;
};

export function publicMarketStatus(root: Match, event: Match, market: Market, now: number, closeTime = NaN): PublicStatus {
  const { state, resolution } = market;
  const events = [root, event];
  if (resolution.resolutionStatus === 'resolved' || ['resolved', 'settled'].includes(resolution.umaResolutionStatus ?? '')) {
    return 'Resolved';
  }
  if (state.closed === true || state.closedTime || closeTime <= now ||
      events.some(e => e.state.ended || e.state.closed === true || confirmedFinish(e, now))) return 'Closed';
  if (state.acceptingOrders === false || state.active === false || state.archived ||
      events.some(e => e.state.active === false || e.state.archived)) return 'Suspended';
  if (state.acceptingOrders !== true || state.active !== true || state.closed !== false ||
      events.some(e => e.state.active !== true || e.state.closed !== false) ||
      !open(market) || resolution.umaResolutionStatus) return 'Unknown';
  return root.state.live || event.state.live ? 'Live' : 'Open';
}
export type FixtureData = { family: EventFamily; lines: FixtureLine[]; selected?: FixtureLine; access?: 'restricted' | 'unknown' };

export function sameContract(a: Target, b: Target) {
  return a.rootEventId === b.rootEventId && a.eventId === b.eventId && a.marketId === b.marketId &&
    a.side === b.side && a.version === b.version && a.assetId === b.assetId &&
    a.conditionId.toLowerCase() === b.conditionId.toLowerCase() && !a.roundSlug && !b.roundSlug;
}

// Keep the SDK side order. Watchlist saves the same label shown on the match.
export function fixtureLabels(market: Market) {
  const labels = searchLabels(market);
  const name = label(market);
  return labels.map(text => /^(yes|no)$/i.test(text) && market.groupItemTitle ? name + ' ' + text
    : /^(over|under)$/i.test(text) && market.sports.line != null ? text + ' ' + market.sports.line : text);
}

function section(m: Market, base: string) {
  const type = m.sports.sportsMarketType || '';
  const half = /half/.test(type);
  const player = /player|goalscorer/.test(type);
  const category = half ? 'Halves' : player ? 'Players' : 'Full match';
  const name = /team_totals/.test(type) ? 'Team totals'
    : /goalscorer/.test(type) ? 'Goalscorers'
    : /player_goals_plus_assists/.test(type) ? 'Goals and assists'
    : /player_goals/.test(type) ? 'Player goals'
    : /corner|both_teams_to_score|moneyline|totals|spreads|halftime_result|first_to_score|exact_score|player/.test(type)
      ? base : 'Other';
  const group = (type.includes('first_half') ? 'First half ' : type.includes('second_half') ? 'Second half ' : '') + name;
  return { group, category };
}

export function matchLine(data: FixtureData, target: Target) {
  const resolved = resolveSelection(data.family, target.marketId, target.side);
  if (!resolved || !sameContract(resolved, target)) return null;
  const line = data.lines.find(item => item.id === target.marketId);
  return line?.detail.outcomes.some(o => o.target && sameContract(o.target, target)) ? line : null;
}

export async function readFixture(
  request: FixtureRequest, signal?: AbortSignal, sdk?: Parameters<typeof matchDetails>[1],
  checkVenue?: () => Promise<{ venue: string; fresh: boolean }>,
  onChecking?: (data: FixtureData) => void,
) {
  const { target, slug } = request;
  const id = target?.eventId ?? request.id;
  if (!id && !slug) return null;
  const family = await matchDetails(id ? { id } : { slug: slug! }, sdk, signal);
  const { root, children, groups, requestedEventId } = family;
  const events = [root, ...children];
  const source = events.find(e => e.id === requestedEventId);
  if (!source || (id && id !== source.id) || isFastRound(root) || (slug && (target
    ? ![root.slug, source.slug, source.markets.find(m => m.id === target.marketId)?.slug].includes(slug)
    : source.slug !== slug))) return null;
  if (groups.size && !events.some(e => e.sports.gameId || e.sports.sportsradarMatchId ||
    e.markets.some(m => m.sports.sportsMarketType || m.sports.gameId))) return null;
  // A geo-restricted event is not a decision about the current viewer.
  // Only a fresh, affirmative venue check enables its inert price preview.
  const restricted = events.some(e => e.state.restricted);
  signal?.throwIfAborted?.();
  const now = Date.now();
  const owners = new Map<Market, Match>();
  for (const event of events) for (const m of event.markets) owners.set(m, event);
  const lines: FixtureLine[] = [];
  for (const [base, markets] of groups) {
    if (base === 'Winner') sortMoneylines(markets, root.title || '');
    for (const market of markets) {
      const event = owners.get(market)!;
      const detail = questionDetail(market, event, root, target?.marketId === market.id ? target.side : undefined);
      if (!detail || !market.id) continue;
      // Sports endDate frequently means kickoff. Closure and acceptingOrders
      // are authoritative for in-play books, separately for every contract.
      detail.deadline = null;
      const publicStatus = publicMarketStatus(root, event, market, now);
      detail.closed ||= publicStatus === 'Closed';
      detail.active &&= (publicStatus === 'Open' || publicStatus === 'Live') && !detail.closed && !detail.resolved &&
        !(root.version && market.version !== root.version);
      const labels = fixtureLabels(market);
      const name = label(market);
      for (const o of detail.outcomes) {
        const text = labels[o.side === 'yes' ? 0 : 1];
        if (text) o.label = text;
      }
      lines.push({ id: market.id, ...section(market, base), label: name, detail, market, event, publicStatus });
    }
  }
  const rank = (line: FixtureLine) => Number(!line.detail.active || line.detail.closed || line.detail.resolved) * 2 +
    Number(line.group !== 'Winner');
  lines.sort((a, b) => rank(a) - rank(b));
  const data: FixtureData = { family, lines };
  const selected = target ? matchLine(data, target) : source === root ? lines[0] : lines.find(l => l.event === source);
  if (!selected && (target || source !== root)) return null;
  data.selected = selected ?? undefined;
  if (!restricted) return data;
  const locked = lines.map(line => root.state.restricted || line.event.state.restricted
    ? { ...line, detail: { ...line.detail, active: false } } : line);
  const pending: FixtureData = { family, lines: locked, selected: locked.find(line => line.id === selected?.id) };
  if (checkVenue) onChecking?.(pending);
  const proof = await checkVenue?.().catch(() => null);
  signal?.throwIfAborted?.();
  if (proof?.fresh && proof.venue === 'open') return data;
  return { ...pending, access: proof?.fresh && proof.venue === 'restricted' ? 'restricted' as const : 'unknown' as const };
}

export function filterFixture(data: FixtureData, query: string, category: string) {
  const input = searchTerms(query);
  const entity = input.words.filter(w => !['yes', 'no', 'winner', 'halftime'].includes(w));
  const namedWinner = (input.direction === 'yes' || input.direction === 'no') && entity.length &&
    data.lines.some(line => line.group === 'Winner' && entity.join(' ') === searchTerms(line.label).words.join(' '));
  const score = query.match(/\b(\d+)\s*[:-]\s*(\d+)\b/);
  return data.lines.filter(line => {
    if (category !== 'All' && line.category !== category) return false;
    if (/corner/i.test(line.group) && input.words.includes('total') &&
      !input.words.some(w => w.startsWith('corner'))) return false;
    if (namedWinner && line.group !== 'Winner') return false;
    if ((input.direction === 'yes' || input.direction === 'no') && entity.length) {
      const own = searchTerms(line.label + ' ' + (line.group === 'Winner' ? '' : line.detail.question)).words;
      if (!entity.every(w => own.includes(w))) return false;
    }
    if (score) {
      if (line.group !== 'Exact score') return false;
      const actual = (line.label + ' ' + line.detail.question).match(/\b(\d+)\s*[:-]\s*(\d+)\b/);
      if (!actual || score[1] !== actual[1] || score[2] !== actual[2]) return false;
      return matchedSides(searchTerms(query.replace(score[0], '')), data.family.root, line.event, line.market).length;
    }
    return matchedSides(input, data.family.root, line.event, line.market).length;
  });
}
