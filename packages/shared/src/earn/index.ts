export type EarnVenue = 'orca' | 'raydium' | 'kamino'
export type EarnToken = { address: string; symbol: string; decimals: number }
export type EarnListing = {
  address: string
  asset: EarnToken
} & ({
  venue: 'orca' | 'raydium'
  quote: EarnToken
  config: string
  price: number
  feeRate: number
  tickSpacing: number
  liquidityUsd: number
  volume24hUsd: number
} | {
  venue: 'kamino'
  market: string
  supplyApy: number
  totalSupply: string
  totalBorrow: string
})
export type EarnResult = { items: EarnListing[]; fetchedAt: number; stale: boolean }

// Discovery observations are read-only. Missing metrics cannot stand in for measured zero.
export type RaydiumPool = {
  venue: 'raydium'
  address: string
  asset: EarnToken
  quote: EarnToken
  config: string
  tickSpacing: number
  feeRate: number
  price: number | null
  liquidityUsd: number | null
  volume24hUsd: number | null
  volumeUsd: number | null
  feesUsd: number | null
  feeTvl: number | null
  hasDynamicFee: boolean | null
  dynamicFeeRate: number | null
  hasRewards: boolean | null
  tierCount: number | null
}

export type RaydiumDetailResult = { items: [RaydiumPool]; fetchedAt: number; stale: boolean }
export type RaydiumSort = 'fees' | 'feeTvl' | 'volume' | 'tvl'
export type RaydiumDiscoveryResult = {
  items: RaydiumPool[]
  fetchedAt: number
  stale: boolean
  coverage: 'complete' | 'partial'
  nextCursor: string | null
  supportedWindows: '24h'[]
  supportedSorts: RaydiumSort[]
  supportedFilters: ('minTvl' | 'fee' | 'rewards')[]
  ambiguousMints?: EarnToken[]
}
