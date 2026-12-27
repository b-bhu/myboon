import assert from 'node:assert/strict'
import { MeteoraDataApiClient } from './data-api.js'
import { MeteoraClientError } from './errors.js'
import { assertAtomicAmount, rangeForBinCount, strategyToSdkValue } from './validation.js'

const pool = {
  address: '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6',
  name: 'SOL-USDC',
  token_x: {
    address: 'So11111111111111111111111111111111111111112',
    name: 'Wrapped SOL',
    symbol: 'SOL',
    decimals: 9,
    is_verified: true,
  },
  token_y: {
    address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    name: 'USD Coin',
    symbol: 'USDC',
    decimals: 6,
    is_verified: true,
  },
  reserve_x: 'EYj9xKw6ZszwpyNibHY7JD5o3QgTVrSdcBp1fMJhrR9o',
  reserve_y: 'CoaxzEh8p5YyGLcj36Eo3cUThVJxeKCs7qvLAGDYwBcz',
  token_x_amount: 10.5,
  token_y_amount: 1000,
  created_at: 1711766862000,
  reward_mint_x: '11111111111111111111111111111111',
  reward_mint_y: '11111111111111111111111111111111',
  pool_config: {
    bin_step: 4,
    base_fee_pct: 0.04,
    max_fee_pct: 0,
    protocol_fee_pct: 5,
    collect_fee_mode: 0,
  },
  dynamic_fee_pct: 0.000012,
  tvl: 4481128.92894453,
  current_price: 76.33028516759326,
  apr: 0.29552987949358933,
  apy: 193.613261018708,
  has_farm: false,
  // Every window the Data API actually returns; the client maps the four
  // the Pools list offers (1h, 2h, 4h, 24h) and leaves 30m/12h unmapped.
  volume: { '30m': 100.5, '1h': 101.1, '2h': 102.2, '4h': 104.4, '12h': 108.8, '24h': 35103340.46032323 },
  fees: { '30m': 10.5, '1h': 11.1, '2h': 12.2, '4h': 14.4, '12h': 18.8, '24h': 13243.07492366214 },
  fee_tvl_ratio: { '30m': 0.1005, '1h': 0.1111, '2h': 0.1222, '4h': 0.1444, '12h': 0.1888, '24h': 0.29552987949358933 },
  is_blacklisted: false,
  tags: [],
}

async function testPoolNormalizationAndCache(): Promise<void> {
  let calls = 0
  const fetcher: typeof fetch = async () => {
    calls += 1
    return new Response(
      JSON.stringify({
        total: 1,
        pages: 1,
        current_page: 1,
        page_size: 20,
        data: [pool],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const client = new MeteoraDataApiClient({ fetch: fetcher })
  const first = await client.listPools()
  const second = await client.listPools()

  assert.equal(calls, 1)
  assert.equal(first.data.items.length, 1)
  assert.equal(first.data.items[0]?.pair, 'SOL / USDC')
  assert.equal(first.data.items[0]?.tokenX.symbol, 'SOL')
  assert.equal(first.data.items[0]?.approvedByMeteora, true)
  assert.equal(first.data.items[0]?.volume24hUsd, '35103340.46032323')
  assert.equal(first.freshness.state, 'live')
  assert.equal(second.freshness.state, 'fresh')
}

async function testUnverifiedPoolsAreHidden(): Promise<void> {
  const fetcher: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        total: 1,
        pages: 1,
        current_page: 1,
        page_size: 20,
        data: [{ ...pool, token_x: { ...pool.token_x, is_verified: false } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )

  const client = new MeteoraDataApiClient({ fetch: fetcher })
  const result = await client.listPools()
  assert.equal(result.data.items.length, 0)
}

async function testPortfolioTokensCarryHonestNulls(): Promise<void> {
  const fetcher: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        page: 1,
        pageSize: 20,
        hasNext: false,
        totalCount: 1,
        totalPositions: 1,
        total: {},
        pools: [
          {
            poolAddress: '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6',
            tokenXMint: 'So11111111111111111111111111111111111111112',
            tokenX: 'SOL',
            tokenXIcon: 'https://example.com/sol.png',
            tokenYMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
            tokenY: 'USDC',
            tokenYIcon: 'https://example.com/usdc.png',
            binStep: 4,
            baseFee: '0.04',
            poolPrice: '76.33',
            balances: '100',
            unclaimedFees: '1',
            pnl: '2',
            pnlPctChange: '3',
            totalDeposit: '100',
            openPositionCount: 1,
            listPositions: [],
            positionsOutOfRange: [],
            outOfRange: false,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )

  const client = new MeteoraDataApiClient({ fetch: fetcher })
  const result = await client.getOpenPortfolio('4xQzFC8N9Y1qeKQMKzBz6iUZmoDXe5vJp4bJvHfxAcnf')
  const [portfolioPool] = result.data.pools

  assert.ok(portfolioPool)
  assert.equal(portfolioPool.tokenX.symbol, 'SOL')
  assert.equal(portfolioPool.tokenX.decimals, null)
  assert.equal(portfolioPool.tokenX.verified, null)
  assert.equal(portfolioPool.tokenY.symbol, 'USDC')
  assert.equal(portfolioPool.tokenY.decimals, null)
  assert.equal(portfolioPool.tokenY.verified, null)
}

async function testLimitOrderPoolTokensCarryHonestNulls(): Promise<void> {
  const fetcher: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        total: 1,
        pages: 1,
        current_page: 1,
        page_size: 20,
        data: [
          {
            pool: {
              pool_address: '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6',
              pair_name: 'SOL-USDC',
              token_x_mint: 'So11111111111111111111111111111111111111112',
              token_x: 'SOL',
              token_x_icon: 'https://example.com/sol.png',
              token_y_mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
              token_y: 'USDC',
              token_y_icon: 'https://example.com/usdc.png',
              bin_step: 4,
              base_fee: '0.04',
            },
            total_orders: 1,
            fully_filled_orders: 0,
            filled_pct: '0',
            total_deposit_usd: '100',
            total_deposit_sol: '1',
            total_bonus_usd: '0',
            total_bonus_sol: '0',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )

  const client = new MeteoraDataApiClient({ fetch: fetcher })
  const result = await client.getOpenLimitOrderPools('4xQzFC8N9Y1qeKQMKzBz6iUZmoDXe5vJp4bJvHfxAcnf')
  const [limitOrderPool] = result.data.items

  assert.ok(limitOrderPool)
  assert.equal(limitOrderPool.tokenX.symbol, 'SOL')
  assert.equal(limitOrderPool.tokenX.decimals, null)
  assert.equal(limitOrderPool.tokenX.verified, null)
  assert.equal(limitOrderPool.tokenY.symbol, 'USDC')
  assert.equal(limitOrderPool.tokenY.decimals, null)
  assert.equal(limitOrderPool.tokenY.verified, null)
}

function testValidation(): void {
  assert.equal(assertAtomicAmount('0', 'amount'), '0')
  assert.equal(assertAtomicAmount('1000000', 'amount'), '1000000')
  assert.deepEqual(rangeForBinCount(100, 69), { minBinId: 66, maxBinId: 134 })
  assert.equal(strategyToSdkValue('spot'), 0)
  assert.equal(strategyToSdkValue('curve'), 1)
  assert.equal(strategyToSdkValue('bid_ask'), 2)

  assert.throws(
    () => assertAtomicAmount('1.2', 'amount'),
    (error) => error instanceof MeteoraClientError && error.code === 'AMOUNT_FORMAT_INVALID',
  )
}

async function testDefaultFetchKeepsGlobalReceiver(): Promise<void> {
  const originalFetch = globalThis.fetch
  let receiver: unknown = null
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: function receiverSensitiveFetch(this: unknown) {
      receiver = this
      if (this !== globalThis) throw new TypeError('Illegal invocation')
      return Promise.resolve(new Response(JSON.stringify({ total: 0, pages: 0, current_page: 1, page_size: 20, data: [] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      }))
    },
  })
  try {
    await new MeteoraDataApiClient({ maxRetries: 0 }).listPools()
    assert.equal(receiver, globalThis)
  } finally {
    Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: originalFetch })
  }
}

/**
 * The windowed numbers (#1091): for each offered window the summary carries
 * that window's fees, volume and fee/TVL from the API's own `fees`,
 * `volume` and `fee_tvl_ratio` records, the request URL carries the window
 * (the fetch cache key) and the sent sort_by, and the existing 24h names
 * keep reading the same numbers.
 */
async function testWindowedSummaryMapping(): Promise<void> {
  const requested: string[] = []
  const fetcher: typeof fetch = async (input) => {
    requested.push(String(input))
    return new Response(
      JSON.stringify({ total: 1, pages: 1, current_page: 1, page_size: 20, data: [pool] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const client = new MeteoraDataApiClient({ fetch: fetcher })
  const numbers = {
    '1h': { fees: '11.1', volume: '101.1', feeTvl: '0.1111' },
    '2h': { fees: '12.2', volume: '102.2', feeTvl: '0.1222' },
    '4h': { fees: '14.4', volume: '104.4', feeTvl: '0.1444' },
    '24h': { fees: '13243.07492366214', volume: '35103340.46032323', feeTvl: '0.29552987949358933' },
  } as const

  for (const window of ['1h', '2h', '4h', '24h'] as const) {
    const result = await client.listPools({ sortBy: `fee_${window}:desc`, window })
    const item = result.data.items[0]
    assert.ok(item)
    // The chosen window's numbers, mapped from the API's own field names.
    assert.equal(item.windows[window].fees, numbers[window].fees)
    assert.equal(item.windows[window].volume, numbers[window].volume)
    assert.equal(item.windows[window].feeTvl, numbers[window].feeTvl)
    // The request URL carries the window (cache key) and the window's sort key.
    const url = requested.at(-1) ?? ''
    assert.ok(url.includes(`window=${window}`), url)
    assert.ok(url.includes(`sort_by=fee_${window}%3Adesc`), url)
  }

  // The 24h names keep working for the pool detail and wallet summary callers.
  const summary = (await client.listPools()).data.items[0]
  assert.ok(summary)
  assert.equal(summary.fees24hUsd, summary.windows['24h'].fees)
  assert.equal(summary.volume24hUsd, summary.windows['24h'].volume)
  assert.equal(summary.feeTvl24hPct, summary.windows['24h'].feeTvl)
}

/** Windows the API returns but the Pools list does not offer stay unmapped. */
async function testUnofferedWindowsStayUnmapped(): Promise<void> {
  const fetcher: typeof fetch = async () =>
    new Response(
      JSON.stringify({ total: 1, pages: 1, current_page: 1, page_size: 20, data: [pool] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )

  const client = new MeteoraDataApiClient({ fetch: fetcher })
  const item = (await client.listPools()).data.items[0]
  assert.ok(item)
  // JS default sort: '24h' sorts before '2h' ('4' < 'h').
  assert.deepEqual(Object.keys(item.windows).sort(), ['1h', '24h', '2h', '4h'])
  const exposed = item.windows as unknown as Record<string, unknown>
  assert.equal('30m' in exposed, false)
  assert.equal('12h' in exposed, false)

  // No window given: no window param goes on the request, default sort unchanged.
  const probeUrls: string[] = []
  const probe = new MeteoraDataApiClient({
    fetch: async (input) => {
      probeUrls.push(String(input))
      return new Response(
        JSON.stringify({ total: 0, pages: 0, current_page: 1, page_size: 20, data: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
  })
  await probe.listPools()
  const url = probeUrls[0] ?? ''
  assert.ok(!url.includes('window='))
  assert.ok(url.includes('sort_by=volume_24h%3Adesc'))
}

/** Same column, different windows: the fetch cache key separates the windows. */
async function testWindowSeparatesCacheEntries(): Promise<void> {
  let calls = 0
  const fetcher: typeof fetch = async () => {
    calls += 1
    return new Response(
      JSON.stringify({ total: 1, pages: 1, current_page: 1, page_size: 20, data: [pool] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const client = new MeteoraDataApiClient({ fetch: fetcher })
  await client.listPools({ window: '1h', sortBy: 'tvl:desc' })
  const second = await client.listPools({ window: '2h', sortBy: 'tvl:desc' })
  // Same sort, different window — two requests, never another window's entry.
  assert.equal(calls, 2)
  assert.equal(second.data.items[0]?.windows['2h'].fees, '12.2')
}

/**
 * The filter sheet's request options (#1092): the default floor, the fee
 * tiers and farm-only compose into `filter_by` — `tvl>=N` ANDed with the
 * parenthesised `fee_pct` OR group and `has_farm=true`, all three verified
 * live on the pools endpoint (9 Dec 2026). Absent options leave the
 * request as before, so the existing callers keep their URLs.
 */
async function testFilterParametersComposeFilterBy(): Promise<void> {
  const requested: string[] = []
  const fetcher: typeof fetch = async (input) => {
    requested.push(String(input))
    return new Response(
      JSON.stringify({ total: 0, pages: 0, current_page: 1, page_size: 1, data: [] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const client = new MeteoraDataApiClient({ fetch: fetcher })
  const filterBy = () => new URL(requested.at(-1) ?? '').searchParams.get('filter_by') ?? ''

  // Default: no floor beyond is_blacklisted, no fee tiers, no farm clause.
  await client.listPools()
  assert.equal(filterBy(), 'is_blacklisted=false')

  // The default $100k floor is a real request option (#1092).
  await client.listPools({ minTvlUsd: '100000' })
  assert.equal(filterBy(), 'is_blacklisted=false && tvl>=100000')

  // One selected tier: a plain equality on the base-fee percent.
  await client.listPools({ feeTiers: ['0.1'] })
  assert.equal(filterBy(), 'is_blacklisted=false && fee_pct=0.1')

  // Two or more tiers: one parenthesised OR group.
  await client.listPools({ feeTiers: ['0.04', '0.1', '0.04'] })
  assert.equal(filterBy(), 'is_blacklisted=false && (fee_pct=0.04 || fee_pct=0.1)')

  // Farm-only is a recognised boolean filter field.
  await client.listPools({ farmOnly: true })
  assert.equal(filterBy(), 'is_blacklisted=false && has_farm=true')

  // All three compose: floor AND the tier group AND the farm clause.
  const floorAndTiersAndFarm = await client.listPools({
    minTvlUsd: '10000',
    feeTiers: ['0.01', '0.04'],
    farmOnly: true,
  })
  assert.equal(
    filterBy(),
    'is_blacklisted=false && tvl>=10000 && (fee_pct=0.01 || fee_pct=0.04) && has_farm=true',
  )
  assert.equal(floorAndTiersAndFarm.data.total, 0)
}

/**
 * #1123: farm_apr / farm_apy ride on the pool detail (null when the API
 * sends neither); the pools-list summary still strips them, so its callers
 * are unchanged.
 */
async function testFarmAprApyRideOnPoolDetail(): Promise<void> {
  const withFarm = { ...pool, has_farm: true, farm_apr: 12.34, farm_apy: 15.67 }
  const fetcher: typeof fetch = async () =>
    new Response(JSON.stringify(withFarm), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })

  const client = new MeteoraDataApiClient({ fetch: fetcher })
  const detail = (await client.getPool(pool.address)).data
  assert.equal(detail.farmAprPct, '12.34')
  assert.equal(detail.farmApyPct, '15.67')

  // Absent fields stay honestly null, not zero (a separate client: the same
  // client would serve the cached entry).
  const bareClient = new MeteoraDataApiClient({
    fetch: async () => new Response(JSON.stringify(pool), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  })
  const bare = (await bareClient.getPool(pool.address)).data
  assert.equal('farm_apr' in pool, false)
  assert.equal(bare.farmAprPct, null)
  assert.equal(bare.farmApyPct, null)

  // The pools list keeps its summary shape: detail-only fields stripped.
  const listClient = new MeteoraDataApiClient({
    fetch: async () => new Response(
      JSON.stringify({ total: 1, pages: 1, current_page: 1, page_size: 20, data: [pool] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ),
  })
  const summary = (await listClient.listPools()).data.items[0]
  assert.ok(summary)
  assert.equal('farmAprPct' in summary, false)
  assert.equal('farmApyPct' in summary, false)
}

/**
 * #1124: `listPoolsForPair` — the pair's approved pools for the tiers
 * sheet. `filter_by` does not accept the token addresses (live check,
 * 9 Dec 2026), so the read searches the two SYMBOLS and keeps only the
 * pools whose two token addresses match exactly — in either order, both
 * verified, never blacklisted — with the window on the URL (cache key +
 * the window's fee/TVL sort), capped at 20, and paged only until the cap
 * or the API's last page.
 */
async function testListPoolsForPair(): Promise<void> {
  const requested: string[] = []
  const exactPool = (suffix: string, overrides: Record<string, unknown> = {}) => ({
    ...pool,
    address: `5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6-${suffix}`,
    ...overrides,
  })
  const jupMint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
  const lookalikePool = {
    ...pool,
    address: 'lookalike-pool',
    token_x: { ...pool.token_x, symbol: 'xSOL', address: 'xSOL111111111111111111111111111111111111111' },
    token_y: { ...pool.token_y, symbol: 'xUSDC', address: 'xUSDC11111111111111111111111111111111111111' },
  }
  const invertedPool = exactPool('inverted', {
    token_x: pool.token_y,
    token_y: pool.token_x,
  })
  const unverifiedPool = exactPool('unverified', {
    token_y: { ...pool.token_y, is_verified: false },
  })
  const blacklistedPool = exactPool('blacklisted', { is_blacklisted: true })
  const otherPairPool = exactPool('other-pair', {
    token_x: { ...pool.token_x, symbol: 'JUP', address: jupMint },
  })

  const client = new MeteoraDataApiClient({
    fetch: async (input) => {
      requested.push(String(input))
      return new Response(
        JSON.stringify({
          total: 5,
          pages: 1,
          current_page: 1,
          page_size: 100,
          data: [lookalikePool, invertedPool, unverifiedPool, blacklistedPool, otherPairPool],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
  })

  const result = await client.listPoolsForPair({
    tokenX: { address: pool.token_x.address, symbol: 'SOL', name: 'SOL', decimals: 9, iconUrl: null, verified: true },
    tokenY: { address: pool.token_y.address, symbol: 'USDC', name: 'USDC', decimals: 6, iconUrl: null, verified: true },
    window: '2h',
  })

  // Only the pair's own pools, in either token order; the lookalike pair,
  // an unverified leg, a blacklisted pool and another pair all drop.
  assert.deepEqual(result.data.map((item) => item.address), [invertedPool.address])
  assert.equal(result.data[0]?.tokenX.symbol, 'USDC')
  assert.equal(result.data[0]?.tokenY.symbol, 'SOL')
  // The window rides on the URL (cache key + sort), page_size at the cap.
  const url = requested.at(-1) ?? ''
  assert.ok(url.includes('query=SOL%2FUSDC'), url)
  assert.ok(url.includes('filter_by=is_blacklisted%3Dfalse'), url)
  assert.ok(url.includes('sort_by=fee_tvl_ratio_2h%3Adesc'), url)
  assert.ok(url.includes('window=2h'), url)
  assert.ok(url.includes('page_size=100'), url)
  assert.equal(result.freshness.state, 'live')

  // No window: no window param, no windowed sort — the API default applies.
  requested.length = 0
  const plainClient = new MeteoraDataApiClient({
    fetch: async (input) => {
      requested.push(String(input))
      return new Response(
        JSON.stringify({ total: 0, pages: 0, current_page: 1, page_size: 100, data: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
  })
  await plainClient.listPoolsForPair({
    tokenX: { address: pool.token_x.address, symbol: 'SOL', name: 'SOL', decimals: 9, iconUrl: null, verified: true },
    tokenY: { address: pool.token_y.address, symbol: 'USDC', name: 'USDC', decimals: 6, iconUrl: null, verified: true },
  })
  const plainUrl = requested.at(-1) ?? ''
  assert.ok(!plainUrl.includes('window='), plainUrl)
  assert.ok(!plainUrl.includes('sort_by='), plainUrl)

  // The 20-row cap: one page with 25 exact tiers stops at 20 and never
  // requests a second page.
  const pagedUrls: string[] = []
  const capClient = new MeteoraDataApiClient({
    fetch: async (input) => {
      pagedUrls.push(String(input))
      return new Response(
        JSON.stringify({
          total: 25,
          pages: 2,
          current_page: 1,
          page_size: 100,
          data: Array.from({ length: 25 }, (_, index) => exactPool(`tier-${index}`)),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
  })
  const capped = await capClient.listPoolsForPair({
    tokenX: { address: pool.token_x.address, symbol: 'SOL', name: 'SOL', decimals: 9, iconUrl: null, verified: true },
    tokenY: { address: pool.token_y.address, symbol: 'USDC', name: 'USDC', decimals: 6, iconUrl: null, verified: true },
    window: '24h',
  })
  assert.equal(capped.data.length, 20)
  assert.equal(pagedUrls.length, 1)
  assert.ok((pagedUrls[0] ?? '').includes('page=1'), pagedUrls[0])

  // A short pair walks every page the API has before giving up — both
  // pages' exact tiers arrive, and the walk never goes past the last page.
  const shortUrls: string[] = []
  const shortClient = new MeteoraDataApiClient({
    fetch: async (input) => {
      shortUrls.push(String(input))
      const isSecondPage = (shortUrls.length === 2)
      return new Response(
        JSON.stringify({
          total: 4,
          pages: 2,
          current_page: isSecondPage ? 2 : 1,
          page_size: 100,
          data: [exactPool(isSecondPage ? 'page2' : 'page1')],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    },
  })
  const spread = await shortClient.listPoolsForPair({
    tokenX: { address: pool.token_x.address, symbol: 'SOL', name: 'SOL', decimals: 9, iconUrl: null, verified: true },
    tokenY: { address: pool.token_y.address, symbol: 'USDC', name: 'USDC', decimals: 6, iconUrl: null, verified: true },
    window: '2h',
  })
  assert.equal(spread.data.length, 2)
  assert.equal(shortUrls.length, 2)

  // Bad addresses never reach the fetch, symbol-less tokens cannot search.
  const guardClient = new MeteoraDataApiClient({
    fetch: async () => {
      throw new Error('must not fetch')
    },
  })
  await assert.rejects(
    () => guardClient.listPoolsForPair({
      tokenX: { address: 'nothex', symbol: 'SOL', name: 'SOL', decimals: 9, iconUrl: null, verified: true },
      tokenY: { address: pool.token_y.address, symbol: 'USDC', name: 'USDC', decimals: 6, iconUrl: null, verified: true },
    }),
    (error) => error instanceof MeteoraClientError && error.code === 'INVALID_ADDRESS',
  )
  await assert.rejects(
    () => guardClient.listPoolsForPair({
      tokenX: { address: pool.token_x.address, symbol: '  ', name: 'SOL', decimals: 9, iconUrl: null, verified: true },
      tokenY: { address: pool.token_y.address, symbol: '  ', name: 'USDC', decimals: 6, iconUrl: null, verified: true },
    }),
    (error) => error instanceof MeteoraClientError && error.code === 'INVALID_ARGUMENT',
  )
}

async function testPositionValues() {
  const client = new MeteoraDataApiClient({ fetch: async () => Response.json({
    positions: [{ positionAddress: 'first', unrealizedPnl: {
      balanceTokenX: { amount: '0.000000001', usd: '2' },
      balanceTokenY: { amount: '1.000001', usd: 0 },
      unclaimedFeeTokenX: { amount: '-1', usd: '0.25' },
      unclaimedFeeTokenY: { amount: 0, usd: '1usd' },
    } }, { positionAddress: 'second', unrealizedPnl: {
      balanceTokenX: { amount: '1e999', usd: -1 },
      balanceTokenY: { amount: '', usd: 'NaN' },
    } }, { positionAddress: 'third' }],
  }) })
  const { data } = await client.getPositions(pool.address, pool.token_x.address)
  const [first, second, third] = data.items
  assert.deepEqual(first?.balances, {
    x: { amount: '0.000000001', usd: 2 }, y: { amount: '1.000001', usd: 0 }, totalUsd: 2,
  })
  assert.deepEqual(first?.unclaimedFees, {
    x: { amount: null, usd: 0.25 }, y: { amount: '0', usd: null }, totalUsd: null,
  })
  const missing = { amount: null, usd: null }
  for (const row of [second, third]) {
    assert.deepEqual(row?.balances, { x: missing, y: missing, totalUsd: null })
    assert.deepEqual(row?.unclaimedFees, row?.balances)
  }
}

await testPositionValues()
async function testVolumeHistory() {
  const realNow = Date.now
  const hour = Date.UTC(2026, 11, 18, 3) / 1000
  const first = hour - 86400
  let now = hour * 1000 + 1234
  Date.now = () => now
  try {
    const urls: string[] = []
    let fail = false
    const point = { timestamp: first, fees: 0, volume: 20, protocol_fees: 10 }
    const client = new MeteoraDataApiClient({
      maxRetries: 0,
      fetch: async input => {
        urls.push(String(input))
        if (fail) return new Response('offline', { status: 503 })
        return Response.json({ data: [
          { timestamp: hour - 3600, fees: 1.25, volume: 0 }, point, point,
          { ...point, timestamp: first + 3600 }, { ...point, timestamp: first + 3600, fees: 2 },
          { ...point, timestamp: first + 3600 }, { timestamp: first + 7200, fees: -1, volume: 'bad' },
          { ...point, timestamp: first - 3600 }, { ...point, timestamp: first + 10801 },
          { ...point, timestamp: hour },
        ] })
      },
    })
    const read = () => client.getPoolVolumeHistory(pool.address)
    await assert.rejects(client.getPoolVolumeHistory('bad'), { code: 'INVALID_ADDRESS' })
    assert.equal(urls.length, 0)
    const [a, b] = await Promise.all([read(), read()])
    assert.deepEqual(urls, [
      `https://dlmm.datapi.meteora.ag/pools/${pool.address}/volume/history?timeframe=1h&start_time=${first}&end_time=${hour - 1}`,
    ])
    assert.deepEqual(a.data, b.data)
    assert.equal(a.data.length, 24)
    assert.deepEqual(a.data[0], { startSec: first, feesUsd: '0', volumeUsd: '20' })
    assert.deepEqual(a.data[23], { startSec: hour - 3600, feesUsd: '1.25', volumeUsd: '0' })
    for (let i = 1; i < 23; i++) {
      assert.deepEqual(a.data[i], { startSec: first + i * 3600, feesUsd: null, volumeUsd: null })
    }
    await client.getPoolVolumeHistory(pool.token_x.address)
    assert.equal(urls.length, 2)
    fail = true
    now += 31_000
    const stale = await Promise.all([read(), read()])
    assert.ok(stale.every(result => result.freshness.state === 'stale'))
    assert.equal(urls.length, 3)
    now += 300_000
    await assert.rejects(read(), { code: 'UPSTREAM_UNAVAILABLE' })
    fail = false
    now = (hour + 3600) * 1000
    assert.equal((await read()).data[0].startSec, first + 3600)
    assert.ok(urls.at(-1)?.endsWith(`end_time=${hour + 3599}`))

    let malformed = true
    const empty = new MeteoraDataApiClient({ fetch: async () => Response.json({ data: malformed ? {} : [] }) })
    await assert.rejects(empty.getPoolVolumeHistory(pool.address), { code: 'UPSTREAM_RESPONSE_INVALID' })
    malformed = false
    const result = await empty.getPoolVolumeHistory(pool.address)
    assert.equal(result.data.length, 24)
    assert.ok(result.data.every(row => row.feesUsd === null && row.volumeUsd === null))
    const timeout = new MeteoraDataApiClient({
      requestTimeoutMs: 1, maxRetries: 0,
      fetch: (_, init) => new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('timeout')))),
    })
    await assert.rejects(timeout.getPoolVolumeHistory(pool.address), { code: 'UPSTREAM_UNAVAILABLE' })
  } finally {
    Date.now = realNow
  }
}

await testVolumeHistory()
async function testPositionLedgerRead() {
  let calls = 0
  const client = new MeteoraDataApiClient({ fetch: async url => {
    calls++
    assert.match(String(url), new RegExp('/positions/' + pool.address + '/historical$'))
    return Response.json({ events: [{
      eventType: 'AddLiquidity', ixIndex: 0, signature: 'sig', userAddress: 'wallet',
      positionAddress: pool.address, poolAddress: 'pair', amountX: '0.000000000000000000001', amountYUsd: '0',
    }, { confirmed: false, eventType: 'ClosePosition' }] })
  } })
  const read = await client.getPositionLedger(pool.address)
  assert.equal(read.data.coverage, 'partial')
  assert.equal(read.data.events.length, 1)
  assert.equal(read.data.events[0]?.eventType, 'add')
  assert.equal(read.data.events[0]?.instructionIndex, 0)
  assert.equal(read.data.events[0]?.amountX, '0.000000000000000000001')
  assert.equal(read.data.events[0]?.amountY, null)
  assert.equal(read.data.events[0]?.amountYUsd, '0')
  assert.equal(read.data.events[0]?.blockTime, null)
  assert.equal((await client.getPositionHistory(pool.address)).data[0]?.amountY, '0')
  assert.equal(calls, 1)
}
await testPositionLedgerRead()
async function testWalletPoolIdentity() {
  const read = (token: Partial<typeof pool.token_x> | { decimals: unknown }) =>
    new MeteoraDataApiClient({ fetch: async () => Response.json({
      ...pool, token_x: { ...pool.token_x, ...token },
    }) })
  const strict = { requireTokenIdentity: true }
  assert.equal((await read({ decimals: 0 }).getPool(pool.address, strict)).data.tokenX.decimals, 0)
  for (const token of [
    { decimals: undefined }, { decimals: null }, { decimals: 1.5 }, { decimals: -1 }, { decimals: 256 },
    { decimals: '6' }, { address: 'bad' }, { address: pool.token_y.address },
  ]) {
    const client = read(token)
    // A cached display read must still pass the stricter check before attributing units.
    await client.getPool(pool.address)
    await assert.rejects(client.getPool(pool.address, strict), MeteoraClientError)
  }
}
await testWalletPoolIdentity()
await testDefaultFetchKeepsGlobalReceiver()
await testPoolNormalizationAndCache()
await testFarmAprApyRideOnPoolDetail()
await testListPoolsForPair()
await testWindowedSummaryMapping()
await testUnofferedWindowsStayUnmapped()
await testWindowSeparatesCacheEntries()
await testFilterParametersComposeFilterBy()
await testUnverifiedPoolsAreHidden()
await testPortfolioTokensCarryHonestNulls()
await testLimitOrderPoolTokensCarryHonestNulls()
testValidation()

console.log('Meteora service tests passed')
