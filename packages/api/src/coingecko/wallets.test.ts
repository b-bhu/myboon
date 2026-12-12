// #1212: Stage 1 wallet endpoint functions against a mocked CoingeckoClient.
// The mock records every client.get call so tests assert the exact path, the
// encoded segments, the joined/encoded networks, the dropped undefined params
// and the applied policy, plus the pre-call rejections (per-page caps, empty
// network list, one-sided/unparseable/inverted/over-30-day from/to windows).
// No real network.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { CoingeckoClient, CoingeckoPolicy, CoingeckoResult } from './client.js'
import {
  COINGECKO_WALLET_BALANCES_POLICY,
  COINGECKO_WALLET_PNL_POLICY,
  COINGECKO_WALLET_TRADES_POLICY,
  COINGECKO_WALLET_TRANSFERS_POLICY,
} from './policies.js'
import {
  COINGECKO_WALLET_BALANCES_MAX_PER_PAGE,
  COINGECKO_WALLET_MAX_WINDOW_MS,
  COINGECKO_WALLET_PNL_MAX_PER_PAGE,
  COINGECKO_WALLET_TRADES_MAX_PER_PAGE,
  COINGECKO_WALLET_TRANSFERS_MAX_PER_PAGE,
  getWalletBalances,
  getWalletPnl,
  getWalletTrades,
  getWalletTransfers,
} from './wallets.js'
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

// --- getWalletPnl ---------------------------------------------------------------

test('getWalletPnl builds the exact path, joins and encodes the networks and drops undefined params', async () => {
  const { client, calls } = mockClient()
  const result = await getWalletPnl(client, 'wallet/1 2', ['net work', 'a,b'], {
    sort: 'realized_pnl_usd_desc',
    page: 2,
    perPage: 50,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/wallets/wallet%2F1%202/pnl')
  assert.deepEqual(calls[0].query, {
    networks: 'net%20work,a%2Cb',
    sort: 'realized_pnl_usd_desc',
    page: 2,
    per_page: 50,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_WALLET_PNL_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 300_000, staleMs: 3_600_000 })

  await getWalletPnl(client, 'w', ['solana'])
  assert.deepEqual(calls[1].query, { networks: 'solana' })
})

test('getWalletPnl rejects an empty network list and more than 300 rows per page before any client call', async () => {
  const { client, calls } = mockClient()
  assert.equal(COINGECKO_WALLET_PNL_MAX_PER_PAGE, 300)

  assert.deepEqual(await getWalletPnl(client, 'w', []), { ok: false, reason: 'upstream_error' })
  const rejected = await getWalletPnl(client, 'w', ['solana'], { perPage: COINGECKO_WALLET_PNL_MAX_PER_PAGE + 1 })
  assert.deepEqual(rejected, { ok: false, reason: 'upstream_error' })
  assert.equal(calls.length, 0)

  await getWalletPnl(client, 'w', ['solana'], { perPage: COINGECKO_WALLET_PNL_MAX_PER_PAGE })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].query, { networks: 'solana', per_page: 300 })
})

// --- getWalletBalances ----------------------------------------------------------

test('getWalletBalances builds the exact path, passes the filters and applies 60s/10m', async () => {
  const { client, calls } = mockClient()
  const result = await getWalletBalances(client, 'wallet/x', ['ether eum', 'sol'], {
    sort: 'value_usd_asc',
    tokenType: 'non_native',
    valueUsdMin: 10.5,
    reserveInUsdMin: 1000,
    page: 1,
    perPage: 25,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/wallets/wallet%2Fx/balances')
  assert.deepEqual(calls[0].query, {
    networks: 'ether%20eum,sol',
    sort: 'value_usd_asc',
    token_type: 'non_native',
    value_usd_min: 10.5,
    reserve_in_usd_min: 1000,
    page: 1,
    per_page: 25,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_WALLET_BALANCES_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })

  await getWalletBalances(client, 'w', ['solana'], { tokenType: 'native' })
  assert.deepEqual(calls[1].query, { networks: 'solana', token_type: 'native' })
})

test('getWalletBalances rejects an empty network list and more than 100 rows per page before any client call', async () => {
  const { client, calls } = mockClient()
  assert.equal(COINGECKO_WALLET_BALANCES_MAX_PER_PAGE, 100)

  assert.deepEqual(await getWalletBalances(client, 'w', []), { ok: false, reason: 'upstream_error' })
  assert.deepEqual(await getWalletBalances(client, 'w', ['solana'], { perPage: COINGECKO_WALLET_BALANCES_MAX_PER_PAGE + 1 }), {
    ok: false,
    reason: 'upstream_error',
  })
  assert.equal(calls.length, 0)

  await getWalletBalances(client, 'w', ['solana'], { perPage: COINGECKO_WALLET_BALANCES_MAX_PER_PAGE })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].query, { networks: 'solana', per_page: 100 })
})

// --- getWalletTrades ------------------------------------------------------------

test('getWalletTrades builds the exact path, passes the filters and applies 60s/10m', async () => {
  const { client, calls } = mockClient()
  const result = await getWalletTrades(client, 'net work', 'wallet/x', {
    token: 'Es9vMFV5nU2YfF3m3m3KkPm5i5ARwWn3FvVZ9rE4Fv5G',
    includeAnomalous: true,
    cursor: 'cur-1',
    perPage: 30,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/wallets/wallet%2Fx/trades')
  assert.deepEqual(calls[0].query, {
    token: 'Es9vMFV5nU2YfF3m3m3KkPm5i5ARwWn3FvVZ9rE4Fv5G',
    include_anomalous: true,
    cursor: 'cur-1',
    per_page: 30,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_WALLET_TRADES_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })

  await getWalletTrades(client, 'solana', 'w')
  assert.deepEqual(calls[1].query, {})
})

test('getWalletTrades passes a from/to pair through unchanged (ISO date and unix seconds mix)', async () => {
  const { client, calls } = mockClient()
  const result = await getWalletTrades(client, 'solana', 'w', {
    from: '2024-01-01T00:00',
    to: 1_704_072_000,
  })
  assert.equal(result.ok, true)
  assert.deepEqual(calls[0].query, { from: '2024-01-01T00:00', to: 1_704_072_000 })
})

test('getWalletTrades rejects one-sided, unparseable, inverted and over-30-day windows before any client call', async () => {
  const { client, calls } = mockClient()
  assert.equal(COINGECKO_WALLET_MAX_WINDOW_MS, 30 * 24 * 60 * 60 * 1000)

  // exactly one of from/to: upstream answers 400 for a lone bound
  assert.deepEqual(await getWalletTrades(client, 'solana', 'w', { from: '2024-01-01' }), {
    ok: false,
    reason: 'upstream_error',
  })
  assert.deepEqual(await getWalletTrades(client, 'solana', 'w', { to: '2024-01-01' }), {
    ok: false,
    reason: 'upstream_error',
  })
  // unparseable and inverted
  assert.deepEqual(await getWalletTrades(client, 'solana', 'w', { from: 'not-a-date', to: '2024-01-02' }), {
    ok: false,
    reason: 'upstream_error',
  })
  assert.deepEqual(await getWalletTrades(client, 'solana', 'w', { from: '2024-01-02', to: '2024-01-01' }), {
    ok: false,
    reason: 'upstream_error',
  })
  // 30 days and 1 second over unix seconds
  assert.deepEqual(
    await getWalletTrades(client, 'solana', 'w', {
      from: 1_700_000_000,
      to: 1_700_000_000 + COINGECKO_WALLET_MAX_WINDOW_MS / 1000 + 1,
    }),
    { ok: false, reason: 'upstream_error' },
  )
  assert.equal(calls.length, 0)
})

test('getWalletTrades accepts an exact 30-day window and an empty options bag', async () => {
  const { client, calls } = mockClient()
  const exact = await getWalletTrades(client, 'solana', 'w', {
    from: 1_700_000_000,
    to: 1_700_000_000 + COINGECKO_WALLET_MAX_WINDOW_MS / 1000,
  })
  assert.equal(exact.ok, true)
  assert.equal(calls.length, 1)
  const capped = await getWalletTrades(client, 'solana', 'w', { perPage: COINGECKO_WALLET_TRADES_MAX_PER_PAGE + 1 })
  assert.deepEqual(capped, { ok: false, reason: 'upstream_error' })
  assert.equal(calls.length, 1)
  await getWalletTrades(client, 'solana', 'w', { perPage: COINGECKO_WALLET_TRADES_MAX_PER_PAGE })
  assert.deepEqual(calls[1].query, { per_page: 300 })
})

// --- getWalletTransfers ---------------------------------------------------------

test('getWalletTransfers builds the exact path, passes direction and filters and applies 60s/10m', async () => {
  const { client, calls } = mockClient()
  const result = await getWalletTransfers(client, 'net work', 'wallet/x', {
    token: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    direction: 'out',
    cursor: 'cur-2',
    perPage: 10,
  })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].path, '/onchain/networks/net%20work/wallets/wallet%2Fx/transfers')
  assert.deepEqual(calls[0].query, {
    token: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    direction: 'out',
    cursor: 'cur-2',
    per_page: 10,
  })
  assert.deepEqual(calls[0].policy, COINGECKO_WALLET_TRANSFERS_POLICY)
  assert.deepEqual(calls[0].policy, { freshMs: 60_000, staleMs: 600_000 })

  await getWalletTransfers(client, 'solana', 'w', { direction: 'in' })
  assert.deepEqual(calls[1].query, { direction: 'in' })
})

test('getWalletTransfers rejects one-sided windows, over-30-day spans and more than 300 rows per page before any call', async () => {
  const { client, calls } = mockClient()
  assert.equal(COINGECKO_WALLET_TRANSFERS_MAX_PER_PAGE, 300)

  assert.deepEqual(await getWalletTransfers(client, 'solana', 'w', { from: 'x' }), { ok: false, reason: 'upstream_error' })
  assert.deepEqual(
    await getWalletTransfers(client, 'solana', 'w', { to: 1_704_072_000 }),
    { ok: false, reason: 'upstream_error' },
  )
  assert.deepEqual(
    await getWalletTransfers(client, 'solana', 'w', {
      from: 1_700_000_000,
      to: 1_700_000_000 + COINGECKO_WALLET_MAX_WINDOW_MS / 1000 + 1,
    }),
    { ok: false, reason: 'upstream_error' },
  )
  assert.deepEqual(
    await getWalletTransfers(client, 'solana', 'w', { perPage: COINGECKO_WALLET_TRANSFERS_MAX_PER_PAGE + 1 }),
    { ok: false, reason: 'upstream_error' },
  )
  assert.equal(calls.length, 0)

  const exactWindow = await getWalletTransfers(client, 'solana', 'w', {
    from: 1_700_000_000,
    to: 1_700_000_000 + COINGECKO_WALLET_MAX_WINDOW_MS / 1000,
  })
  assert.equal(exactWindow.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].query.per_page, undefined)
})

// --- failures and partial payloads ---------------------------------------------

test('failures pass through unchanged and empty/partial payloads never throw', async () => {
  const rate = mockClient({ ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getWalletPnl(rate.client, 'w', ['solana']), { ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getWalletBalances(rate.client, 'w', ['solana']), { ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getWalletTrades(rate.client, 'solana', 'w'), { ok: false, reason: 'rate_limited', status: 429 })
  assert.deepEqual(await getWalletTransfers(rate.client, 'solana', 'w'), { ok: false, reason: 'rate_limited', status: 429 })

  const plan = mockClient({ ok: false, reason: 'plan_required', status: 403 })
  assert.deepEqual(await getWalletPnl(plan.client, 'w', ['solana']), { ok: false, reason: 'plan_required', status: 403 })
  assert.deepEqual(await getWalletBalances(plan.client, 'w', ['solana']), { ok: false, reason: 'plan_required', status: 403 })

  const missing = mockClient({ ok: false, reason: 'not_found' })
  assert.deepEqual(await getWalletTrades(missing.client, 'solana', 'w'), { ok: false, reason: 'not_found' })
  assert.deepEqual(await getWalletTransfers(missing.client, 'solana', 'w'), { ok: false, reason: 'not_found' })

  const unconfigured = mockClient({ ok: false, reason: 'not_configured' })
  assert.deepEqual(await getWalletPnl(unconfigured.client, 'w', ['solana']), { ok: false, reason: 'not_configured' })
  assert.deepEqual(await getWalletBalances(unconfigured.client, 'w', ['solana']), { ok: false, reason: 'not_configured' })

  const empty = mockClient({ ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getWalletPnl(empty.client, 'w', ['solana']), { ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getWalletBalances(empty.client, 'w', ['solana']), { ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getWalletTrades(empty.client, 'solana', 'w'), { ok: true, data: {}, fetchedAt: 1, stale: false })
  assert.deepEqual(await getWalletTransfers(empty.client, 'solana', 'w'), { ok: true, data: {}, fetchedAt: 1, stale: false })

  // partial rows: ids/types/attributes may all be missing, nullable fields can be null
  const partial = mockClient({
    ok: true,
    data: {
      data: { id: 'w-1', type: 'wallet_pnl', attributes: { total_tokens: 2, token_stats: [{ address: 'a' }] } },
    },
    fetchedAt: 2,
    stale: false,
  })
  const pnl = await getWalletPnl(partial.client, 'w', ['a', 'b'])
  assert.equal(pnl.ok, true)
  if (pnl.ok) {
    assert.equal(pnl.data.data?.attributes?.total_tokens, 2)
    assert.deepEqual(pnl.data.data?.attributes?.token_stats, [{ address: 'a' }])
  }

  // a null balance and null amount must not throw anywhere
  const nullable = mockClient({
    ok: true,
    data: {
      data: {
        attributes: {
          balances: [{ address: 'a', balance_raw: '5689474631933105', balance: null, value_usd: null }],
        },
      },
    },
    fetchedAt: 2,
    stale: false,
  })
  const balances = await getWalletBalances(nullable.client, 'w', ['solana'])
  assert.equal(balances.ok, true)
  if (balances.ok) {
    assert.equal(balances.data.data?.attributes?.balances?.length, 1)
    assert.equal(balances.data.data?.attributes?.balances?.[0].balance, null)
  }

  // one partial-rows payload serves both cursor-paginated list endpoints
  const partialRows = mockClient({
    ok: true,
    data: {
      data: [{ id: 'solana_1' }, { attributes: { direction: 'in' } }, { attributes: { amount_raw: '1000' } }],
      meta: { next_cursor: null },
    },
    fetchedAt: 2,
    stale: false,
  })
  const trades = await getWalletTrades(partialRows.client, 'solana', 'w', { cursor: undefined, perPage: undefined })
  assert.equal(trades.ok, true)
  if (trades.ok) {
    assert.equal(trades.data.data?.length, 3)
    assert.deepEqual(trades.data.meta, { next_cursor: null })
  }
  assert.deepEqual(partialRows.calls[0].query, {})

  const transfers = await getWalletTransfers(partialRows.client, 'solana', 'w')
  assert.equal(transfers.ok, true)
  if (transfers.ok) {
    assert.equal(transfers.data.data?.length, 3)
    assert.equal(transfers.data.data?.[2].attributes?.amount_raw, '1000')
  }
})

// --- barrel ---------------------------------------------------------------------

test('the barrel re-exports the wallet endpoint functions, the caps, the window and the policies', () => {
  assert.equal(typeof barrel.getWalletPnl, 'function')
  assert.equal(typeof barrel.getWalletBalances, 'function')
  assert.equal(typeof barrel.getWalletTrades, 'function')
  assert.equal(typeof barrel.getWalletTransfers, 'function')
  assert.equal(barrel.COINGECKO_WALLET_PNL_MAX_PER_PAGE, 300)
  assert.equal(barrel.COINGECKO_WALLET_BALANCES_MAX_PER_PAGE, 100)
  assert.equal(barrel.COINGECKO_WALLET_TRADES_MAX_PER_PAGE, 300)
  assert.equal(barrel.COINGECKO_WALLET_TRANSFERS_MAX_PER_PAGE, 300)
  assert.equal(barrel.COINGECKO_WALLET_MAX_WINDOW_MS, 30 * 24 * 60 * 60 * 1000)
  assert.deepEqual(barrel.COINGECKO_WALLET_PNL_POLICY, { freshMs: 300_000, staleMs: 3_600_000 })
  assert.deepEqual(barrel.COINGECKO_WALLET_BALANCES_POLICY, { freshMs: 60_000, staleMs: 600_000 })
  assert.deepEqual(barrel.COINGECKO_WALLET_TRADES_POLICY, { freshMs: 60_000, staleMs: 600_000 })
  assert.deepEqual(barrel.COINGECKO_WALLET_TRANSFERS_POLICY, { freshMs: 60_000, staleMs: 600_000 })
})
