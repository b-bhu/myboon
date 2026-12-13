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
