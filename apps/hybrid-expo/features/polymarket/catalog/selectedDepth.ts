import { sizeDepth } from '../minimumOrderSize';
import { buildExecutableBuyQuote, buildExecutableSellQuote, depthLevels, type ConsumedLevel } from '../orderbookQuote';
import { UNIT, units } from '../orderUnits';
import type { Orderbook } from '../polymarket.types';

export type DepthIdentity = { assetId: string; conditionId: string };
export type DepthSelection = DepthIdentity & { book: Orderbook | null; expectedPrice?: number | null };

export function selectedBook({ book, assetId, conditionId }: DepthSelection) {
  const matches = !!assetId && !!conditionId && book?.assetId === assetId &&
    book.conditionId?.toLowerCase() === conditionId.toLowerCase();
  const levels = depthLevels(matches ? book : null);
  return { ...levels, issue: book && !matches ? 'mismatch' as const : levels.issue };
}

export const depthMessages = {
  missing: 'Order book unavailable.',
  mismatch: 'This book belongs to a different outcome.',
  invalid: 'Some price levels are invalid.',
  crossed: 'Bids meet or exceed asks. Check for a new book.',
  stale: 'The order book is out of date.',
  unavailable: 'Minimum size or price increment unavailable.',
  minimum: 'Below the market minimum at the worst price.',
  depth: 'Insufficient depth for this size.',
  invalidSize: 'Check the price increment and use a positive size with up to two decimal places.',
  precision: 'This size cannot be represented at the current price.',
  balance: 'This size has no proceeds.',
};

/** A public capacity estimate, independent of a wallet, fees and fills. */
export function estimateDepth(selection: DepthSelection, side: 'BUY' | 'SELL', amount: number, limit?: number) {
  const { book, assetId } = selection;
  const levels = selectedBook(selection);
  if (levels.issue || !book) return null;
  const normalized = { ...book, asks: levels.asks, bids: levels.bids };
  const used: ConsumedLevel[] = [];
  const buying = side === 'BUY';
  const capacity = buying
    ? Number(levels.asks.reduce((sum, l) => sum + units(l.price)! * units(l.size)!, 0n)) / Number(UNIT * UNIT)
    : levels.bids.at(-1)?.cumulative ?? 0;
  const market = limit == null;
  const quote = !market ? null : buying
    ? buildExecutableBuyQuote(normalized, amount, used)
    : buildExecutableSellQuote(normalized, amount, used);
  const sizing = sizeDepth({
    assetId, book: book.tickSize ? { ...normalized, assetId, tickSize: book.tickSize, stale: false } : null,
    ...(market ? { mode: 'market' } : { mode: 'limit', price: limit }),
    ...(buying ? { side, spend: amount } : { side, shares: amount }),
  });
  const unmet = !quote ? null : 'unfilledAmount' in quote ? quote.unfilledAmount : quote.unfilledShares;
  const message = sizing.ok ? null : sizing.reason === 'minimum'
    ? depthMessages.minimum + ' Minimum ' + sizing.minimumShares + ' shares.'
    : sizing.reason === 'invalid' ? depthMessages.invalidSize : depthMessages[sizing.reason];
  return {
    used, capacity, unmet, message, market,
    average: quote?.averagePrice ?? null, worst: quote?.limitPrice ?? null,
    orderShares: sizing.ok ? sizing.orderShares : null,
    executableAverage: sizing.ok && quote?.executable ? quote.averagePrice : null,
    // Changing a deeper unconsumed level must not disrupt an active estimate.
    signature: JSON.stringify([assetId, selection.conditionId, book.tickSize, book.minOrderSize,
      quote?.averagePrice, quote?.limitPrice, unmet, used.map(l => [l.price, l.used])]),
  };
}

export type DepthEstimate = NonNullable<ReturnType<typeof estimateDepth>>;
export const cents = (price: number) => Number((price * 100).toFixed(6)) + '¢';
export const capacityText = (value: number, buying: boolean) =>
  Number(value.toFixed(12)) + (buying ? ' pUSD' : ' shares');
