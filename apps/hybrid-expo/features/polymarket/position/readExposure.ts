import { PositionFilterType, PositionStatus, type SecureClient } from '@polymarket/client';
import { sharesAvailable } from '../accountOverview';
import { client, protocolVersions } from '../catalog/client';
import { assetId, kickoff, type Match } from '../catalog/model';
import { isFastRound } from '../catalog/rounds';
import { fetchOrderbook } from '../catalog/reads';
import { buildExecutableSellQuote, getBestAsk } from '../orderbookQuote';
import { fetchOpenOrders } from '../polymarket.api';
import { decimal, exposure, ordinaryTrade, owns, positionMarket, positionStatus } from './exposure';
import type { PositionLink } from './positionLink';

// Fast rounds require their own verified reference. Sports only supports
// inspection here. A holding or even a current ask cannot bypass either gate.
function inspectOnly(event: Match) {
  return event.state.restricted === true || isFastRound(event) || !!event.sports.sport ||
    !!event.sports.gameId || !!event.sports.sportsradarMatchId || !!event.sports.teams.length ||
    event.category?.toLowerCase() === 'sports' || event.tags.some(tag => tag.slug === 'sports') ||
    event.markets.some(line => !!line.sports.sportsMarketType || !!line.sports.gameId);
}

async function verifyMarket(target: PositionLink, signal: AbortSignal) {
  const page = await client.listMarkets({
    conditionIds: [target.conditionId], closed: 'any', version: protocolVersions(),
  }, { signal }).firstPage();
  const market = page.items[0];
  const eventId = market?.events[0]?.id;
  if (!eventId || page.hasMore || page.limitReached || page.items.length !== 1 ||
    market.events.length !== 1 || market.conditionId?.toLowerCase() !== target.conditionId.toLowerCase()) return null;
  const event = await client.fetchEvent({ id: eventId }, { signal });
  const selected = positionMarket(event, target);
  if (!selected || event.id !== eventId || selected.line.id !== market.id ||
    market.version !== selected.link.version || assetId(market, selected.side) !== selected.link.assetId ||
    market.outcomes[selected.side].label !== selected.label) return null;
  const directEnd = kickoff(market.state.endDate);
  const cutoff = Number.isFinite(directEnd) ? Math.min(selected.cutoff ?? directEnd, directEnd) : selected.cutoff;
  const root = event.parentEventId ? await client.fetchEvent({ id: event.parentEventId }, { signal }) : event;
  if (root.id !== selected.link.rootEventId || root.parentEventId) return null;
  const readOnly = !!selected.link.roundSlug || inspectOnly(event) || inspectOnly(root) ||
    !!market.sports.sportsMarketType || !root.state.active || root.state.closed !== false ||
    root.state.ended === true || root.state.archived === true;
  const deadline = kickoff(root.schedule.endDate);
  return {
    ...selected, readOnly, direct: market,
    cutoff: Number.isFinite(deadline) ? Math.min(cutoff ?? deadline, deadline) : cutoff,
  };
}

export async function readExposure(secure: SecureClient, owner: string, target: PositionLink, signal: AbortSignal) {
  const sameOwner = () => !!owner && secure.account.wallet.toLowerCase() === owner.toLowerCase() &&
    (!target.owner || target.owner.toLowerCase() === owner.toLowerCase()) && !signal.aborted;
  if (!sameOwner()) return null;
  const selected = await verifyMarket(target, signal);
  if (!sameOwner() || !selected) return null;
  const eventId = [selected.event.id];
  const orders = await fetchOpenOrders(secure).catch(() => null);
  const [held, closed, activity] = await Promise.all([
    secure.listPositions({
      eventId, status: PositionStatus.Open, filterType: PositionFilterType.Tokens, filterAmount: 0,
      includeArchived: true, pageSize: 100,
    }, { signal }).firstPage(),
    secure.listPositions({ eventId, status: PositionStatus.Closed, pageSize: 100 }, { signal }).firstPage().catch(() => null),
    secure.listActivity({ eventId, window: 'full', pageSize: 100 }, { signal }).firstPage().catch(() => null),
  ]);
  if (!sameOwner() || (orders?.current && !orders.current())) return null;
  const rows = [...held.items, ...closed?.items ?? [], ...activity?.items ?? []];
  if (rows.some(row => row.wallet.toLowerCase() !== owner.toLowerCase())) return null;
  const match = held.items.filter(row => row.assetId === selected.link.assetId);
  if (match.length > 1 || (match.length && !owns(match[0], owner, selected, target.outcomeIndex))) return null;
  const holding = match[0];
  const previous = closed?.items.find(row => owns(row, owner, selected, target.outcomeIndex));
  const history = (activity?.items ?? []).flatMap(row => {
    const fill = ordinaryTrade(row);
    return fill?.assetId === selected.link.assetId &&
      fill.conditionId.toLowerCase() === selected.link.conditionId.toLowerCase() ? [fill] : [];
  });
  const historyComplete = !!activity && !activity.hasMore && !activity.limitReached;
  const partial = held.hasMore || held.limitReached;
  const context = { selected, previous, history, historyComplete, partial };
  // A missing side can still have its original history. Never use the opposite
  // asset to fill a hole, including during a refresh after the last share sold.
  if (!holding) return { ...context, position: null };
  const shares = decimal(holding.currentSize);
  if (!shares || shares < 0) return null;
  const inventory = sharesAvailable(holding.assetId, holding.currentSize, orders);
  const at = Date.now();
  const eventStatus = positionStatus(selected, holding, at);
  const status = eventStatus === 'Open' ? positionStatus({ ...selected, line: selected.direct }, holding, at) : eventStatus;
  const book = status === 'Open' && inventory
    ? await fetchOrderbook(holding.assetId).catch(() => null) : null;
  if (!sameOwner() || (orders?.current && !orders.current())) return null;
  const verified = book?.assetId === holding.assetId &&
    book.conditionId?.toLowerCase() === selected.link.conditionId.toLowerCase() ? book : null;
  const quote = verified && inventory?.free ? buildExecutableSellQuote(verified, inventory.free) : null;
  const linked = held.items.flatMap(row => {
    if (row.assetId === holding.assetId || !(Number(row.currentSize) > 0)) return [];
    const other = positionMarket(selected.event, { conditionId: row.conditionId, heldAsset: row.assetId });
    return other && owns(row, owner, other) ? [{ row, label: other.label, question: other.line.question }] : [];
  });
  const net = status === 'Open' && exposure(selected, owner, held.items, closed?.items ?? [],
    activity?.items ?? [], historyComplete && !partial);
  return { ...context, position: {
    holding, shares, inventory, linked, status, net, ask: selected.readOnly ? null : getBestAsk(verified), at,
    exit: quote?.executable ? quote.estimatedProceeds : null,
  } };
}

export type PositionSnapshot = NonNullable<Awaited<ReturnType<typeof readExposure>>>;
