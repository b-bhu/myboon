// Reviewed identities. Never infer a network, contract or trade route from a ticker.
export const SOL_POOL = 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE'
export const SOL_POOL_INSTRUMENT = 'solana:pool:' + SOL_POOL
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
  { assetKey: 'solana', coinId: 'solana', name: 'Solana', symbol: 'SOL', mint: SOL_MINT, instrumentId: 'coin:solana' },
]

// Older publishers attached the Orca instrument to every SOL post. Only retain
// that reviewed pool for explicit pool coverage. Never accept a URL or address
// from the editor as a new market instrument.
export function solUpdateInstrument(headline: string, body: string) {
  const pair = String.raw`\bw?sol\s*[/-]\s*usdc\b`
  const pool = String.raw`(?:liquidity\s+)?(?:whirl)?pool\b`
  const reviewed = new RegExp(String.raw`\borca(?:['’]s)?\s+${pair}\s+${pool}|${pair}\s+(?:${pool}\s+)?on\s+orca\b`, 'i')
  const namedPool = /\bw?sol\s*[/-]\s*[\w$]+\s+(?:liquidity\s+)?(?:whirl)?pool\b/i
  const text = [headline, body].filter(value => typeof value === 'string')
  if (text.some(value => reviewed.test(value) || value.split(/[^a-zA-Z0-9]+/).includes(SOL_POOL))) return SOL_POOL_INSTRUMENT
  // A different named pool cannot be represented by our reviewed Orca pair.
  return text.some(value => namedPool.test(value)) ? null : 'coin:solana'
}

export function matchesUpdateInstrument(key: string, instrument: string | null) {
  return !!instrument && (instrument === coinIdentity(key)?.instrumentId ||
    (key === 'solana' && instrument === SOL_POOL_INSTRUMENT))
}

// The venue symbols are reviewed independently of the shortlist's display tickers.
const phoenix = new Map([['bitcoin', 'BTC'], ['ethereum', 'ETH'], ['solana', 'SOL']])
export function reviewedPhoenixSymbol(assetKey: string): string | undefined {
  return phoenix.get(assetKey)
}

export function eligibleActionKinds(assetKey: string): ('swap' | 'spot' | 'perps')[] {
  const actions: ('swap' | 'spot' | 'perps')[] = []
  if (assetKey === 'solana') actions.push('swap', 'spot')
  if (reviewedPhoenixSymbol(assetKey)) actions.push('perps')
  return actions
}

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
  const body = await response.json() as { asOf: string, expiresAt: string, assets: { coinId: string; name?: unknown; symbol?: unknown }[] }
  // A cold cache can generate the shortlist after the request starts.
  const now = validationTime ?? Date.now()
  if (!(Date.parse(body.asOf) <= now && now < Date.parse(body.expiresAt)) ||
      !Array.isArray(body.assets) || !body.assets.length ||
      body.assets.some(a => !a || typeof a.coinId !== 'string' || !a.coinId.trim())) {
    throw new Error('Invalid editorial assets')
  }
  const candidates = new Map<string, EditorialIdentity>()
  for (const { coinId, name, symbol } of body.assets) {
    if (candidates.has(coinId)) continue
    const identity = coinIdentity(coinId)
    if (!identity) throw new Error('Invalid editorial identity')
    // Never let the provider override reviewed metadata or supply routing fields.
    const reviewed = editorialIdentities.some(a => a.assetKey === coinId)
    candidates.set(coinId, reviewed ? identity : {
      ...identity,
      name: displayText(name, 100) ?? identity.name,
      symbol: displayText(symbol, 32)?.toUpperCase() ?? identity.symbol,
    })
  }
  return [...candidates.values()]
}

function displayText(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string' || /[\p{Cc}\p{Cf}<>]/u.test(value)) return undefined
  const text = value.trim()
  return text && text.length <= limit ? text : undefined
}
