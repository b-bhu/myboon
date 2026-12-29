import { listCatalogEvents } from './catalog';
import { assetId, kickoff, open, type Match, type Market } from './model';
import { isFastRound } from './rounds';
import { parseInspectionTarget } from '../polymarket.navigation';

export const formats = ['Fast markets', 'Targets', 'Ranges', 'Pre-market', 'Events'] as const;
export type Format = typeof formats[number];
const symbols = new Map([
  ['bitcoin', 'BTC'], ['ethereum', 'ETH'], ['solana', 'SOL'], ['xrp', 'XRP'],
  ['ripple', 'XRP'], ['dogecoin', 'DOGE'], ['bnb', 'BNB'], ['zcash', 'ZEC'],
  ['hyperliquid', 'HYPE'], ['sui', 'SUI'], ['cardano', 'ADA'], ['litecoin', 'LTC'],
  ['tron', 'TRX'], ['avalanche', 'AVAX'], ['chainlink', 'LINK'], ['monero', 'XMR'],
  ['polkadot', 'DOT'], ['pepe', 'PEPE'], ['toncoin', 'TON'],
]);

const windowPattern = /^([a-z0-9]+)-up-or-down-(?:\d+[mh]|hourly|daily|weekly)$/i;
function seriesSymbol(event: Match) {
  const slug = event.series.find(row => row.id && row.slug && windowPattern.test(row.slug))?.slug;
  const prefix = slug?.match(windowPattern)?.[1]?.toLowerCase();
  if (prefix && prefix.length <= 12) return symbols.get(prefix) ?? prefix.toUpperCase();
}

export function assetsOf(event: Match) {
  const assets = new Set<string>();
  for (const tag of event.tags) {
    const symbol = tag.slug && symbols.get(tag.slug.toLowerCase());
    if (symbol) assets.add(symbol);
  }
  const symbol = seriesSymbol(event);
  if (symbol && !assets.size) assets.add(symbol);
  return [...assets];
}

function classify(event: Match): Format {
  const tags = new Set(event.tags.map(t => t.slug));
  if (tags.has('pre-market') || tags.has('token-launch')) return 'Pre-market';
  const [market] = event.markets;
  const { startTime, endDate } = event.schedule;
  const symbol = seriesSymbol(event);
  if (symbol && assetsOf(event).includes(symbol) && event.markets.length === 1
    && isFastRound(event) && kickoff(startTime) < kickoff(endDate)
    && [market.outcomes.yes.label, market.outcomes.no.label].some(s => /^(up|higher)$/i.test(s))
    && [market.outcomes.yes.label, market.outcomes.no.label].some(s => /^(down|lower)$/i.test(s))) {
    return 'Fast markets';
  }
  if (tags.has('crypto-prices')) {
    // A range event includes the open-ended bottom and top contracts too.
    const band = event.markets.some(m =>
      /\d[\d,.]*\s*(?:[-–—]|to|and)\s*\$?\d/i.test(m.groupItemTitle ?? '')
      || /\bbetween\s+\$?[\d,.]+\s+and\s+\$?\d/i.test(m.question ?? ''));
    if (band) return 'Ranges';
    if (tags.has('hit-price') || tags.has('multi-strikes') || tags.has('price-milestone')
      || event.markets.some(m => /(?:above|below|reach|hit|exceed)\s+\$\d/i.test(m.question ?? ''))) return 'Targets';
  }
  return 'Events';
}

export function cryptoGroups(events: Match[], format: Format, asset?: string) {
  return events.flatMap(event => {
    if (!event.tags.some(tag => tag.slug === 'crypto') || classify(event) !== format) return [];
    const assets = assetsOf(event);
    if (asset && format !== 'Pre-market' && !assets.includes(asset)) return [];
    const markets = event.markets.filter(m => !m.state.archived);
    return [{ event, assets, markets }];
  });
}

export function cryptoLine(event: Match, market: Market, now: number) {
  const fast = isFastRound(event);
  const unverifiedRound = fast && classify(event) !== 'Fast markets';
  const start = kickoff(event.schedule.startTime);
  const deadlines = [event.schedule.endDate, market.state.endDate].map(kickoff).filter(Number.isFinite);
  const end = deadlines.length ? Math.min(...deadlines) : null;
  const resolution = market.resolution;
  const closed = event.state.closed || event.state.ended || market.state.closed || market.state.closedTime
    || resolution.resolutionStatus === 'resolved' || ['resolved', 'settled'].includes(resolution.umaResolutionStatus ?? '');
  const status = closed ? 'Closed' : end !== null && end <= now ? 'Ended'
    : fast && start > now ? 'Upcoming'
    : unverifiedRound || !event.state.active || event.state.archived || !open(market) || resolution.umaResolutionStatus || (fast && !(start <= now && end))
      ? 'Unavailable' : 'Open';
  // The row explicitly names the outcome whose probability is shown.
  const side = fast && /^(up|higher)$/i.test(market.outcomes.no.label) ? 'no' : 'yes';
  const { label, price } = market.outcomes[side];
  const id = assetId(market, side);
  const other = assetId(market, side === 'yes' ? 'no' : 'yes');
  const target = unverifiedRound || !label || !id || !other || id === other || (fast && !event.slug) ? null : parseInspectionTarget({
    rootEventId: event.parentEventId ?? event.id, eventId: event.id, marketId: market.id,
    assetId: id, side, version: market.version, conditionId: market.conditionId,
    ...(fast ? { roundSlug: event.slug } : {}),
  });
  const probability = price == null || !String(price).trim() || !Number.isFinite(Number(price)) || Number(price) < 0 || Number(price) > 1
    ? null : Number(price);
  return { target, status, probability, label, end };
}

type Listing = ReturnType<typeof listCatalogEvents>;
export type CryptoCursor = Parameters<Listing['from']>[0];
export type CryptoPage = { items: Match[]; cursor?: CryptoCursor; limited?: boolean };

export function combinePages(previous: Match[], incoming: Match[]) {
  const byId = new Map(previous.map(event => [event.id, event]));
  for (const event of incoming) byId.set(event.id, event);
  return [...byId.values()];
}

// Page across the entire category. Every format uses the same ordered SDK
// snapshot, so changing a filter cannot splice cursors from two searches.
export async function cryptoPage(cursor: CryptoCursor, signal: AbortSignal): Promise<CryptoPage> {
  const listing = listCatalogEvents({
    tagSlug: 'crypto', closed: false, pageSize: 60, order: 'volume24hr', ascending: false,
  }, { signal });
  const page = await (cursor ? listing.from(cursor) : listing).firstPage();
  if (page.hasMore && !page.limitReached && (!page.nextCursor || cursor === page.nextCursor)) {
    throw new Error('Cannot continue the current crypto listing');
  }
  return {
    items: page.items,
    cursor: page.hasMore && !page.limitReached ? page.nextCursor : undefined,
    limited: page.limitReached,
  };
}
