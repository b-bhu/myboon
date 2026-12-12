// #1192: plain safety read of one Solana token by its mint address, served
// from CoinGecko and not tied to Meteora or to any pool. Types only — the
// rule table lives in `packages/api/src/token-safety/safety.ts`.

export type TokenRiskLevel = 'low' | 'medium' | 'high' | 'unknown'
export interface TokenSafetyFlag { code: string; severity: 'warn' | 'danger'; label: string }
export interface TokenSafety {
  token: { address: string; symbol: string | null; name: string | null; imageUrl: string | null }
  risk: TokenRiskLevel
  flags: TokenSafetyFlag[]
  facts: {
    holderCount: number | null
    top10HoldersPct: number | null
    mintAuthority: boolean | null          // true = present (not renounced)
    freezeAuthority: boolean | null
    isHoneypot: 'yes' | 'no' | 'unknown'
    gtScore: number | null
    developerHoldingPct: number | null
    hasWebsite: boolean
    hasTwitter: boolean
    hasTelegram: boolean
  }
}
export type TokenSafetyResponse =
  | { status: 'ok'; fetchedAt: number; stale: boolean; safety: TokenSafety }
  | { status: 'not_found' }
  | { status: 'unavailable'; reason: 'not_configured' | 'rate_limited' | 'plan_required' | 'upstream_error' | 'timeout' }
