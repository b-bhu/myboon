import assert from 'node:assert/strict'
import test from 'node:test'
import { createPhoenixConfig, createPhoenixUpstream } from '../../phoenix/index.js'
import { createWalletSummaryRoutes } from '../routes.js'
import { createWalletSummaryService } from '../service.js'
import { createPhoenixPositionsReader, createPhoenixVenue, toPhoenixPositionDetails } from './phoenix.js'

// getPhoenixTraderState (the shared trader-state reader, #727) takes its
// upstream by option (#831); pin the base so the tests never depend on a
// developer's environment. The tests stub globalThis.fetch, so no request
// leaves the process. The legacy trader-state call and the optional v1 call
// go to distinct paths; the v1 answer below is a 404 every time, which the
// reader swallows (triggerSource stays 'legacy').
const phoenixVenue = createPhoenixVenue(createPhoenixUpstream(createPhoenixConfig({ apiBase: 'https://phoenix.test' })))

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

// Two traders on the same wallet: portfolioValue, collateralBalance and
// unrealizedPnl are summed across both, matching what the phone shows.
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

test('several traders are summed into one slot, with the position list', async () => {
  const { calls, restore } = stubFetch((url) => {
    if (url.pathname === legacyPath(WALLET)) {
      return Response.json({ slot: 100, slotIndex: 1, traders: [TRADER_A, TRADER_B] })
    }
    return new Response('not found', { status: 404 })
  })

  try {
    const slot = await phoenixVenue.fetch(context(WALLET))

    assert.deepEqual(
      calls.map((url) => url.pathname).sort(),
      [legacyPath(WALLET), `/v1/trader/state/${WALLET}`].sort(),
    )

    assert.equal(slot.status, 'ok')
    assert.equal(slot.error, undefined)
    assert.equal(slot.valueUsd, 1751)
    assert.deepEqual(slot.summary, {
      equityUsd: 1751,
      collateralUsd: 1250,
      unrealizedPnlUsd: 10.25,
      positionCount: 2,
      positions: [
        // Sorted by absolute notional, like the phone's position list.
        { symbol: 'BTC-PERP', size: 0.5, unrealizedPnlUsd: -2.25 },
        { symbol: 'SOL-PERP', size: 2.5, unrealizedPnlUsd: 12.5 },
      ],
    })
  } finally {
    restore()
  }
})

test('a wallet with no trader records is a legitimate $0 ok summary', async () => {
  const { restore } = stubFetch((url) => {
    if (url.pathname === legacyPath(WALLET_EMPTY)) {
      return Response.json({ slot: 101, slotIndex: 2, traders: [] })
    }
    return new Response('not found', { status: 404 })
  })

  try {
    const slot = await phoenixVenue.fetch(context(WALLET_EMPTY))
    assert.deepEqual(slot, {
      status: 'ok',
      valueUsd: 0,
      summary: { equityUsd: 0, collateralUsd: 0, unrealizedPnlUsd: 0, positionCount: 0, positions: [] },
    })
  } finally {
    restore()
  }
})

test('an upstream 429 makes this app unavailable, nothing else', async () => {
  const { restore } = stubFetch(() => new Response('{"error":"rate limited"}', { status: 429 }))

  try {
    const service = createWalletSummaryService({ venues: [phoenixVenue] })
    const summary = await service.getSummary({ solana: WALLET_DOWN, evm: null })
    assert.equal(summary.apps.phoenix.status, 'unavailable')
    assert.equal(summary.apps.phoenix.valueUsd, null)
    assert.equal(summary.apps.phoenix.summary, null)
    // The other apps keep their own (stub) slots.
    assert.equal(summary.apps.spot.status, 'unavailable')
  } finally {
    restore()
  }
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
    await assert.rejects(phoenixVenue.fetch(context(WALLET)), /unavailable/)
    rows = [{ ...cross, subaccountIndex: 1 }]
    assert.equal((await read(WALLET)).status, 'unavailable')
  } finally {
    restore()
  }
})
