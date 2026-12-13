// #1211: Stage 1 OHLCV, trades, liquidity-event and top-trader endpoint
// functions against a mocked CoingeckoClient. The mock records every
// client.get call so tests assert the exact path, the encoded segments, the
// dropped undefined params and the applied policy, plus the pre-call rejections
// (OHLCV row cap, top_traders cap, bad /range windows). No real network.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { CoingeckoClient, CoingeckoPolicy, CoingeckoResult } from './client.js'
import {
  COINGECKO_LIQUIDITY_EVENTS_POLICY,
  COINGECKO_OHLCV_POLICY,
  COINGECKO_TOP_TRADERS_POLICY,
  COINGECKO_TRADES_POLICY,
  COINGECKO_TRADES_RANGE_CLOSED_POLICY,
  COINGECKO_TRADES_RANGE_OPEN_POLICY,
} from './policies.js'
import {
  COINGECKO_OHLCV_MAX_ROWS,
  COINGECKO_TOP_TRADERS_MAX,
  COINGECKO_TRADES_RANGE_MAX_WINDOW_MS,
  getPoolLiquidityEvents,
  getPoolOhlcv,
  getPoolTrades,
  getPoolTradesRange,
  getTokenOhlcv,
  getTokenTopTraders,
  getTokenTrades,
  getTokenTradesRange,
} from './charts.js'
import * as barrel from './index.js'

interface RecordedCall {
  path: string
  query: Record<string, string | number | boolean | undefined>
  policy: CoingeckoPolicy
}

function mockClient(result: CoingeckoResult<unknown> = { ok: true, data: {}, fetchedAt: 1, stale: false }): {
  client: CoingeckoClient
  calls: RecordedCall[]
} {
  const calls: RecordedCall[] = []
  const client: CoingeckoClient = {
    async get<T>(
      path: string,
      query: Record<string, string | number | boolean | undefined>,
      policy: CoingeckoPolicy,
    ): Promise<CoingeckoResult<T>> {
      calls.push({ path, query, policy })
      return result as CoingeckoResult<T>
    },
  }
  return { client, calls }
}

// --- getPoolOhlcv --------------------------------------------------------------

test('getPoolOhlcv builds the exact path, encodes the segments and drops undefined params', async () => {
  const { client, calls } = mockClient()
  const result = await getPoolOhlcv(client, 'net work', 'pool/x', 'hour', {
    aggregate: 4,
    beforeTimestamp: 1700000000,
    limit: 250,
    currency: 'token',
    token: 'base',
    includeEmptyIntervals: true,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/pools/pool%2Fx/ohlcv/hour')
  assert.deepEqual(calls[0].query, {
    aggregate: 4,
    before_timestamp: 1700000000,
    limit: 250,
    currency: 'token',
    token: 'base',
    include_empty_intervals: true,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_OHLCV_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 3_600_000 })
  await getPoolOhlcv(client, 'solana', 'p', 'day')
  assert.deepEqual(calls[1].query, {})
})

test('getPoolOhlcv rejects more than 1000 rows before any client call', async () => {
  const { client, calls } = mockClient()
  assert.equal(COINGECKO_OHLCV_MAX_ROWS, 1000)
  const rejected = await getPoolOhlcv(client, 'solana', 'p', 'day', { limit: COINGECKO_OHLCV_MAX_ROWS + 1 })
  assert.deepEqual(rejected, { ok: false, reason: 'invalid_input' })
  assert.equal(calls.length, 0)
  await getPoolOhlcv(client, 'solana', 'p', 'day', { limit: COINGECKO_OHLCV_MAX_ROWS })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].query, { limit: 1000 })
})

// --- getTokenOhlcv -------------------------------------------------------------

test('getTokenOhlcv builds the token path, passes include_inactive_source and drops undefined params', async () => {
  const { client, calls } = mockClient()
  const result = await getTokenOhlcv(client, 'net work', 'tok/x', 'minute', {
    aggregate: 5,
    limit: 5,
    currency: 'usd',
    includeInactiveSource: true,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/tokens/tok%2Fx/ohlcv/minute')
  assert.deepEqual(calls[0].query, {
    aggregate: 5,
    limit: 5,
    currency: 'usd',
    include_inactive_source: true,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_OHLCV_POLICY)

  const capped = await getTokenOhlcv(client, 'solana', 't', 'second', { limit: COINGECKO_OHLCV_MAX_ROWS + 1 })
  assert.deepEqual(capped, { ok: false, reason: 'invalid_input' })
  assert.equal(calls.length, 1)
})

// --- getPoolTrades -------------------------------------------------------------

test('getPoolTrades builds the exact path, passes the trades filters and applies 15s/5m', async () => {
  const { client, calls } = mockClient()
  const result = await getPoolTrades(client, 'net work', 'pool/x', {
    tradeVolumeInUsdGreaterThan: 1000,
    token: 'Es9vMFV5nU2YfF3m3m3KkPm5i5ARwWn3FvVZ9rE4Fv5G',
    tradingPeriod: '7d',
    includeAnomalous: true,
    cursor: 'cur-1',
    perPage: 50,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/pools/pool%2Fx/trades')
  assert.deepEqual(calls[0].query, {
    trade_volume_in_usd_greater_than: 1000,
    token: 'Es9vMFV5nU2YfF3m3m3KkPm5i5ARwWn3FvVZ9rE4Fv5G',
    trading_period: '7d',
    include_anomalous: true,
    cursor: 'cur-1',
    per_page: 50,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_TRADES_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 15_000, staleMs: 300_000 })
  await getPoolTrades(client, 'solana', 'p')
  assert.deepEqual(calls[1].query, {})
})

// --- getPoolTradesRange --------------------------------------------------------

test('getPoolTradesRange rejects unparseable, inverted and over-30-day windows before any client call', async () => {
  const { client, calls } = mockClient()
  assert.equal(COINGECKO_TRADES_RANGE_MAX_WINDOW_MS, 30 * 24 * 60 * 60 * 1000)

  assert.deepEqual(await getPoolTradesRange(client, 'solana', 'p', 'not-a-date', '2024-01-02'), {
    ok: false,
    reason: 'invalid_input',
  })
  assert.deepEqual(await getPoolTradesRange(client, 'solana', 'p', '', '2024-01-02'), {
    ok: false,
    reason: 'invalid_input',
  })
  // inverted window
  assert.deepEqual(await getPoolTradesRange(client, 'solana', 'p', '2024-01-02', '2024-01-01'), {
    ok: false,
    reason: 'invalid_input',
  })
  // 30 days and 1 second over unix seconds
  assert.deepEqual(
    await getPoolTradesRange(client, 'solana', 'p', 1_700_000_000, 1_700_000_000 + COINGECKO_TRADES_RANGE_MAX_WINDOW_MS / 1000 + 1),
    { ok: false, reason: 'invalid_input' },
  )
  assert.equal(calls.length, 0)
})

test('getPoolTradesRange applies the closed-window policy (1h/24h) and passes from and to', async () => {
  const { client, calls } = mockClient()
  const result = await getPoolTradesRange(client, 'net work', 'pool/x', '2024-01-01T00:00:00Z', '2024-01-31T00:00:00Z', {
    token: 'Es9vMFV5nU2YfF3m3m3KkPm5i5ARwWn3FvVZ9rE4Fv5G',
    perPage: 10,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/pools/pool%2Fx/trades/range')
  assert.deepEqual(calls[0].query, {
    from: '2024-01-01T00:00:00Z',
    to: '2024-01-31T00:00:00Z',
    token: 'Es9vMFV5nU2YfF3m3m3KkPm5i5ARwWn3FvVZ9rE4Fv5G',
    per_page: 10,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_TRADES_RANGE_CLOSED_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 3_600_000, staleMs: 86_400_000 })

  // exactly 30 days (30d + 1s minus the second) is allowed
  const exact = await getPoolTradesRange(client, 'solana', 'p', 1_700_000_000, 1_700_000_000 + COINGECKO_TRADES_RANGE_MAX_WINDOW_MS / 1000)
  assert.equal(exact.ok, true)
  assert.equal(calls[1].policy.freshMs, 3_600_000)
})

test('getPoolTradesRange applies the open-window policy (60s fresh) when the window ends at or after now', async () => {
  const { client, calls } = mockClient()
  const nowMs = Date.now()
  const nowSeconds = Math.floor(nowMs / 1000)
  const result = await getPoolTradesRange(
    client,
    'solana',
    'p',
    nowSeconds - 3600, // 1 hour ago
    nowSeconds + 60, // one minute past the call
  )
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].policy, COINGECKO_TRADES_RANGE_OPEN_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 300_000 })
  assert.deepEqual(calls[0].query.from, nowSeconds - 3600)
  assert.deepEqual(calls[0].query.to, nowSeconds + 60)
})

// --- getTokenTrades ------------------------------------------------------------

test('getTokenTrades builds the token path, passes the trades filters and applies 15s/5m', async () => {
  const { client, calls } = mockClient()
  const result = await getTokenTrades(client, 'net work', 'tok/x', {
    tradeVolumeInUsdGreaterThan: 25,
    tradingPeriod: '30d',
    includeAnomalous: false,
    cursor: 'cur-2',
    perPage: 10,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/tokens/tok%2Fx/trades')
  assert.deepEqual(calls[0].query, {
    trade_volume_in_usd_greater_than: 25,
    trading_period: '30d',
    include_anomalous: false,
    cursor: 'cur-2',
    per_page: 10,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_TRADES_POLICY)
  await getTokenTrades(client, 'solana', 't')
  assert.deepEqual(calls[1].query, {})
})

// --- getTokenTradesRange -------------------------------------------------------

test('getTokenTradesRange rejects bad windows, applies both range policies and passes from and to', async () => {
  const { client, calls } = mockClient()

  assert.deepEqual(await getTokenTradesRange(client, 'solana', 't', '2024-02-02', '2024-02-01'), {
    ok: false,
    reason: 'invalid_input',
  })
  assert.deepEqual(await getTokenTradesRange(client, 'solana', 't', 'x', 1), {
    ok: false,
    reason: 'invalid_input',
  })
  assert.equal(calls.length, 0)

  const closed = await getTokenTradesRange(client, 'net work', 'tok/x', '2024-01-01T00:00:00Z', '2024-01-30T00:00:00Z', {
    tradeVolumeInUsdGreaterThan: 5,
  })
  assert.equal(closed.ok, true)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/tokens/tok%2Fx/trades/range')
  assert.deepEqual(calls[0].query, {
    from: '2024-01-01T00:00:00Z',
    to: '2024-01-30T00:00:00Z',
    trade_volume_in_usd_greater_than: 5,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_TRADES_RANGE_CLOSED_POLICY)

  const open = await getTokenTradesRange(client, 'solana', 't', Math.floor(Date.now() / 1000) - 60, Math.floor(Date.now() / 1000))
  assert.equal(open.ok, true)
  assert.deepEqual(calls[1].policy, COINGECKO_TRADES_RANGE_OPEN_POLICY)

  // a window ending exactly now (whole-second granularity still counts as open)
  const endingNow = await getPoolTradesRange(client, 'solana', 'p', Math.floor(Date.now() / 1000) - 3600, Math.floor(Date.now() / 1000))
  assert.equal(endingNow.ok, true)
  assert.deepEqual(calls[2].policy, COINGECKO_TRADES_RANGE_OPEN_POLICY)
})

// --- getPoolLiquidityEvents ----------------------------------------------------

test('getPoolLiquidityEvents builds the exact path, passes kind and filters and applies 60s/10m', async () => {
  const { client, calls } = mockClient()
  const result = await getPoolLiquidityEvents(client, 'net work', 'pool/x', {
    kind: 'add',
    volumeInUsdGreaterThan: 10,
    cursor: 'cur-3',
    perPage: 20,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/pools/pool%2Fx/liquidity_events')
  assert.deepEqual(calls[0].query, {
    kind: 'add',
    volume_in_usd_greater_than: 10,
    cursor: 'cur-3',
    per_page: 20,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_LIQUIDITY_EVENTS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })
  await getPoolLiquidityEvents(client, 'solana', 'p', { kind: 'remove' })
  assert.deepEqual(calls[1].query, { kind: 'remove' })
})

// --- getTokenTopTraders --------------------------------------------------------

test('getTokenTopTraders builds the exact path, passes the options and applies 5m/1h', async () => {
  const { client, calls } = mockClient()
  const result = await getTokenTopTraders(client, 'net work', 'tok/x', {
    traders: 25,
    sort: 'realized_pnl_usd_desc',
    includeAddressLabel: true,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/tokens/tok%2Fx/top_traders')
  assert.deepEqual(calls[0].query, {
    traders: 25,
    sort: 'realized_pnl_usd_desc',
    include_address_label: true,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_TOP_TRADERS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 300_000, staleMs: 3_600_000 })
  await getTokenTopTraders(client, 'solana', 't')
  assert.deepEqual(calls[1].query, {})
})

test('getTokenTopTraders rejects more than 50 traders before any client call', async () => {
  const { client, calls } = mockClient()
  assert.equal(COINGECKO_TOP_TRADERS_MAX, 50)
  const rejected = await getTokenTopTraders(client, 'solana', 't', { traders: COINGECKO_TOP_TRADERS_MAX + 1 })
  assert.deepEqual(rejected, { ok: false, reason: 'invalid_input' })
  assert.equal(calls.length, 0)
  await getTokenTopTraders(client, 'solana', 't', { traders: COINGECKO_TOP_TRADERS_MAX })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].query, { traders: 50 })
})

// --- failures and partial payloads ---------------------------------------------

test('failures pass through unchanged and empty/partial payloads do not throw', async () => {
  const rate = mockClient({ ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getPoolOhlcv(rate.client, 'solana', 'p', 'hour'), { ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getPoolTrades(rate.client, 'solana', 'p'), { ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getTokenTradesRange(rate.client, 'solana', 't', 0, 86400), { ok: false, reason: 'rate_limited', status: 429 })

  const plan = mockClient({ ok: false, reason: 'plan_required', status: 403 })
  assert.deepEqual(await getTokenOhlcv(plan.client, 'solana', 't', 'day'), { ok: false, reason: 'plan_required', status: 403 })
  assert.deepEqual(await getPoolLiquidityEvents(plan.client, 'solana', 'p'), { ok: false, reason: 'plan_required', status: 403 })
  assert.deepEqual(await getTokenTopTraders(plan.client, 'solana', 't'), { ok: false, reason: 'plan_required', status: 403 })

  const missing = mockClient({ ok: false, reason: 'not_found' })
  assert.deepEqual(await getPoolTradesRange(missing.client, 'solana', 'p', 0, 86400), { ok: false, reason: 'not_found' })
  assert.deepEqual(await getTokenTrades(missing.client, 'solana', 't'), { ok: false, reason: 'not_found' })

  const unconfigured = mockClient({ ok: false, reason: 'not_configured' })
  assert.deepEqual(await getPoolOhlcv(unconfigured.client, 'solana', 'p', 'minute'), { ok: false, reason: 'not_configured' })
  assert.deepEqual(await getTokenTopTraders(unconfigured.client, 'solana', 't'), { ok: false, reason: 'not_configured' })

  const empty = mockClient({ ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getPoolOhlcv(empty.client, 'solana', 'p', 'hour'), { ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getPoolTradesRange(empty.client, 'solana', 'p', 0, 86400), { ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getPoolLiquidityEvents(empty.client, 'solana', 'p'), { ok: true, data: {}, fetchedAt: 1, stale: false })

  const ohlcv = await getPoolOhlcv(
    mockClient({ ok: true, data: { data: { attributes: { ohlcv_list: [[1700000000, 1, 2, 0.5, 1.5, 100], []] } } }, fetchedAt: 2, stale: false }).client,
    'solana',
    'p',
    'hour',
  )
  assert.equal(ohlcv.ok, true)
  if (ohlcv.ok) {
    const rows = ohlcv.data.data?.attributes?.ohlcv_list ?? []
    assert.equal(rows.length, 2)
    assert.deepEqual(rows[0], [1700000000, 1, 2, 0.5, 1.5, 100])
  }

  // one partial-rows payload serves every data[] endpoint: ids/types/attributes may all be missing
  const partialRows = mockClient({
    ok: true,
    data: { data: [{ id: 'solana_1' }, { attributes: { kind: 'add' } }, { attributes: { realized_pnl_usd: '1.5' } }], meta: { next_cursor: null } },
    fetchedAt: 2,
    stale: false,
  })

  const trades = await getTokenTrades(partialRows.client, 'solana', 't', {
    tradeVolumeInUsdGreaterThan: undefined,
    tradingPeriod: undefined,
    includeAnomalous: undefined,
    cursor: undefined,
    perPage: undefined,
  })
  assert.equal(trades.ok, true)
  if (trades.ok) {
    assert.deepEqual(trades.data.data, [{ id: 'solana_1' }, { attributes: { kind: 'add' } }, { attributes: { realized_pnl_usd: '1.5' } }])
    assert.deepEqual(trades.data.meta, { next_cursor: null })
  }
  assert.deepEqual(partialRows.calls[0].query, {})

  const events = await getPoolLiquidityEvents(partialRows.client, 'solana', 'p', { kind: undefined })
  assert.equal(events.ok, true)
  if (events.ok) {
    assert.equal(events.data.data?.length, 3)
    assert.equal(events.data.data?.[1].attributes?.kind, 'add')
  }

  // top_traders: data is one object, flat trader rows under data.attributes.traders (live JUP shape, 2026-12-13)
  const traderRows = mockClient({
    ok: true,
    data: {
      data: {
        id: 'solana_JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
        type: 'top_trader',
        attributes: {
          traders: [
            {
              address: '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1',
              name: null,
              label: null,
              type: null,
              realized_pnl_usd: '120345.12',
              unrealized_pnl_usd: null,
              token_balance: '0.0',
              average_buy_price_usd: '0.81',
              average_sell_price_usd: '0.86',
              total_buy_count: 42,
              total_sell_count: 39,
              total_buy_token_amount: '1500000.0',
              total_sell_token_amount: '1500000.0',
              total_buy_usd: '1215000.0',
              total_sell_usd: '1290000.0',
              explorer_url: 'https://solscan.io/account/5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1',
            },
            { address: 'partial' },
          ],
        },
      },
    },
    fetchedAt: 2,
    stale: false,
  })
  const traders = await getTokenTopTraders(traderRows.client, 'solana', 't')
  assert.equal(traders.ok, true)
  if (traders.ok) {
    const rows = traders.data.data?.attributes?.traders ?? []
    assert.equal(rows.length, 2)
    assert.equal(rows[0]?.realized_pnl_usd, '120345.12')
    assert.equal(rows[0]?.unrealized_pnl_usd, null)
    assert.equal(rows[1]?.total_buy_usd, undefined)
  }
})

// --- barrel ---------------------------------------------------------------------

test('the barrel re-exports the chart/trade endpoint functions, the caps and the policies', () => {
  assert.equal(typeof barrel.getPoolOhlcv, 'function')
  assert.equal(typeof barrel.getTokenOhlcv, 'function')
  assert.equal(typeof barrel.getPoolTrades, 'function')
  assert.equal(typeof barrel.getPoolTradesRange, 'function')
  assert.equal(typeof barrel.getTokenTrades, 'function')
  assert.equal(typeof barrel.getTokenTradesRange, 'function')
  assert.equal(typeof barrel.getPoolLiquidityEvents, 'function')
  assert.equal(typeof barrel.getTokenTopTraders, 'function')
  assert.equal(barrel.COINGECKO_OHLCV_MAX_ROWS, 1000)
  assert.equal(barrel.COINGECKO_TOP_TRADERS_MAX, 50)
  assert.equal(barrel.COINGECKO_TRADES_RANGE_MAX_WINDOW_MS, 30 * 24 * 60 * 60 * 1000)
  assert.deepEqual(barrel.COINGECKO_OHLCV_POLICY, { freshMs: 60_000, staleMs: 3_600_000 })
  assert.deepEqual(barrel.COINGECKO_TRADES_POLICY, { freshMs: 15_000, staleMs: 300_000 })
  assert.deepEqual(barrel.COINGECKO_TRADES_RANGE_CLOSED_POLICY, { freshMs: 3_600_000, staleMs: 86_400_000 })
  assert.deepEqual(barrel.COINGECKO_TRADES_RANGE_OPEN_POLICY, { freshMs: 60_000, staleMs: 300_000 })
  assert.deepEqual(barrel.COINGECKO_LIQUIDITY_EVENTS_POLICY, { freshMs: 60_000, staleMs: 600_000 })
  assert.deepEqual(barrel.COINGECKO_TOP_TRADERS_POLICY, { freshMs: 300_000, staleMs: 3_600_000 })
})
