import test from 'node:test'
import assert from 'node:assert/strict'
import { createPhoenixConfig } from './index.js'
import {
  type TraderStateSnapshotResponse,
  type ExchangeMarketSnapshot,
  type OrderbookView,
  OrderFlags,
  Side,
  flight,
  PHOENIX_PROGRAM_ADDRESS,
  PHOENIX_GLOBAL_CONFIGURATION_ADDRESS,
  getPhoenixTraderSubaccountAddress,
} from '@ellipsis-labs/rise'
import { sdkAuthority } from './sdk.js'
import { activationStatus, snapshot } from './accounts.js'
import { leverageAt, intentSchema, order, preview, selectAccount, type Intent } from './orders.js'
import { Journal, type Pending } from './journal.js'
import { checkProtection } from './routes.js'
import { serializeSdkInstruction } from './sdk.js'
import { buildReallocTraderIx } from '@ellipsis-labs/rise'
import { parsePositionConditionalOrderBody } from './request.js'
import { funds, checkWithdrawal, simulateIntent, reconcileRegistration } from './foundation.js'
import { compile, wire, submitRegistration, message, buildRegistration } from './onboarding.js'
import { mergePhoenixTraderState } from './triggers.js'
import { parseSdkOrderBuilderBody } from './request.js'
import { accountSummary, sumPhoenixPortfolioValue } from '@myboon/shared/wallet-summary'
import type { PhoenixUpstream } from './upstream.js'
import { getSignatureFromTransaction, getTransactionDecoder, type Blockhash, address } from '@solana/kit'
const authority = createPhoenixConfig().builderAuthority
const trader = 'DKFCmpF6jdG4m2wwztJaUSbDU3WvnRJ2jPtYV8HQX5WS'
const life = { blockhash: '11111111111111111111111111111111' as Blockhash, lastValidBlockHeight: 300n }
function row(subaccountIndex = 0, value = 1000) {
  const usd = (v: number) => ({ ui: String(v), value: v * 1e6, decimals: 6 })
  return {
    subaccountIndex,
    collateral: String(value * 1e6),
    positions: [],
    orders: [],
    splines: [],
    triggers: [],
    margin: {
      initialMargin: usd(0),
      portfolioValue: usd(value),
      withdrawableQuoteCollateral: usd(value),
      effectiveCollateral: usd(value),
      positions: {},
    },
  }
}
function raw(rows: unknown[] = [row()], state = 'active') {
  return {
    authority,
    traderPdaIndex: 0,
    slot: 100,
    slotIndex: 1,
    snapshot: {
      capabilities: {
        state,
        capabilities: {
          placeLimitOrder: { immediate: true },
          placeMarketOrder: { immediate: true },
          riskIncreasingTrade: { immediate: true },
        },
      },
      subaccounts: rows,
    },
  } as TraderStateSnapshotResponse
}
const state = (rows?: unknown[]) => snapshot(raw(rows), authority, 101)
const m = {
  marketStatus: 'active',
  symbol: 'BTC',
  baseLotsDecimals: 4,
  tickSize: 100,
  makerFee: 0.00005,
  takerFee: 0.00035,
  assetId: 1,
  isolatedOnly: false,
  riskFactors: {
    maintenance: 50,
    backstop: 25,
    highRisk: 75,
    cancelOrder: 90,
    upnl: 80,
    upnlForWithdrawals: 50,
  },
  leverageTiers: [{ maxSizeBaseLots: 10000n, maxLeverage: 40, limitOrderRiskFactor: 10000 }],
} as ExchangeMarketSnapshot
const book: OrderbookView = { slot: 100, symbol: 'BTC', asks: [[45100, 1]], bids: [[45090, 1]] }
const base: Intent = {
  authority,
  symbol: 'BTC',
  marginMode: 'isolated',
  side: 'long',
  orderType: 'market',
  marginUsdc: '100',
  leverage: 5,
  slippageBps: 50,
  reduceOnly: false,
}
const cross: Intent = {
  ...base,
  marginMode: 'cross',
  marginUsdc: undefined,
  leverage: undefined,
  notionalUsd: '500',
}
const position = { symbol: 'BTC', basePositionLots: '110', basePositionUnits: '0.011' }
test('V1 membership, reordered same-symbol accounts and Wallet totals', () => {
  const data = raw([
    { ...row(2, 100), positions: [position] },
    { ...row(0, 900), positions: [position] },
  ])
  const merged = mergePhoenixTraderState({ traders: [{ traderSubaccountIndex: 0 }] }, data)
  assert.equal(merged.traders.length, 2)
  assert.equal(sumPhoenixPortfolioValue(merged.traders), 1000)
  assert.equal(snapshot(data, authority, 105).equityUsd, 1000)
  assert.equal(state([row(0, 0)]).status, 'ready')
  assert.equal(activationStatus('missing'), 'unregistered')
  assert.equal(activationStatus('registered', 'cold'), 'activation_required')
  assert.equal(activationStatus('registered', 'frozen'), 'restricted')
  assert.equal(activationStatus('activated', 'active'), 'ready')
  assert.equal(snapshot(raw(undefined, 'frozen'), authority, 100).status, 'restricted')
  assert.throws(() => snapshot(data, authority, 200), /STALE/)
  assert.throws(() => state([row(1)]), /INCOMPLETE/)
  assert.throws(() => state([row(0), row(0)]), /INCOMPLETE/)
})
test('idle selection excludes residual collateral, partial fills, orders and triggers', () => {
  for (const occupied of [
    row(1, 1),
    { ...row(1, 0), positions: [position] },
    { ...row(1, 0), orders: [{}] },
    { ...row(1, 0), triggers: [{}] },
  ]) {
    assert.equal(selectAccount(state([row(), occupied, row(2, 0)]).accounts, base).index, 2)
  }
  assert.equal(selectAccount(state([row(), row(1, 0)]).accounts, base).index, 1)
})
test('tier, stale, protection validation, insufficient funds and tick checks', () => {
  const long = preview(state(), base, m, book, 1)
  assert.ok(
    long.projectedLiquidationPrice &&
      long.projectedLiquidationPrice < 45100 &&
      long.projectedLiquidationPrice > 35000,
  )
  const short = preview(state(), { ...base, side: 'short' }, m, book, 1)
  assert.ok(short.projectedLiquidationPrice && short.projectedLiquidationPrice > 45090)
  assert.equal(intentSchema.safeParse({ ...base, marginMode: undefined }).success, false)
  assert.ok('response' in parseSdkOrderBuilderBody({ ...base, quantity: '0.01' }, 'market'))
  assert.throws(() => preview(state(), base, m, { ...book, slot: 1 }, 1), /STALE/)
  assert.throws(() => preview(state(), base, { ...m, leverageTiers: [] }, book, 1), /TIER/)
  assert.throws(() => preview(state(), cross, { ...m, isolatedOnly: true }, book, 1), /ISOLATED_ONLY/)
  assert.throws(() => preview(state([row(0, 80)]), base, m, book, 1), /INSUFFICIENT_MARGIN/)
  assert.throws(() => preview(state(), { ...base, takeProfit: '46000' }, m, book, 1), /MARK_UNAVAILABLE/)
  assert.throws(() => preview(state(), { ...base, stopLoss: '46000' }, m, book, 1), /EXIT_PRICE/)
  assert.throws(
    () =>
      preview(
        state(),
        { ...base, orderType: 'limit', slippageBps: undefined, limitPrice: '44500.2' },
        m,
        book,
        1,
      ),
    /OFF_TICK/,
  )
})
test('one durable allocation per wallet before blockhash expiry', () => {
  const j = new Journal(':memory:')
  const p: Pending = { kind: 'order', message: 'fixture', blockhash: 'fixture' }
  j.claim(authority, 100, 200, p)
  assert.throws(() => j.claim(authority, 200, 260, p), /INTENT_PENDING/)
  j.claim(authority, 201, 260, p)
  assert.equal(j.read(authority)?.expiry, 260)
  j.close()
})
test('transfer failure and sweep guard', async () => {
  const up = {
    getRawSdkClient: () => ({
      pda: { getTraderAddress: () => trader },
      ixs: {
        buildTransferCollateral: async () => {
          throw Error('failed transfer')
        },
        buildTransferCollateralChildToParent: async () => ['swept'],
      },
    }),
  } as unknown as PhoenixUpstream
  const active = state([row(), { ...row(1, 100), positions: [position] }])
  const input = { authority, subaccountIndex: 1, action: 'sweep' as const }
  await assert.rejects(funds(up, active, input), /NOT_SWEEPABLE/)
  await assert.rejects(funds(up, active, { ...input, action: 'add', amountUsdc: '20' }), /failed transfer/)
  assert.deepEqual(await funds(up, state([row(), row(1, 100)]), input), ['swept'])
})
test('configured referral uses public permission and wallet-signed activate-tx for both onboarding states', async () => {
  const onboarder = trader
  const pda = await getPhoenixTraderSubaccountAddress({
    authority: sdkAuthority(authority),
    traderPdaIndex: 0,
    subaccountIndex: 0,
  })
  const exchange = {
    programId: PHOENIX_PROGRAM_ADDRESS,
    globalConfig: PHOENIX_GLOBAL_CONFIGURATION_ADDRESS,
    globalTraderIndex: [address('SysvarRent111111111111111111111111111111111')],
    activeTraderBuffer: [address('SysvarC1ock11111111111111111111111111111111')],
  }
  for (const missing of [true, false]) {
    const requests: unknown[] = []
    const up = {
      config: { referralCode: 'fixture' },
      getRawSdkClient: () => ({ api: { exchange: () => ({ getSnapshot: async () => ({ exchange }) }) } }),
      fetchJson: async (path: string, options?: unknown) => {
        requests.push([path, options])
        if (path === '/v1/referral/activation-permission')
          return {
            trader_onboarder: onboarder,
            permission_account: 'Sysvar1nstructions1111111111111111111111111',
          }
        return { status: 'submitted' }
      },
    } as unknown as PhoenixUpstream
    const built = await buildRegistration(up, authority, pda, missing, life, false, true)
    assert.equal(built.kind, 'referral')
    assert.equal(built.code, 'fixture')
    assert.deepEqual(Object.keys(built.tx.signatures), [authority, onboarder])
    const pending: Pending = {
      kind: built.kind,
      code: built.code,
      blockhash: life.blockhash,
      message: message(built.tx),
    }
    const j = new Journal(':memory:')
    try {
      j.claim(authority, 100, 200, pending)
      await assert.rejects(submitRegistration(up, j, authority, pending, wire(built.tx)), /SIGNATURE/)
      const transaction = wire({
        ...built.tx,
        signatures: { ...built.tx.signatures, [address(authority)]: new Uint8Array(64).fill(1) },
      } as typeof built.tx)
      const receipt = await submitRegistration(up, j, authority, pending, transaction)
      assert.equal(receipt.status, 'reconcile')
      assert.deepEqual(requests, [
        ['/v1/referral/activation-permission', undefined],
        [
          '/v1/referral/activate-tx',
          {
            method: 'POST',
            body: {
              referral_code: 'fixture',
              trader_authority: authority,
              trader_pda_index: 0,
              trader_subaccount_index: 0,
              recent_blockhash: life.blockhash,
              transaction,
            },
          },
        ],
      ])
    } finally {
      j.close()
    }
  }
})
test('standard registration and wallet-signed referral submit, timeout cannot fall through to a duplicate', async () => {
  const ix = {
    programId: life.blockhash,
    keys: [{ pubkey: authority, isSigner: true, isWritable: true }],
    data: [1],
  }
  const tx = compile(authority, [ix], life)
  const j = new Journal(':memory:')
  let calls = 0
  let expected = ''
  const up = {
    config: {},
    getRawSdkClient: () => ({
      api: {
        exchange: () => ({
          buildRegisterIxs: async () => ({
            instructions: [ix],
            traderPda: trader,
            txFeePayer: authority,
            includeRegisterTrader: true,
          }),
        }),
      },
    }),
    fetchJson: async (path: string) => {
      if (path === '/v1/referral/activation-permission') throw Error('offline')
      calls++
      assert.equal(j.read(authority)?.payload.signature, expected)
      if (path === '/v1/exchange/send-register-ixs') throw Error('timeout')
      assert.equal(path, '/v1/referral/activate-tx')
      return { signature: expected }
    },
  } as unknown as PhoenixUpstream
  assert.equal((await buildRegistration(up, authority, trader, true, life, false)).kind, 'standard')
  await assert.rejects(
    buildRegistration(up, authority, trader, true, life, false, true),
    /REFERRAL_UNAVAILABLE/,
  )
  up.config.referralCode = 'fixture'
  await assert.rejects(
    buildRegistration(up, authority, trader, true, life, true, true),
    /REFERRAL_UNAVAILABLE/,
  )
  await assert.rejects(buildRegistration(up, authority, trader, true, life, false), /REFERRAL_UNAVAILABLE/)
  assert.equal((await buildRegistration(up, authority, trader, true, life, true)).kind, 'standard')
  for (const kind of ['referral', 'standard'] as const) {
    const p = { kind, blockhash: life.blockhash, message: message(tx), code: 'mock' }
    const height = calls * 100
    j.claim(authority, height, height + 80, p)
    await assert.rejects(submitRegistration(up, j, authority, p, wire(tx)), /SIGNATURE/)
    const signed = wire({
      ...tx,
      signatures: { ...tx.signatures, [address(authority)]: new Uint8Array(64).fill(1) },
    } as typeof tx)
    expected = getSignatureFromTransaction(getTransactionDecoder().decode(Buffer.from(signed, 'base64')))
    if (kind === 'referral')
      assert.equal((await submitRegistration(up, j, authority, p, signed)).signature, expected)
    else await assert.rejects(submitRegistration(up, j, authority, p, signed), /RECONCILE/)
    assert.equal(
      (await submitRegistration(up, j, authority, j.read(authority)!.payload, signed)).signature,
      expected,
    )
    const expired = height + 81
    assert.throws(() => j.claim(authority, expired, expired + 100, p), /INTENT_PENDING/)
    const refresh = async () => ({
      authority,
      head: 120,
      version: 1,
      traderPda: trader,
      traderPdaIndex: 0,
      status: 'unregistered' as const,
    })
    await assert.rejects(
      reconcileRegistration(
        j,
        authority,
        expired,
        async () => {
          throw Error('timeout')
        },
        refresh,
      ),
      /timeout/,
    )
    await reconcileRegistration(
      j,
      authority,
      expired,
      async () => ({ confirmationStatus: 'confirmed', slot: 100n, err: null }),
      refresh,
    )
    assert.equal(j.read(authority)?.payload.signature, expected)
    await reconcileRegistration(
      j,
      authority,
      expired,
      async (sig) => {
        assert.equal(sig, expected)
        return null
      },
      refresh,
    )
    assert.equal(j.read(authority), undefined)
  }
  const submitted: Pending = {
    kind: 'referral',
    message: message(tx),
    blockhash: life.blockhash,
    signature: expected,
    submitted: true,
  }
  j.claim(authority, 300, 380, submitted)
  await reconcileRegistration(
    j,
    authority,
    301,
    async () => null,
    async () => ({ ...state(), traderPda: trader, withdrawalsAvailable: true }),
  )
  assert.equal(j.read(authority), undefined)
  assert.equal(calls, 2)
  j.close()
})
test('both directions and order types route via Flight, isolated close sweeps only its own account', async () => {
  type Args = Record<string, unknown>
  const calls: Args[] = []
  const packet = (args: Args) => {
    calls.push(args)
    return args
  }
  const ix = (key: string) => ({ programAddress: key, accounts: [], data: [1] })
  const place = (args: Args) => {
    calls.push(args)
    return {
      ...ix(flight.FLIGHT_PROGRAM_ADDRESS),
      accounts: [
        authority,
        PHOENIX_PROGRAM_ADDRESS,
        authority,
        trader,
        authority,
        authority,
        authority,
        authority,
        authority,
        authority,
        authority,
      ].map((address) => ({ address, role: 1 })),
    }
  }
  const capture = (args: Args) => {
    calls.push(args)
    const stage = 'marginType' in args ? 1 : 'traderWallet' in args ? 2 : 'dstSubaccountIndex' in args ? 3 : 4
    return { ...ix(life.blockhash), data: [stage] }
  }
  const up = {
    getSdkClient: () => ({
      exchange: { ready: async () => {}, market: () => m },
      api: { orderbook: () => ({ getOrderbook: () => book }) },
      pda: { getTraderAddress: () => authority },
      orderPackets: { buildMarketOrderPacket: packet, buildLimitOrderPacket: packet },
      ixs: {
        buildRegisterTrader: capture,
        buildSyncParentToChild: capture,
        buildTransferCollateral: capture,
        buildPlaceMarketOrder: place,
        buildPlaceLimitOrder: place,
        buildTransferCollateralChildToParent: capture,
      },
    }),
  } as unknown as PhoenixUpstream
  const builder = async () => ({
    authority: sdkAuthority(authority),
    trader: trader as Awaited<ReturnType<typeof import('./accounts.js').registeredBuilder>>['trader'],
    feeBps: 1,
  })
  for (const start of [base, cross])
    for (const side of ['long', 'short'] as const)
      for (const orderType of ['market', 'limit'] as const) {
        calls.length = 0
        const i = {
          ...start,
          side,
          orderType,
          ...(orderType === 'limit' ? { limitPrice: '45095', slippageBps: undefined } : {}),
        }
        const result = await order(up, state(), i, builder)
        assert.equal(result.preview.quantity, 0.011)
        assert.equal(result.preview.protection, 'none')
        assert.equal(result.account.traderSubaccountIndex, start === base ? 1 : 0)
        if (start === base) {
          assert.equal(calls[2].amount, 100000000n)
          assert.equal(result.instructions.length, 5)
          const ixs = result.instructions as { data: number[] }[]
          assert.deepEqual([ixs[0].data, ixs[1].data, ixs[3].data], [[1], [2], [3]])
          assert.deepEqual(
            result.instructions[2],
            serializeSdkInstruction(
              buildReallocTraderIx({
                payer: sdkAuthority(authority),
                trader: sdkAuthority(authority),
                traderAccount: authority as never,
              }),
            ),
          )
          assert.equal((result.instructions[3] as { programId: string }).programId, life.blockhash)
          assert.equal(
            (result.instructions[4] as { programId: string }).programId,
            flight.FLIGHT_PROGRAM_ADDRESS,
          )
        }
        const args = calls.at(-2)!
        assert.equal(args.side, side === 'long' ? Side.Bid : Side.Ask)
        assert.equal(args.orderFlags, OrderFlags.None)
        if (orderType === 'market')
          assert.equal(args.priceLimitUsd, side === 'long' ? '45325.00' : '44865.00')
        else assert.equal(args.priceUsd, '45095.00')
        assert.equal(calls.at(-1)?.traderSubaccountIndex, result.preview.index)
        assert.equal(result.preview.settlement, orderType === 'market' ? 'direct' : 'pending')
      }
  const active = state([
    { ...row(), positions: [position] },
    { ...row(1, 100), positions: [position] },
  ])
  const close = await order(
    up,
    active,
    {
      ...base,
      marginUsdc: undefined,
      leverage: undefined,
      reduceOnly: true,
      side: 'short',
      subaccountIndex: 1,
    },
    builder,
  )
  assert.equal(calls.at(-3)?.orderFlags, OrderFlags.ReduceOnly)
  assert.equal(calls.at(-1)?.childSubaccountIndex, 1)
  assert.equal(close.instructions.length, 2)
  await assert.rejects(
    order(up, state(), cross, async () => ({
      ...(await builder()),
      trader: life.blockhash as unknown as Awaited<ReturnType<typeof builder>>['trader'],
    })),
    /FLIGHT_ATTRIBUTION/,
  )
})

test('V1 margin error cannot inherit a legacy balance, stale stop, or cancelled order', () => {
  const legacy = {
    traders: [
      {
        traderSubaccountIndex: 0,
        portfolioValue: { ui: '1000' },
        positions: [{ ...position, stopLossPrice: 90 }],
        limitOrders: { BTC: [{}] },
      },
    ],
  }
  const data = raw([
    { ...row(0, 900), margin: undefined, marginError: 'unavailable', positions: [position] },
    row(1, 100),
  ])
  assert.throws(() => mergePhoenixTraderState(legacy, raw([row(), row()])), /Incomplete/)
  assert.throws(() => mergePhoenixTraderState(legacy, raw([row(1)])), /Missing/)
  const merged = mergePhoenixTraderState(legacy, data)
  assert.equal(snapshot(data, authority, 100).equityUsd, null)
  assert.equal(sumPhoenixPortfolioValue(merged.traders), null)
  const summary = accountSummary(merged.traders as Record<string, unknown>[])
  assert.equal(summary.portfolioValue, null)
  assert.equal(summary.riskLabel, '--')
  const parent = merged.traders[0] as { positions: Record<string, unknown>[]; limitOrders: unknown }
  assert.equal(parent.positions[0].stopLossPrice, null)
  assert.deepEqual(parent.limitOrders, {})
})

test('same-slot display fields cannot restore cancelled protection or legacy equity', () => {
  const old = {
    symbol: 'BTC',
    positionSize: '1',
    entryPrice: '100',
    leverage: '5',
    unrealizedPnl: '20',
    stopLossPrice: 90,
  }
  const legacy = {
    slot: 100,
    slotIndex: 1,
    traders: [{ traderPdaIndex: 0, traderSubaccountIndex: 0, portfolioValue: 1000, positions: [old] }],
  }
  const current = { symbol: 'BTC', basePositionLots: '100', basePositionUnits: '1', entryPriceUsd: '100' }
  const data = raw([
    {
      ...row(0, 900),
      positions: [current],
      margin: { ...row(0, 900).margin, positions: { BTC: { positionValue: { ui: '120' } } } },
    },
  ])
  const { traders } = mergePhoenixTraderState(legacy, data)
  const [p] = (traders[0] as { positions: Record<string, unknown>[] }).positions
  assert.equal(sumPhoenixPortfolioValue(traders), 900)
  assert.equal(p.stopLossPrice, null)
  assert.deepEqual(p.markPrice, { ui: '120' })
  assert.deepEqual(p.unrealizedPnl, { ui: '20' })
  assert.equal(p.leverage, 5)
})

test('25x at 150 lots uses interpolated 30x cap', () => {
  const tiers = [
    { ...m.leverageTiers[0], maxSizeBaseLots: 100n },
    { ...m.leverageTiers[0], maxSizeBaseLots: 200n, maxLeverage: 20 },
  ]
  assert.deepEqual(
    [100, 101, 150, 200, 201].map((lots) => leverageAt(tiers, lots)),
    [40, 39, 30, 20, 1],
  )
  assert.equal(
    preview(
      state(),
      { ...base, leverage: 25, marginUsdc: '60', slippageBps: 0 },
      { ...m, baseLotsDecimals: 0, tickSize: 1000000, leverageTiers: tiers },
      { ...book, asks: [[10, 500]], bids: [[9, 500]] },
      1,
    ).quantity,
    150,
  )
})

test('add collateral expands the destination before transferring', async () => {
  const transfer = { programAddress: life.blockhash, accounts: [], data: [5] }
  const up = {
    getRawSdkClient: () => ({
      pda: {
        getTraderAddress: ({ subaccountIndex }: { subaccountIndex: number }) => {
          assert.equal(subaccountIndex, 1)
          return trader
        },
      },
      ixs: { buildTransferCollateral: () => transfer },
    }),
  } as unknown as PhoenixUpstream
  const result = await funds(up, state([row(), row(1, 100)]), {
    authority,
    subaccountIndex: 1,
    action: 'add',
    amountUsdc: '20',
  })
  assert.deepEqual(result, [
    buildReallocTraderIx({
      payer: sdkAuthority(authority),
      trader: sdkAuthority(authority),
      traderAccount: trader as never,
    }),
    transfer,
  ])
})

test('withdrawal ignores escrow, enforces cooldown and requires affirmative program simulation', async () => {
  const portfolio = {
    ...state([
      { ...row(), escrowRequests: [{}], cooldownStatus: { lastDepositSlot: 92, cooldownPeriodInSlots: 10 } },
    ]),
    withdrawalsAvailable: true,
  }
  portfolio.capabilities.capabilities.withdrawCollateral = { immediate: true, viaColdActivation: false }
  assert.throws(() => checkWithdrawal(portfolio, 1n), /COOLDOWN/)
  portfolio.head = 102
  checkWithdrawal(portfolio, 1n)
  assert.throws(() => checkWithdrawal({ ...portfolio, withdrawalsAvailable: false }, 1n), /PAUSED/)
  assert.throws(
    () =>
      checkWithdrawal(
        { ...portfolio, accounts: [{ ...portfolio.accounts[0], cooldownStatus: undefined }] },
        1n,
      ),
    /UNAVAILABLE/,
  )
  const signedWire = wire(compile(authority, [], life))
  const run = (err: unknown) =>
    simulateIntent(
      {
        simulateTransaction: (tx: string) => ({
          send: async () => {
            assert.equal(tx, signedWire)
            if (err instanceof Error) throw err
            return { context: { slot: 103 }, value: { err } }
          },
        }),
      } as unknown as Parameters<typeof simulateIntent>[0],
      signedWire,
      100,
      true,
    )
  await run(null)
  await assert.rejects(run({ InstructionError: [1, { Custom: 37122 }] }), /WITHDRAWAL_PENDING/)
  await assert.rejects(run(new Error('timeout')), /WITHDRAWAL_STATUS_UNAVAILABLE/)
  await assert.rejects(run(undefined), /WITHDRAWAL_STATUS_UNAVAILABLE/)
})

test('post-fill exits use current mark, tick, side and confirmed lots', () => {
  const run = (fields: Record<string, unknown>, lots = '110', markPrice: number | null = 120) => {
    const b = parsePositionConditionalOrderBody({ authority, symbol: 'BTC', side: 'long', ...fields })
    if ('response' in b) throw Error('parse')
    checkProtection(b, lots, b.sizeBaseLots, m, { markPrice, receivedAt: Date.now() })
  }
  run({ sl: 110 })
  assert.throws(() => run({ tp: 105 }), /MISMATCH/)
  run({ side: 'short', sl: 90 }, '-110', 80)
  assert.throws(() => run({ side: 'short', tp: 95 }, '-110', 80), /MISMATCH/)
  assert.throws(() => run({ sl: 110.5 }), /OFF_TICK/)
  assert.throws(() => run({ sl: 110, sizeBaseLots: 111 }), /EXIT_SIZE/)
  assert.throws(() => run({ sl: 110, sizePercent: 'bad' }), /parse/)
  assert.throws(() => run({ sl: 110 }, '110', null), /MARK_UNAVAILABLE/)
  assert.throws(() => run({ sl: 110 }, '-110'), /MISMATCH/)
})
