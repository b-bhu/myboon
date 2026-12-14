// Reviewed identities. Never infer a network, contract or trade route from a ticker.
export const SOL_POOL = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE'
export const SOL_MINT = 'So11111111111111111111111111111111111111112'
export interface EditorialIdentity {
  assetKey: string
  coinId: string
  name: string
  symbol: string
  mint: string | null
  instrumentId: string | null
}

export const editorialIdentities: readonly EditorialIdentity[] = [
  { assetKey: 'bitcoin', coinId: 'bitcoin', name: 'Bitcoin', symbol: 'BTC', mint: null, instrumentId: 'coin:bitcoin' },
  { assetKey: 'ethereum', coinId: 'ethereum', name: 'Ethereum', symbol: 'ETH', mint: null, instrumentId: 'coin:ethereum' },
  { assetKey: 'hyperliquid', coinId: 'hyperliquid', name: 'Hyperliquid', symbol: 'HYPE', mint: null, instrumentId: 'coin:hyperliquid' },
  { assetKey: 'solana', coinId: 'solana', name: 'Solana', symbol: 'SOL', mint: SOL_MINT, instrumentId: 'solana:pool:' + SOL_POOL },
]

/** Unreviewed networks can only use a coin-level history instrument. The key
 * is explicitly approved at editorial selection, with no contract or venue inferred. */
export function coinIdentity(key: string): EditorialIdentity | undefined {
  if (typeof key !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(key)) return undefined
  return editorialIdentities.find(a => a.assetKey === key) ?? {
    assetKey: key, coinId: key, name: key.replaceAll('-', ' '), symbol: key,
    mint: null, instrumentId: 'coin:' + key,
  }
}

export async function editorialCandidates(url: string, token: string, request = fetch, validationTime?: number) {
  if (!url || !token) throw new Error('Editorial assets unavailable')
  const response = await request(url, {
    headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(5000), redirect: 'error',
  })
  if (!response.ok) throw new Error('Editorial assets unavailable')
  const body = await response.json() as { asOf: string, expiresAt: string, assets: { coinId: string }[] }
  // A cold cache can generate the shortlist after the request starts.
  const now = validationTime ?? Date.now()
  if (!(Date.parse(body.asOf) <= now && now < Date.parse(body.expiresAt)) ||
      !Array.isArray(body.assets) || !body.assets.length ||
      body.assets.some(a => !a || typeof a.coinId !== 'string' || !a.coinId.trim())) {
    throw new Error('Invalid editorial assets')
  }
  const ids = new Set(body.assets.map(a => a.coinId))
  const identities = Array.from(ids, id => coinIdentity(id))
  if (identities.some(id => !id)) throw new Error('Invalid editorial identity')
  return identities as EditorialIdentity[]
}
