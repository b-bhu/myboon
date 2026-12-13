import type { CoingeckoSearchPoolsResponse } from '../coingecko/search.js'
import { assertSolanaAddress } from '@myboon/shared/meteora/data-validation'

// A comparison tool only. Jupiter retains discovery, verification and risk flags.
export function poolCandidates(response: CoingeckoSearchPoolsResponse, query: string) {
  const text = query.trim()
  if (!text) return []
  const byId = new Map(response.included?.map(item => [item.id, item]))
  const matches = new Set<string>()
  for (const pool of response.data ?? []) {
    for (const id of [pool.relationships?.base_token?.data?.id, pool.relationships?.quote_token?.data?.id]) {
      const token = id ? byId.get(id)?.attributes : undefined
      const mint = token?.address
      if (!mint || id !== 'solana_' + mint) continue
      try { assertSolanaAddress(mint, 'mint') } catch { continue }
      if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text) ? mint === text
        : [token.symbol, token.name].some(label => label?.toLowerCase().includes(text.toLowerCase()))) matches.add(mint)
    }
  }
  return [...matches]
}

export function compareSearch(candidates: readonly string[], jupiter: readonly string[]) {
  return {
    missing: jupiter.filter(mint => !candidates.includes(mint)),
    falseMatches: candidates.filter(mint => !jupiter.includes(mint)),
  }
}
