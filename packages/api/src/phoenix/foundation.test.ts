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
} from '@ellipsis-labs/rise'
import { sdkAuthority } from './sdk.js'
import { activationStatus, snapshot } from './accounts.js'
import { intentSchema, order, preview, selectAccount, type Intent } from './orders.js'
import { Journal, type Pending } from './journal.js'
import { funds } from './foundation.js'
import { compile, wire, submitRegistration, message, buildRegistration } from './onboarding.js'
import { mergePhoenixTraderState } from './triggers.js'
import { parseSdkOrderBuilderBody } from './request.js'
import { sumPhoenixPortfolioValue } from '@myboon/shared/wallet-summary'
import type { PhoenixUpstream } from './upstream.js'
import { type Blockhash, address } from '@solana/kit'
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
  riskFactors: { maintenance: 50, backstop: 25, highRisk: 75, cancelOrder: 90, upnl: 80, upnlForWithdrawals: 50 },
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
test('tier, stale, unsupported protection, insufficient funds and tick checks', () => {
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
  assert.throws(() => preview(state(), { ...base, takeProfit: '46000' }, m, book, 1), /ATTACHED_EXITS_UNSUPPORTED/)
  assert.throws(() => preview(state(), { ...base, stopLoss: '46000' }, m, book, 1), /EXIT_PRICE/)
  assert.throws(
    () =>
      preview(state(), { ...base, orderType: 'limit', slippageBps: undefined, limitPrice: '44500.2' }, m, book, 1),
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
test('standard registration and authenticated referral submit, timeout cannot fall through to a duplicate', async () => {
  const ix = {
    programId: life.blockhash,
    keys: [{ pubkey: authority, isSigner: true, isWritable: true }],
    data: [1],
  }
  const tx = compile(authority, [ix], life)
  const j = new Journal(':memory:')
  let calls = 0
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
      calls++
      if (path === '/v1/exchange/send-register-ixs') throw Error('timeout')
      assert.equal(path, '/v1/referral/activate-tx')
      return { signature: 'fixture' }
    },
  } as unknown as PhoenixUpstream
  assert.equal((await buildRegistration(up, authority, trader, true, life, false)).kind, 'standard')
  up.config.referralCode = 'fixture'
  await assert.rejects(buildRegistration(up, authority, trader, true, life, false), /SESSION_REQUIRED/)
  assert.equal((await buildRegistration(up, authority, trader, true, life, true)).kind, 'standard')
  for (const kind of ['referral', 'standard'] as const) {
    const p = { kind, blockhash: life.blockhash, message: message(tx), code: 'mock' }
    const height = calls * 100
    j.claim(authority, height, height + 80, p)
    await assert.rejects(submitRegistration(up, j, authority, p, wire(tx), 'Bearer fixture'), /SIGNATURE/)
    const signed = wire({
      ...tx,
      signatures: { ...tx.signatures, [address(authority)]: new Uint8Array(64).fill(1) },
    } as typeof tx)
    if (kind === 'referral')
      assert.equal((await submitRegistration(up, j, authority, p, signed, 'Bearer fixture')).signature, 'fixture')
    else await assert.rejects(submitRegistration(up, j, authority, p, signed), /RECONCILE/)
    await submitRegistration(up, j, authority, j.read(authority)!.payload, signed, 'Bearer fixture')
  }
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
        { address: trader, role: 1 },
        { address: authority, role: 3 },
      ],
    }
  }
  const capture = (args: Args) => {
    calls.push(args)
    return ix(life.blockhash)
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
        if (start === base) assert.equal(calls[2].amount, 100000000n)
        const args = calls.at(-2)!
        assert.equal(args.side, side === 'long' ? Side.Bid : Side.Ask)
        assert.equal(args.orderFlags, OrderFlags.None)
        if (orderType === 'market') assert.equal(args.priceLimitUsd, side === 'long' ? '45325.00' : '44865.00')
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
    { ...base, marginUsdc: undefined, leverage: undefined, reduceOnly: true, side: 'short', subaccountIndex: 1 },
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
