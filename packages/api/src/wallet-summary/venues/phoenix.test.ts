import assert from 'node:assert/strict'
import test from 'node:test'
import { createPhoenixConfig, createPhoenixUpstream } from '../../phoenix/index.js'
import { createWalletSummaryRoutes } from '../routes.js'
import { snapshot } from '../../phoenix/accounts.js'
import { checkWithdrawal } from '../../phoenix/foundation.js'
import { APP_FAILED_ERROR, createWalletSummaryService } from '../service.js'
import { createPhoenixPositionsReader, createPhoenixVenue, toPhoenixPositionDetails } from './phoenix.js'

const upstream = createPhoenixUpstream(createPhoenixConfig({ apiBase: 'https://phoenix.test' }))
const WALLET = '7iNJ7CLNT8UBPANxkkrsURjzaktbomCVa93N1sKcVo9C'
const WALLET_EMPTY = 'DjVE6JNiYqPL2QXyCUUh8rNjHrbz9hXHNYt99MQ59qw1'
const WALLET_DOWN = 'EYj9xKw6ZszwpyNibHY7JD5o3QgTVrSdcBp1fMJhrR9o'

const context = (solana: string | null) => ({ solana, evm: null, signal: new AbortController().signal })

function stubFetch(handler: (url: URL) => Response): { calls: URL[]; restore: () => void } {
  const calls: URL[] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: unknown) => {
    const url = new URL(String(input))
    calls.push(url)
    return handler(url)
  }) as typeof fetch
  return { calls, restore: () => { globalThis.fetch = originalFetch } }
}

const legacyPath = (address: string) => `/trader/${encodeURIComponent(address)}/state`

// Legacy fixtures belong to the independent detail endpoint only.
const TRADER_A = {
  traderPdaIndex: 0,
  traderSubaccountIndex: 0,
  portfolioValue: 1500.25,
  collateralBalance: 1000,
  effectiveCollateral: 900,
  unrealizedPnl: 12.5,
  positions: [
    { symbol: 'SOL-PERP', positionSize: '2.5', unrealizedPnl: '12.5', positionValue: '500' },
    // Zero-size rows are not open positions and are skipped.
    { symbol: 'JUP-PERP', positionSize: '0', unrealizedPnl: '0', positionValue: '0' },
  ],
}
const TRADER_B = {
  traderPdaIndex: 1,
  traderSubaccountIndex: 0,
  portfolioValue: '250.75',
  collateralBalance: '250',
  effectiveCollateral: '225',
  unrealizedPnl: '-2.25',
  positions: [
    { symbol: 'BTC-PERP', positionSize: '-0.5', unrealizedPnl: '-2.25', positionValue: '30000' },
  ],
}

function portfolio() {
  const usd = (n: number) => ({ ui: String(n) })
  const row = (subaccountIndex: number, cash: number, pnl: number, withdraw: number, im: number) => ({
    subaccountIndex, collateral: String(cash * 1e6), orders: [], triggers: [], splines: [],
    cooldownStatus: { lastDepositSlot: 90, cooldownPeriodInSlots: 10 },
    positions: [] as Array<{ symbol: string; basePositionLots: string; basePositionUnits?: string; virtualQuotePositionLots: string }>,
    margin: {
      positions: {} as Record<string, { positionValue: { ui: string } }>,
      portfolioValue: usd(cash + pnl), unrealizedPnl: usd(pnl),
      withdrawableQuoteCollateral: usd(withdraw), effectiveCollateral: usd(cash + pnl), initialMargin: usd(im),
    },
  })
  const cross = row(0, 8, 1, 2.5, 3)
  const child = row(1, 3, 0, 3, 0)
  cross.positions.push({ symbol: 'BTC', basePositionLots: '-10', basePositionUnits: '-0.001', virtualQuotePositionLots: '41000000' })
  cross.margin.positions.BTC = { positionValue: usd(-40) }
  const capabilities = { state: 'active', capabilities: { withdrawCollateral: { immediate: true } } }
  const raw = {
    authority: WALLET, traderPdaIndex: 0, slot: 100, slotIndex: 1,
    snapshot: { subaccounts: [child, cross], capabilities },
  }
  const state = (mode: 'strict' | 'wallet' = 'strict') => ({
    ...snapshot(raw as unknown as Parameters<typeof snapshot>[0], WALLET, 100, mode),
    traderPda: WALLET, withdrawalsAvailable: true,
  })
  const venue = createPhoenixVenue(upstream, async (up, authority, mode) => {
    assert.equal(up, upstream)
    assert.equal(authority, WALLET)
    return state(mode)
  })
  const read = async () => (await venue.fetch(context(WALLET))).summary!
  return { raw, cross, child, state, capabilities, venue, read }
}

test('V2 equity agrees with Profile, independent of order, preview units and legacy availability', async () => {
  const { raw, cross, state, venue } = portfolio()
  const { calls, restore } = stubFetch(() => new Response('legacy offline', { status: 502 }))
  try {
    assert.equal(state().equityUsd, 12)
    checkWithdrawal(state(), 2500000n)
    assert.throws(() => checkWithdrawal(state(), 2500001n), /INSUFFICIENT_WITHDRAWABLE/)
    assert.throws(() => checkWithdrawal(state(), 0n), /INSUFFICIENT_WITHDRAWABLE/)
    const expected = {
      equityUsd: 12, collateralUsd: null, quoteCollateralUsdc: 11, availableMarginUsd: 6,
      withdrawableUsdc: 2.5, unrealizedPnlUsd: 1, positionCount: 1,
      positions: [{ symbol: 'BTC', size: 0.001, unrealizedPnlUsd: 1 }],
    }
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(await venue.fetch(context(WALLET)), { status: 'ok', valueUsd: 12, summary: expected })
      raw.snapshot.subaccounts.reverse()
    }
    delete cross.positions[0].basePositionUnits
    assert.deepEqual((await venue.fetch(context(WALLET))).summary, { ...expected, positions: [] })
    assert.deepEqual(calls, [])
  } finally {
    restore()
  }
})

test('signed lots, known P&L only, repeated symbols, zero lots and descending absolute notional', async () => {
  const { read, cross, child } = portfolio()
  cross.collateral = '6000000'
  assert.equal((await read()).quoteCollateralUsdc, 9)
  cross.collateral = '-9007199254740993'
  child.collateral = '9007199254740992'
  child.margin.unrealizedPnl.ui = '-123456789'
  child.margin.portfolioValue.ui = '-123456786'
  child.positions.push({ ...cross.positions[0], basePositionLots: '20', basePositionUnits: '0.002', virtualQuotePositionLots: '-82000000' })
  child.positions.push({ ...cross.positions[0], basePositionLots: '0' })
  child.margin.positions.BTC = { positionValue: { ui: '80' } }
  const summary = await read()
  assert.equal(summary.equityUsd, -123456777)
  assert.equal(summary.unrealizedPnlUsd, -123456788)
  assert.equal(summary.quoteCollateralUsdc, -0.000001)
  assert.equal(summary.positionCount, 2)
  assert.deepEqual(summary.positions, [
    { symbol: 'BTC', size: 0.002, unrealizedPnlUsd: -2 },
    { symbol: 'BTC', size: 0.001, unrealizedPnlUsd: 1 },
  ])
  Reflect.deleteProperty(child.margin, 'unrealizedPnl')
  child.positions[0].virtualQuotePositionLots = 'bad'
  assert.equal((await read()).unrealizedPnlUsd, null)
  assert.equal((await read()).positions[0].unrealizedPnlUsd, null)
})

test('only eligible cross cash funds withdrawals, with exact cooldown, floor and safe limits', async () => {
  const { read, cross, state, capabilities } = portfolio()
  for (const [raw, expected] of [['0', 0], ['1.000001', 1.000001], ['2.49999999999999999', 2.499999],
    ['-1', null], ['8589934592.000001', null], ['9007199254.740992', null], ['NaN', null]] as const) {
    cross.margin.withdrawableQuoteCollateral.ui = raw
    assert.equal((await read()).withdrawableUsdc, expected)
  }
  assert.throws(() => state(), /MALFORMED_AMOUNT/)
  cross.margin.withdrawableQuoteCollateral.ui = '2.5'
  for (const slot of [91, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    cross.cooldownStatus.lastDepositSlot = slot
    assert.equal((await read()).withdrawableUsdc, null)
    assert.throws(() => checkWithdrawal(state(), 1n), /COOLDOWN|STATUS_UNAVAILABLE/)
  }
  cross.cooldownStatus.lastDepositSlot = 90
  const paused = createPhoenixVenue(upstream, async () => ({ ...state(), withdrawalsAvailable: false }))
  assert.equal((await paused.fetch(context(WALLET))).summary?.withdrawableUsdc, null)
  Object.assign(cross, { capabilities: { capabilities: { withdrawCollateral: { immediate: false } } } })
  assert.equal((await read()).withdrawableUsdc, null)
  Reflect.deleteProperty(cross, 'capabilities')
  for (const status of ['reduceOnly', 'frozen']) {
    capabilities.state = status
    assert.equal((await read()).equityUsd, 12)
    assert.equal((await read()).withdrawableUsdc, null)
  }
  capabilities.state = 'active'
  Reflect.deleteProperty(cross, 'cooldownStatus')
  cross.collateral = ''
  cross.margin.initialMargin.ui = 'Infinity'
  const summary = await read()
  assert.equal(summary.equityUsd, 12)
  assert.equal(summary.availableMarginUsd, null)
  assert.equal(summary.quoteCollateralUsdc, null)
  assert.equal(summary.withdrawableUsdc, null)
})

test('raw decimal, ready account, summary and final approval enforce the same micro limit', async () => {
  const { read, state, cross } = portfolio()
  cross.margin.withdrawableQuoteCollateral.ui = '2.49999999999999999'
  assert.equal(state().accounts.find((a) => a.subaccountIndex === 0)?.withdrawableUsdc, 2.499999)
  assert.equal((await read()).withdrawableUsdc, 2.499999)
  checkWithdrawal(state(), 2499999n)
  assert.throws(() => checkWithdrawal(state(), 2500000n), /INSUFFICIENT_WITHDRAWABLE/)
  const rounded = state()
  rounded.accounts.find((a) => a.subaccountIndex === 0)!.withdrawableUsdc = 2.5
  assert.throws(() => checkWithdrawal(rounded, 2500000n), /INSUFFICIENT_WITHDRAWABLE/)
  cross.margin.withdrawableQuoteCollateral.ui = '8589934592.000001'
  assert.equal((await read()).withdrawableUsdc, null)
  assert.equal(state().accounts.find((a) => a.subaccountIndex === 0)?.withdrawableUsdc, null)
  assert.throws(() => checkWithdrawal(state(), 8589934592000002n), /INSUFFICIENT_WITHDRAWABLE/)
  cross.margin.initialMargin.ui = '0xff'
  cross.margin.withdrawableQuoteCollateral.ui = '0b101'
  const optional = await read()
  assert.equal(optional.availableMarginUsd, null)
  assert.equal(optional.withdrawableUsdc, null)
  assert.equal(optional.equityUsd, 12)
})

test('only proven absence yields an empty account, and no address does no work', async () => {
  let reads = 0
  const base = { version: 1, traderPdaIndex: 0, authority: WALLET, traderPda: WALLET, head: 100 }
  const absent = createPhoenixVenue(upstream, async () => {
    reads++
    return { ...base, status: 'unregistered' }
  })
  assert.deepEqual(await absent.fetch(context(null)), { status: 'not_connected', summary: null, valueUsd: null })
  assert.equal(reads, 0)
  assert.deepEqual(await absent.fetch(context(WALLET)), {
    status: 'ok', valueUsd: 0, summary: {
      equityUsd: 0, collateralUsd: null, quoteCollateralUsdc: 0, availableMarginUsd: 0,
      withdrawableUsdc: 0, unrealizedPnlUsd: 0, positionCount: 0, positions: [],
    },
  })
  for (const status of ['restricted', 'activation_required'] as const) {
    const pending = createPhoenixVenue(upstream, async () => ({ ...base, status }))
    await assert.rejects(pending.fetch(context(WALLET)), /unavailable/)
  }
})

test('identity, freshness, partial and duplicate valuations fail closed', async () => {
  const cases: Array<(f: ReturnType<typeof portfolio>) => void> = [
    ({ raw }) => { raw.slot = 67 },
    ({ raw }) => { raw.slot = 133 },
    ({ raw }) => { raw.authority = WALLET_DOWN },
    ({ raw }) => { raw.traderPdaIndex = 1 },
    ({ raw }) => { raw.snapshot.subaccounts.pop() },
    ({ raw, child }) => { raw.snapshot.subaccounts.push(child) },
    ({ child }) => { Object.assign(child, { marginError: 'offline' }) },
    ({ child }) => { Reflect.deleteProperty(child.margin, 'portfolioValue') },
    ({ child }) => { child.margin.portfolioValue.ui = 'NaN' },
    ({ child }) => { child.margin.portfolioValue.ui = '0xff' },
  ]
  for (const apply of cases) {
    const fixture = portfolio()
    apply(fixture)
    await assert.rejects(fixture.read(), /unavailable/)
  }
})

test('a V2 429 fails only this app and redacts upstream errors', async () => {
  const venue = createPhoenixVenue(upstream, async () => { throw Error('private upstream 429') })
  const service = createWalletSummaryService({
    venues: [venue, { id: 'spot', fetch: async () => ({ status: 'ok', valueUsd: 7, summary: null }) }],
  })
  const summary = await service.getSummary({ solana: WALLET_DOWN, evm: null })
  assert.deepEqual(summary.apps.phoenix, { status: 'unavailable', valueUsd: null, summary: null, error: APP_FAILED_ERROR })
  assert.equal(summary.apps.spot.valueUsd, 7)
  await assert.rejects(venue.fetch(context(WALLET)), /^Error: Phoenix account unavailable$/)
})

// One row per open position across traders (#916): the raw keys the phone's
// normalizePositions reads, |valueUsd| descending, zero-size rows skipped,
// a field the upstream does not give null. Numbers are chosen so every
// pnlPct is float-exact: -1875/15000 = -0.125, 25/100 = 0.25.
test('toPhoenixPositionDetails maps every open position with full detail', () => {
  const traders = [
    {
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
      positions: [
        {
          symbol: 'SOL-PERP',
          positionSize: '2',
          entryPrice: '50',
          markPrice: '62.5',
          liquidationPrice: '40',
          positionValue: '125',
          unrealizedPnl: '25',
          takeProfitPrice: '80',
          stopLossPrice: '45',
          leverage: '2',
        },
        // Zero-size rows are not open positions and are skipped.
        { symbol: 'JUP-PERP', positionSize: '0', positionValue: '0' },
      ],
    },
    // No traderPdaIndex / traderSubaccountIndex: defaults to the primary portfolio and cross.
    {
      positions: [
        {
          symbol: 'BTC-PERP',
          positionSize: '-0.5',
          entryPrice: '30000',
          markPrice: null,
          oraclePrice: '33750',
          positionValue: '16875',
          unrealizedPnl: '-1875',
          // liquidationPrice, takeProfitPrice, stopLossPrice and leverage
          // are missing: null, never 0.
        },
        {
          symbol: 'DOGE-PERP',
          positionSize: '100',
          entryPrice: '0',
          positionValue: '6',
          unrealizedPnl: '1.5',
          // markPrice and oraclePrice missing: null; entry 0 makes
          // pnlPct null.
        },
      ],
    },
  ]

  assert.deepEqual(toPhoenixPositionDetails(traders), [
    // Sorted by absolute valueUsd, largest first.
    {
      symbol: 'BTC-PERP',
      side: 'short',
      size: 0.5,
      leverage: null,
      valueUsd: 16875,
      entryPriceUsd: 30000,
      markPriceUsd: 33750,
      liquidationPriceUsd: null,
      unrealizedPnlUsd: -1875,
      pnlPct: -12.5,
      takeProfitPriceUsd: null,
      stopLossPriceUsd: null,
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
    },
    {
      symbol: 'SOL-PERP',
      side: 'long',
      size: 2,
      leverage: 2,
      valueUsd: 125,
      entryPriceUsd: 50,
      markPriceUsd: 62.5,
      liquidationPriceUsd: 40,
      unrealizedPnlUsd: 25,
      pnlPct: 25,
      takeProfitPriceUsd: 80,
      stopLossPriceUsd: 45,
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
    },
    {
      symbol: 'DOGE-PERP',
      side: 'long',
      size: 100,
      leverage: null,
      valueUsd: 6,
      entryPriceUsd: 0,
      markPriceUsd: null,
      liquidationPriceUsd: null,
      unrealizedPnlUsd: 1.5,
      pnlPct: null,
      takeProfitPriceUsd: null,
      stopLossPriceUsd: null,
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
    },
  ])
})

// Real Phoenix rows carry money fields as {value, decimals, ui} records:
// liquidationPrice writes -1 when no boundary can be computed
// (get-trader-state); 0 and a missing field are no price either, and a
// positive one passes through as parsed from ui (#1012).
test('a liquidation price of -1, 0 or missing is null, a positive one passes through', () => {
  const traders = [
    {
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
      positions: [
        {
          symbol: 'BTC-PERP',
          positionSize: { value: 500000, decimals: 6, ui: '0.5' },
          positionValue: { value: 16875000000, decimals: 6, ui: '16875' },
          liquidationPrice: { value: 35333000, decimals: 6, ui: '35.333000' },
        },
        {
          symbol: 'SOL-PERP',
          positionSize: { value: 2000000, decimals: 6, ui: '2' },
          positionValue: { value: 125000000, decimals: 6, ui: '125' },
          liquidationPrice: { value: -1, decimals: 0, ui: '-1' },
        },
      ],
    },
    {
      traderPdaIndex: 1,
      traderSubaccountIndex: 0,
      positions: [
        {
          symbol: 'ETH-PERP',
          positionSize: { value: 3000000, decimals: 6, ui: '3' },
          positionValue: { value: 9000000, decimals: 6, ui: '9' },
          // liquidationPrice missing entirely: null, never 0.
        },
      ],
    },
    {
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
      positions: [
        {
          symbol: 'JUP-PERP',
          positionSize: { value: 100000000, decimals: 6, ui: '100' },
          positionValue: { value: 6000000, decimals: 6, ui: '6' },
          liquidationPrice: { value: 0, decimals: 0, ui: '0' },
        },
      ],
    },
  ]

  assert.deepEqual(toPhoenixPositionDetails(traders), [
    // Sorted by absolute valueUsd, largest first.
    {
      symbol: 'BTC-PERP',
      side: 'long',
      size: 0.5,
      leverage: null,
      valueUsd: 16875,
      entryPriceUsd: null,
      markPriceUsd: null,
      liquidationPriceUsd: 35.333,
      unrealizedPnlUsd: null,
      pnlPct: null,
      takeProfitPriceUsd: null,
      stopLossPriceUsd: null,
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
    },
    {
      symbol: 'SOL-PERP',
      side: 'long',
      size: 2,
      leverage: null,
      valueUsd: 125,
      entryPriceUsd: null,
      markPriceUsd: null,
      liquidationPriceUsd: null,
      unrealizedPnlUsd: null,
      pnlPct: null,
      takeProfitPriceUsd: null,
      stopLossPriceUsd: null,
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
    },
    {
      symbol: 'ETH-PERP',
      side: 'long',
      size: 3,
      leverage: null,
      valueUsd: 9,
      entryPriceUsd: null,
      markPriceUsd: null,
      liquidationPriceUsd: null,
      unrealizedPnlUsd: null,
      pnlPct: null,
      takeProfitPriceUsd: null,
      stopLossPriceUsd: null,
      traderPdaIndex: 1,
      traderSubaccountIndex: 0,
    },
    {
      symbol: 'JUP-PERP',
      side: 'long',
      size: 100,
      leverage: null,
      valueUsd: 6,
      entryPriceUsd: null,
      markPriceUsd: null,
      liquidationPriceUsd: null,
      unrealizedPnlUsd: null,
      pnlPct: null,
      takeProfitPriceUsd: null,
      stopLossPriceUsd: null,
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
    },
  ])
})

// GET /wallet/phoenix/positions (#899): the reader on a stubbed upstream,
// behind the real route (address check, limiter).
test('GET /wallet/phoenix/positions answers every state', async () => {
  const upstream = createPhoenixUpstream(createPhoenixConfig({ apiBase: 'https://phoenix.test' }))
  const routes = createWalletSummaryRoutes({
    service: createWalletSummaryService({ venues: [] }),
    phoenixPositions: createPhoenixPositionsReader(upstream),
  })
  const get = async (query: string) => {
    const response = await routes.request(`/phoenix/positions${query}`)
    return { status: response.status, body: await response.json() as Record<string, unknown> }
  }

  // No address: not connected, HTTP 200, no upstream call.
  const idle = stubFetch(() => new Response('not found', { status: 404 }))
  try {
    assert.deepEqual(await get(''), { status: 200, body: { status: 'not_connected', positions: [] } })
    assert.equal(idle.calls.length, 0)
    // Malformed address: 400 before any upstream call.
    assert.deepEqual(await get('?solana=not-an-address'), {
      status: 400,
      body: { error: 'Invalid solana address', code: 'INVALID_ADDRESS' },
    })
    assert.equal(idle.calls.length, 0)
  } finally {
    idle.restore()
  }

  // A long and a short position: ok, rows from toPhoenixPositionDetails.
  const ok = stubFetch((url) => url.pathname === legacyPath(WALLET)
    ? Response.json({ slot: 100, slotIndex: 1, traders: [TRADER_A, TRADER_B] })
    : new Response('not found', { status: 404 }))
  try {
    const { status, body } = await get(`?solana=${WALLET}`)
    assert.equal(status, 200)
    assert.equal(body.status, 'ok')
    assert.deepEqual((body.positions as Array<{ symbol: string; side: string }>).map((p) => [p.symbol, p.side]), [
      ['BTC-PERP', 'short'],
      ['SOL-PERP', 'long'],
    ])
  } finally {
    ok.restore()
  }

  // A trader list with no open positions: ok and empty.
  const empty = stubFetch((url) => url.pathname === legacyPath(WALLET_EMPTY)
    ? Response.json({ slot: 101, slotIndex: 2, traders: [] })
    : new Response('not found', { status: 404 }))
  try {
    assert.deepEqual(await get(`?solana=${WALLET_EMPTY}`), { status: 200, body: { status: 'ok', positions: [] } })
  } finally {
    empty.restore()
  }

  // The trader state call answers 429: unavailable, HTTP 200, logged.
  const down = stubFetch(() => new Response('{"error":"rate limited"}', { status: 429 }))
  const originalError = console.error
  console.error = () => {}
  try {
    assert.deepEqual(await get(`?solana=${WALLET_DOWN}`), {
      status: 200,
      body: { status: 'unavailable', positions: [], error: 'phoenix_positions_failed' },
    })
  } finally {
    console.error = originalError
    down.restore()
  }
})

test('Wallet reader uses V1 signed value and virtual quote, with same-position leverage only', async () => {
  const usd = (n: number) => ({ ui: String(n), decimals: 6, value: n * 1e6 })
  const current = {
    symbol: 'BTC',
    positionSequenceNumber: '9',
    basePositionLots: '100',
    basePositionUnits: '1',
    entryPriceUsd: '100',
    entryPriceTicks: '10000',
    virtualQuotePositionLots: '-100000000',
    accumulatedFundingQuoteLots: '400000',
    unsettledFundingQuoteLots: '250000',
    takeProfitTriggers: [],
    stopLossTriggers: [],
    conditionalTakeProfitTriggers: [],
    conditionalStopLossTriggers: [],
  }
  const old = {
    symbol: 'BTC-PERP',
    positionSize: { ui: '1' },
    entryPrice: usd(100),
    markPrice: usd(120),
    unrealizedPnl: usd(20),
    leverage: '5',
    stopLossPrice: usd(90),
  }
  const cross = {
    subaccountIndex: 0,
    sequence: 4,
    collateral: '900000000',
    positions: [current],
    orders: [],
    triggers: [],
    splines: [],
    margin: {
      portfolioValue: usd(920),
      positions: { BTC: { positionValue: usd(120), liquidationPrice: usd(81) } },
    },
  }
  let rows: unknown[] = [cross]
  let slot = 100
  let prior: unknown = old
  const { restore } = stubFetch((url) =>
    url.pathname === legacyPath(WALLET)
      ? Response.json({
          slot,
          slotIndex: 2,
          traders: [
            { traderPdaIndex: 0, traderSubaccountIndex: 0, positions: [prior], portfolioValue: usd(1000) },
          ],
        })
      : Response.json({
          authority: WALLET,
          traderPdaIndex: 0,
          slot: 100,
          slotIndex: 2,
          snapshot: { subaccounts: rows },
        }),
  )
  const read = createPhoenixPositionsReader(
    createPhoenixUpstream(createPhoenixConfig({ apiBase: 'https://phoenix.test' })),
  )
  try {
    const healthy = await read(WALLET)
    assert.equal(healthy.status, 'ok')
    const [p] = healthy.positions
    assert.deepEqual(
      [p.valueUsd, p.markPriceUsd, p.entryPriceUsd, p.unrealizedPnlUsd, p.pnlPct, p.leverage, p.stopLossPriceUsd],
      [120, 120, 100, 20, 20, 5, null],
    )
    prior = { ...old, positionSize: '2' }
    assert.equal((await read(WALLET)).positions[0].leverage, null)
    slot = 99
    prior = { ...old, leverage: 50, unrealizedPnl: usd(500) }
    rows = [
      {
        ...cross,
        positions: [
          { ...current, basePositionLots: '-100', basePositionUnits: '-1', virtualQuotePositionLots: '100000000' },
        ],
        margin: { ...cross.margin, positions: { BTC: { positionValue: usd(-120) } } },
      },
    ]
    const [short] = (await read(WALLET)).positions
    assert.deepEqual(
      [short.side, short.markPriceUsd, short.unrealizedPnlUsd, short.pnlPct, short.leverage],
      ['short', 120, -20, -20, null],
    )
    slot = 100
    rows = [{ ...cross, positions: [{ ...current, basePositionUnits: undefined, entryPriceUsd: undefined }] }]
    prior = old
    assert.equal((await read(WALLET)).status, 'unavailable')
    prior = { ...old, positionSequenceNumber: '9', basePositionLots: '100' }
    assert.equal((await read(WALLET)).positions[0].size, 1)
    rows = [cross, cross]
    assert.equal((await read(WALLET)).status, 'unavailable')
    rows = [{ ...cross, subaccountIndex: 1 }]
    assert.equal((await read(WALLET)).status, 'unavailable')
  } finally {
    restore()
  }
})
