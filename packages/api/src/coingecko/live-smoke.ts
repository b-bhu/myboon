// #1219: live smoke test for every CoinGecko onchain endpoint function (34).
// Run: pnpm --filter @myboon/api test:coingecko:live
// Skips (exit 0) without COINGECKO_API_KEY, so CI and keyless builders pass.
// With a key it calls each function once against the live API (network
// solana, ~150 ms apart), checks the key fields of the declared response type
// exist with the right container and value types, prints one line per
// function and exits 1 if any failed. Read-only: no DB, no files. The key is
// never printed; error text comes from client.ts, which redacts it.
import { createCoingeckoClient, type CoingeckoResult } from './client.js'
import {
  getDexPools,
  getMegafilterPools,
  getNetworkPools,
  getPool,
  getPoolInfo,
  getPoolsMulti,
} from './pools.js'
import { searchPools } from './search.js'
import { getTokenPrices } from './simple.js'
import {
  getToken,
  getTokenHoldersChart,
  getTokenInfo,
  getTokenPools,
  getTokenTopHolders,
  getTokensInfoRecentlyUpdated,
  getTokensMulti,
} from './tokens.js'
import {
  getCategories,
  getCategoryPools,
  getNetworkNewPools,
  getNetworkTrendingPools,
  getNewPools,
  getTrendingPoolSearch,
  getTrendingPools,
} from './feeds.js'
import {
  getPoolLiquidityEvents,
  getPoolOhlcv,
  getPoolTrades,
  getPoolTradesRange,
  getTokenOhlcv,
  getTokenTopTraders,
  getTokenTrades,
  getTokenTradesRange,
} from './charts.js'
import { getWalletBalances, getWalletPnl, getWalletTrades, getWalletTransfers } from './wallets.js'

const NETWORK = 'solana'
const SOL = 'So11111111111111111111111111111111111111112'
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'
const PAUSE_MS = 150
const RETRY_PAUSE_MS = 1000
const LIQUIDITY_POOL_TRIES = 5
const EXPECTED_ENDPOINTS = 34

// ---- shape checks: throw ShapeError with the failing path ---------------------

class ShapeError extends Error {}

function fail(path: string, expected: string, value: unknown): never {
  const got = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
  throw new ShapeError(`${path}: expected ${expected}, got ${got}`)
}

function obj(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(path, 'object', value)
  return value as Record<string, unknown>
}

function arr(value: unknown, path: string, { nonEmpty = true } = {}): unknown[] {
  if (!Array.isArray(value)) fail(path, 'array', value)
  if (nonEmpty && value.length === 0) throw new ShapeError(`${path}: expected a non-empty array`)
  return value
}

function str(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'string', value)
  return value
}

function num(value: unknown, path: string): number {
  if (typeof value !== 'number') fail(path, 'number', value)
  return value
}

/** Optional field declared `string | null`: absent, null or a string. */
function optStrOrNull(value: unknown, path: string): void {
  if (value !== undefined && value !== null && typeof value !== 'string') fail(path, 'string | null', value)
}

/** Optional field declared `string` (decimal or text): absent or a string. */
function optStr(value: unknown, path: string): void {
  if (value !== undefined && typeof value !== 'string') fail(path, 'string', value)
}

/** Decimal-string map (Record<string, string | null>). */
function decimalMap(value: unknown, path: string): number {
  const map = obj(value, path)
  for (const [key, entry] of Object.entries(map)) optStrOrNull(entry, `${path}.${key}`)
  return Object.keys(map).length
}

function poolAttributes(value: unknown, path: string): Record<string, unknown> {
  const attributes = obj(value, path)
  str(attributes['address'], `${path}.address`)
  for (const field of [
    'market_cap_usd',
    'fdv_usd',
    'quote_token_price_base_token',
    'locked_liquidity_percentage',
    'token_price_usd',
    'h24_volume_usd',
    'reserve_in_usd',
    'base_token_price_native_currency',
    'quote_token_price_native_currency',
  ]) {
    optStrOrNull(attributes[field], `${path}.${field}`)
  }
  for (const field of ['base_token_price_usd', 'quote_token_price_usd', 'pool_created_at']) {
    optStr(attributes[field], `${path}.${field}`)
  }
  for (const stale of ['base_token_price_nat_currency', 'quote_token_price_nat_currency']) {
    if (stale in attributes) throw new ShapeError(`${path}.${stale}: renamed upstream, the type no longer declares it`)
  }
  return attributes
}

/** List endpoints: data[] of pool resources with attributes. */
function poolList(body: unknown): number {
  const data = arr(obj(body, 'body')['data'], 'data')
  data.forEach((pool, index) => poolAttributes(obj(pool, `data[${index}]`)['attributes'], `data[${index}].attributes`))
  return data.length
}

function tokenInfoAttributes(value: unknown, path: string): Record<string, unknown> {
  const attributes = obj(value, path)
  str(attributes['address'], `${path}.address`)
  for (const field of ['image_url', 'coingecko_coin_id', 'mint_authority', 'freeze_authority', 'is_honeypot', 'developer_address']) {
    optStrOrNull(attributes[field], `${path}.${field}`)
  }
  if (attributes['websites'] !== undefined) arr(attributes['websites'], `${path}.websites`, { nonEmpty: false })
  return attributes
}

function tradeList(body: unknown, { tokenTrades = false } = {}): number {
  const data = arr(obj(body, 'body')['data'], 'data')
  const first = obj(obj(data[0], 'data[0]')['attributes'], 'data[0].attributes')
  str(first['tx_hash'], 'data[0].attributes.tx_hash')
  str(first['volume_in_usd'], 'data[0].attributes.volume_in_usd')
  if (typeof first['is_anomalous'] !== 'boolean') fail('data[0].attributes.is_anomalous', 'boolean', first['is_anomalous'])
  if (tokenTrades) str(first['pool_address'], 'data[0].attributes.pool_address')
  return data.length
}

function ohlcv(body: unknown): number {
  const attributes = obj(obj(obj(body, 'body')['data'], 'data')['attributes'], 'data.attributes')
  const rows = arr(attributes['ohlcv_list'], 'data.attributes.ohlcv_list')
  const row = arr(rows[0], 'ohlcv_list[0]')
  if (row.length !== 6) throw new ShapeError(`ohlcv_list[0]: expected 6 numbers, got ${row.length}`)
  row.forEach((cell, index) => num(cell, `ohlcv_list[0][${index}]`))
  return rows.length
}

/** data.attributes of a single-object JSON:API response. */
function singleAttributes(body: unknown): Record<string, unknown> {
  return obj(obj(obj(body, 'body')['data'], 'data')['attributes'], 'data.attributes')
}

// ---- runner ----------------------------------------------------------------------

type Outcome = { name: string; pass: boolean; detail: string }
const outcomes: Outcome[] = []

function describeFailure(result: CoingeckoResult<unknown>): string {
  if (result.ok) return ''
  const parts = [`reason=${result.reason}`]
  if (result.status !== undefined) parts.push(`status=${result.status}`)
  if (result.errorMessage !== undefined) parts.push(`message="${result.errorMessage}"`)
  return parts.join(' ')
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Calls one endpoint, checks its shape, records PASS/FAIL; returns the data whenever the call succeeded, for fixture picking. */
async function check<T>(
  name: string,
  call: () => Promise<CoingeckoResult<T>>,
  shape: (body: unknown) => number,
): Promise<T | undefined> {
  await sleep(PAUSE_MS)
  let result: CoingeckoResult<T>
  let retried = false
  try {
    result = await call()
    // client.ts caps each request at 5s; one slow upstream answer is retried once.
    if (!result.ok && result.reason === 'timeout') {
      retried = true
      await sleep(RETRY_PAUSE_MS)
      result = await call()
    }
  } catch (error) {
    outcomes.push({ name, pass: false, detail: `threw ${error instanceof Error ? error.name : 'error'}` })
    return undefined
  }
  const note = retried ? ' (retried once after timeout)' : ''
  if (!result.ok) {
    outcomes.push({ name, pass: false, detail: describeFailure(result) + note })
    return undefined
  }
  try {
    const count = shape(result.data)
    outcomes.push({ name, pass: true, detail: `items=${count}${note}` })
    return result.data
  } catch (error) {
    outcomes.push({ name, pass: false, detail: error instanceof ShapeError ? `shape: ${error.message}` : 'shape check threw' })
    return result.data
  }
}

function recordSkip(name: string, why: string): void {
  outcomes.push({ name, pass: false, detail: `not run: ${why}` })
}

async function main(): Promise<number> {
  const apiKey = process.env['COINGECKO_API_KEY']
  if (!apiKey) {
    console.log('test:coingecko:live skipped: COINGECKO_API_KEY is not set')
    return 0
  }
  const apiBase = process.env['COINGECKO_API_BASE'] || 'https://pro-api.coingecko.com/api/v3'
  const rpm = Number(process.env['COINGECKO_RPM'] || 500)
  const client = createCoingeckoClient({ apiKey, apiBase, rpm })
  console.log(`test:coingecko:live against ${new URL(apiBase).host}, rpm ${rpm}, network ${NETWORK}`)

  // Fixtures picked live: pools and DEX from the top network pools, category from the categories list.
  const networkPools = await check(
    'getNetworkPools',
    () => getNetworkPools(client, NETWORK, { include: ['base_token', 'quote_token', 'dex'] }),
    poolList,
  )
  const pools = (networkPools?.data ?? []).filter((pool) => typeof pool.attributes?.address === 'string')
  const poolAddress = pools[0]?.attributes?.address
  const dexId = pools.find((pool) => pool.relationships?.dex?.data?.id)?.relationships?.dex?.data?.id

  await check(
    'getTokenPrices',
    () => getTokenPrices(client, [SOL, BONK, JUP], {
      includeMarketCap: true,
      include24hrVol: true,
      include24hrPriceChange: true,
      includeTotalReserveInUsd: true,
    }),
    (body) => {
      const attributes = singleAttributes(body)
      const count = decimalMap(attributes['token_prices'], 'data.attributes.token_prices')
      for (const field of ['market_cap_usd', 'h24_volume_usd', 'h24_price_change_percentage', 'total_reserve_in_usd']) {
        decimalMap(attributes[field], `data.attributes.${field}`)
      }
      if (count === 0) throw new ShapeError('data.attributes.token_prices: expected at least one price')
      return count
    },
  )
  await check('searchPools', () => searchPools(client, { query: 'SOL', network: NETWORK, include: ['base_token', 'quote_token', 'dex'] }), poolList)

  if (poolAddress) {
    await check('getPool', () => getPool(client, NETWORK, poolAddress, { include: ['base_token', 'quote_token', 'dex'] }), (body) => {
      poolAttributes(obj(obj(body, 'body')['data'], 'data')['attributes'], 'data.attributes')
      return 1
    })
    const multi = pools.slice(0, 3).map((pool) => pool.attributes?.address).filter((a): a is string => a !== undefined)
    await check('getPoolsMulti', () => getPoolsMulti(client, NETWORK, multi), poolList)
    await check('getPoolInfo', () => getPoolInfo(client, NETWORK, poolAddress, { include: 'pool' }), (body) => {
      const root = obj(body, 'body')
      const tokens = arr(root['data'], 'data')
      tokens.forEach((token, index) => {
        const resource = obj(token, `data[${index}]`)
        tokenInfoAttributes(resource['attributes'], `data[${index}].attributes`)
        str(obj(obj(obj(resource['relationships'], `data[${index}].relationships`)['pool'], 'pool')['data'], 'pool.data')['id'], `data[${index}].relationships.pool.data.id`)
      })
      const included = obj(arr(root['included'], 'included')[0], 'included[0]')
      if (included['type'] !== 'pool') throw new ShapeError(`included[0].type: expected "pool", got ${String(included['type'])}`)
      const attributes = obj(included['attributes'], 'included[0].attributes')
      str(attributes['base_token_address'], 'included[0].attributes.base_token_address')
      return tokens.length
    })
  } else {
    for (const name of ['getPool', 'getPoolsMulti', 'getPoolInfo']) recordSkip(name, 'no pool address from getNetworkPools')
  }

  if (dexId) await check('getDexPools', () => getDexPools(client, NETWORK, dexId), poolList)
  else recordSkip('getDexPools', 'no dex id from getNetworkPools')

  await check('getMegafilterPools', () => getMegafilterPools(client, { networks: [NETWORK], include: ['dex', 'network'] }), poolList)

  // ---- tokens ----
  await check('getToken', () => getToken(client, NETWORK, JUP, { include: 'top_pools' }), (body) => {
    const root = obj(body, 'body')
    const attributes = obj(obj(root['data'], 'data')['attributes'], 'data.attributes')
    str(attributes['address'], 'data.attributes.address')
    for (const field of ['image_url', 'total_supply', 'normalized_total_supply', 'market_cap_usd', 'price_usd', 'fdv_usd']) {
      optStrOrNull(attributes[field], `data.attributes.${field}`)
    }
    str(attributes['total_supply'], 'data.attributes.total_supply')
    const included = arr(root['included'], 'included')
    const first = obj(included[0], 'included[0]')
    if (first['type'] !== 'pool') throw new ShapeError(`included[0].type: expected "pool", got ${String(first['type'])}`)
    poolAttributes(first['attributes'], 'included[0].attributes')
    return included.length
  })
  await check('getTokensMulti', () => getTokensMulti(client, NETWORK, [SOL, BONK, JUP]), (body) => {
    const data = arr(obj(body, 'body')['data'], 'data')
    data.forEach((token, index) => {
      const attributes = obj(obj(token, `data[${index}]`)['attributes'], `data[${index}].attributes`)
      optStrOrNull(attributes['image_url'], `data[${index}].attributes.image_url`)
      optStrOrNull(attributes['total_supply'], `data[${index}].attributes.total_supply`)
    })
    return data.length
  })
  await check('getTokenInfo', () => getTokenInfo(client, NETWORK, BONK), (body) => {
    const attributes = tokenInfoAttributes(singleAttributes(body), 'data.attributes')
    const holders = obj(attributes['holders'], 'data.attributes.holders')
    num(holders['count'], 'data.attributes.holders.count')
    obj(holders['distribution_percentage'], 'data.attributes.holders.distribution_percentage')
    obj(attributes['gt_score_details'], 'data.attributes.gt_score_details')
    return 1
  })
  await check('getTokensInfoRecentlyUpdated', () => getTokensInfoRecentlyUpdated(client, { include: 'network', network: NETWORK }), (body) => {
    const data = arr(obj(body, 'body')['data'], 'data')
    data.forEach((token, index) => {
      tokenInfoAttributes(obj(token, `data[${index}]`)['attributes'], `data[${index}].attributes`)
    })
    return data.length
  })
  await check('getTokenPools', () => getTokenPools(client, NETWORK, JUP), poolList)
  await check('getTokenTopHolders', () => getTokenTopHolders(client, NETWORK, BONK, { holders: 10 }), (body) => {
    const holders = arr(singleAttributes(body)['holders'], 'data.attributes.holders')
    holders.forEach((holder, index) => {
      const row = obj(holder, `holders[${index}]`)
      str(row['address'], `holders[${index}].address`)
      str(row['percentage'], `holders[${index}].percentage`)
      optStr(row['amount'], `holders[${index}].amount`)
      optStr(row['value'], `holders[${index}].value`)
      optStrOrNull(row['realized_pnl_usd'], `holders[${index}].realized_pnl_usd`)
    })
    return holders.length
  })
  await check('getTokenHoldersChart', () => getTokenHoldersChart(client, NETWORK, BONK, { days: '7' }), (body) => {
    const points = arr(singleAttributes(body)['token_holders_list'], 'data.attributes.token_holders_list')
    const first = arr(points[0], 'token_holders_list[0]')
    str(first[0], 'token_holders_list[0][0]')
    num(first[1], 'token_holders_list[0][1]')
    return points.length
  })

  // ---- feeds and categories ----
  await check('getNetworkNewPools', () => getNetworkNewPools(client, NETWORK), poolList)
  await check('getNewPools', () => getNewPools(client), poolList)
  await check('getNetworkTrendingPools', () => getNetworkTrendingPools(client, NETWORK), poolList)
  await check('getTrendingPools', () => getTrendingPools(client), poolList)
  await check('getTrendingPoolSearch', () => getTrendingPoolSearch(client, { pools: 4 }), (body) => {
    const count = poolList(body)
    const data = arr(obj(body, 'body')['data'], 'data')
    num(obj(obj(data[0], 'data[0]')['attributes'], 'data[0].attributes')['trending_rank'], 'data[0].attributes.trending_rank')
    return count
  })
  const categories = await check('getCategories', () => getCategories(client), (body) => {
    const data = arr(obj(body, 'body')['data'], 'data')
    const attributes = obj(obj(data[0], 'data[0]')['attributes'], 'data[0].attributes')
    str(attributes['name'], 'data[0].attributes.name')
    optStrOrNull(attributes['description'], 'data[0].attributes.description')
    if (attributes['volume_change_percentage'] !== undefined) obj(attributes['volume_change_percentage'], 'data[0].attributes.volume_change_percentage')
    return data.length
  })
  const categoryId = categories?.data?.find((category) => typeof category.id === 'string')?.id
  if (categoryId) {
    await check('getCategoryPools', () => getCategoryPools(client, categoryId), (body) => {
      const count = poolList(body)
      const first = obj(obj(arr(obj(body, 'body')['data'], 'data')[0], 'data[0]')['attributes'], 'data[0].attributes')
      optStrOrNull(first['h24_volume_usd'], 'data[0].attributes.h24_volume_usd')
      return count
    })
  } else {
    recordSkip('getCategoryPools', 'no category id from getCategories')
  }

  // ---- OHLCV, trades, liquidity, top traders ----
  // A closed window ending 1h ago: the pool trades/range index lags, and a
  // window ending "now" answered 200 with empty data on the top pool (2026-12-13).
  const toSeconds = Math.floor(Date.now() / 1000) - 3600
  const fromSeconds = toSeconds - 2 * 3600
  let walletAddress: string | undefined
  if (poolAddress) {
    await check('getPoolOhlcv', () => getPoolOhlcv(client, NETWORK, poolAddress, 'hour', { limit: 24 }), ohlcv)
    const poolTrades = await check('getPoolTrades', () => getPoolTrades(client, NETWORK, poolAddress), (body) => tradeList(body))
    walletAddress = poolTrades?.data?.find((trade) => typeof trade.attributes?.tx_from_address === 'string')?.attributes?.tx_from_address
    await check('getPoolTradesRange', () => getPoolTradesRange(client, NETWORK, poolAddress, fromSeconds, toSeconds), (body) => tradeList(body))
  } else {
    for (const name of ['getPoolOhlcv', 'getPoolTrades', 'getPoolTradesRange']) recordSkip(name, 'no pool address from getNetworkPools')
  }
  await check('getTokenOhlcv', () => getTokenOhlcv(client, NETWORK, JUP, 'hour', { limit: 24 }), ohlcv)
  await check('getTokenTrades', () => getTokenTrades(client, NETWORK, JUP), (body) => tradeList(body, { tokenTrades: true }))
  await check('getTokenTradesRange', () => getTokenTradesRange(client, NETWORK, JUP, fromSeconds, toSeconds), (body) => tradeList(body, { tokenTrades: true }))

  // liquidity_events only answers for some DEXes (others: 400 "not tracked"): try up to 5 pools.
  const liquidityShape = (body: unknown): number => {
    const root = obj(body, 'body')
    const data = arr(root['data'], 'data', { nonEmpty: false })
    if (data.length > 0) {
      const attributes = obj(obj(data[0], 'data[0]')['attributes'], 'data[0].attributes')
      str(attributes['kind'], 'data[0].attributes.kind')
      str(attributes['tx_hash'], 'data[0].attributes.tx_hash')
    }
    obj(root['meta'], 'meta')
    optStrOrNull(obj(root['meta'], 'meta')['next_cursor'], 'meta.next_cursor')
    return data.length
  }
  const liquidityCandidates = pools.slice(0, LIQUIDITY_POOL_TRIES).map((pool) => pool.attributes?.address).filter((a): a is string => a !== undefined)
  let liquidityDone = false
  const notTracked: string[] = []
  for (const candidate of liquidityCandidates) {
    await sleep(PAUSE_MS)
    const result = await getPoolLiquidityEvents(client, NETWORK, candidate)
    if (!result.ok && result.status === 400 && /not tracked/i.test(result.errorMessage ?? '')) {
      notTracked.push(candidate)
      continue
    }
    await check(`getPoolLiquidityEvents`, () => Promise.resolve(result), liquidityShape)
    if (notTracked.length > 0) outcomes[outcomes.length - 1]!.detail += ` (pool #${notTracked.length + 1}; ${notTracked.length} not tracked)`
    liquidityDone = true
    break
  }
  if (!liquidityDone) recordSkip('getPoolLiquidityEvents', `all ${liquidityCandidates.length} candidate pools answered 400 not tracked`)

  // top_traders: JUP (BONK and SOL answer 404 upstream).
  await check('getTokenTopTraders', () => getTokenTopTraders(client, NETWORK, JUP, { traders: 10 }), (body) => {
    const traders = arr(singleAttributes(body)['traders'], 'data.attributes.traders')
    traders.forEach((trader, index) => {
      const row = obj(trader, `traders[${index}]`)
      str(row['address'], `traders[${index}].address`)
      optStrOrNull(row['realized_pnl_usd'], `traders[${index}].realized_pnl_usd`)
      optStrOrNull(row['label'], `traders[${index}].label`)
      if ('attributes' in row) throw new ShapeError(`traders[${index}]: expected a flat row, got an attributes wrapper`)
    })
    return traders.length
  })

  // ---- wallets: the wallet comes from a recent pool trade ----
  if (walletAddress) {
    const wallet = walletAddress
    await check('getWalletPnl', () => getWalletPnl(client, wallet, [NETWORK]), (body) => {
      const attributes = singleAttributes(body)
      str(attributes['wallet_address'], 'data.attributes.wallet_address')
      return arr(attributes['token_stats'] ?? [], 'data.attributes.token_stats', { nonEmpty: false }).length
    })
    await check('getWalletBalances', () => getWalletBalances(client, wallet, [NETWORK]), (body) => {
      const attributes = singleAttributes(body)
      str(attributes['wallet_address'], 'data.attributes.wallet_address')
      const balances = arr(attributes['balances'], 'data.attributes.balances', { nonEmpty: false })
      if (balances.length > 0) str(obj(balances[0], 'balances[0]')['balance_raw'], 'balances[0].balance_raw')
      return balances.length
    })
    await check('getWalletTrades', () => getWalletTrades(client, NETWORK, wallet), (body) => {
      const data = arr(obj(body, 'body')['data'], 'data', { nonEmpty: false })
      if (data.length > 0) str(obj(obj(data[0], 'data[0]')['attributes'], 'data[0].attributes')['tx_hash'], 'data[0].attributes.tx_hash')
      return data.length
    })
    await check('getWalletTransfers', () => getWalletTransfers(client, NETWORK, wallet), (body) => {
      const data = arr(obj(body, 'body')['data'], 'data', { nonEmpty: false })
      if (data.length > 0) str(obj(obj(data[0], 'data[0]')['attributes'], 'data[0].attributes')['amount_raw'], 'data[0].attributes.amount_raw')
      return data.length
    })
  } else {
    for (const name of ['getWalletPnl', 'getWalletBalances', 'getWalletTrades', 'getWalletTransfers']) recordSkip(name, 'no wallet from getPoolTrades')
  }

  const width = Math.max(...outcomes.map((outcome) => outcome.name.length))
  for (const outcome of outcomes) {
    console.log(`${outcome.name.padEnd(width)}  ${outcome.pass ? 'PASS' : 'FAIL'}  ${outcome.detail}`)
  }
  const passed = outcomes.filter((outcome) => outcome.pass).length
  const total = Math.max(outcomes.length, EXPECTED_ENDPOINTS)
  console.log(`${passed}/${total} passed`)
  return passed === EXPECTED_ENDPOINTS && outcomes.length === EXPECTED_ENDPOINTS ? 0 : 1
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`test:coingecko:live crashed: ${error instanceof Error ? error.name : 'error'}`)
    process.exit(1)
  },
)
