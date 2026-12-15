export type EditorialCoin = { coinId: string; name: string; symbol: string; rank: number }
export type EditorialShortlist = { asOf: string; expiresAt: string; assets: EditorialCoin[] }

export type MarketPoint = { time: string; close: number; volume: number | null }
export interface MarketHistory {
  instrument: string
  from: string
  to: string
  interval: '1h' | '1d'
  currency: 'USD' | 'quote'
  baseAddress?: string
  quoteAddress?: string
  asOf: string
  coverage: 'complete' | 'partial'
  points: MarketPoint[]
  baseline?: { time: string; close: number }
  /** Close at the left edge of a pre-publication window, outside the activity buckets. */
  opening?: { time: string; close: number }
  attribution: string
}
export interface ActivityBucket {
  time: string
  endUtc?: string
  coverage?: 'complete' | 'volume' | 'unavailable'
  volumeUsd: number | null
  tradeCount: number | null
  buyUsd?: number | null
  sellUsd?: number | null
  buyVolumeUsd: number | null
  sellVolumeUsd: number | null
}
export interface ReplayActivity extends Pick<MarketHistory, 'instrument' | 'from' | 'to' | 'currency' | 'interval' | 'asOf'> {
  buckets: ActivityBucket[]
  attribution: string
  coverage: 'complete' | 'partial'
}
export interface MarketSnapshot {
  assetKey: string
  priceUsd: number | null
  marketCapUsd: number | null
  volume24hUsd: number | null
  liquidityUsd: number | null
  change24hPct: number | null
  asOf: string
  stale: boolean
}
export type MarketAction = {
  kind: 'swap' | 'spot' | 'perps' | 'pool' | 'prediction'
  label: string
  mint?: string
  symbol?: string
  id?: string
  pairMint?: string
  conditionId?: string
  endDate?: string
}
