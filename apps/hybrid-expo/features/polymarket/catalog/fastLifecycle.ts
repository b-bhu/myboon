import { PositionFilterType, type SecureClient } from '@polymarket/client';
import type { RoundLink } from '../inspection';
import { depthLevels, getBestAsk, getBestBid } from '../orderbookQuote';
import { deadlineSeconds, validGtd } from '../datedOrder';
import { client } from './client';
import { binance, fetchRoundPage, verifiedWindow } from './crypto';
import { assetId, type Match } from './model';
import { contractRules } from './marketRules';
import { fastPairs, roundState, type RoundWindow } from './rounds';
import type { MarketState } from './stream';

export type Tick = { t: number; p: number };

function positive(value: unknown) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const n = Number(value);
  return n > 0 && Number.isFinite(n) ? n : null;
}

/** Called only after inspection has verified every field of the incoming link. */
export function fixedRound(event: Match) {
  const matches = event.series.flatMap(s => {
    const pair = fastPairs.find(p => p.slug === s.slug);
    const id = Number(s.id);
    return pair && Number.isSafeInteger(id) && id > 0 ? [{ ...pair, id }] : [];
  });
  if (matches.length !== 1) return null;
  const series = matches[0];
  const row = verifiedWindow(event, series);
  if (!row) return null;
  const market = event.markets[0];
  const source = market.resolution.source || event.resolution.source;
  const symbol = series.asset + 'USDT';
  const upFirst = assetId(market, 'yes') === row.link.upId;
  // Same pair and venue only. In particular, Chainlink USD and Binance USDT
  // must never be plotted against each other or used to compute a spread.
  const comparable = !!source && new RegExp(
    '^https://(?:www\\.)?binance\\.com/(?:[a-z-]+/)?trade/' + series.asset + '_?USDT(?:[?#/]|$)', 'i',
  ).test(source);
  return {
    row, series, symbol, comparable, source, upFirst, marketId: market.id, version: market.version,
    restricted: event.state.restricted === true,
    question: market.question || event.title || row.link.roundSlug,
    rules: market.description || event.description, evidence: contractRules(market, event),
    target: positive(event.metadata?.priceToBeat),
    final: row.result ? positive(event.metadata?.finalPrice) : null,
  };
}
export type FixedRound = NonNullable<ReturnType<typeof fixedRound>>;

/** Only the original event may refresh the target, result or order identity. */
export async function refreshFixedRound(original: FixedRound, signal: AbortSignal) {
  const next = fixedRound(await client.fetchEvent({ id: original.row.id }, { signal }));
  const a = original.row;
  const b = next?.row;
  if (!next || !b || a.id !== b.id || a.start !== b.start || a.end !== b.end ||
      original.version !== next.version || original.marketId !== next.marketId || original.upFirst !== next.upFirst ||
      original.series.id !== next.series.id || original.series.slug !== next.series.slug ||
      a.link.roundSlug !== b.link.roundSlug || a.link.conditionId.toLowerCase() !== b.link.conditionId.toLowerCase() ||
      a.link.upId !== b.link.upId || a.link.downId !== b.link.downId) throw Error('Round changed');
  return { ...next, restricted: original.restricted || next.restricted };
}

export async function findLiveRound(original: FixedRound, signal: AbortSignal, now: number) {
  const { rows } = await fetchRoundPage(original.series, false, signal, undefined, now);
  const active = rows.filter(row => row.id !== original.row.id && roundState(row, now) === 'Live'
    && row.start >= original.row.end && row.link.roundSlug !== original.row.link.roundSlug
    && row.link.conditionId.toLowerCase() !== original.row.link.conditionId.toLowerCase());
  return active.length === 1 ? active[0] : null;
}

export async function fetchSpot(round: FixedRound, signal: AbortSignal): Promise<Tick | null> {
  const [trade] = await binance('trades', { symbol: round.symbol, limit: '1' }, signal);
  if (!trade) return null;
  const p = positive(trade.price);
  const t = positive(trade.time);
  if (!p || !t) throw Error('Invalid trade');
  return t >= round.row.start && t < round.row.end ? { t, p } : null;
}

export function spotCadence({ start, end }: RoundWindow) {
  if (end - start <= 900_000) return { interval: '1s', sampleMs: 1_000 };
  if (end - start <= 14_400_000) return { interval: '1m', sampleMs: 60_000 };
  return { interval: '5m', sampleMs: 300_000 };
}

export async function fetchSpotHistory(round: FixedRound, signal: AbortSignal, now: number): Promise<Tick[]> {
  const { start, end } = round.row;
  const to = Math.min(now, end - 1);
  if (to < start) return [];
  const rows = await binance('klines', {
    symbol: round.symbol, limit: '1000', startTime: String(start), endTime: String(to),
    interval: spotCadence(round.row).interval,
  }, signal);
  return rows.flatMap(row => {
    const t = positive(row?.[6]);
    const p = positive(row?.[4]);
    return t && p && t >= start && t <= to ? [{ t, p }] : [];
  });
}

export function phaseAt(row: RoundWindow, now: number) {
  return now < row.start ? 'before' : now < row.end ? 'during' : 'after';
}

export function freshSpot(row: RoundWindow, tick: Tick | null, now: number) {
  return tick && tick.t >= row.start && tick.t < row.end && tick.t <= now &&
    now - tick.t <= 15_000 && phaseAt(row, now) === 'during' ? tick : null;
}

export function roundQuote(round: FixedRound, stream: MarketState, id: string,
  now: number, checked: number | null, tick: Tick | null, venueAllowed = false) {
  const { row } = round;
  const { conditionId, upId, downId } = row.link;
  const quote = stream.books[id];
  const live = (id === upId || id === downId) && stream.status === 'live' &&
    !stream.closed.some(asset => asset === upId || asset === downId) && roundState(row, now) === 'Live';
  const book = live && quote?.assetId === id &&
    quote.conditionId?.toLowerCase() === conditionId.toLowerCase() ? quote : null;
  const value = book && stream.prices[id];
  const probability = value != null && value >= 0 && value <= 1 ? value : null;
  const ask = getBestAsk(book);
  const bid = getBestBid(book);
  const current = freshSpot(row, tick, now);
  const verified = checked != null && checked >= row.start && checked <= now && now - checked <= 30_000;
  const reference = verified && round.target != null && current != null;
  const price = (!round.restricted || venueAllowed) && reference && ask && (bid == null || bid < ask) ? ask : null;
  const resting = (!round.restricted || venueAllowed) && reference && !ask && !!book?.tickSize &&
    !!book.minOrderSize && !depthLevels(book).issue && validGtd(deadlineSeconds(row.end, round.evidence.cutoff), now);
  const difference = verified && current && round.comparable && round.target != null ? current.p - round.target : null;
  return { book, probability, price, resting, current, difference, verified };
}

function belongs(link: RoundLink, condition: string, asset: string) {
  return condition.toLowerCase() === link.conditionId.toLowerCase() && (asset === link.upId || asset === link.downId);
}

// Do not infer a fill or a cancellation from the clock. Re-read outstanding
// orders and the two original positions, including those awaiting settlement.
export async function roundOrders(secure: SecureClient, owner: string, round: FixedRound, signal: AbortSignal) {
  const { link } = round.row;
  if (!owner || secure.account.wallet.toLowerCase() !== owner) throw Error('Wallet changed');
  const orders: { id: string; asset: string; side: string; status: string }[] = [];
  for await (const page of secure.listOpenOrders({ market: link.conditionId }, { signal })) {
    if (signal.aborted || page.limitReached) throw Error('Incomplete orders');
    for (const order of page.items) {
      if (belongs(link, order.conditionId, order.assetId)) {
        orders.push({ id: order.id, asset: order.assetId, side: order.side, status: order.status });
      }
    }
  }
  if (secure.account.wallet.toLowerCase() !== owner) throw Error('Wallet changed');
  return orders;
}

export async function roundPositions(secure: SecureClient, owner: string, round: FixedRound, signal: AbortSignal) {
  const { link } = round.row;
  if (!owner || secure.account.wallet.toLowerCase() !== owner) throw Error('Wallet changed');
  const positions: { asset: string; size: string }[] = [];
  for await (const page of secure.listPositions({
    eventId: [round.row.id], filterType: PositionFilterType.Tokens, filterAmount: 0, includeArchived: true,
  }, { signal })) {
    if (signal.aborted || page.limitReached) throw Error('Incomplete positions');
    for (const p of page.items) {
      if (p.wallet.toLowerCase() !== owner || !belongs(link, p.conditionId, p.assetId)) continue;
      const index = (p.assetId === link.upId) === round.upFirst ? 0 : 1;
      if ((p.outcomeIndex == null || p.outcomeIndex === index) && positive(p.currentSize)) {
        positions.push({ asset: p.assetId, size: String(p.currentSize) });
      }
    }
  }
  if (secure.account.wallet.toLowerCase() !== owner) throw Error('Wallet changed');
  return positions;
}
