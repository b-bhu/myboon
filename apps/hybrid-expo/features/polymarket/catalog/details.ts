import type { EventContext, EventOutcomeMarket, GeopoliticsMarketDetail } from '../polymarket.types';
import { client } from './client';
import { assetId, open, type Market, type Match } from './model';
import { isCurrentRound, isFastRound } from './rounds';

function number(value: string | null | undefined) {
  return value && Number.isFinite(Number(value)) ? Number(value) : null;
}

// Gamma can return No first. Always pair the label, price and identifier
// from the same SDK outcome rather than independently sorting token arrays.
function sides(m: Market) {
  const { yes, no } = m.outcomes;
  const reversed = /^(no|down|lower)$/i.test(yes.label) && /^(yes|up|higher)$/i.test(no.label);
  const first = assetId(m, reversed ? 'no' : 'yes');
  const second = assetId(m, reversed ? 'yes' : 'no');
  if (!m.conditionId || !first || !second || first === second) return null;
  return {
    outcomes: reversed ? [no, yes] : [yes, no],
    clobTokenIds: [first, second],
  };
}

function available(m: Market) {
  return open(m) && !['proposed', 'resolved', 'settled'].includes(m.resolution.umaResolutionStatus ?? '');
}

function eventAvailable(event: Match) {
  return event.state.active === true && event.state.closed === false && !event.state.archived
    && !event.state.ended && (!isFastRound(event) || isCurrentRound(event));
}

function candidates(event: Match, selected: Market): EventContext | null {
  // Independent thresholds can all resolve Yes. A winner ladder only
  // represents the mutually exclusive slate in a negative-risk event.
  if (!event.slug || !event.title || !(event.trading.negRisk || selected.state.negRisk)) return null;
  const active = eventAvailable(event);
  const seen = new Set<string>();
  const outcomes = event.markets.flatMap((m): EventOutcomeMarket[] => {
    if (!m.conditionId || seen.has(m.conditionId) || !m.slug || !m.groupItemTitle
      || (m.state.active === false && !m.state.closed)) return [];
    const pair = sides(m);
    if (!pair || pair.outcomes[0].label !== 'Yes' || pair.outcomes[1].label !== 'No') return [];
    seen.add(m.conditionId);
    const enabled = active && available(m);
    return [{
      id: m.conditionId, conditionId: m.conditionId, slug: m.slug,
      label: m.groupItemTitle, price: number(pair.outcomes[0].price),
      clobTokenIds: pair.clobTokenIds,
      endDate: m.state.endDate ?? null,
      active: enabled, closed: !enabled, volume24h: number(m.metrics.volume24hr),
    }];
  });
  if (outcomes.length < 2 || !outcomes.some(o => o.conditionId === selected.conditionId)) return null;
  return {
    slug: event.slug, title: event.title, description: event.description ?? null,
    endDate: event.schedule.endDate ?? null, active, negRisk: true,
    volume24h: number(event.metrics.volume24hr), outcomes,
  };
}

export async function fetchCuratedMarketDetail(slug: string): Promise<GeopoliticsMarketDetail> {
  const market = await client.fetchMarket({ slug });
  const pair = sides(market);
  if (!market.question || market.slug !== slug || !pair) throw Error('Invalid market detail');
  // A market can have a different slug from its election or tournament.
  // Follow the actual event reference and keep sibling questions out of unrelated events.
  const id = market.events[0]?.id;
  const parent = id ? await client.fetchEvent({ id }) : null;
  if (parent && (parent.id !== id || !parent.markets.some(m =>
    m.id === market.id && m.conditionId === market.conditionId))) throw Error('Market event mismatch');

  const prices = pair.outcomes.map(o => number(o.price));
  return {
    slug, question: market.question, description: market.description ?? null,
    category: market.category ?? null, image: market.image ?? null,
    endDate: market.state.endDate ?? null, negRisk: market.state.negRisk === true,
    active: available(market) && (!parent || eventAvailable(parent)),
    volume24h: number(market.metrics.volume24hr), volume: number(market.metrics.volumeNum ?? market.metrics.volume),
    liquidity: number(market.metrics.liquidityNum ?? market.metrics.liquidity),
    outcomes: pair.outcomes.map(o => o.label),
    outcomePrices: prices.every(p => p !== null) ? prices : [],
    clobTokenIds: pair.clobTokenIds,
    event: parent ? candidates(parent, market) : null,
  };
}
