/**
 * Shared types for the wallet summary response (#722): one server response
 * describes every app the wallet aggregates, so the phone stops computing
 * per-app values itself. Rules: every USD amount is a `number` (never a
 * string), `null` means unknown, times are ISO-8601 strings. `not_connected`
 * means this person has no account at that venue (for example no `evm`
 * address was sent) and is not an error; `unavailable` means the upstream
 * call failed.
 */

/** Per-app state inside a wallet summary. */
export type VenueStatus = 'ok' | 'unavailable' | 'not_connected';

/**
 * One app's slot in a wallet summary. `summary` is set only while `status` is
 * 'ok'; `error` is a human-readable failure reason for 'unavailable'.
 */
export interface AppSummary<T> {
  status: VenueStatus
  /** Total USD value of the app (venue's own definition); null when unknown. */
  valueUsd: number | null
  summary: T | null
  error?: string
}

/** Everything the wallet needs about one person's accounts. */
export interface WalletSummary {
  /** Solana address backing phoenix/pacifica/meteora/spot, or null. */
  solana: string | null
  /** EVM address backing polymarket, or null. */
  evm: string | null
  /** ISO-8601 time the server assembled this summary. */
  fetchedAt: string
  apps: {
    polymarket: AppSummary<PolymarketSummary>
    phoenix: AppSummary<PhoenixSummary>
    pacifica: AppSummary<PacificaSummary>
    meteora: AppSummary<MeteoraSummary>
    spot: AppSummary<SpotSummary>
  }
}

/** Polymarket totals: cash, open positions and redeemable winnings. */
export interface PolymarketSummary {
  cashUsd: number | null
  openPositionsValueUsd: number | null
  readyToCollectUsd: number | null
  totalPnlUsd: number | null
  openPositionCount: number
}

/** One open perpetual position, shared by Phoenix and Pacifica; size is in the base asset. */
export interface WalletPerpPosition {
  symbol: string
  size: number
  unrealizedPnlUsd: number | null
}

/** Phoenix (perps DEX) account totals. */
export interface PhoenixSummary {
  equityUsd: number | null
  /** Legacy clients used this as cash. V2 always emits null. */
  collateralUsd: number | null
  /** Current signed quote collateral, across cross and isolated accounts. */
  quoteCollateralUsdc?: number | null
  /** Cross trading margin, independent of withdrawability. */
  availableMarginUsd?: number | null
  /** Eligible cross cash estimate. Recheck V2 before requesting a withdrawal. */
  withdrawableUsdc?: number | null
  unrealizedPnlUsd: number | null
  positionCount: number
  positions: WalletPerpPosition[]
}

/** Pacifica (perps DEX) account totals. */
export interface PacificaSummary {
  equityUsd: number | null
  availableToSpendUsd: number | null
  unrealizedPnlUsd: number | null
  positionCount: number
  positions: WalletPerpPosition[]
}

/** One Meteora LP position; `outOfRange` is null when unknown. */
export interface WalletMeteoraPool {
  poolAddress?: string
  name: string
  valueUsd: number | null
  unclaimedFeesUsd: number | null
  outOfRange: boolean | null
}

/** Meteora LP account totals (`poolCount` = pools in this response). */
export interface MeteoraSummary {
  poolCount: number
  totalPools: number
  hasMore: boolean
  unclaimedFeesUsd: number | null
  totalPnlUsd: number | null
  pools: WalletMeteoraPool[]
}

/**
 * Open position. poolUnclaimedFeesUsd is the repeated pool aggregate.
 * Use unclaimedFees for this position's share, when available.
 */
export interface WalletMeteoraPosition {
  balances?: import('../meteora/types.js').MeteoraPositionAmounts
  unclaimedFees?: import('../meteora/types.js').MeteoraPositionAmounts
  activePrice?: number | null
  activeBinId?: number | null
  address: string
  poolAddress: string
  poolName: string
  minPrice: number | null
  maxPrice: number | null
  lowerBinId: number
  upperBinId: number
  outOfRange: boolean | null
  pnlUsd: number | null
  pnlPct: number | null
  feeTvl24hPct: number | null
  poolUnclaimedFeesUsd: number | null
}

/**
 * GET /wallet/meteora/positions (#867): every open position across the
 * first 50 pools. `status` follows the summary's Meteora slot: `ok`,
 * `not_connected` (no solana address) or `unavailable` (with `error`).
 * `hasMore` is true when pools (or one pool's positions) sit beyond what
 * this response returns.
 */
export interface MeteoraPositionsResponse {
  status: VenueStatus
  positions: WalletMeteoraPosition[]
  totalPools: number
  hasMore: boolean
  error?: string
}

/**
 * One open Phoenix perps position with full detail (#916): size is the base
 * asset (absolute), prices and amounts are USD numbers, and `null` means the
 * upstream does not give the field (never 0). `pnlPct` is the unrealized P&L
 * against the entry notional (`entryPriceUsd * size`).
 */
export interface WalletPerpPositionDetail {
  symbol: string
  side: 'long' | 'short'
  size: number
  leverage: number | null
  valueUsd: number | null
  entryPriceUsd: number | null
  markPriceUsd: number | null
  liquidationPriceUsd: number | null
  unrealizedPnlUsd: number | null
  pnlPct: number | null
  takeProfitPriceUsd: number | null
  stopLossPriceUsd: number | null
  traderPdaIndex: number | null
  traderSubaccountIndex: number | null
}

/**
 * Positions-detail response for GET /wallet/phoenix/positions (the route
 * itself is #899). `status` follows the summary's Phoenix slot: `ok`,
 * `not_connected` (no solana address) or `unavailable` (with `error`).
 */
export interface PerpPositionsResponse {
  status: VenueStatus
  positions: WalletPerpPositionDetail[]
  error?: string
}

/**
 * One active Phoenix take-profit or stop-loss order (#900). The position
 * fields (`positionSide`, `size`, `entryPriceUsd`) and `pnlAtTriggerUsd`
 * are null when the order's symbol has no open position on the same trader.
 * `canCancel` is true when both cancel keys (`conditionalOrderIndex`,
 * `executionDirection`) are present.
 */
export interface WalletPhoenixOrder {
  id: string
  symbol: string
  kind: 'take_profit' | 'stop_loss'
  triggerPriceUsd: number | null
  positionSide: 'long' | 'short' | null
  size: number | null
  entryPriceUsd: number | null
  pnlAtTriggerUsd: number | null
  conditionalOrderIndex: number | null
  executionDirection: string | null
  canCancel: boolean
  traderPdaIndex: number | null
  traderSubaccountIndex: number | null
}

/** Orders response for GET /wallet/phoenix/orders (#900); `status` as in PerpPositionsResponse. */
export interface PhoenixOrdersResponse {
  status: VenueStatus
  orders: WalletPhoenixOrder[]
  error?: string
}

/** One spot token holding; icon URL when the upstream provides one. */
export interface WalletSpotToken {
  mint: string
  symbol: string | null
  iconUrl: string | null
  /** Token count with decimals applied (the upstream `uiAmount`); null when unknown. */
  balance: number | null
  /** Price of one token in USD from the upstream (#956); null when unknown. */
  priceUsd: number | null
  valueUsd: number | null
}

/** Spot wallet totals (the largest holdings are listed as tokens). */
export interface SpotSummary {
  tokenCount: number
  tokens: WalletSpotToken[]
}

// Wallet analytics reads are independent of summary valuation.
export type Holding = {
  assetKey:string; kind:'native'|'spl'; mint:string; assetRef?:string; symbol:string|null
  quantityRaw:string; decimals:number; valueUsd:string|null; priceUsd:string|null
  move24hPct:string|null; quoteAt:string|null; freshness:'fresh'|'stale'|'missing'; source:string
}
export type WalletCoverage = {asOf:string; gaps:string[]; attribution?:string}
export type WalletHoldings = WalletCoverage & {partial:boolean; items:Holding[]}
export type WalletLeg = {assetKey:string; deltaRaw:string; decimals:number; usd?:string}
export type WalletEvent = {
  id:string; at:string; tx?:string; venue?:string
  kind:'transfer'|'swap'|'fee'|'reward'|'internal'|'unknown'
  legs:WalletLeg[]; sources:string[]; status:'confirmed'|'unverified'|'ambiguous'
}
export type WalletHistoryPage = WalletCoverage & {events:WalletEvent[]; nextCursor:string|null}
export type TradingResult = WalletCoverage & {
  assetKey:string; scope:string; source:string; method:string; averageBuyUsd:string|null
  acquisitionUsd:string|null; realizedUsd:string|null; unrealizedUsd:string|null
}
export type Contributions = Record<'opening'|'closing'|'delta'|'market'|'external'|'trading'|'fees'|'rewards'|'unexplained',string|null>
export type WalletPerformanceResponse = WalletCoverage & Contributions & {
  scope:string; byPosition:(Contributions & {assetKey:string})[]
}
export type WalletHistorySource = 'spot'|'pacifica'|'phoenix'|'meteora'|'polymarket'
type SourceCoverage = WalletCoverage & {
  source: WalletHistorySource
  coverage: 'complete'|'partial'|'unavailable'
  nextCursor: string|null
  from:string
  to:string
}
export type WalletValuePage = SourceCoverage & {
  interval:'1h'|'1d'
  points:{at:string;observedAt:string;valueUsd:string;assets?:string[]}[]
}
export type WalletActivityEvent = WalletEvent & {action?:string;executionId?:string;trade?:boolean}
export type WalletActivityPage = SourceCoverage & {events:WalletActivityEvent[]}
