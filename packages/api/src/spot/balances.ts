import { isSwapBalanceRow } from '@myboon/shared/spot'

// Helius DAS API (getAssetsByOwner) — same JSON-RPC endpoint as HELIUS_RPC_URL
// used elsewhere in this repo. The Helius key is
// metered/paid, unlike the free public RPC Meteora/Pacifica fall back to, so
// this call must stay server-side and never be exposed via an
// `EXPO_PUBLIC_*` client env var. HELIUS_RPC_URL is read in
// bootstrap/config.ts only and arrives here as `heliusRpcUrl`.
const BALANCES_CACHE_TTL_MS = 15_000

interface HeliusTokenInfo {
  symbol?: string
  balance?: number
  supply?: number
  decimals?: number
  price_info?: {
    price_per_token?: number
    total_price?: number
    currency?: string
  }
}

interface HeliusAsset {
  id: string
  interface?: string
  ownership?: { owner?: string }
  content?: {
    metadata?: { name?: string; symbol?: string }
    links?: { image?: string }
  }
  token_info?: HeliusTokenInfo
}

interface HeliusGetAssetsByOwnerResult {
  items?: HeliusAsset[]
  total?: number
  page?: number
  limit?: number
  errors?: unknown[]
  nativeBalance?: {
    lamports?: number
    price_per_sol?: number
    total_price?: number
  }
}

// Preserve provenance without changing JSON returned by the legacy Spot route.
// Helius emits integer balances as JSON numbers. Capture original digits before
// the JS number conversion loses precision, keeping the existing wire response.
const preciseAmounts = new WeakMap<object,string>()
// A fractional/exponential JSON literal may round to an apparently safe integer.
const invalidUnits = new WeakSet<object>()
export function balanceRaw(row:SpotTokenBalance) {
  return preciseAmounts.get(row) ?? (Number.isSafeInteger(Number(row.amount)) ? row.amount : null)
}
function rememberOrigin(row:SpotTokenBalance,kind:'native'|'spl',source?:object){
  origins.set(row,kind)
  if (source && invalidUnits.has(source)) invalidUnits.add(row)
  const raw=source && preciseAmounts.get(source)
  if(raw)preciseAmounts.set(row,raw)
}
const origins = new WeakMap<SpotTokenBalance,'native'|'spl'>()
export function balanceOrigin(row:SpotTokenBalance) { return origins.get(row) }

export interface SpotTokenBalance {
  mint: string
  symbol: string | null
  name: string | null
  icon: string | null
  decimals: number
  amount: string
  uiAmount: number
  priceUsd: number | null
  valueUsd: number | null
}

// Record page coverage before filtering non-fungible assets. Keep legacy Spot JSON unchanged.
const limitedPages = new WeakSet<SpotWalletBalances>()
export function pageLimitReached(wallet: SpotWalletBalances) {
  return limitedPages.has(wallet)
}
export interface SpotWalletBalances {
  wallet: string
  totalValueUsd: number | null
  tokens: SpotTokenBalance[]
}

// Only a complete DAS page can back an actionable read. Keep this evidence
// off the legacy wire, including duplicates rejected before row conversion.
const swapPages = new WeakMap<SpotWalletBalances, Set<string>>()

// A full first page is still useful to legacy readers within the TTL,
// but cannot establish that the spendable token list is complete.
function pageCoverage(result: HeliusGetAssetsByOwnerResult): 'complete' | 'limited' | 'invalid' {
  const { items, page, limit = 1000, total, errors } = result
  if (!Array.isArray(items) || (page !== undefined && page !== 1) ||
      !Number.isInteger(limit) || limit < 1 || limit > 1000 || items.length > limit ||
      (total !== undefined && (!Number.isInteger(total) || total < items.length)) ||
      (errors !== undefined && (!Array.isArray(errors) || errors.length > 0))) return 'invalid'
  if (items.length === limit) return 'limited'
  return total === undefined || total === items.length ? 'complete' : 'invalid'
}

export function swapBalances(wallet: string, balances: SpotWalletBalances) {
  const excluded = swapPages.get(balances)
  if (!excluded || balances.wallet !== wallet) throw new Error('Unverified Swap balance page')
  const tokens = balances.tokens.flatMap((token) => {
    if (excluded.has(token.mint) || invalidUnits.has(token)) return []
    const row = { ...token, kind: balanceOrigin(token), amount: balanceRaw(token) }
    // The wrapped SPL mint aliases the native route. Only nativeBalance can fund it.
    return isSwapBalanceRow(row) ? [row] : []
  })
  return { wallet, tokens }
}

const NATIVE_SOL_MINT = 'So11111111111111111111111111111111111111112'

// This screen's total is user-facing net worth — a NaN/Infinity/negative
// value from upstream must never silently flow into a sum a user reads as
// their balance. `typeof x === 'number'` alone accepts all three.
function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function fungibleTokenBalance(asset: HeliusAsset): SpotTokenBalance | null {
  const info = asset.token_info
  if (!info || !isFiniteNonNegative(info.balance) || !isFiniteNonNegative(info.decimals)) return null

  const uiAmount = info.balance / 10 ** info.decimals
  const priceUsd = isFiniteNonNegative(info.price_info?.price_per_token) ? info.price_info!.price_per_token! : null
  const rawTotalPrice = info.price_info?.total_price
  const valueUsd = isFiniteNonNegative(rawTotalPrice)
    ? rawTotalPrice
    : (priceUsd !== null ? priceUsd * uiAmount : null)

  return {
    mint: asset.id,
    symbol: asset.content?.metadata?.symbol ?? info.symbol ?? null,
    name: asset.content?.metadata?.name ?? null,
    icon: asset.content?.links?.image ?? null,
    decimals: info.decimals,
    amount: String(info.balance),
    uiAmount,
    priceUsd,
    valueUsd,
  }
}

function nativeSolBalance(result: HeliusGetAssetsByOwnerResult): SpotTokenBalance | null {
  const native = result.nativeBalance
  if (!native || !isFiniteNonNegative(native.lamports) || native.lamports <= 0) return null

  const uiAmount = native.lamports / 1e9
  const priceUsd = isFiniteNonNegative(native.price_per_sol) ? native.price_per_sol! : null
  const valueUsd = isFiniteNonNegative(native.total_price)
    ? native.total_price!
    : (priceUsd !== null ? priceUsd * uiAmount : null)

  return {
    mint: NATIVE_SOL_MINT,
    symbol: 'SOL',
    name: 'Solana',
    icon: null,
    decimals: 9,
    amount: String(native.lamports),
    uiAmount,
    priceUsd,
    valueUsd,
  }
}

export interface SpotBalancesOptions {
  /** HELIUS_RPC_URL, read in bootstrap/config.ts; unset or empty means "not configured". */
  heliusRpcUrl?: string
}

export interface SpotBalances {
  /** Shared by the /spot routes and the wallet summary's spot venue (#742). */
  fetchWalletBalances(wallet: string): Promise<SpotWalletBalances>
}

export function createSpotBalances(options: SpotBalancesOptions = {}): SpotBalances {
  const heliusRpcUrl = options.heliusRpcUrl || ''
  const inFlight = new Map<string, Promise<SpotWalletBalances>>()
  const balancesCache = new Map<string, { data: SpotWalletBalances; expiresAt: number }>()

  async function heliusRpc<T>(method: string, params: unknown): Promise<T> {
    if (!heliusRpcUrl) throw new Error('HELIUS_RPC_URL not configured')

    const res = await fetch(heliusRpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'myboon-spot', method, params }),
    })

    if (!res.ok) {
      throw new Error(`Helius ${method} failed (${res.status})`)
    }

    const json = JSON.parse(await res.text(),function(this:object,key:string,value:unknown,context?:{source?:string}){
      if (key === 'balance' || key === 'lamports') {
        if (preciseAmounts.has(this) || (context?.source && !/^\d{1,20}$/.test(context.source))) {
          invalidUnits.add(this)
        } else if (context?.source) {
          preciseAmounts.set(this, context.source)
        }
      }
      return value
    }) as { result?: T; error?: { message?: string } }
    if (json.error) throw new Error(json.error.message ?? `Helius ${method} returned an error`)
    if (json.result === undefined) throw new Error(`Helius ${method} returned no result`)
    return json.result
  }

  async function fetchWalletBalances(wallet: string): Promise<SpotWalletBalances> {
    const cached = balancesCache.get(wallet)
    const now = Date.now()
    if (cached && cached.expiresAt > now) return cached.data

    const pending = inFlight.get(wallet)
    if (pending) return pending
    const request = loadWalletBalances(wallet, now).finally(() => inFlight.delete(wallet))
    inFlight.set(wallet, request)
    return request
  }

  async function loadWalletBalances(wallet: string, now: number): Promise<SpotWalletBalances> {
    const result = await heliusRpc<HeliusGetAssetsByOwnerResult>('getAssetsByOwner', {
      ownerAddress: wallet,
      page: 1,
      limit: 1000,
      displayOptions: {
        showFungible: true,
        showNativeBalance: true,
        showZeroBalance: false,
      },
    })

    const tokens: SpotTokenBalance[] = []
    const sol = nativeSolBalance(result)
    if (sol) { rememberOrigin(sol,'native',result.nativeBalance); tokens.push(sol) }

    const seen = new Set<string>()
    const excluded = new Set<string>()
    for (const asset of result.items ?? []) {
      if (asset?.interface !== 'FungibleToken' && asset?.interface !== 'FungibleAsset') continue
      const owner = asset.ownership?.owner
      if (asset.id !== NATIVE_SOL_MINT && (seen.has(asset.id) || (owner !== undefined && owner !== wallet))) {
        excluded.add(asset.id)
      }
      seen.add(asset.id)
      const token = fungibleTokenBalance(asset)
      if (token) { rememberOrigin(token,'spl',asset.token_info); tokens.push(token) }
    }

    tokens.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0))

    // A wallet holding zero tokens, or holding only tokens Helius has no price
    // for, is a legitimate $0 total — not a failure. `null` is reserved for a
    // genuine upstream/parse problem (handled by the route's try/catch);
    // an empty knownValues list here must never be conflated with that case.
    const knownValues = tokens.map((token) => token.valueUsd).filter((value): value is number => value !== null)
    const totalValueUsd = knownValues.reduce((sum, value) => sum + value, 0)

    const data: SpotWalletBalances = { wallet, totalValueUsd, tokens }
    if ((result.items?.length ?? 0) >= 1000) limitedPages.add(data)
    const coverage = pageCoverage(result)
    if (coverage === 'complete') swapPages.set(data, excluded)
    if (coverage !== 'invalid') balancesCache.set(wallet, { data, expiresAt: now + BALANCES_CACHE_TTL_MS })
    return data
  }

  return { fetchWalletBalances }
}

// The wallet summary's spot venue is a module-level constant, so it reads
// through this shared instance. createApp installs the configured one
// (configureSpotBalances, same shape as the #833 configure* calls) and hands
// the same instance to createSpotRoutes, so /spot and the summary keep sharing
// one 15-second cache. Until then it has no Helius URL.
let sharedBalances = createSpotBalances()

export function configureSpotBalances(balances: SpotBalances): void {
  sharedBalances = balances
}

export function fetchWalletBalances(wallet: string): Promise<SpotWalletBalances> {
  return sharedBalances.fetchWalletBalances(wallet)
}

