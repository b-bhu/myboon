import type { EventContext, PricePoint } from '../polymarket.types';
import { depthLevels, getBestAsk, getBestBid } from '../orderbookQuote';
import { deadlineSeconds, validGtd } from '../datedOrder';
import type { BinaryDetail } from './details';
import type { MarketState } from './stream';

export function binarySelection(detail: BinaryDetail, stream: MarketState, now: number) {
  const resolved = detail.resolved || detail.outcomes.some(o => o.target && stream.closed.includes(o.target.assetId));
  const closed = detail.closed || (detail.deadline != null && detail.deadline <= now);
  const status = resolved ? 'Resolved' : closed ? 'Closed, awaiting resolution'
    : !detail.active ? 'Suspended' : 'Open';
  const verified = detail.outcomes.every(o => o.target);
  const outcomes = detail.outcomes.map(outcome => {
    const id = outcome.target?.assetId;
    const candidate = id && stream.books[id];
    const book = candidate && candidate.assetId === id &&
      candidate.conditionId?.toLowerCase() === detail.conditionId?.toLowerCase() ? candidate : null;
    const live = !!book && stream.status === 'live' && status === 'Open';
    const ask = getBestAsk(book);
    const bid = getBestBid(book);
    const price = verified && live && ask && ask < 1 && (bid == null || bid < ask) ? ask : null;
    const expiration = deadlineSeconds(detail.rules.sports ? detail.rules.start : detail.deadline, detail.deadline);
    const resting = verified && live && !!book?.tickSize && !!book.minOrderSize && !ask &&
      !depthLevels(book).issue && validGtd(expiration, now);
    const mid = live && id ? stream.prices[id] : null;
    return {
      ...outcome, book: live ? book : null, price, resting,
      probability: mid != null && mid >= 0 && mid <= 1 ? mid : outcome.probability,
    };
  });
  return { outcomes, status, verified };
}

// The book can be browsed independently of the composer. A changed server
// ordering must not change the asset associated with an existing selection.
export function outcomeIndex(outcomes: readonly { clobTokenIds: string[] }[], assetId: string | null) {
  if (!assetId) return null;
  const index = outcomes.findIndex(o => o.clobTokenIds[0] === assetId);
  return index < 0 ? null : index;
}

export function eventSelection(
  event: EventContext | null, slug: string, tabId: string | null, pickId: string | null,
) {
  const outcomes = event?.outcomes ?? [];
  const tab = outcomes.find(o => o.id === tabId) ?? outcomes.find(o => o.slug === slug) ?? outcomes[0];
  const pick = outcomes.find(o => o.id === pickId);
  const watched = new Set<string>();
  for (const outcome of [tab, pick]) {
    if (outcome && !outcome.closed) outcome.clobTokenIds.forEach(id => watched.add(id));
  }
  return { tab, tabIndex: tab ? outcomes.indexOf(tab) : 0, pick, watched: [...watched] };
}

// Add only the latest live observation, keeping the seven-day sample density.
export function withLivePoint(history: PricePoint[], price: number | null | undefined, now: number) {
  const last = history.at(-1);
  if (!last || price == null || !Number.isFinite(price) || price < 0 || price > 1 || now < last.t) return history;
  const point = { t: now, p: price };
  return now === last.t ? [...history.slice(0, -1), point] : [...history, point];
}
