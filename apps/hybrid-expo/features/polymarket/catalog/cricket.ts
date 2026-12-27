import { sportForMarketSlug } from '../polymarket.navigation';
import type { SportMarketDetail } from '../polymarket.types';
import { client } from './client';
import { moneylineOutcomes } from './feed';
import { assetId, kickoff, open, sortMoneylines } from './model';

// Some Test matches have one Yes/No contract per team plus the draw.
// Always give the detail screen the same outcome IDs that discovery showed.
export async function fetchCricketDetail(slug: string): Promise<SportMarketDetail> {
  return fetchSportMarketDetail('cricket', slug);
}

export async function fetchSportMarketDetail(sport: string, slug: string): Promise<SportMarketDetail> {
  const event = await client.fetchEvent({ slug });
  const validSport = sport === 'cricket'
    ? slug.startsWith('cr') && (slug.startsWith('crint-') || event.tags.some(tag => tag.slug?.includes('cricket'))
      || event.series.some(series => series.slug?.includes('cricket')))
    : sportForMarketSlug(slug) === sport;
  if (!event.title || event.slug !== slug || !validSport) throw Error(`Invalid ${sport} fixture`);
  const lines = event.markets.filter(m => m.sports.sportsMarketType === 'moneyline');
  sortMoneylines(lines, event.title);
  const outcomes = moneylineOutcomes(lines);
  if (!outcomes.length) throw Error('Incomplete sports fixture');
  const gameStartTime = lines[0].sports.gameStartTime ?? event.schedule.startTime ?? null;
  const started = kickoff(gameStartTime) <= Date.now();
  const closed = event.state.closed || event.state.ended || event.state.archived
    || lines.some(m => m.state.closed || ['proposed', 'resolved'].includes(m.resolution.umaResolutionStatus ?? ''))
    || (started && outcomes.some(o => o.price >= 0.995));
  const active = !closed && event.state.active === true && lines.every(open);
  return {
    slug, sport, title: event.title, description: event.description ?? null,
    status: closed ? 'closed' : started ? 'live' : 'upcoming',
    gameStartTime, startDate: event.schedule.startDate ?? null, endDate: event.schedule.endDate ?? null,
    active, image: event.image ?? null, negRisk: event.trading.negRisk === true,
    volume24h: Number(event.metrics.volume24hr ?? 0), liquidity: Number(event.metrics.liquidity ?? 0),
    teams: event.sports.teams.flatMap(t => t.name ? [{
      name: t.name, logo: t.logo ?? null, alias: t.alias ?? null, abbreviation: t.abbreviation ?? null,
      color: t.color ?? null, ordering: t.ordering ?? null,
    }] : []),
    outcomes: outcomes.map(({ label, price, conditionId, clobTokenIds }) => {
      const market = lines.find(m => m.conditionId === conditionId);
      if (!market || !clobTokenIds?.length || !conditionId) throw Error('Missing sports outcome');
      // Gamma's best prices describe the first outcome only. Never show
      // the other team's quote as if it belonged to this selection.
      const firstSide = assetId(market, 'yes') === clobTokenIds[0];
      return {
        label, price, conditionId, clobTokenIds, question: market.question ?? null,
        liquidity: Number(market.metrics.liquidityNum ?? market.metrics.liquidity ?? 0),
        volume24h: Number(market.metrics.volume24hr ?? 0),
        bestBid: !firstSide || market.prices.bestBid == null ? null : Number(market.prices.bestBid),
        bestAsk: !firstSide || market.prices.bestAsk == null ? null : Number(market.prices.bestAsk),
        acceptingOrders: active && market.state.acceptingOrders === true,
      };
    }),
  };
}
