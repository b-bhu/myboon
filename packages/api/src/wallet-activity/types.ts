export type WalletLabel = 'kol' | 'smart_trader'

export type SeedToken = {
  address: string
  symbol: string
  name: string
}

export type SeedTokenSnapshot = {
  tokens: SeedToken[]
  fetchedAt: string | null
  stale: boolean
}

export type WalletActivity = {
  id: string
  walletAddress: string
  walletLabels: WalletLabel[]
  classificationToken: SeedToken
  action: 'buy' | 'sell'
  tokenAddress: string
  tokenSymbol: string
  amount: number
  priceUsd: number | null
  valueUsd: number | null
  signature: string
  observedAt: string
}

export type WalletGap = 'stale_seeds' | 'unavailable_seeds' | 'incomplete_sample' | 'rate_limited'
  | 'stale_stream' | 'incomplete_history' | 'invalid_event' | 'upstream_error'

export type WalletActivityResult = {
  chain: 'solana'
  source: 'birdeye' | 'coingecko'
  attribution?: string
  gaps?: WalletGap[]
  provenance?: {wallet:string; seed:string; role:'holder'|'trader'}[]
  streams?: {trades:'ready'|'partial'|'unavailable'; transfers:'ready'|'partial'|'unavailable'}
  transfers?: {id:string; wallet:string; signature:string; mint:string; direction:'in'|'out'; amount:number|null; observedAt:string}[]
  status: 'ready' | 'partial' | 'stale' | 'unavailable'
  activities: WalletActivity[]
  coverage: {
    tokens: SeedToken[]
    walletCount: number
    limited: true
    lookbackDays: 30
    from?: string
    to?: string
  }
  fetchedAt: string | null
  nextRefreshAt: string | null
  stale: boolean
  partial: boolean
  error?: {
    code: string
    retryable: boolean
    message: string
  }
}

export interface WalletActivityService {
  getActivity(): Promise<WalletActivityResult>
}

export type WalletActivityRoutesOptions = {
  service: WalletActivityService
}
