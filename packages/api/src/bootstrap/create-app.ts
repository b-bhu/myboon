import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { createSupabaseClient } from '@myboon/shared/supabase-client'
import { createCalendarRoutes } from '../calendar/routes.js'
import { createCoingeckoClient } from '../coingecko/client.js'
import { createEditorialShortlist } from '../coingecko/shortlist.js'
import { createMarketReadRoutes } from '../coingecko/market-routes.js'
import { activityRoutes, latestActivityEvent, retainedEvent } from '../activity-engine/routes.js'
import { discoveryRoutes } from '../coingecko/discovery-routes.js'
import { sentimentSource } from '../activity-engine/sentiment.js'
import { createDestinations } from '../latest-updates/destinations.js'
import { createDepthReader } from '../raydium/depth-reader.js'
import { createEarnRoutes } from '../earn/routes.js'
import { createContextRoutes } from '../tokens/context.js'
import { createTokenActions } from '../tokens/actions.js'
import { notificationRegistry } from '../notifications/registry.js'
import { createNotificationRoutes } from '../notifications/routes.js'
import { createMarketHeatmapRoutes } from '../market-heatmap/routes.js'
import { createCoinHeatmap } from '../market-heatmap/coingecko.js'
import { coinWalletActivity } from '../wallet-activity/coingecko.js'
import { createTokenSafetyRoutes } from '../token-safety/routes.js'
import { createWalletActivityRoutes } from '../wallet-activity/index.js'
import { createClobRoutes } from '../clob.js'
import { createInternalPolymarketCatalogRoutes } from '../internal/polymarket-catalog.js'
import { createInternalAtlasRoutes } from '../internal/atlas-routes.js'
import { buildCallerRegistry } from '../internal/callers.js'
import { createLatestUpdateRoutes } from '../latest-updates/routes.js'
import { configurePacificaClient } from '../pacifica/client.js'
import { createPacificaRoutes } from '../pacifica/routes.js'
import { createPhoenixConfig, createPhoenixRoutes, createPhoenixUpstream } from '../phoenix/index.js'
import { createPolymarketReadRoutes } from '../polymarket/routes/index.js'
import { SupabasePolymarketCatalogStore } from '../polymarket/catalog/supabase-store.js'
import { PolymarketUpDownService } from '../polymarket/read/updown.js'
import {
  SupabaseUpDownReferencePriceStore,
  UpDownPriceService,
} from '../polymarket/read/updown-prices.js'
import { configureSpotBalances, createSpotBalances } from '../spot/balances.js'
import { createSpotRoutes } from '../spot/routes.js'
import { createWalletSummaryRoutes } from '../wallet-summary/routes.js'
import { createWalletSummaryService } from '../wallet-summary/service.js'
import { walletVenues } from '../wallet-summary/venues/index.js'
import { createPhoenixPositionsReader } from '../wallet-summary/venues/phoenix.js'
import { createPhoenixOrdersReader } from '../wallet-summary/venues/phoenix-orders.js'
import { createWalletMoveRoutes } from '../wallet-move/routes.js'
import { createHyperliquidPrices } from '../hyperliquid/prices.js'
import { createHyperliquidRoutes } from '../hyperliquid/routes.js'
import { createStoryRoutes } from '../stories/routes.js'
import { createSwapRoutes } from '../swap/routes.js'
import { createMemorySwapExecutionStore } from '../swap/store.js'
import {
  iconSourceUrlForAssetId,
  iconSourceUrlForMint,
  resolveCatalog,
  resolveRef,
  warmMintIdentities,
  tokenRegistrySeeds,
  configureTokenIdentityFlag,
} from '../tokens/identity-service.js'
import { createOptionalTokenRegistry, TokenRegistry } from '../tokens/registry/token-registry.js'
import { SupabaseTokenRegistryStore } from '../tokens/registry/store.js'
import type { RegistryConfig } from '../tokens/registry/token-registry.js'
import { configureJupiterSearch } from '../tokens/jupiter-tokens.js'
import { configureClobBase } from '../polymarket/read/market-read.js'
import { createTokenRoutes } from '../tokens/routes.js'
import { createRpcRoutes, createRpcRateLimiter, type RpcRateLimiter } from '../rpc/routes.js'
import { createX402Routes } from '../x402/routes.js'
import { parseX402Config } from '../x402/config.js'
import type { FacilitatorClient } from '@x402/core/server'
import type { ApiConfig } from './config.js'

export function createApp(config: ApiConfig, options: {
  rpcRateLimiter?: RpcRateLimiter
  /** Tests inject a fake facilitator and upstream fetch for the paid API (#988); production leaves these out. */
  x402?: { facilitator?: FacilitatorClient; fetchImpl?: typeof fetch }
} = {}): Hono {
  // Env-derived settings arrive only through ApiConfig (#833): the venue
  // modules take their values from here instead of reading the raw env.
  configureTokenIdentityFlag(config.tokenIdentityEnabled)
  configureJupiterSearch({ apiBase: config.jupiterApiBase, apiKey: config.jupApiKey })
  configureClobBase(config.polymarketClobHost)
  // The wallet summary's Pacifica and spot venues read through these (#831);
  // /spot shares the same balances instance so both keep one cache.
  configurePacificaClient({ apiBase: config.pacificaApiBase })
  const spotBalances = createSpotBalances({ heliusRpcUrl: config.heliusRpcUrl })
  configureSpotBalances(spotBalances)
  const tokenRegistry = createOptionalTokenRegistry(config.tokenRegistryEnabled, () => new TokenRegistry({
    store: new SupabaseTokenRegistryStore(config.supabaseUrl, config.supabaseServiceRoleKey),
    seeds: tokenRegistrySeeds(),
    config: {
      lruMax: config.tokenRegistryLruMax, foundTtlMs: config.tokenRegistryFoundTtlMs,
      missTtlMs: config.tokenRegistryMissTtlMs, staleAfterMs: config.tokenRegistryStaleAfterMs,
      maxConcurrency: config.tokenUpstreamMaxConcurrency, rpm: config.tokenUpstreamRpm,
      cooldownMs: config.tokenUpstreamCooldownMs, maxPerRequest: config.tokenUpstreamMaxPerRequest,
      requestBudgetMs: config.tokenUpstreamRequestBudgetMs, queueMax: config.tokenUpstreamQueueMax,
    } satisfies RegistryConfig,
  }))
  if (tokenRegistry) tokenRegistry.counter.start()
  const registryWarm = tokenRegistry
    ? async (mints: readonly string[]) => { await tokenRegistry.lookupMany(mints) }
    : warmMintIdentities
  const resolveTokenRef = tokenRegistry
    ? (ref: string) => resolveRef(ref, { registryRowForMint: (mint) => tokenRegistry.getCachedRow(mint) })
    : resolveRef
  const registryIconSourceForMint = tokenRegistry
    ? (mint: string) => tokenRegistry.getCachedRow(mint)?.icon_source_url ?? null
    : iconSourceUrlForMint
  const app = new Hono()
  const polymarketCatalogStore = new SupabasePolymarketCatalogStore(
    config.supabaseUrl,
    config.supabaseServiceRoleKey,
  )
  const upDownReferenceStore = new SupabaseUpDownReferencePriceStore(
    config.supabaseUrl,
    config.supabaseServiceRoleKey,
  )
  const upDownService = new PolymarketUpDownService({
    priceService: new UpDownPriceService(upDownReferenceStore),
  })
  // One Hyperliquid price cache per process (#691), shared by /stories markets and the candles route.
  const hyperliquidPrices = createHyperliquidPrices({ ttlMs: config.hyperliquidPricesTtlMs })

  const publicCors = cors()
  app.use('*', async (c, next) => {
    if (c.req.path === '/internal' || c.req.path.startsWith('/internal/')) return next()
    return publicCors(c, next)
  })
  // /internal/atlas writes its own path-only line with the caller name (#958), so
  // search terms in its query strings stay out of the shared request log. /x402/ (#988)
  // is skipped the same way, so a buyer's query values never reach the log.
  const requestLogger = logger()
  app.use('*', async (c, next) => {
    if (c.req.path === '/internal/atlas' || c.req.path.startsWith('/internal/atlas/')) return next()
    if (c.req.path.startsWith('/x402/') || c.req.path.startsWith('/notifications/')) return next()
    return requestLogger(c, next)
  })

  if (!config.internalDashboardToken || Buffer.byteLength(config.internalDashboardToken, 'utf8') < 32) {
    console.warn('[api] INTERNAL_DASHBOARD_TOKEN must be at least 32 bytes; /internal routes will return 503.')
  }
  if (!config.internalPolymarketCatalogWriteToken || Buffer.byteLength(config.internalPolymarketCatalogWriteToken, 'utf8') < 32) {
    console.warn('[api] INTERNAL_POLYMARKET_CATALOG_WRITE_TOKEN must be at least 32 bytes; Polymarket catalog writes will return 503.')
  }

  const coingecko = createCoingeckoClient({
    apiKey: config.coingeckoApiKey,
    apiBase: config.coingeckoApiBase,
    rpm: config.coingeckoRpm,
  })
  const editorialAssets = createEditorialShortlist(coingecko)
  app.route('/', discoveryRoutes(coingecko, { sentiment: sentimentSource(coingecko) }, id => retainedEvent(coingecko, id)))
  app.route('/', createMarketReadRoutes({
    client: coingecko, supabaseUrl: config.supabaseUrl, serviceRoleKey: config.supabaseServiceRoleKey,
  }))
  app.route('/internal/atlas', createInternalAtlasRoutes({
    editorialAssets,
    supabaseUrl: config.supabaseUrl,
    serviceRoleKey: config.supabaseServiceRoleKey,
    callers: buildCallerRegistry({
      apiKeys: config.internalApiKeys,
      legacyToken: config.internalDashboardToken,
    }),
  }))
  app.route('/internal/polymarket/collections', createInternalPolymarketCatalogRoutes({
    internalReadToken: config.internalDashboardToken,
    internalWriteToken: config.internalPolymarketCatalogWriteToken,
    store: polymarketCatalogStore,
  }))
  app.route('/stories', createStoryRoutes({
    supabaseUrl: config.supabaseUrl,
    serviceRoleKey: config.supabaseServiceRoleKey,
    coingecko,
    prices: hyperliquidPrices,
  }))
  app.route('/latest-updates', createLatestUpdateRoutes({
    supabaseUrl: config.supabaseUrl,
    serviceRoleKey: config.supabaseServiceRoleKey,
  }))

  app.route('/clob', createClobRoutes({
    clobHost: config.polymarketClobHost,
    relayerUrl: config.polymarketRelayerUrl,
    bridgeUrl: config.polymarketBridgeUrl,
    builderCode: config.polymarketBuilderCode,
    builder: {
      apiKey: config.polymarketBuilderApiKey,
      secret: config.polymarketBuilderSecret,
      passphrase: config.polymarketBuilderPassphrase,
    },
  }))
  app.route('/calendar', createCalendarRoutes({
    coingecko,
    enabled: config.calendarBackpackEnabled,
    supabaseUrl: config.supabaseUrl,
    serviceRoleKey: config.supabaseServiceRoleKey,
    prices: hyperliquidPrices,
  }))
  const heatmapService = createCoinHeatmap(coingecko)
  app.route('/market', createMarketHeatmapRoutes({ service: heatmapService }))
  app.route('/market', createWalletActivityRoutes({ service: coinWalletActivity(coingecko, async () => {
      const heatmap = await heatmapService.getHeatmap('24h')
      if (heatmap.status === 'unavailable') throw new Error('Verified token sample unavailable')
      return {
        tokens: heatmap.tokens.map(({ address, symbol, name }) => ({ address, symbol, name })),
        fetchedAt: heatmap.fetchedAt,
        stale: heatmap.stale,
      }
  }) }))
  app.route('/market/hyperliquid', createHyperliquidRoutes({ prices: hyperliquidPrices }))
  app.route('/perps/pacifica', createPacificaRoutes({
    apiBase: config.pacificaApiBase,
    iconBase: config.pacificaIconBase,
  }))
  // One Phoenix upstream (caches + SDK clients) shared by the routes and the wallet summary.
  const phoenixUpstream = createPhoenixUpstream(config.phoenix ?? createPhoenixConfig())
  const phoenixActive = async (symbol: string) =>
    (await phoenixUpstream.getMarketByVenueSymbol(symbol))?.market.marketStatus === 'active'
  const activityContext = {
    supabaseUrl: config.supabaseUrl, serviceRoleKey: config.supabaseServiceRoleKey, phoenix: phoenixActive,
  }
  app.route('/', activityRoutes(coingecko, activityContext))
  app.route('/',createDestinations({
    ...activityContext,
    activityEvent: mint => latestActivityEvent(coingecko, mint),
    active:async mint=>{
      const heatmap=await heatmapService.getHeatmap('24h')
      if (heatmap.status==='unavailable') throw new Error('Activity unavailable')
      return !heatmap.stale && heatmap.tokens.some(t=>t.address===mint)
    },
  }))
  app.route('/perps/phoenix', createPhoenixRoutes({ upstream: phoenixUpstream }))
  app.route('/spot', createSpotRoutes({ heliusRpcUrl: config.heliusRpcUrl, balances: spotBalances }))
  app.route('/wallet', createWalletSummaryRoutes({
    coingecko, heliusRpcUrl: config.heliusRpcUrl, heliusApiKey: config.heliusApiKey, historyPhoenix: phoenixUpstream,
    service: createWalletSummaryService({
      venues: walletVenues({
        phoenix: phoenixUpstream,
        polygonRpcUrl: config.polygonRpcUrl,
      }),
    }),
    phoenixPositions: createPhoenixPositionsReader(phoenixUpstream),
    phoenixOrders: createPhoenixOrdersReader(phoenixUpstream),
    // Per-IP rate-limit identity follows /rpc: TRUST_PROXY_HEADERS only (#743).
    trustForwardedHeaders: config.trustProxyHeaders,
  }))
  app.route('/wallet', createWalletMoveRoutes({
    relayApiKey: config.relayApiKey,
    // Per-IP rate-limit identity follows /rpc: TRUST_PROXY_HEADERS only (#743).
    trustForwardedHeaders: config.trustProxyHeaders,
  }))
  app.route('/rpc', createRpcRoutes({
    solanaRpcUrl: config.solanaRpcUrl ?? 'https://api.mainnet-beta.solana.com',
    solanaDevnetRpcUrl: config.solanaDevnetRpcUrl ?? 'https://api.devnet.solana.com',
    polygonRpcUrl: config.polygonRpcUrl ?? 'https://polygon-rpc.com',
    trustForwardedHeaders: config.trustProxyHeaders,
    rateLimiter: options.rpcRateLimiter ?? createRpcRateLimiter(),
  }))
  app.route('/tokens', createTokenRoutes({
    enabled: config.tokenIdentityEnabled,
    service: {
      resolveRef: resolveTokenRef,
      iconSourceUrlForAssetId,
      resolveCatalog,
      iconSourceUrlForMint: registryIconSourceForMint,
      warmMintIdentities: registryWarm,
    },
  }))
  app.route('/swap', createSwapRoutes({
    jupApiKey: config.jupApiKey,
    jupApiBase: config.jupApiBase,
    identity: { resolveRef: resolveTokenRef, warmMintIdentities: registryWarm },
    priorityFeeMaxLamports: config.swapPriorityFeeMaxLamports,
    tradingEnabled: config.swapTradingEnabled,
    store: createMemorySwapExecutionStore(),
    observe: (event) => console.info('[swap:event]', JSON.stringify(event)),
  }))

  // Pool trades and liquidity activity are paused. Remount createMeteoraRoutes
  // together with PoolActivity when the feeds are ready. Wallet reads stay separate.
  app.route('/', createEarnRoutes(fetch, Date.now, {
    chart: { coingecko, readDepth: createDepthReader(config.solanaRpcUrl) },
    activity: { solanaRpcUrl: config.solanaRpcUrl },
  }))
  app.route('/tokens', createTokenSafetyRoutes({ coingecko }))
  app.route('/tokens', createContextRoutes(coingecko))
  app.route('/tokens', createTokenActions({ phoenix: phoenixActive }))
  app.route('/notifications', createNotificationRoutes(notificationRegistry(config),
    config.notificationsEnabled === true, config.notificationActivityEnabled === true))

  app.get('/health', (c) => c.json({ status: 'ok' }))

  app.route('/polymarket', createPolymarketReadRoutes({
    catalogStore: polymarketCatalogStore,
    upDownService,
  }))

  // The paid Atlas API (#988): off unless X402_ENABLED=true. A bad setting logs one warning
  // and the prefix stays unregistered, so the rest of the API keeps running.
  const x402 = parseX402Config(config)
  if ('invalid' in x402) {
    console.warn(`[api] ${x402.invalid}; /x402/v1 is not registered.`)
  } else if (!('disabled' in x402)) {
    app.route('/x402/v1', createX402Routes({
      ...x402,
      supabaseUrl: config.supabaseUrl,
      serviceRoleKey: config.supabaseServiceRoleKey,
      facilitator: options.x402?.facilitator,
      fetchImpl: options.x402?.fetchImpl,
    }))
  }

  return app
}
