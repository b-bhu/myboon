import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Journal } from './journal.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  createPhoenixClient,
  PHOENIX_PROGRAM_ADDRESS,
  flight,
  getCancelOrdersByIdDecoder,
  getCancelConditionalOrderDecoder,
  getPlaceMarketOrderDecoder,
  getPlaceLimitOrderDecoder,
  getTransferCollateralChildToParentDecoder,
  getPlaceLimitOrderWithConditionalsDecoder,
  getPlacePositionConditionalOrderDecoder,
  type ExchangeSnapshotView,
  type TraderStateSnapshotResponse,
  type OrderbookView,
} from '@ellipsis-labs/rise'
import {
  getBase58Decoder,
  getAddressEncoder,
  getAddressDecoder,
  getTransactionDecoder,
  getCompiledTransactionMessageDecoder,
} from '@solana/kit'
import { wire } from './onboarding.js'
import { snapshot } from './accounts.js'
import { sdkAuthority } from './sdk.js'
import { foundation } from './foundation.js'
import { createPhoenixConfig } from './config.js'
import { createPhoenixUpstream, parseProtectionMark, type PhoenixUpstream } from './upstream.js'

const key = (n: number) => getAddressDecoder().decode(Buffer.alloc(32, n))
const authority = sdkAuthority(key(1)),
  builderAuthority = sdkAuthority(key(2))
const btc = {
  marketStatus: 'active',
  symbol: 'BTC',
  baseLotsDecimals: 4,
  tickSize: 10,
  assetId: 1,
  marketPubkey: key(3),
  splinePubkey: key(4),
  makerFee: 0.00005,
  takerFee: 0.00035,
  isolatedOnly: false,
  riskFactors: {
    maintenance: 50,
    backstop: 25,
    highRisk: 75,
    cancelOrder: 90,
    upnl: 80,
    upnlForWithdrawals: 50,
  },
  leverageTiers: [{ maxSizeBaseLots: 1000000n, maxLeverage: 40, limitOrderRiskFactor: 10000 }],
}
function row(subaccountIndex = 0, amount = 1000) {
  const balance = { ui: String(amount) }
  return {
    subaccountIndex,
    collateral: String(amount * 1e6),
    positions: [],
    triggers: [],
    orders: [],
    splines: [],
    margin: {
      initialMargin: { ui: '0' },
      portfolioValue: balance,
      effectiveCollateral: balance,
      withdrawableQuoteCollateral: balance,
      positions: {},
    },
  }
}
const base = {
  authority,
  symbol: 'BTC',
  side: 'long',
  orderType: 'market',
  marginMode: 'cross',
  notionalUsd: '500',
  slippageBps: 50,
  takeProfit: '52000',
  stopLoss: '48000',
}
const original = global.fetch
async function fixture(
  t: import('node:test').TestContext,
  overrides: Partial<typeof btc> = {},
  disk = false,
) {
  const rpcUrl = 'http://127.0.0.1:9999'
  const market = { ...btc, ...overrides }
  const data = {
    mark: 50000,
    age: 0,
    timestamp: null as unknown,
    markSlot: 100,
    balance: 50000000,
    rentBytes: 0,
    slot: 100,
    rows: [row()] as unknown[],
    simulation: null as unknown,
    units: 216835 as number | undefined,
    rejectFinal: false,
    account: null as unknown,
    fail: '',
    height: 100,
    expiry: 200,
    fee: 1,
    status: null as unknown,
    history: [] as unknown[],
    confirmed: '',
  }
  const book: OrderbookView = { symbol: 'BTC', slot: 100, asks: [[50000, 1]], bids: [[49999.9, 1]] }
  const sims: string[] = []
  global.fetch = async (_url, options) => {
    const { method, id, params } = JSON.parse(String(options?.body))
    const context = { slot: Math.max(data.slot, 100) }
    if (method === data.fail) throw Error('unavailable')
    const result = () => {
      switch (method) {
        case 'getBalance':
          return { context, value: data.balance }
        case 'getMinimumBalanceForRentExemption':
          data.rentBytes = Number(params[0])
          return 26000000
        case 'getBlockHeight':
          return data.height
        case 'getLatestBlockhash':
          return { context, value: { blockhash: key(9), lastValidBlockHeight: data.expiry } }
        case 'getAccountInfo':
          return { context, value: data.account }
        case 'simulateTransaction':
          sims.push(params[0])
          assert.equal(params[1].sigVerify, false)
          return {
            context,
            value: {
              err: data.rejectFinal && sims.length === 2 ? 'AccountInUse' : data.simulation,
              unitsConsumed: data.units,
            },
          }
        case 'getSignatureStatuses':
          return { context, value: [data.status] }
        case 'getTransaction':
          return { transaction: [data.confirmed, 'base64'], meta: { err: null }, slot: 100 }
        case 'getSignaturesForAddress':
          return data.history
        default:
          throw Error('unexpected RPC ' + method)
      }
    }
    return Response.json({ jsonrpc: '2.0', id, result: result() })
  }
  const client = createPhoenixClient({
    apiUrl: rpcUrl,
    rpcUrl,
    ws: false,
    exchangeMetadata: { stream: false, rpc: { enabled: false } },
    flight: { builderAuthority, builderPdaIndex: 0, builderSubaccountIndex: 0 },
  })
  t.after(() => {
    global.fetch = original
    client.dispose()
  })
  client.api.exchange().getSnapshot = async () =>
    ({
      version: 1,
      slot: 100n,
      slotIndex: 0,
      markets: [market],
      exchange: {
        exchangeStatusFeatures: [],
        programId: PHOENIX_PROGRAM_ADDRESS,
        globalConfig: key(5),
        canonicalMint: key(11),
        usdcMint: key(12),
        withdrawQueue: key(13),
        perpAssetMap: key(6),
        globalTraderIndex: [key(7)],
        activeTraderBuffer: [key(8)],
        active: true,
      },
    }) as unknown as ExchangeSnapshotView
  client.api.orderbook().getOrderbook = async () => book
  await client.exchange.ready()
  const trader = await client.pda.getTraderAddress({
    authority: builderAuthority,
    traderPdaIndex: 0,
    subaccountIndex: 0,
  })
  const dir = disk ? mkdtempSync(join(tmpdir(), 'px-archive-')) : null
  const journalPath = dir ? join(dir, 'test.sqlite') : ':memory:'
  let store: Journal | undefined
  t.after(() => {
    store?.close()
    if (dir) {
      unlinkSync(journalPath)
      rmdirSync(dir)
    }
  })
  const up = {
    config: { journalPath, rpcUrl },
    getRawSdkClient: () => client,
    getSdkClient: () => client,
    getProtectionMark: async () => {
      const mark = parseProtectionMark(
        JSON.stringify({
          channel: 'marketStatsV2',
          slot: 100,
          stats: [
            {
              symbol: 'BTC',
              timestamp: data.timestamp === null ? Math.floor(Date.now() / 1000) : data.timestamp,
              markPrice: data.mark,
              markPriceSlot: data.markSlot,
            },
          ],
        }),
      )
      return mark ? { ...mark, receivedAt: mark.receivedAt - data.age } : undefined
    },
  } as unknown as PhoenixUpstream
  const discover = async () => ({
    ...snapshot(
      {
        authority,
        traderPdaIndex: 0,
        slot: data.slot,
        slotIndex: 1,
        snapshot: {
          capabilities: {
            state: 'active',
            capabilities: {
              placeLimitOrder: { immediate: true },
              placeMarketOrder: { immediate: true },
              riskIncreasingTrade: { immediate: true },
            },
          },
          subaccounts: data.rows,
        },
      } as unknown as TraderStateSnapshotResponse,
      authority,
      100,
    ),
    traderPda: key(10),
    withdrawalsAvailable: true,
  })
  const start = () =>
    foundation(
      up,
      discover,
      async () => ({
        authority: builderAuthority,
        trader,
        feeBps: data.fee,
      }),
      (path) => (store = new Journal(path)),
    )
  let app = start()
  function restart() {
    store?.close()
    store = undefined
    app = start()
  }
  async function post(body: unknown = base, path = 'order', expected = 200) {
    const response = await app.request('/' + path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    })
    const result = await response.json()
    assert.equal(response.status, expected, JSON.stringify(result))
    return result
  }
  return {
    post,
    client,
    book,
    data,
    market,
    sims,
    trader,
    get app() {
      return app
    },
    restart,
  }
}

const disc = (s: string) => createHash('sha256').update(s).digest().subarray(0, 8)
function decode(b64: string, expectedLimit = 325253) {
  const bytes = Buffer.from(b64, 'base64')
  assert.ok(bytes.length <= 1232)
  const tx = getTransactionDecoder().decode(bytes)
  assert.deepEqual(Object.keys(tx.signatures), [authority])
  assert.equal(tx.signatures[authority], null)
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
  assert.equal(msg.version, 0)
  assert.equal(msg.staticAccounts[0], authority)
  assert.ok(!msg.addressTableLookups?.length)
  const [budget, ...orders] = msg.instructions
  assert.equal(msg.staticAccounts[budget.programAddressIndex], 'ComputeBudget111111111111111111111111111111')
  assert.equal(budget.data!.length, 5)
  assert.equal(budget.data![0], 2)
  assert.equal(Buffer.from(budget.data!).readUInt32LE(1), expectedLimit)
  return orders.map((ix) => ({
    program: msg.staticAccounts[ix.programAddressIndex],
    keys: ix.accountIndices!.map((n) => msg.staticAccounts[n]),
    data: Buffer.from(ix.data!),
  }))
}
const isolate = { marginMode: 'isolated', marginUsdc: '100', leverage: 5, notionalUsd: undefined }
const limit = { orderType: 'limit', limitPrice: '50000', slippageBps: undefined }

for (const marginMode of ['cross', 'isolated'])
  for (const orderType of ['market', 'limit'])
    for (const side of ['long', 'short'])
      test('unprotected ' + marginMode + ' ' + orderType + ' ' + side, async (t) => {
        const { post, sims, client, trader, book } = await fixture(t)
        book.bids = [[50000, 1]]
        const isolated = marginMode === 'isolated'
        const result = await post({
          ...base,
          side,
          ...(isolated ? isolate : {}),
          ...(orderType === 'limit' ? limit : {}),
          takeProfit: undefined,
          stopLoss: undefined,
        })
        const probe = decode(sims[0], 1_400_000)
        assert.deepEqual(decode(result.unsignedTransaction), probe)
        assert.equal(sims[1], result.unsignedTransaction)
        assert.equal(result.raw.instructionCount, probe.length + 1)
        assert.equal(Buffer.from(result.instructions[0].data).readUInt32LE(1), 325253)
        assert.equal(probe.length, isolated ? 5 : 1)
        const account = await client.pda.getTraderAddress({
          authority,
          traderPdaIndex: 0,
          subaccountIndex: isolated ? 1 : 0,
        })
        if (isolated) {
          const setup = ['register_trader', 'sync_parent_to_child', 'realloc_trader', 'transfer_collateral']
          setup.forEach((name, n) => {
            assert.equal(probe[n].program, PHOENIX_PROGRAM_ADDRESS)
            assert.deepEqual(probe[n].data.subarray(0, 8), disc('global:' + name))
            assert.ok(probe[n].keys.includes(account))
          })
          assert.equal(probe[3].data.readBigUInt64LE(8), 100000000n)
        }
        const ix = probe.at(-1)!
        assert.equal(ix.program, flight.FLIGHT_PROGRAM_ADDRESS)
        assert.equal(ix.keys[3], trader)
        assert.equal(ix.keys[10], account)
        const packet = orderType === 'market'
          ? getPlaceMarketOrderDecoder().decode(ix.data.subarray(8))
          : getPlaceLimitOrderDecoder().decode(ix.data.subarray(8))
        assert.equal(packet.side, side === 'long' ? 0 : 1)
        assert.equal(packet.numBaseLots, 100n)
        assert.equal(packet.priceInTicks, orderType === 'limit' ? 500000n : side === 'long' ? 502500n : 497500n)
        assert.equal(packet.orderFlags, 0)
        if ('minBaseLotsToFill' in packet) {
          assert.equal(packet.minBaseLotsToFill, 100n)
          assert.equal(packet.minQuoteLotsToFill, 1n)
        }
      })

test('registration fails closed when the selected child already exists on chain', async (t) => {
  const f = await fixture(t)
  f.data.account = { data: ['AA==', 'base64'] }
  await rejects(f, {
    ...base,
    ...isolate,
    takeProfit: undefined,
    stopLoss: undefined,
  }, 'POSITION_CHANGED', 409)
  assert.equal(f.sims.length, 0)
})

for (const subaccountIndex of [0, 1])
  for (const lots of [25, 100])
    test('reduce-only close ' + lots + '% on account ' + subaccountIndex, async (t) => {
      const f = await fixture(t)
      const held = { ...exposed(100), subaccountIndex }
      f.data.rows = subaccountIndex ? [row(), held] : [held]
      f.book.bids = [[50000, 1]]
      const result = await f.post({
        ...base,
        marginMode: subaccountIndex ? 'isolated' : 'cross',
        subaccountIndex,
        side: 'short',
        reduceOnly: true,
        close: { positionLots: '100', lots, sequence: '7' },
        notionalUsd: undefined,
        takeProfit: undefined,
        stopLoss: undefined,
      })
      const ixs = decode(result.unsignedTransaction)
      assert.equal(ixs.length, subaccountIndex ? 2 : 1)
      assert.equal(ixs[0].program, flight.FLIGHT_PROGRAM_ADDRESS)
      assert.equal(ixs[0].keys[3], f.trader)
      const account = await target(f, subaccountIndex)
      assert.equal(ixs[0].keys[10], account)
      const packet = getPlaceMarketOrderDecoder().decode(ixs[0].data.subarray(8))
      assert.equal(packet.orderFlags, 128)
      assert.equal(packet.side, 1)
      assert.equal(packet.priceInTicks, 497500n)
      assert.equal(packet.numBaseLots, BigInt(lots))
      assert.equal(packet.minBaseLotsToFill, BigInt(lots))
      assert.equal(packet.minQuoteLotsToFill, 1n)
      if (subaccountIndex) {
        assert.equal(ixs[1].program, PHOENIX_PROGRAM_ADDRESS)
        getTransferCollateralChildToParentDecoder().decode(ixs[1].data)
        assert.ok(ixs[1].keys.includes(account))
        assert.ok(ixs[1].keys.includes(await target(f, 0)))
      }
    })

test('do not reserve a failed final simulation or missing estimate and cap the buffer', async (t) => {
  const { post, data } = await fixture(t)
  data.rejectFinal = true
  assert.equal((await post(base, 'order', 422)).code, 'SIMULATION_FAILED_REFRESH')
  data.rejectFinal = false
  data.units = undefined
  assert.equal((await post(base, 'order', 503)).code, 'COMPUTE_ESTIMATE_UNAVAILABLE')
  data.units = 1_350_000
  decode((await post()).unsignedTransaction, 1_400_000)
})

let id = 0
for (const resting of [false, true])
  for (const child of [false, true])
    for (const short of [false, true])
      for (const mode of ['TP', 'SL', 'both']) {
        const label = 'PX' + String(++id).padStart(2, '0')
        test(label, async (t) => {
          const { post, client, sims, trader, book } = await fixture(t)
          book.bids = [[short && !resting ? 50000 : 49999.9, 1]]
          book.asks = [[short || resting ? 50000.1 : 50000, 1]]
          const body = {
            ...base,
            ...(child ? isolate : {}),
            ...(resting ? limit : {}),
            side: short ? 'short' : 'long',
            takeProfit: mode === 'SL' ? undefined : short ? '48000' : '52000',
            stopLoss: mode === 'TP' ? undefined : short ? '52000' : '48000',
          }
          const proposed = (await post(body, 'preview')).preview
          assert.deepEqual((await post(body, 'preview')).preview, proposed)
          assert.equal(sims.length, 0)
          const { unsignedTransaction, preview } = await post(body)
          assert.equal(sims.length, 2)
          decode(sims[0], 1_400_000)
          assert.equal(sims[1], unsignedTransaction)
          assert.deepEqual(preview, proposed)
          assert.equal(preview.builderFeeUsd, 0.05)
          assert.equal(preview.exchangeFeeUsd, 500 * (resting ? 0.00005 : 0.00035))
          assert.equal(preview.settlement, resting ? 'pending' : 'direct')
          const account = await client.pda.getTraderAddress({
            authority,
            traderPdaIndex: 0,
            subaccountIndex: child ? 1 : 0,
          })
          const p = preview.protection
          assert.equal(p.trader, account)
          assert.equal(p.status, 'proposed')
          assert.equal(p.lots, 100)
          assert.equal(p.subaccountIndex, child ? 1 : 0)
          assert.equal(p.settlement, 'pending')
          assert.equal(p.attachment, resting ? 'parent' : 'position')
          const ixs = decode(unsignedTransaction)
          const setup = [
            ...(child
              ? ['register_trader', 'sync_parent_to_child', 'realloc_trader', 'transfer_collateral']
              : []),
            'create_conditional_orders_account',
          ]
          assert.equal(ixs.length, setup.length + (resting ? 1 : 2))
          setup.forEach((name, n) => {
            assert.equal(ixs[n].program, PHOENIX_PROGRAM_ADDRESS)
            assert.deepEqual(ixs[n].data.subarray(0, 8), disc('global:' + name))
            if (name === 'transfer_collateral') assert.equal(ixs[n].data.readBigUInt64LE(8), 100000000n)
          })
          const orders = ixs.slice(setup.length)
          for (const ix of orders) {
            assert.equal(ix.program, flight.FLIGHT_PROGRAM_ADDRESS)
            assert.deepEqual(ix.data.subarray(0, 8), disc('global:proxy_instruction'))
            assert.equal(ix.keys[3], trader)
            assert.equal(ix.keys[10], account)
            assert.ok(ix.keys.includes(btc.marketPubkey))
          }
          const conditional = resting
            ? getPlaceLimitOrderWithConditionalsDecoder().decode(orders[0].data.subarray(8))
            : getPlacePositionConditionalOrderDecoder().decode(orders[1].data.subarray(8))
          const packet =
            'orderPacket' in conditional
              ? conditional.orderPacket
              : getPlaceMarketOrderDecoder().decode(orders[0].data.subarray(8))
          if ('orderPacket' in conditional) assert.equal(conditional.orderPacket.__kind, 'Limit')
          else {
            assert.equal(conditional.sizeBaseLots, 100n)
            assert.equal(conditional.sizePercent, null)
            assert.equal(conditional.assetId, 1)
            assert.ok('minBaseLotsToFill' in packet && packet.minBaseLotsToFill === 100n)
          }
          assert.equal(packet.side, short ? 1 : 0)
          assert.equal(packet.priceInTicks, resting ? 500000n : short ? 497500n : 502500n)
          assert.equal(packet.numBaseLots, 100n)
          assert.equal(packet.orderFlags, 0)
          assert.equal(p.legs.length, mode === 'both' ? 2 : 1)
          for (const tp of [true, false]) {
            const greater = tp !== short
            const leg = greater ? conditional.greaterTriggerOrder : conditional.lessTriggerOrder
            if (tp ? !body.takeProfit : !body.stopLoss) {
              assert.equal(leg, null)
              continue
            }
            const bound = short ? (tp ? 481200n : 572000n) : tp ? 518700n : 432000n
            assert.deepEqual(leg, {
              triggerDirection: greater ? 0 : 1,
              tradeSide: short ? 0 : 1,
              orderKind: 0,
              triggerPrice: greater ? 520000n : 480000n,
              executionPrice: bound,
            })
            const display = p.legs.find((l: { kind: string }) => l.kind === (tp ? 'takeProfit' : 'stopLoss'))
            assert.equal(display.executionUsd, String(bound / 10n))
            assert.equal(display.triggerUsd, greater ? '52000' : '48000')
          }
          t.diagnostic(label + ' ' + Buffer.from(unsignedTransaction, 'base64').length + ' bytes')
        })
      }

type Fixture = Awaited<ReturnType<typeof fixture>>
async function rejects(f: Fixture, body: unknown, code: string, status = 422) {
  for (const path of ['preview', 'order']) {
    const r = await f.post(body, path, status)
    assert.equal(r.code, code)
    assert.equal(r.unsignedTransaction, undefined)
  }
}
test('PX25 exact fractional grid and six decimal collateral', async (t) => {
  const f = await fixture(t, { baseLotsDecimals: -2, tickSize: 10 })
  f.book.asks = [[0.0010002, 1000000]]
  f.book.bids = [[0.001, 1000000]]
  const body = {
    ...base,
    ...limit,
    ...isolate,
    marginUsdc: '100.000001',
    limitPrice: '0.0010001',
    takeProfit: '0.0011001',
    stopLoss: '0.0009001',
  }
  await rejects(f, { ...body, limitPrice: '0.00100015' }, 'OFF_TICK')
  await rejects(f, { ...body, stopLoss: '0.00090015' }, 'OFF_TICK')
  await rejects(f, { ...body, marginUsdc: '100.0000001' }, 'INVALID_INPUT', 400)
  const tx = await f.post(body)
  const decoded = getPlaceLimitOrderWithConditionalsDecoder().decode(
    decode(tx.unsignedTransaction).at(-1)!.data.subarray(8),
  )
  assert.equal(decoded.orderPacket.priceInTicks, 10001n)
  assert.equal(decoded.greaterTriggerOrder?.triggerPrice, 11001n)
  assert.equal(decoded.lessTriggerOrder?.triggerPrice, 9001n)
})
test('PX26 malformed prices and incompatible fields fail closed', async (t) => {
  const f = await fixture(t)
  for (const field of ['takeProfit', 'stopLoss', 'limitPrice']) {
    for (const value of [0, '0', '-1', '', null, '10%', '1e4', 'NaN', 50000]) {
      await rejects(f, { ...base, ...limit, [field]: value }, 'INVALID_INPUT', 400)
    }
    await rejects(f, { ...base, ...limit, [field]: '50000.05' }, 'OFF_TICK')
    await rejects(f, { ...base, ...limit, [field]: '9999999999999999999' }, 'PRICE_RANGE')
  }
  await rejects(f, { ...base, stopLoss: '0.1' }, 'PRICE_RANGE')
  await rejects(f, { ...base, marginUsdc: '1' }, 'CROSS_SIZE')
  await rejects(f, { ...base, slippageBps: undefined }, 'PRICE_INPUT')
  await rejects(f, { ...base, orderType: 'limit' }, 'PRICE_INPUT')
  await rejects(f, { ...base, ...limit, slippageBps: 0 }, 'PRICE_INPUT')
  for (const slippageBps of [-1, 10000]) await rejects(f, { ...base, slippageBps }, 'INVALID_INPUT', 400)
  await rejects(f, { ...base, notionalUsd: '0.01' }, 'BELOW_ONE_LOT')
  assert.equal(f.sims.length, 0)
  await f.post()
})
test('PX27 PX28 adverse bounds, mark movement and future brackets', async (t) => {
  const f = await fixture(t)
  for (const short of [true, false]) {
    const dir = short ? -1 : 1
    const body = short ? { ...base, side: 'short', takeProfit: '48000', stopLoss: '52000' } : base
    f.book.asks = [[short ? 50000.1 : 50000, 1]]
    f.book.bids = [[short ? 50000 : 49999.9, 1]]
    f.data.mark = 50000
    for (const slippageBps of [0, 50, 100]) {
      const cap = 50000 + dir * 5 * slippageBps
      for (const takeProfit of [cap, cap - dir * 0.1])
        await rejects(f, { ...body, slippageBps, takeProfit: String(takeProfit) }, 'EXIT_PRICE')
      await f.post({ ...body, slippageBps, takeProfit: String(cap + dir * 0.1) }, 'preview')
    }
    for (const price of [50000, 50000 + dir * 0.1])
      await rejects(f, { ...body, stopLoss: String(price) }, 'EXIT_PRICE')
    for (const mark of [48000, 47999, 52000, 52001]) {
      f.data.mark = mark
      await rejects(f, body, 'EXIT_MARK')
      await rejects(f, { ...body, ...limit }, 'EXIT_MARK')
    }
    f.data.mark = short ? 53000 : 47000
    f.book.asks = [[50000.1, 1]]
    f.book.bids = [[49999.9, 1]]
    assert.equal((await f.post({ ...body, ...limit }, 'preview')).preview.settlement, 'pending')
  }
})
test('PX29 build reprices and reselects, never reuses preview', async (t) => {
  const f = await fixture(t)
  const body = { ...base, ...isolate }
  assert.equal((await f.post(body, 'preview')).preview.index, 1)
  f.data.rows.push(row(1, 5))
  f.book.asks = [[49000, 0.001]]
  await rejects(f, body, 'INSUFFICIENT_DEPTH')
  f.book.asks = [[49000, 1]]
  f.data.fee = 2
  const { preview } = await f.post(body)
  assert.equal(preview.index, 2)
  assert.equal(preview.protection.lots, 102)
  assert.equal(preview.builderFeeUsd, (preview.notional * 2) / 10000)
})
test('PX30 coarse sell floor and buy ceiling', async (t) => {
  const f = await fixture(t, { tickSize: 1000 })
  f.book.bids = [[50000, 1]]
  for (const short of [true, false]) {
    const r = await f.post(
      { ...base, side: short ? 'short' : 'long', takeProfit: short ? '47990' : '52010', stopLoss: undefined },
      'preview',
    )
    assert.equal(r.preview.protection.legs[0].executionUsd, short ? '48110' : '51870')
  }
})
test('PX31 reference window and access failures', async (t) => {
  const f = await fixture(t)
  f.data.slot = 68
  f.book.slot = 68
  await f.post(base, 'preview')
  f.data.slot = 67
  await rejects(f, base, 'STALE_SNAPSHOT', 503)
  f.data.slot = 100
  f.book.slot = 67
  await rejects(f, base, 'STALE_SNAPSHOT', 503)
  f.book.slot = 100
  f.data.age = 11000
  await rejects(f, base, 'MARK_UNAVAILABLE', 503)
  f.data.age = 0
  f.data.mark = 0
  await rejects(f, base, 'MARK_UNAVAILABLE', 503)
  f.data.mark = 50000
  f.data.fee = NaN
  await rejects(f, base, 'FEES_UNAVAILABLE')
  f.data.fee = 1
  await rejects(f, { ...base, ...isolate, leverage: 41 }, 'LEVERAGE_TIER')
  f.data.rows = [row(0, 1)]
  await rejects(f, base, 'INSUFFICIENT_MARGIN')
})

function exposed(n: number) {
  const a = row()
  return {
    ...a,
    positions: [{ symbol: 'BTC', basePositionLots: String(n), positionSequenceNumber: '7' }],
    margin: { ...a.margin, positions: { BTC: { positionValue: { ui: String(n * 5) } } } },
  }
}
function collection(
  trader: string,
  {
    size = 100,
    fill = 100,
    percent = false,
    active = true,
    parent = false,
    parentId = 789,
    tp = true,
    updated = 100,
    sequence = 0,
    filled = 0,
    short = false,
    other = false,
    capacity = 32,
    slot = 100,
    id = 55,
  } = {},
) {
  const bytes = Buffer.alloc(96 + 112 * capacity)
  disc('account:conditional_order').copy(bytes)
  bytes.set(getAddressEncoder().encode(sdkAuthority(trader)), 8)
  bytes.writeBigUInt64LE(BigInt(sequence), 72)
  bytes.writeBigUInt64LE(BigInt(updated), 80)
  bytes[88] = active ? 1 : 0
  bytes[89] = capacity
  if (active) {
    const offset = 96 + 112
    const values = [id, parent ? 500000 : 0, parent ? parentId : 0, size, fill, filled, slot]
    values.forEach((n, i) => bytes.writeBigUInt64LE(BigInt(n), offset + i * 8))
    bytes[offset + 56] = other ? 2 : 1
    bytes[offset + 60] = percent ? 1 : 0
    bytes[offset + 61] = percent ? 100 : 0
    for (const greater of [true, false]) {
      const start = offset + (greater ? 64 : 88)
      bytes.writeBigUInt64LE(greater ? 520000n : 480000n, start)
      bytes.writeBigUInt64LE(short ? (greater ? 572000n : 481200n) : greater ? 518700n : 432000n, start + 8)
      bytes[start + 16] = 7
      bytes[start + 17] = (tp || !greater ? 1 : 0) + (greater ? 2 : 0) + (short ? 4 : 0)
    }
  }
  return {
    owner: PHOENIX_PROGRAM_ADDRESS,
    lamports: 26000000,
    executable: false,
    data: [bytes.toString('base64'), 'base64'],
  }
}
const target = (f: Fixture, subaccountIndex = 0) =>
  f.client.pda.getTraderAddress({ authority, traderPdaIndex: 0, subaccountIndex })
for (const short of [false, true])
  for (const resting of [false, true])
    test('PX32 shared net ' + (short ? 'short ' : 'long ') + (resting ? 'limit' : 'market'), async (t) => {
      const f = await fixture(t)
      const trader = await target(f)
      f.book.bids = [[50000, 1]]
      const body = {
        ...base,
        ...(resting ? limit : {}),
        ...(short ? { side: 'short', takeProfit: '48000', stopLoss: '52000' } : {}),
      }
      f.data.rows = [exposed(short ? -300 : 300)]
      for (const params of [{ percent: true }, { size: 301 }, { parent: true }]) {
        f.data.account = collection(trader, { short, ...params })
        await rejects(f, body, 'PROTECTION_CONFLICT')
      }
      f.data.account = collection(trader, { size: 300, short, slot: 99 })
      const r = await f.post(body)
      assert.equal(r.preview.protection.lots, 100)
      const ixs = decode(r.unsignedTransaction)
      assert.equal(ixs.length, resting ? 1 : 2)
      const input = ixs.at(-1)!.data.subarray(8)
      assert.equal(
        resting
          ? getPlaceLimitOrderWithConditionalsDecoder().decode(input).orderPacket.numBaseLots
          : getPlacePositionConditionalOrderDecoder().decode(input).sizeBaseLots,
        100n,
      )
    })
test('PX33 reductions, flat and flips, explicit close preserved', async (t) => {
  const f = await fixture(t)
  await f.post(base, 'preview')
  for (const prior of [-60, -100, -150]) {
    f.data.rows = [exposed(prior)]
    await rejects(f, base, 'PROTECTION_EXPOSURE')
  }
  await rejects(f, { ...base, reduceOnly: true, notionalUsd: undefined }, 'PROTECTION_EXPOSURE')
  await rejects(f, { ...base, subaccountIndex: 1 }, 'ACCOUNT_MODE_MISMATCH')
  const close = await f.post({
    ...base,
    reduceOnly: true,
    notionalUsd: undefined,
    takeProfit: undefined,
    stopLoss: undefined,
  })
  assert.equal(close.preview.protection, 'none')
  assert.equal(
    getPlaceMarketOrderDecoder().decode(decode(close.unsignedTransaction)[0].data.subarray(8)).orderFlags,
    128,
  )
})
test('PX34 distinguish missing, capacity, unavailable and existing child', async (t) => {
  const f = await fixture(t)
  const body = { ...base, ...isolate }
  f.data.balance = 100
  await rejects(f, body, 'INSUFFICIENT_RENT')
  f.data.balance = 50000000
  f.data.fail = 'getAccountInfo'
  await rejects(f, body, 'PHOENIX_UNAVAILABLE', 503)
  f.data.fail = ''
  f.data.rows = [row(), row(1, 10), row(2, 0)]
  const trader = await target(f, 2)
  f.data.account = collection(trader, { capacity: 2 })
  await rejects(f, body, 'CONDITIONAL_CAPACITY')
  f.data.account = collection(await target(f, 1))
  await rejects(f, body, 'CONDITIONAL_ACCOUNT_INVALID', 503)
  f.data.account = collection(trader, { active: false })
  const result = await f.post(body)
  assert.equal(result.preview.protection.trader, trader)
  assert.equal(result.preview.protection.createCollection, false)
  assert.equal(decode(result.unsignedTransaction).length, 5)
})
test('PX35 every fee-bearing instruction must route to the exact builder and trader', async (t) => {
  const f = await fixture(t)
  for (const name of [
    'buildPlaceMarketOrderFlow',
    'buildPlacePositionConditionalOrder',
    'buildPlaceLimitOrderWithConditionalsFlow',
  ] as const) {
    const original = f.client.ixs[name]
    const body = name === 'buildPlaceLimitOrderWithConditionalsFlow' ? { ...base, ...limit } : base
    for (const index of [-1, 3, 10]) {
      Object.assign(f.client.ixs, {
        [name]: async (input: never) => {
          const result = await original(input)
          function corrupt(ix: Awaited<ReturnType<typeof f.client.ixs.buildPlacePositionConditionalOrder>>) {
            return index < 0
              ? { ...ix, programAddress: key(18) }
              : { ...ix, accounts: ix.accounts.map((k, n) => (n === index ? { ...k, address: key(18) } : k)) }
          }
          if (!('instructions' in result)) return corrupt(result)
          return {
            ...result,
            instructions: result.instructions.map((ix) =>
              ix.programAddress === flight.FLIGHT_PROGRAM_ADDRESS ? corrupt(ix) : ix,
            ),
          }
        },
      })
      await rejects(f, body, 'FLIGHT_ATTRIBUTION_UNVERIFIED', 503)
    }
    Object.assign(f.client.ixs, { [name]: original })
  }
  f.book.asks = [[49999, 0.004]]
  assert.equal((await f.post({ ...base, ...limit })).preview.settlement, 'direct_then_pending_if_resting')
})
test('PX36 signer vector included in wire size', async (t) => {
  const f = await fixture(t)
  const r = await f.post({ ...base, ...isolate })
  const tx = getTransactionDecoder().decode(Buffer.from(r.unsignedTransaction, 'base64'))
  const padded = (n: number) =>
    wire({ ...tx, messageBytes: Buffer.alloc(n - 65) as unknown as typeof tx.messageBytes })
  assert.equal(Buffer.from(padded(1232), 'base64').length, 1232)
  assert.throws(() => padded(1233), /TRANSACTION_TOO_LARGE/)
})
test('PX37 failed simulations leave no claim, competing orders reserve once', async (t) => {
  const f = await fixture(t)
  for (const n of [0, 1, 2]) {
    f.data.simulation = { InstructionError: [n, { Custom: 1 }] }
    assert.equal((await f.post(base, 'order', 422)).code, 'SIMULATION_FAILED_REFRESH')
  }
  f.data.simulation = null
  for (const failure of ['getLatestBlockhash', 'simulateTransaction']) {
    f.data.fail = failure
    await f.post(base, 'order', 503)
  }
  f.data.fail = ''
  const results = await Promise.all(
    [1, 2].map(() => f.app.request('/order', { method: 'POST', body: JSON.stringify(base) })),
  )
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  await f.post(base, 'order', 409)
})

const sig = getBase58Decoder().decode(Buffer.alloc(64, 23))
async function readback(f: Fixture, status = 200) {
  const r = await f.app.request('/accounts/' + authority + '?signature=' + sig)
  assert.equal(r.status, status)
  return r.json()
}
test('PX38–40 distinguish transaction, identities, linked/partial/detached and missing protection', async (t) => {
  const f = await fixture(t)
  const trader = await target(f)
  f.book.asks = [[50000.1, 1]]
  const { unsignedTransaction } = await f.post({ ...base, ...limit })
  const receipt = { slot: 100, err: null, confirmationStatus: 'finalized' }
  assert.equal((await readback(f)).pending.kind, 'order')
  f.data.status = receipt
  f.data.confirmed = unsignedTransaction
  f.data.slot = 99
  assert.equal((await readback(f, 409)).code, 'REFRESH_PENDING')
  f.data.slot = 100
  const wrong = Buffer.from(unsignedTransaction, 'base64')
  wrong[wrong.length - 1] ^= 1
  f.data.confirmed = wrong.toString('base64')
  assert.equal((await readback(f)).pending.kind, 'order')
  f.data.confirmed = unsignedTransaction
  f.data.status = { ...receipt, confirmationStatus: 'confirmed' }
  const submitted = await readback(f)
  assert.equal(submitted.protection.status, 'submitted')
  assert.equal(submitted.pending.kind, 'order')
  f.data.status = receipt
  const finalized = await readback(f)
  assert.equal(finalized.pending, null)
  assert.equal(finalized.confirmation, 'finalized')
  assert.equal(finalized.protection.status, 'unknown')
  f.data.history = [{ signature: sig, slot: 100, err: null }]
  for (const fill of [0, 40, 100]) {
    f.data.rows = [
      {
        ...exposed(fill),
        orders:
          fill === 100
            ? []
            : [
                {
                  symbol: 'BTC',
                  orders: [
                    {
                      orderSequenceNumber: '789',
                      sizeRemainingLots: String(100 - fill),
                      priceTicks: '500000',
                      side: 'bid',
                    },
                  ],
                },
              ],
      },
    ]
    f.data.account = collection(trader, { fill, parent: fill !== 100 })
    const { protection } = await readback(f)
    assert.equal(protection.status, 'confirmed')
    assert.equal(protection.attachment, fill === 0 ? 'resting' : fill === 40 ? 'partial' : 'detached')
    assert.equal(protection.lots, fill)
    if (fill === 40) {
      f.data.rows = [exposed(40)]
      assert.equal((await readback(f)).protection.status, 'unknown')
      f.data.account = collection(trader, { active: false })
      assert.equal((await readback(f)).protection.status, 'unknown')
    }
  }
  f.data.account = collection(trader, { tp: false })
  assert.deepEqual((await readback(f)).protection.legs, [
    { kind: 'takeProfit', status: 'absent', lots: 0 },
    { kind: 'stopLoss', status: 'confirmed', lots: 100 },
  ])
  for (const args of [{ active: false }, { other: true }, { percent: true }, { slot: 99 }]) {
    f.data.account = collection(trader, args)
    assert.equal((await readback(f)).protection.status, 'unknown')
  }
  f.data.account = collection(trader)
  for (const n of [0, -100, 200]) {
    f.data.rows = [exposed(n)]
    assert.equal((await readback(f)).protection.status, 'unknown')
  }
  f.data.rows = [exposed(100)]
  f.data.slot = 101
  f.data.account = collection(trader, { active: false })
  assert.equal((await readback(f)).protection.status, 'absent')
  f.data.account = collection(trader)
  f.data.slot = 100
  assert.equal((await readback(f)).protection.status, 'unknown')
  f.data.slot = 102
  f.data.history.push({ signature: 'other', slot: 100, err: null })
  assert.equal((await readback(f)).protection.status, 'unknown')
})
test('PX41 ordinary entry remains unprotected', async (t) => {
  const f = await fixture(t)
  for (const mode of [{}, isolate])
    for (const type of [{}, limit]) {
      const body = { ...base, ...mode, ...type, takeProfit: undefined, stopLoss: undefined }
      const r = await f.post(body, 'preview')
      assert.equal(r.preview.protection, 'none')
    }
})

test('PX25 adjacent trigger input beyond exact tick range', async (t) => {
  const f = await fixture(t)
  const body = { ...base, notionalUsd: '5' }
  const accepted = await f.post({ ...body, takeProfit: '900719925474099.1' }, 'preview')
  assert.equal(accepted.preview.protection.legs[0].triggerTicks, Number.MAX_SAFE_INTEGER)
  await rejects(f, { ...body, takeProfit: '900719925474099.2' }, 'PRICE_RANGE')
})
test('PX31 disabled trading', async (t) => {
  await rejects(await fixture(t, { marketStatus: 'paused' }), base, 'MARKET_UNAVAILABLE')
})
test('PX31 missing tier', async (t) => {
  await rejects(await fixture(t, { leverageTiers: [] }), base, 'LEVERAGE_TIER')
})
test('PX31 isolated-only', async (t) => {
  await rejects(await fixture(t, { isolatedOnly: true }), base, 'ISOLATED_ONLY')
})
test('PX34 exhaust isolated children', async (t) => {
  const f = await fixture(t)
  f.data.rows = Array.from({ length: 256 }, (_, n) => row(n))
  await rejects(f, { ...base, ...isolate }, 'NO_FREE_SUBACCOUNT')
})
test('Rise chooses the conditional account capacity and the rent quote follows the encoded size', async (t) => {
  const f = await fixture(t)
  const build = f.client.ixs.buildCreateConditionalOrdersAccount
  Object.assign(f.client.ixs, {
    buildCreateConditionalOrdersAccount: async (args: Parameters<typeof build>[0]) => {
      assert.equal(args.capacity, undefined)
      // Emulate a different SDK default to catch a hardcoded rent calculation.
      return build({ ...args, capacity: 16 })
    },
  })
  const result = await f.post(base)
  assert.equal(f.data.rentBytes, 96 + 112 * 16)
  assert.equal(result.preview.protection.collectionRentLamports, '26000000')
})
test('PX36 reject extra signer, oversized instruction and incomplete simulation before claiming', async (t) => {
  const f = await fixture(t)
  const build = f.client.ixs.buildCreateConditionalOrdersAccount
  for (const oversized of [true, false]) {
    Object.assign(f.client.ixs, {
      buildCreateConditionalOrdersAccount: async (args: Parameters<typeof build>[0]) => {
        const ix = await build(args)
        return oversized
          ? { ...ix, data: Buffer.concat([Uint8Array.from(ix.data), Buffer.alloc(600)]) }
          : { ...ix, accounts: [...ix.accounts, { address: key(20), role: 2 }] }
      },
    })
    assert.equal(
      (await f.post(base, 'order', 422)).code,
      oversized ? 'TRANSACTION_TOO_LARGE' : 'UNEXPECTED_SIGNER',
    )
  }
  Object.assign(f.client.ixs, { buildCreateConditionalOrdersAccount: build })
  assert.equal(f.sims.length, 0)
  f.data.simulation = undefined
  assert.equal((await f.post(base, 'order', 422)).code, 'SIMULATION_FAILED_REFRESH')
  f.data.simulation = null
  await f.post()
})
test('PX38 failed finalized message, history outage and expiration', async (t) => {
  const f = await fixture(t)
  f.data.confirmed = (await f.post()).unsignedTransaction
  f.data.fail = 'getSignatureStatuses'
  await readback(f, 503)
  f.data.fail = ''
  await f.post(base, 'order', 409)
  f.data.status = {
    confirmationStatus: 'finalized',
    err: { InstructionError: [1, { Custom: 1 }] },
    slot: 100,
  }
  const failed = await readback(f)
  assert.equal(failed.confirmation, 'failed')
  assert.equal(failed.protection.status, 'unknown')
  assert.equal(failed.pending, null)
  f.data.status = null
  await f.post()
  f.data.height = 201
  const expired = await readback(f)
  assert.equal(expired.pending, null)
  assert.equal(expired.protection.status, 'unknown')
  assert.equal((await f.post(base, 'order', 409)).code, 'EXPIRED_BLOCKHASH')
  f.data.expiry = 300
  await f.post()
})
test('PX39 identical prior conditional cannot prove new coverage', async (t) => {
  const f = await fixture(t)
  f.data.rows = [exposed(100)]
  f.data.account = collection(await target(f), { slot: 99 })
  f.data.confirmed = (await f.post()).unsignedTransaction
  f.data.status = { slot: 100, err: null, confirmationStatus: 'finalized' }
  f.data.history = [{ signature: sig, slot: 100, err: null }]
  f.data.rows = [exposed(200)]
  f.data.account = collection(await target(f))
  assert.equal((await readback(f)).protection.status, 'unknown')
})

test('PX37 journal reopened by another worker preserves reservations and identities', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'px37-'))
  t.after(() => {
    unlinkSync(path)
    rmdirSync(dir)
  })
  const path = join(dir, 'intent.sqlite')
  const f = await fixture(t)
  const r = await f.post()
  const evidence = {
    plan: r.preview.protection,
    trader: r.preview.protection.trader,
    collection: r.preview.protection.collection,
    priorIds: [],
  }
  const payload = { kind: 'order' as const, blockhash: key(9), message: r.unsignedTransaction, evidence }
  const first = new Journal(path)
  first.claim(authority, 100, 200, payload)
  first.close()
  const second = new Journal(path)
  try {
    assert.deepEqual(second.read(authority)?.payload, payload)
    assert.throws(() => second.claim(authority, 100, 200, payload), /INTENT_PENDING/)
    second.claim(key(12), 100, 200, { kind: 'transfer', message: 'other', blockhash: key(9) })
    second.record(authority, sig, evidence)
    second.clearConfirmed(authority, payload)
  } finally {
    second.close()
  }
  const third = new Journal(path)
  try {
    assert.equal(third.read(authority), undefined)
    assert.equal(third.read(key(12))?.payload.kind, 'transfer')
    assert.deepEqual(third.evidence(authority, sig), evidence)
  } finally {
    third.close()
  }
})

test('PX31 source seconds and local receipt must both be fresh on preview and build', async (t) => {
  const f = await fixture(t)
  const seconds = Math.floor(Date.now() / 1000)
  f.data.timestamp = String(seconds)
  await f.post(base, 'preview')
  for (const timestamp of [seconds - 75, seconds + 75, seconds * 1000, 'bad', undefined, seconds + 0.25]) {
    f.data.timestamp = timestamp
    await rejects(f, base, 'MARK_UNAVAILABLE', 503)
    await rejects(f, { ...base, ...limit }, 'MARK_UNAVAILABLE', 503)
  }
  f.data.timestamp = seconds
  f.data.markSlot = 67
  await rejects(f, base, 'MARK_UNAVAILABLE', 503)
  f.data.markSlot = 101
  await rejects(f, base, 'MARK_UNAVAILABLE', 503)
  f.data.markSlot = 100
  f.data.age = 75000
  await rejects(f, base, 'MARK_UNAVAILABLE', 503)
  f.data.age = 0
  assert.equal(f.sims.length, 0)
  assert.equal((await f.post()).preview.protection.status, 'proposed')
})
test('PX39 prior parent identity survives restart, changed linkage and conflicting detach stay unknown', async (t) => {
  const f = await fixture(t, {}, true)
  const trader = await target(f)
  f.book.asks = [[50000.1, 1]]
  f.data.confirmed = (await f.post({ ...base, ...limit })).unsignedTransaction
  f.data.status = { slot: 100, err: null, confirmationStatus: 'finalized' }
  f.data.history = [{ signature: sig, slot: 100, err: null }]
  const open = (orderSequenceNumber: string) => ({
    orderSequenceNumber,
    sizeRemainingLots: '60',
    priceTicks: '500000',
    side: 'bid',
  })
  const orders = [{ symbol: 'BTC', orders: [open('789'), open('790')] }]
  f.data.rows = [{ ...exposed(40), orders }]
  f.data.account = collection(trader, { parent: true, fill: 40 })
  assert.equal((await readback(f)).protection.parent, '789')
  f.restart()
  f.data.slot = 101
  f.data.account = collection(trader, { parent: true, fill: 40, parentId: 790 })
  assert.equal((await readback(f)).protection.status, 'unknown')
  f.data.rows = [{ ...exposed(100), orders }]
  f.data.account = collection(trader)
  assert.equal((await readback(f)).protection.status, 'unknown')
  f.data.rows = [exposed(100)]
  assert.equal((await readback(f)).protection.attachment, 'detached')
  f.restart()
  f.data.rows = [{ ...exposed(40), orders }]
  f.data.account = collection(trader, { parent: true, fill: 40 })
  assert.equal((await readback(f)).protection.status, 'unknown')
})
test('PX40 disappearance is idempotent, stale and contradictory observations cannot resurrect coverage', async (t) => {
  const f = await fixture(t, {}, true)
  const trader = await target(f)
  f.data.confirmed = (await f.post()).unsignedTransaction
  f.data.status = { slot: 100, err: null, confirmationStatus: 'finalized' }
  f.data.history = [{ signature: sig, slot: 100, err: null }]
  f.data.rows = [exposed(100)]
  f.data.account = collection(trader)
  assert.equal((await readback(f)).protection.status, 'confirmed')
  f.data.slot = 101
  f.data.account = collection(trader, { active: false })
  const first = await readback(f)
  assert.equal(first.protection.status, 'absent')
  f.restart()
  assert.deepEqual((await readback(f)).protection, first.protection)
  f.data.account = collection(trader)
  for (const slot of [101, 100, 102]) {
    f.data.slot = slot
    assert.equal((await readback(f)).protection.status, 'unknown')
  }
  f.data.account = collection(trader, { active: false })
  assert.deepEqual((await readback(f)).protection, first.protection)
})
for (const delayed of [true, false])
  test(
    'PX38 protected evidence survives reservation replacement and restart, delayed=' + delayed,
    async (t) => {
      const f = await fixture(t, {}, true)
      f.data.height = 1
      f.data.expiry = 10
      const a = await f.post()
      f.data.confirmed = a.unsignedTransaction
      f.data.status = { slot: 100, err: null, confirmationStatus: 'confirmed' }
      if (!delayed) assert.equal((await readback(f)).protection.status, 'submitted')
      f.data.height = 11
      f.data.expiry = 20
      const b = await f.post({ ...base, takeProfit: '53000' })
      assert.notEqual(b.unsignedTransaction, a.unsignedTransaction)
      f.restart()
      f.data.status = { slot: 100, err: null, confirmationStatus: 'finalized' }
      f.data.history = [{ signature: sig, slot: 100, err: null }]
      f.data.account = collection(await target(f))
      f.data.rows = [exposed(100)]
      const result = await readback(f)
      assert.equal(result.protection.status, 'confirmed')
      assert.equal(result.protection.conditionalId, '55')
      assert.equal(result.pending.expiry, 20)
      assert.equal((await f.post(base, 'order', 409)).code, 'INTENT_PENDING')
      f.restart()
      assert.deepEqual((await readback(f)).protection, result.protection)
    },
  )

test('PX31 timestamped protected subscription remains separate from cached legacy market reads', async (t) => {
  const originalWs = global.WebSocket
  const subscriptions: unknown[] = []
  class FakeSocket {
    static OPEN = 1
    readyState = 1
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    constructor() {
      queueMicrotask(() => this.onopen?.())
    }
    close() {
      this.readyState = 3
    }
    send(json: string) {
      const { subscription } = JSON.parse(json)
      subscriptions.push(subscription)
      const legacy = { channel: 'market', symbol: 'BTC', markPx: 40000 }
      const batch = {
        channel: 'marketStatsV2',
        slot: 485070210,
        stats: [{ symbol: 'BTC', timestamp: 1798044358, markPrice: 46790, markPriceSlot: 485070210 }],
      }
      for (const message of [legacy, batch]) this.onmessage?.({ data: JSON.stringify(message) })
    }
  }
  global.WebSocket = FakeSocket as unknown as typeof WebSocket
  t.after(() => {
    global.WebSocket = originalWs
  })
  const up = createPhoenixUpstream(
    createPhoenixConfig({ wsUrl: 'ws://127.0.0.1:9999', marketStatsTimeoutMs: 100 }),
  )
  assert.equal((await up.getMarketStats(['BTC'])).get('BTC')?.markPrice, 40000)
  for (let i = 0; i < 2; i++) {
    const mark = await up.getProtectionMark('BTC')
    assert.equal(mark?.sourceMs, 1798044358000)
    assert.equal(mark?.markPrice, 46790)
    assert.equal(mark?.markSlot, 485070210)
  }
  assert.equal((await up.getMarketStats(['BTC'])).get('BTC')?.markPrice, 40000)
  assert.deepEqual(subscriptions, [
    { channel: 'market', symbol: 'BTC' },
    { channel: 'marketStatsV2', symbols: ['BTC'] },
    { channel: 'marketStatsV2', symbols: ['BTC'] },
  ])
})

async function linkedFixture(t: import('node:test').TestContext) {
  const f = await fixture(t, {}, true)
  const trader = await target(f)
  f.book.asks = [[50000.1, 1]]
  f.data.confirmed = (await f.post({ ...base, ...limit })).unsignedTransaction
  f.data.status = { slot: 100, err: null, confirmationStatus: 'finalized' }
  f.data.history = [{ signature: sig, slot: 100, err: null }]
  function update(slot: number, fill: number, remaining: number[], parentId?: number) {
    const orders = remaining.map((id) => ({
      orderSequenceNumber: String(id),
      priceTicks: '500000',
      side: 'bid',
      sizeRemainingLots: String(fill === 100 ? 60 : 100 - fill),
    }))
    f.data.rows = [{ ...exposed(fill), orders: [{ symbol: 'BTC', orders }] }]
    f.data.slot = slot
    f.data.account = collection(trader, { fill, parent: parentId !== undefined, parentId, updated: slot })
  }
  return { f, update, trader }
}
test('PX39 conflicting parents survive retries, restart and a later detach until all are closed', async (t) => {
  const { f, update } = await linkedFixture(t)
  update(100, 40, [789], 789)
  assert.equal((await readback(f)).protection.parent, '789')
  update(101, 40, [790], 790)
  assert.equal((await readback(f)).protection.status, 'unknown')
  f.restart()
  update(102, 40, [790], 790)
  assert.equal((await readback(f)).protection.status, 'unknown')
  update(103, 40, [791], 791)
  assert.equal((await readback(f)).protection.status, 'unknown')
  f.restart()
  for (const open of [[790], [789], [791], [789, 790]]) {
    update(104, 100, open)
    assert.equal((await readback(f)).protection.status, 'unknown')
  }
  update(105, 100, [])
  assert.equal((await readback(f)).protection.attachment, 'detached')
})
test('PX39 an unrelated same-price order does not block a proven detach', async (t) => {
  const { f, update } = await linkedFixture(t)
  update(100, 40, [789], 789)
  assert.equal((await readback(f)).protection.parent, '789')
  update(101, 100, [790])
  assert.equal((await readback(f)).protection.attachment, 'detached')
})
test('PX40 collection regression and leg resurrection never restore cancelled coverage', async (t) => {
  const { f, update, trader } = await linkedFixture(t)
  update(103, 100, [])
  f.data.account = collection(trader, { tp: false, updated: 103, sequence: 20 })
  assert.equal((await readback(f)).protection.status, 'incomplete')
  f.restart()
  for (const patch of [
    { updated: 102, sequence: 20 },
    { updated: 102, sequence: 20, tp: false },
    { updated: 103, sequence: 19, tp: false },
    { updated: 103, sequence: 20 },
  ]) {
    f.data.account = collection(trader, patch)
    assert.equal((await readback(f)).protection.status, 'unknown')
  }
  f.data.slot = 104
  f.data.account = collection(trader, { updated: 104, sequence: 21 })
  assert.equal((await readback(f)).protection.status, 'unknown')
  f.data.account = collection(trader, { updated: 104, sequence: 21, tp: false })
  assert.equal((await readback(f)).protection.status, 'incomplete')
})
test('PX40 cumulative parent and exit fill counters cannot rewind after restart', async (t) => {
  const { f, update, trader } = await linkedFixture(t)
  update(100, 40, [789], 789)
  assert.equal((await readback(f)).protection.lots, 40)
  f.restart()
  update(101, 20, [789], 789)
  assert.equal((await readback(f)).protection.status, 'unknown')
  update(102, 60, [789], 789)
  assert.equal((await readback(f)).protection.lots, 60)
  update(103, 80, [])
  f.data.account = collection(trader, { updated: 103, filled: 20 })
  assert.equal((await readback(f)).protection.lots, 80)
  f.restart()
  update(104, 90, [])
  f.data.account = collection(trader, { updated: 104, filled: 10 })
  assert.equal((await readback(f)).protection.status, 'unknown')
})
test('PX40 transport failure leaves latest trustworthy observation usable', async (t) => {
  const { f, update } = await linkedFixture(t)
  update(100, 40, [789], 789)
  assert.equal((await readback(f)).protection.lots, 40)
  update(101, 100, [])
  f.data.fail = 'getAccountInfo'
  assert.equal((await readback(f)).protection.status, 'unknown')
  f.restart()
  f.data.fail = ''
  assert.equal((await readback(f)).protection.lots, 100)
})

test('PX40 replay of the exact earlier active bytes under newer RPC and portfolio slots stays unknown', async (t) => {
  const { f, update, trader } = await linkedFixture(t)
  update(102, 100, [])
  const earlier = collection(trader, { updated: 102, sequence: 102 })
  f.data.account = earlier
  assert.equal((await readback(f)).protection.status, 'confirmed')
  f.data.slot = 103
  f.data.account = collection(trader, { updated: 103, sequence: 103, tp: false })
  assert.equal((await readback(f)).protection.status, 'incomplete')
  f.restart()
  f.data.account = earlier
  for (const slot of [103, 104]) {
    f.data.slot = slot
    assert.equal((await readback(f)).protection.status, 'unknown')
  }
})

test('PX40 ambiguous concurrent exposure cannot roll the collection back across a restart', async (t) => {
  const { f, update, trader } = await linkedFixture(t)
  update(102, 100, [])
  const earlier = collection(trader, { updated: 102, sequence: 102 })
  f.data.account = earlier
  assert.equal((await readback(f)).protection.status, 'confirmed')
  f.data.slot = 103
  f.data.rows = [exposed(120)]
  f.data.account = collection(trader, { updated: 103, sequence: 103, tp: false })
  assert.equal((await readback(f)).protection.status, 'unknown')
  f.restart()
  f.data.slot = 104
  f.data.rows = [exposed(100)]
  f.data.account = earlier
  assert.equal((await readback(f)).protection.status, 'unknown')
  f.data.slot = 105
  f.data.account = collection(trader, { updated: 105, sequence: 105, tp: false })
  const recovered = await readback(f)
  assert.equal(recovered.protection.status, 'incomplete')
  assert.equal(recovered.protection.legs[0].status, 'absent')
  assert.equal(recovered.protection.legs[1].status, 'confirmed')
})
for (const ambiguity of ['history', 'parent', 'first read', 'asset'])
  test('PX40 independent collection checkpoint on ambiguous ' + ambiguity, async (t) => {
    const { f, update, trader } = await linkedFixture(t)
    update(102, 40, [789], 789)
    const earlier = collection(trader, { updated: 102, sequence: 102, parent: true, fill: 40 })
    f.data.account = earlier
    if (ambiguity !== 'first read') assert.equal((await readback(f)).protection.status, 'confirmed')
    update(103, 40, [789], 789)
    f.data.account = collection(trader, {
      updated: 103,
      sequence: 103,
      parent: true,
      fill: 40,
      other: ambiguity === 'asset',
    })
    if (ambiguity === 'history') f.data.fail = 'getSignaturesForAddress'
    if (ambiguity === 'parent') f.data.rows = [exposed(40)]
    if (ambiguity === 'first read') f.data.rows = [exposed(60)]
    assert.equal((await readback(f)).protection.status, 'unknown')
    f.restart()
    f.data.fail = ''
    update(104, 40, [789], 789)
    f.data.account = earlier
    assert.equal((await readback(f)).protection.status, 'unknown')
    update(105, 60, [789], 789)
    f.data.account = collection(trader, { updated: 105, sequence: 105, parent: true, fill: 60 })
    assert.equal((await readback(f)).protection.lots, 60)
  })

test('cancel an isolated limit by exact native id and reconcile only the simulated message', async (t) => {
  const f = await fixture(t)
  const body = {
    authority,
    symbol: 'BTC',
    subaccountIndex: 7,
    side: 'bid',
    orderSequenceNumber: '18446744073709551612',
    priceTicks: '500001',
    sizeRemainingLots: '9',
  }
  const order = { ...body, status: 'resting' }
  f.data.rows = [row(), { ...row(7), orders: [{ symbol: 'BTC', orders: [order] }] }]
  await f.post({ ...body, subaccountIndex: 0 }, 'cancel', 409)
  await f.post({ ...body, sizeRemainingLots: '10' }, 'cancel', 409)
  assert.equal(f.sims.length, 0)
  const built = await f.post(body, 'cancel')
  assert.deepEqual(built.cancellation, body)
  assert.deepEqual(f.sims, [built.unsignedTransaction])
  const tx = getTransactionDecoder().decode(Buffer.from(built.unsignedTransaction, 'base64'))
  const msg = getCompiledTransactionMessageDecoder().decode(tx.messageBytes)
  assert.deepEqual(Object.keys(tx.signatures), [authority])
  assert.equal(msg.version, 0)
  assert.equal(msg.instructions.length, 1)
  const ix = msg.instructions[0]
  assert.equal(msg.staticAccounts[ix.programAddressIndex], PHOENIX_PROGRAM_ADDRESS)
  const accounts = ix.accountIndices!.map((n) => msg.staticAccounts[n])
  assert.equal(accounts[3], authority)
  assert.equal(
    accounts[4],
    await f.client.pda.getTraderAddress({ authority, traderPdaIndex: 0, subaccountIndex: 7 }),
  )
  assert.equal(accounts.at(-2), btc.marketPubkey)
  const { orderIds } = getCancelOrdersByIdDecoder().decode(ix.data!)
  assert.equal(orderIds.length, 1)
  assert.equal(String(orderIds[0].orderId.orderSequenceNumber), body.orderSequenceNumber)
  assert.equal(String(orderIds[0].orderId.priceInTicks), body.priceTicks)
  await f.post(body, 'cancel', 409)
  assert.equal((await readback(f)).pending.kind, 'cancel')
  f.data.status = { slot: 100, err: null, confirmationStatus: 'finalized' }
  f.data.confirmed = built.unsignedTransaction
  f.data.rows = [row(), row(7)]
  assert.equal((await readback(f)).pending, null)
})

for (const subaccountIndex of [0, 7])
  for (const short of [false, true])
    for (const change of ['add', 'edit', 'clear TP', 'clear SL', 'remove', 'remove single']) {
      test(
        'existing position ' + subaccountIndex + ' ' + (short ? 'short ' : 'long ') + change,
        async (t) => {
          const f = await fixture(t),
            trader = await target(f, subaccountIndex)
          const position = { ...exposed(short ? -100 : 100), subaccountIndex }
          f.data.rows = subaccountIndex ? [row(), position] : [position]
          const both = { tp: short ? '48000' : '52000', sl: short ? '52000' : '48000' }
          const empty = { tp: null, sl: null }
          if (change !== 'add')
            f.data.account = collection(trader, {
              short,
              percent: change !== 'edit',
              tp: change !== 'remove single',
            })
          const body = {
            authority,
            symbol: 'BTC',
            subaccountIndex,
            sequence: '7',
            positionLots: short ? '-100' : '100',
            rentLamports: change === 'add' ? '26000000' : '0',
            before:
              change === 'add'
                ? empty
                : change === 'remove single'
                  ? { tp: short ? both.tp : null, sl: short ? null : both.sl }
                  : both,
            after: change.startsWith('remove')
              ? empty
              : change === 'clear SL'
                ? { ...both, sl: null }
                : change === 'clear TP'
                  ? { ...both, tp: null }
                  : change === 'edit'
                    ? { ...both, tp: short ? '47000' : '53000' }
                    : both,
          }
          await f.post({ ...body, sequence: '8' }, 'exits', 409)
          await f.post({ ...body, before: change === 'add' ? both : empty }, 'exits', 409)
          const quote = await f.app.request('/accounts/' + authority + '/exit-setup/' + subaccountIndex)
          assert.deepEqual(await quote.json(), {
            account: { authority, traderPdaIndex: 0, traderSubaccountIndex: subaccountIndex },
            rentLamports: body.rentLamports,
          })
          await f.post({ ...body, rentLamports: '1' }, 'exits', 409)
          const built = await f.post(body, 'exits')
          assert.deepEqual(built.exits, body)
          const ixs = decode(built.unsignedTransaction)
          assert.equal(f.sims.at(-1), built.unsignedTransaction)
          assert.equal(ixs.length, change.startsWith('remove') ? 1 : 2)
          if (change !== 'add') {
            assert.equal(ixs[0].keys[3], trader)
            const cancel = getCancelConditionalOrderDecoder().decode(ixs[0].data)
            assert.equal(cancel.conditionalOrderIndex, 1)
            assert.ok(cancel.disableFirst && cancel.disableSecond)
          } else
            assert.deepEqual(ixs[0].data.subarray(0, 8), disc('global:create_conditional_orders_account'))
          if (!change.startsWith('remove')) {
            assert.equal(ixs[1].program, flight.FLIGHT_PROGRAM_ADDRESS)
            assert.equal(ixs[1].keys[10], trader)
            const ix = getPlacePositionConditionalOrderDecoder().decode(ixs[1].data.subarray(8))
            assert.equal(ix.sizePercent, 100)
            assert.equal(ix.sizeBaseLots, null)
            const tp = short ? ix.lessTriggerOrder : ix.greaterTriggerOrder,
              sl = short ? ix.greaterTriggerOrder : ix.lessTriggerOrder
            assert.equal(sl?.triggerPrice, body.after.sl ? BigInt(body.after.sl) * 10n : undefined)
            assert.equal(tp?.triggerPrice, body.after.tp ? BigInt(body.after.tp) * 10n : undefined)
          }
        },
      )
    }
test('position exits reject stale marks, wrong sides, wrong quantities and attached or partial orders', async (t) => {
  const f = await fixture(t)
  f.data.rows = [exposed(100)]
  const body = {
    authority,
    symbol: 'BTC',
    subaccountIndex: 0,
    sequence: '7',
    positionLots: '100',
    rentLamports: '26000000',
    before: { tp: null, sl: null },
    after: { tp: '52000', sl: '48000' },
  }
  await f.post({ ...body, positionLots: '99' }, 'exits', 409)
  for (const o of [{ parent: true }, { size: 200 }, { filled: 10 }]) {
    f.data.account = collection(await target(f), o)
    await f.post(body, 'exits', 409)
  }
  f.data.account = null
  f.data.age = 20000
  await f.post(body, 'exits', 503)
  f.data.age = 0
  await f.post({ ...body, after: { tp: '49000', sl: null } }, 'exits', 422)
  assert.equal(f.sims.length, 0)
})
