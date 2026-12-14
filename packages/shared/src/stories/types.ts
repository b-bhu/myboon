/**
 * Shared types for Story spot and perpetual markets:
 * `StoryMarket` on `GET /stories` and `GET /stories/:storySlug`, and the
 * candles payload for `GET /market/hyperliquid/candles`.
 */

/** A verified global coin or a linked perpetual. The symbol doubles as a cache and marker key. */
export interface StoryMarket {
  /** Exact CoinGecko instrument (`coin:bitcoin`) or Hyperliquid name (`BTC`, `xyz:CL`). */
  symbol: string
  attribution?: string
  /** Chip text, e.g. `BTC`, `WTI`. */
  displaySymbol: string
  /** Long name, e.g. `Bitcoin`, `WTI crude oil`. */
  displayName: string
  /** Link rank, 1 = lead. */
  rank: 1 | 2 | 3
  /** USD quote, null if missing or expired for this source. */
  price: number | null
  /** Daily percentage move, null whenever price is null. */
  change24hPct: number | null
  /** ISO time of the price snapshot; null whenever price is null. */
  asOf: string | null
}

/**
 * One OHLCV candle, matching the app chart's `MarketCandle`
 * (`apps/hybrid-expo/features/charts/market-chart.types.ts`) with volume kept
 * required but nullable.
 */
export interface MarketCandle {
  timeMs: number
  open: number
  high: number
  low: number
  close: number
  volume: number | null
}

export interface StoryMarker {
  id: string
  occurredAt: string
  kind: 'development' | 'update'
  text: string
  developmentId?: string
  updateId?: string
}

/** `GET /market/hyperliquid/candles` response. `candles` is oldest first. */
export interface HyperliquidCandlesResponse {
  symbol: string
  interval: string
  candles: MarketCandle[]
}
