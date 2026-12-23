import { DEFAULT_PRICES_TTL_MS } from '../hyperliquid/prices.js'
import {
  DEFAULT_BRIDGE_URL,
  DEFAULT_CLOB_HOST,
  DEFAULT_POLYMARKET_BUILDER_CODE,
  DEFAULT_RELAYER_URL,
} from '../polymarket/trading/contracts.js'
import { createPhoenixConfig, type PhoenixConfig } from '../phoenix/config.js'

export type ApiConfig = {
  supabaseUrl: string
  supabaseServiceRoleKey: string
  notificationTokenKey?: string
  notificationDatabaseUrl?: string
  notificationCaFile?: string
  notificationsEnabled?: boolean
  notificationActivityEnabled?: boolean
  privyAppId?: string
  expoAccessToken?: string
  internalDashboardToken?: string
  /** #958: `name:role:sha256hex` entries, comma-separated; see docs/DEPLOY.md. */
  internalApiKeys?: string
  internalPolymarketCatalogWriteToken?: string
  port: number
  host: string
  /** HYPERLIQUID_PRICES_TTL_MS: createHyperliquidPrices()'s freshness window. */
  hyperliquidPricesTtlMs: number
  /** PHOENIX_* settings (#831); omitted means the built-in defaults. */
  phoenix?: PhoenixConfig
  tokenIdentityEnabled: boolean
  tokenRegistryEnabled: boolean
  tokenRegistryLruMax: number
  tokenRegistryFoundTtlMs: number
  tokenRegistryMissTtlMs: number
  tokenRegistryStaleAfterMs: number
  tokenUpstreamMaxConcurrency: number
  tokenUpstreamRpm: number
  tokenUpstreamCooldownMs: number
  tokenUpstreamMaxPerRequest: number
  tokenUpstreamRequestBudgetMs: number
  tokenUpstreamQueueMax: number
  tokensApiKey?: string
  jupApiKey?: string
  jupApiBase?: string
  /** JUPITER_API_BASE: token-search base override; unset keeps the lite-api.jup.ag default. */
  jupiterApiBase?: string
  /** CLOB_HOST: Polymarket CLOB base for the market reads and /clob proxies; unset keeps clob.polymarket.com. */
  polymarketClobHost: string
  /** POLYMARKET_RELAYER_URL: Relayer base for /clob/relayer-proxy; unset keeps relayer-v2.polymarket.com. */
  polymarketRelayerUrl: string
  /** POLYMARKET_BRIDGE_URL: Bridge base for the /clob/bridge routes; unset keeps bridge.polymarket.com. */
  polymarketBridgeUrl: string
  /** POLYMARKET_BUILDER_CODE: public attribution code sent on Bridge requests. */
  polymarketBuilderCode: string
  /** POLYMARKET_BUILDER_API_KEY/SECRET/PASSPHRASE: missing values make /clob/builder/sign refuse, never sign. */
  polymarketBuilderApiKey?: string
  polymarketBuilderSecret?: string
  polymarketBuilderPassphrase?: string
  /** PACIFICA_API_BASE / PACIFICA_ICON_BASE: unset or empty keeps the Pacifica defaults. */
  pacificaApiBase?: string
  pacificaIconBase?: string
  /** HELIUS_RPC_URL as set, for /spot; unlike solanaRpcUrl it has no SOLANA_RPC_URL fallback. */
  heliusRpcUrl?: string
  heliusApiKey?: string
  /** Relay's wallet Move key, read from RELAY_API_KEY; optional so a missing key degrades instead of stopping the API. */
  relayApiKey?: string
  swapPriorityFeeMaxLamports?: string
  swapTradingEnabled?: boolean
  calendarBackpackEnabled?: boolean
  birdeyeApiKey?: string
  /** COINGECKO_API_KEY (#1183): server-held key for CoinGecko reads. */
  coingeckoApiKey?: string
  /** COINGECKO_API_BASE (#1183): CoinGecko base with the trailing slash removed. */
  coingeckoApiBase: string
  /** COINGECKO_RPM (#1183, #1207): upstream calls per sliding 60s window. Default 60; accepts up to 500 (Analyst plan). */
  coingeckoRpm: number
  solanaRpcUrl?: string
  solanaDevnetRpcUrl?: string
  polygonRpcUrl?: string
  solanaWsRpcUrl?: string
  solanaDevnetWsRpcUrl?: string
  trustProxyHeaders?: boolean
  /** X402_ENABLED (#988): only the exact value `true` turns the paid API on. The settings below are read only then. */
  x402Enabled?: boolean
  x402Network?: string
  x402PayTo?: string
  x402FacilitatorUrl?: string
  x402PriceUsd?: string
  /** X402_BAZAAR_ENABLED (#990): only the exact value `true` declares the Bazaar listing. Read only when X402_ENABLED is on. */
  x402BazaarEnabled?: boolean
}

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const supabaseUrl = env.SUPABASE_URL
  const supabaseServiceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY
  const jupApiKey = env.JUP_API_KEY
  const missing: string[] = []
  if (!supabaseUrl) missing.push('SUPABASE_URL')
  if (!supabaseServiceRoleKey) missing.push('SUPABASE_SERVICE_ROLE_KEY')
  if (!jupApiKey) missing.push('JUP_API_KEY')

  if (missing.length > 0) {
    console.error(`[api] Missing required env vars: ${missing.join(', ')}`)
    process.exit(1)
  }

  // Relay's wallet Move key (Decision Log D55: server-side, never in the app).
  // Its absence is a degraded mode, not a startup failure: the API still
  // serves every other route.
  const relayApiKey = env.RELAY_API_KEY?.trim() || undefined
  if (!relayApiKey) {
    console.warn(
      '[api] RELAY_API_KEY is not set; wallet Move quote/status routes will return 503 until it is configured',
    )
  }

  // CoinGecko (#1183): same degraded mode as Relay — a missing key is not a
  // startup failure, the CoinGecko routes just report 503 until it is set.
  const coingeckoApiKey = env.COINGECKO_API_KEY?.trim() || undefined
  if (!coingeckoApiKey) {
    console.warn(
      '[api] COINGECKO_API_KEY is not set; CoinGecko data may be unavailable',
    )
  }

  const tokenIdentityEnabled = env.TOKEN_IDENTITY_ENABLED === '1' || env.TOKEN_IDENTITY_ENABLED === 'true'
  const tokenRegistryEnabled = env.TOKEN_REGISTRY_ENABLED === '1' || env.TOKEN_REGISTRY_ENABLED === 'true'
  const positiveInt = (name: string, fallback: number): number => {
    const raw = env[name]
    if (!raw || !/^\d+$/.test(raw)) return fallback
    const value = Number(raw)
    return Number.isSafeInteger(value) && value > 0 ? value : fallback
  }
  // Same values createHyperliquidPrices used to read inline: a safe positive
  // integer wins, anything else (unset, NaN, 0, negative) keeps the default.
  const envPricesTtlMs = Number(env.HYPERLIQUID_PRICES_TTL_MS)
  const hyperliquidPricesTtlMs = Number.isSafeInteger(envPricesTtlMs) && envPricesTtlMs > 0
    ? envPricesTtlMs
    : DEFAULT_PRICES_TTL_MS

  // Polymarket env: same fallbacks the trading and read modules used to read inline.
  const polymarketClobHost = env.CLOB_HOST || DEFAULT_CLOB_HOST
  const polymarketRelayerUrl = env.POLYMARKET_RELAYER_URL || DEFAULT_RELAYER_URL
  const polymarketBridgeUrl = env.POLYMARKET_BRIDGE_URL || DEFAULT_BRIDGE_URL
  const polymarketBuilderCode = env.POLYMARKET_BUILDER_CODE || DEFAULT_POLYMARKET_BUILDER_CODE

  const solanaRpcUrl = env.SOLANA_RPC_URL?.trim() || env.HELIUS_RPC_URL?.trim() || 'https://api.mainnet-beta.solana.com'
  const solanaDevnetRpcUrl = env.SOLANA_DEVNET_RPC_URL?.trim() || 'https://api.devnet.solana.com'
  const polygonRpcUrl = env.POLYGON_RPC_URL?.trim() || 'https://polygon-rpc.com'

  // Keep the server-owned fee ceiling bounded even when deployment config is
  // incomplete. Invalid values fall back to a conservative one-million
  // lamport cap rather than allowing an unbounded provider request.
  const configuredPriorityFee = env.SWAP_PRIORITY_FEE_MAX_LAMPORTS
  const priorityFee = configuredPriorityFee && /^[0-9]+$/.test(configuredPriorityFee)
    && configuredPriorityFee.length <= 20
    && BigInt(configuredPriorityFee) <= 18_446_744_073_709_551_615n
    ? BigInt(configuredPriorityFee).toString()
    : '1000000'

  // X402_* (#988, #990): nothing else is read unless the flag is exactly `true`.
  const x402Enabled = env.X402_ENABLED === 'true'
  const x402Settings = x402Enabled ? {
    x402Network: env.X402_NETWORK?.trim() || undefined,
    x402PayTo: env.X402_PAY_TO?.trim() || undefined,
    x402FacilitatorUrl: env.X402_FACILITATOR_URL?.trim() || undefined,
    x402PriceUsd: env.X402_PRICE_USD?.trim() || undefined,
    x402BazaarEnabled: env.X402_BAZAAR_ENABLED === 'true',
  } : {}

  return {
    notificationTokenKey: env.NOTIFICATIONS_TOKEN_KEY?.trim(),
    notificationDatabaseUrl: env.NOTIFICATIONS_DATABASE_URL?.trim(),
    notificationCaFile: env.NOTIFICATIONS_CA_FILE?.trim(),
    notificationsEnabled: env.NOTIFICATIONS_ENABLED === 'true',
    notificationActivityEnabled: env.NOTIFICATIONS_ACTIVITY_ENABLED === 'true',
    privyAppId: env.PRIVY_APP_ID?.trim(),
    expoAccessToken: env.EXPO_ACCESS_TOKEN?.trim(),
    ...x402Settings,
    x402Enabled,
    supabaseUrl: supabaseUrl!,
    supabaseServiceRoleKey: supabaseServiceRoleKey!,
    internalDashboardToken: env.INTERNAL_DASHBOARD_TOKEN,
    internalApiKeys: env.INTERNAL_API_KEYS,
    internalPolymarketCatalogWriteToken: env.INTERNAL_POLYMARKET_CATALOG_WRITE_TOKEN,
    port: parseInt(env.PORT ?? '3000', 10),
    host: env.HOST ?? '0.0.0.0',
    tokenIdentityEnabled,
    tokenRegistryEnabled,
    tokenRegistryLruMax: positiveInt('TOKEN_REGISTRY_LRU_MAX', 50_000),
    tokenRegistryFoundTtlMs: positiveInt('TOKEN_REGISTRY_FOUND_TTL_MS', 7 * 24 * 60 * 60 * 1000),
    tokenRegistryMissTtlMs: positiveInt('TOKEN_REGISTRY_MISS_TTL_MS', 10 * 60 * 1000),
    tokenRegistryStaleAfterMs: positiveInt('TOKEN_REGISTRY_STALE_AFTER_MS', 24 * 60 * 60 * 1000),
    tokenUpstreamMaxConcurrency: positiveInt('TOKEN_UPSTREAM_MAX_CONCURRENCY', 2),
    tokenUpstreamRpm: positiveInt('TOKEN_UPSTREAM_RPM', 30),
    tokenUpstreamCooldownMs: positiveInt('TOKEN_UPSTREAM_COOLDOWN_MS', 300_000),
    tokenUpstreamMaxPerRequest: positiveInt('TOKEN_UPSTREAM_MAX_PER_REQUEST', 50),
    tokenUpstreamRequestBudgetMs: positiveInt('TOKEN_UPSTREAM_REQUEST_BUDGET_MS', 2_000),
    tokenUpstreamQueueMax: positiveInt('TOKEN_UPSTREAM_QUEUE_MAX', 1000),
    hyperliquidPricesTtlMs,
    phoenix: loadPhoenixConfig(env),
    tokensApiKey: env.TOKENS_API_KEY,
    jupApiKey,
    jupApiBase: env.JUP_API_BASE,
    jupiterApiBase: env.JUPITER_API_BASE,
    polymarketClobHost,
    polymarketRelayerUrl,
    polymarketBridgeUrl,
    polymarketBuilderCode,
    polymarketBuilderApiKey: env.POLYMARKET_BUILDER_API_KEY,
    polymarketBuilderSecret: env.POLYMARKET_BUILDER_SECRET,
    polymarketBuilderPassphrase: env.POLYMARKET_BUILDER_PASSPHRASE,
    pacificaApiBase: env.PACIFICA_API_BASE,
    pacificaIconBase: env.PACIFICA_ICON_BASE,
    heliusRpcUrl: env.HELIUS_RPC_URL,
    heliusApiKey: env.HELIUS_API_KEY?.trim(),
    relayApiKey,
    swapPriorityFeeMaxLamports: priorityFee,
    swapTradingEnabled: env.SWAP_TRADING_KILL_SWITCH !== '1' && env.SWAP_TRADING_KILL_SWITCH !== 'true',
    solanaRpcUrl,
    solanaDevnetRpcUrl,
    polygonRpcUrl,
    solanaWsRpcUrl: env.SOLANA_WS_RPC_URL?.trim() || undefined,
    solanaDevnetWsRpcUrl: env.SOLANA_DEVNET_WS_RPC_URL?.trim() || undefined,
    trustProxyHeaders: env.TRUST_PROXY_HEADERS === '1' || env.TRUST_PROXY_HEADERS === 'true',
    calendarBackpackEnabled: env.CALENDAR_BACKPACK_ENABLED !== '0' && env.CALENDAR_BACKPACK_ENABLED !== 'false',
    birdeyeApiKey: env.BIRDEYE_API_KEY?.trim() || undefined,
    coingeckoApiKey,
    coingeckoApiBase: (env.COINGECKO_API_BASE?.trim() || 'https://pro-api.coingecko.com/api/v3').replace(/\/+$/, ''),
    coingeckoRpm: positiveInt('COINGECKO_RPM', 60),
  }
}

/** The PHOENIX_* env vars, read here only (#831). An unset or invalid value falls through to the default in phoenix/config.ts. */
export function loadPhoenixConfig(env: NodeJS.ProcessEnv = process.env): PhoenixConfig {
  const positiveInt = (name: string): number | undefined => {
    const parsed = Number.parseInt(env[name] ?? '', 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
  }
  const indexInt = (name: string): number | undefined => {
    const parsed = Number.parseInt(env[name] ?? '', 10)
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
  }

  return createPhoenixConfig({
    discovery: {
      refreshMs: positiveInt('PHOENIX_DISCOVERY_REFRESH_MS'),
      comparisonMaxMs: positiveInt('PHOENIX_DISCOVERY_COMPARISON_MAX_MS'),
      statsFreshMs: positiveInt('PHOENIX_DISCOVERY_STATS_FRESH_MS'),
      statsMaxMs: positiveInt('PHOENIX_DISCOVERY_STATS_MAX_MS'),
      catalogFreshMs: positiveInt('PHOENIX_DISCOVERY_CATALOG_FRESH_MS'),
      catalogMaxMs: positiveInt('PHOENIX_DISCOVERY_CATALOG_MAX_MS'),
    },
    referralCode: env.PHOENIX_REFERRAL_CODE,
    journalPath: env.PHOENIX_JOURNAL_PATH,
    apiBase: env.PHOENIX_API_BASE || undefined,
    wsUrl: env.PHOENIX_WS_URL || undefined,
    rpcUrl: env.PHOENIX_RPC_URL || env.SOLANA_RPC_URL || undefined,
    builderAuthority: env.PHOENIX_BUILDER_AUTHORITY || undefined,
    builderPdaIndex: indexInt('PHOENIX_BUILDER_PDA_INDEX'),
    builderSubaccountIndex: indexInt('PHOENIX_BUILDER_SUBACCOUNT_INDEX'),
    requestTimeoutMs: positiveInt('PHOENIX_REQUEST_TIMEOUT_MS'),
    statusCacheTtlMs: positiveInt('PHOENIX_STATUS_CACHE_TTL_MS'),
    marketsCacheTtlMs: positiveInt('PHOENIX_MARKETS_CACHE_TTL_MS'),
    marketStatsCacheTtlMs: positiveInt('PHOENIX_MARKET_STATS_CACHE_TTL_MS'),
    marketStatsTimeoutMs: positiveInt('PHOENIX_MARKET_STATS_TIMEOUT_MS'),
    candlesCacheTtlMs: positiveInt('PHOENIX_CANDLES_CACHE_TTL_MS'),
    maxCandleLimit: positiveInt('PHOENIX_MAX_CANDLE_LIMIT'),
  })
}
