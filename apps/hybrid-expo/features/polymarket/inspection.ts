import { client } from './catalog/client';
import { binaryDetail, groupedDetail, groupedQuestion, type BinaryDetail, type QuestionReader } from './catalog/details';
import { assetId, kickoff, label, open, type Match } from './catalog/model';
import { isFastRound } from './catalog/rounds';
import type { PolymarketInspectionTarget } from './polymarket.navigation';

export { inspectPreview, parsePreviewLink, type PreviewLink } from './catalog/previewInspection';

export type InspectedMarket = {
  eventTitle: string;
  marketTitle: string;
  outcome: string;
  status: 'Open' | 'Closed' | 'Ended' | 'Upcoming' | 'Trading unavailable';
  round?: { start: number; end: number };
  fixedEvent?: Match;
  binary?: BinaryDetail;
  fixture?: boolean;
};

/** Inspect just the linked event and its parent, never the latest round or a sibling line. */
export async function inspectMarket(
  target: PolymarketInspectionTarget,
  slug?: string,
  sdk: QuestionReader = client,
  now?: Date,
): Promise<InspectedMarket | null> {
  const event = await sdk.fetchEvent({ id: target.eventId });
  if (event.id !== target.eventId || (event.parentEventId ?? event.id) !== target.rootEventId) return null;
  const root = event.parentEventId ? await sdk.fetchEvent({ id: event.parentEventId }) : event;
  if (root.id !== target.rootEventId || root.parentEventId) return null;

  const matches = event.markets.filter(m => m.id === target.marketId);
  if (matches.length !== 1) return null;
  const market = matches[0];
  if (market.conditionId?.toLowerCase() !== target.conditionId.toLowerCase()
    || market.version !== target.version
    || assetId(market, target.side) !== target.assetId
    || assetId(market, target.side === 'yes' ? 'no' : 'yes') === target.assetId
    || (slug !== undefined && ![root.slug, event.slug, market.slug].includes(slug))) return null;

  const outcome = market.outcomes[target.side].label?.trim();
  if (!outcome) return null;
  const fast = isFastRound(event);
  const start = kickoff(event.schedule.startTime);
  const end = kickoff(event.schedule.endDate);
  if (fast ? (!target.roundSlug || target.roundSlug !== event.slug || !(start < end))
    : target.roundSlug !== undefined) return null;

  const closed = [event.state, root.state, market.state].some(state => state.closed || state.archived);
  const active = [event.state, root.state].every(state => state.active && state.closed === false);
  const at = now?.getTime() ?? Date.now();
  const expired = [end, kickoff(root.schedule.endDate), kickoff(market.state.endDate)]
    .some(date => date <= at);
  if (event.version && event.version !== target.version) return null;
  const fixture = !fast && [event, root].some(e => e.sports.gameId || e.sports.sportsradarMatchId ||
    e.markets.some(m => m.sports.sportsMarketType || m.sports.gameId));
  const grouped = !fixture && groupedQuestion(event, market);
  const binary = fixture ? null : grouped ? await groupedDetail(event, market, sdk, target.side, root)
    : binaryDetail(market, event, target.side);
  if (grouped && !binary) return null;
  return {
    ...(binary && { binary }),
    ...(fixture && { fixture: true }),
    eventTitle: event.title || root.title || event.slug || 'Polymarket',
    marketTitle: market.question || label(market),
    outcome,
    status: closed ? 'Closed' : expired ? 'Ended' : fast && at < start ? 'Upcoming'
      : active && open(market) ? 'Open' : 'Trading unavailable',
    ...(fast ? { round: { start, end }, fixedEvent: event } : {}),
  };
}

// A carousel card identifies a window, not a selection. Verify both outcomes
// against that exact slug and never jump to today's active window on rollover.
export type RoundLink = { roundSlug: string; conditionId: string; upId: string; downId: string };

export function parseRoundLink(params: Record<string, unknown>): RoundLink | null {
  const { roundSlug, conditionId, upId, downId } = params;
  if (Object.keys(params).length !== 4
    || typeof roundSlug !== 'string' || !/^[a-z0-9_-]+$/i.test(roundSlug)
    || typeof conditionId !== 'string' || !/^0x[0-9a-f]{64}$/i.test(conditionId)
    || typeof upId !== 'string' || !/^[1-9][0-9]{0,77}$/.test(upId)
    || typeof downId !== 'string' || !/^[1-9][0-9]{0,77}$/.test(downId)
    || upId === downId) return null;
  return { roundSlug, conditionId, upId, downId };
}

export async function inspectRound(
  link: RoundLink,
  sdk: Pick<typeof client, 'fetchEvent'> = client,
  now = new Date(),
): Promise<InspectedMarket | null> {
  const event = await sdk.fetchEvent({ slug: link.roundSlug });
  if (event.slug !== link.roundSlug || !isFastRound(event) || event.markets.length !== 1) return null;
  const market = event.markets[0];
  if (market.conditionId?.toLowerCase() !== link.conditionId.toLowerCase()) return null;
  const up = (['yes', 'no'] as const).find(side => assetId(market, side) === link.upId);
  const down = (['yes', 'no'] as const).find(side => assetId(market, side) === link.downId);
  if (!up || !down || !/^(up|higher)$/i.test(market.outcomes[up].label)
    || !/^(down|lower)$/i.test(market.outcomes[down].label)) return null;
  const start = kickoff(event.schedule.startTime);
  const end = kickoff(event.schedule.endDate);
  if (!(start < end)) return null;
  const closed = [event.state, market.state].some(state => state.closed || state.archived);
  return {
    eventTitle: event.title || link.roundSlug,
    marketTitle: market.question || label(market),
    outcome: [market.outcomes[up].label, market.outcomes[down].label].join(' / '),
    status: closed ? 'Closed' : now.getTime() >= end ? 'Ended' : now.getTime() < start ? 'Upcoming'
      : event.state.active && event.state.closed === false && open(market) ? 'Open' : 'Trading unavailable',
    round: { start, end }, fixedEvent: event,
  };
}
