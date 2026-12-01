/**
 * Pure Polymarket sell-quote map types and the position lookup key, split
 * from `positionSellQuotes.ts` (#845) so runtime consumers that must not
 * load the `@polymarket/client` SDK under `tsx --test` (e.g. the portfolio
 * positions-tab builder) can use them without pulling in the API module.
 */

import type { PortfolioPosition } from '@/features/polymarket/polymarket.api';

import type { Orderbook } from '@/features/polymarket/polymarket.types';

export interface OrderbookState {
  book: Orderbook | null;
  loading: boolean;
  error: string | null;
}

export interface PositionSellQuote {
  asset: string;
  executable: boolean;
  requestedShares: number;
  filledShares: number;
  averagePrice: number | null;
  limitPrice: number | null;
  bestBid: number | null;
  estimatedProceeds: number | null;
  cashPnl: number | null;
  percentPnl: number | null;
  unfilledShares: number;
  loading: boolean;
  error: string | null;
}

export type PositionSellQuoteMap = Record<string, PositionSellQuote | undefined>;
export type PositionOrderbookMap = Record<string, OrderbookState | undefined>;

export function positionSellQuoteKey(position: PortfolioPosition): string {
  return `${position.conditionId}:${position.outcomeIndex}:${position.asset}`;
}

export function getPositionSellQuote(
  quotes: PositionSellQuoteMap | null | undefined,
  position: PortfolioPosition | null | undefined,
): PositionSellQuote | null {
  if (!quotes || !position) return null;
  return quotes[positionSellQuoteKey(position)] ?? null;
}
