/** Public observations only. Timestamps are ISO UTC. No reader or private wallet data. */
export type ActivityKind = 'trades' | 'wallets' | 'liquidity' | 'discovery' | 'sectors' | 'macro'

export type ActivityEvent = {
  /** URL-safe, deterministic for the same observation. */
  id: string
  /** Stable subject and direction for suppressing repeats across observations. */
  signal: string
  kind: ActivityKind
  observedAt: string
  headline: string
  /** Human readable subject e.g. "Orca · SOL/USDC". */
  subject: string
  window: string
  /** Verified Solana mint and pool only. */
  mint?: string
  pool?: string
  quoteMint?: string
  dex?: string
  symbol?: string
  metric: { label: string; value: number; unit: 'usd' | 'rank' | 'score' | 'percent'; signed?: boolean }
  pressure?: { buyUsd: number; sellUsd: number; previousSellPct?: number }
  /** Human readable explanation and the scope of the measurement. */
  summary: string
  coverage: string
  facts: { label: string; value: string; mint?: string }[]
  sectors?: { categoryId?: string; name: string; volumeUsd: number }[]
  attribution: string
}

export type ActivityPage = {
  items: ActivityEvent[]
  asOf: string
  partial: boolean
  nextCursor: string | null
}
