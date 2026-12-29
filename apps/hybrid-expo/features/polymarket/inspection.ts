import { client } from './catalog/client';
import { assetId, kickoff, label, open } from './catalog/model';
import { isFastRound } from './catalog/rounds';
import type { PolymarketInspectionTarget } from './polymarket.navigation';

export type InspectedMarket = {
  eventTitle: string;
  marketTitle: string;
  outcome: string;
  status: 'Open' | 'Closed' | 'Ended' | 'Upcoming' | 'Trading unavailable';
  round?: { start: number; end: number };
};

/** Inspect just the linked event and its parent, never the latest round or a sibling line. */
export async function inspectMarket(
  target: PolymarketInspectionTarget,
  slug?: string,
  sdk: Pick<typeof client, 'fetchEvent'> = client,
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
  return {
    eventTitle: event.title || root.title || event.slug || 'Polymarket',
    marketTitle: market.question || label(market),
    outcome,
    status: closed ? 'Closed' : expired ? 'Ended' : fast && at < start ? 'Upcoming'
      : active && open(market) ? 'Open' : 'Trading unavailable',
    ...(fast ? { round: { start, end } } : {}),
  };
}
