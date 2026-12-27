import {
  computeProjectedLiquidation,
  normalizeMarketParams,
  buildReallocTraderIx,
  MarginType,
  quoteLots,
  Side,
  baseLots,
  ticks,
  getCreateConditionalOrdersAccountDecoder,
  getPhoenixConditionalOrdersAddress,
  PHOENIX_PROGRAM_ADDRESS,
  flight,
  type ExchangeMarketSnapshot,
  type OrderbookView,
} from '@ellipsis-labs/rise'
import { createSolanaRpc } from '@solana/kit'
import { entry, triggerOrders } from './protection.js'
import { collectionBytes, checkCapacity, collectionState, type Evidence } from './conditional-state.js'
import { z } from 'zod'
import { type Account, check, fresh, registeredBuilder, type snapshot } from './accounts.js'
import { parseUsdcAmountAtomic } from './request.js'
import { sdkAuthority, sdkSymbol, serializeSdkInstruction, sdkInstructionBuilderResponse } from './sdk.js'
import type { PhoenixUpstream, ProtectionMark } from './upstream.js'

const dollars = z
  .string()
  .max(20)
  .refine((v) => {
    const a = parseUsdcAmountAtomic(v)
    return a !== null && a <= BigInt(Number.MAX_SAFE_INTEGER)
  })
const marketPrice = z
  .string()
  .max(40)
  .regex(/^\d+(?:\.\d{1,18})?$/)
  .refine((v) => Number(v) > 0)
const index = z.number().int().min(0).max(255)
export const intentSchema = z
  .object({
    authority: z.string(),
    symbol: z.string().regex(/^[A-Z0-9._-]{1,32}$/),
    side: z.enum(['long', 'short']),
    orderType: z.enum(['market', 'limit']),
    marginMode: z.enum(['cross', 'isolated']),
    subaccountIndex: index.optional(),
    marginUsdc: dollars.optional(),
    leverage: z.number().positive().optional(),
    notionalUsd: dollars.optional(),
    limitPrice: marketPrice.optional(),
    slippageBps: z.number().int().min(0).max(9999).optional(),
    close: z
      .object({
        lots: z.number().int().positive().safe(),
        positionLots: z.string().regex(/^-?[1-9]\d{0,15}$/),
        sequence: z.string().regex(/^\d{1,20}$/),
      })
      .strict()
      .optional(),
    reduceOnly: z.boolean().default(false),
    takeProfit: marketPrice.optional(),
    stopLoss: marketPrice.optional(),
  })
  .strict()
export type Intent = z.infer<typeof intentSchema>
type State = ReturnType<typeof snapshot>

export function idle(a: Account) {
  return (
    !a.positions.length &&
    !a.orders.length &&
    !a.triggers.length &&
    !a.splines.length &&
    !a.escrowRequests?.length &&
    !a.spotCollaterals?.some((c) => Number(c.balance) !== 0) &&
    !Number(a.margin?.lockedDepositRemaining?.ui ?? 0) &&
    !a.marginError &&
    a.initialMarginUsd === 0
  )
}
export function selectAccount(accounts: Account[], i: Intent) {
  const cross = accounts.find((a) => a.subaccountIndex === 0)
  check(cross, 'NO_CROSS')
  if (i.marginMode === 'cross') {
    check(!i.subaccountIndex, 'ACCOUNT_MODE_MISMATCH')
    return { index: 0, current: cross, cross }
  }
  if (i.subaccountIndex !== undefined) {
    const current = accounts.find((a) => a.subaccountIndex === i.subaccountIndex)
    check(
      current && current.subaccountIndex > 0 && current.positions.some((p) => p.symbol === i.symbol),
      'POSITION_NOT_FOUND',
    )
    check(i.reduceOnly, 'USE_MARGIN_TRANSFER_OR_CLOSE')
    return { index: current.subaccountIndex, current, cross }
  }
  check(!i.reduceOnly, 'MISSING_POSITION_ACCOUNT')
  const free = accounts.find(
    (a) => a.subaccountIndex > 0 && idle(a) && a.depositedUsdc === 0 && a.equityUsd === 0,
  )
  let n = 1
  while (accounts.some((a) => a.subaccountIndex === n)) n++
  check(free || n <= 255, 'NO_FREE_SUBACCOUNT')
  return { index: free?.subaccountIndex ?? n, current: free, cross }
}

// Scenario for a newly funded child, assuming one fill at the reference price.
// There are no other positions, resting orders, funding or spot collateral.
function isolatedLiquidation(m: ExchangeMarketSnapshot, signedLots: number, ref: number, collateral: number) {
  const risk = m.riskFactors
  if (!risk) return null
  const tickUsd = m.tickSize * 10 ** (m.baseLotsDecimals - 6)
  const ticks = Math.round(ref / tickUsd)
  const bps = (raw: number | undefined, percent: number) => String(raw ?? Math.round(percent * 100))
  const params = normalizeMarketParams({
    symbol: m.symbol,
    assetId: m.assetId,
    tickSize: String(m.tickSize),
    baseLotDecimals: m.baseLotsDecimals,
    markPriceTicks: String(ticks),
    leverageTiers: m.leverageTiers.map((t) => ({
      upperBoundSize: String(t.maxSizeBaseLots),
      maxLeverage: String(t.maxLeverage),
      limitOrderRiskFactorBps: String(t.limitOrderRiskFactor),
    })),
    riskFactors: {
      maintenanceMarginFactorBps: bps(risk.maintenanceBps, risk.maintenance),
      backstopMarginFactorBps: bps(risk.backstopBps, risk.backstop),
      highRiskMarginFactorBps: bps(risk.highRiskBps, risk.highRisk),
    },
    cancelOrderRiskFactorBps: bps(risk.cancelOrderBps, risk.cancelOrder),
    upnlRiskFactor: bps(risk.upnlBps, risk.upnl),
    upnlRiskFactorForWithdrawals: bps(risk.upnlForWithdrawalsBps, risk.upnlForWithdrawals),
    isolatedOnly: m.isolatedOnly,
  })
  const result = computeProjectedLiquidation(
    {
      basePositionLots: BigInt(signedLots),
      virtualQuotePositionLots: -BigInt(signedLots) * BigInt(ticks) * BigInt(m.tickSize),
      collateralBalanceQuoteLots: BigInt(Math.floor(collateral * 1e6)),
      visibleOrders: [],
      limitOrderState: {
        totalNonReduceOnlyAskBaseLots: 0n,
        totalReduceOnlyAskBaseLots: 0n,
        totalNonReduceOnlyBidBaseLots: 0n,
        totalReduceOnlyBidBaseLots: 0n,
        lowestAsk: 0n,
        highestBid: 0n,
      },
      portfolioUnsettledFundingQuoteLots: 0n,
      portfolioDiscountedUnrealizedPnlQuoteLots: 0n,
      portfolioMaintenanceMarginQuoteLots: 0n,
      targetDiscountedUnrealizedPnlQuoteLots: 0n,
      targetMaintenanceMarginQuoteLots: 0n,
    },
    params,
  )
  return result.liquidationPriceTicks === null ? null : Number(result.liquidationPriceTicks) * tickUsd
}

// Mirrors Rise 0.16.2 getLeverageConstant / interpolateU64 (internal).
export function leverageAt(tiers: ExchangeMarketSnapshot['leverageTiers'], lots: number) {
  const idx = tiers.findIndex((t) => t.maxSizeBaseLots >= BigInt(lots))
  if (idx < 0) return 1
  const hi = tiers[idx]
  if (idx === 0) return hi.maxLeverage
  const lo = tiers[idx - 1]
  const ratio = (lots - Number(lo.maxSizeBaseLots)) / Number(hi.maxSizeBaseLots - lo.maxSizeBaseLots)
  return Math.trunc(lo.maxLeverage + ratio * (hi.maxLeverage - lo.maxLeverage))
}

// Equivalent to Rise buildTransferCollateralFlow for a cross-to-child transfer.
export async function fundChild(
  client: ReturnType<PhoenixUpstream['getSdkClient']>,
  authority: ReturnType<typeof sdkAuthority>,
  n: number,
  amount: bigint,
) {
  const traderAccount = await client.pda.getTraderAddress({
    authority,
    traderPdaIndex: 0,
    subaccountIndex: n,
  })
  return [
    buildReallocTraderIx({ payer: authority, trader: authority, traderAccount }),
    await client.ixs.buildTransferCollateral({
      authority,
      traderPdaIndex: 0,
      srcSubaccountIndex: 0,
      dstSubaccountIndex: n,
      amount,
    }),
  ]
}

export function preview(...args: Parameters<typeof priceOrder>) {
  return priceOrder(...args).preview
}

function priceOrder(
  state: State,
  i: Intent,
  market: ExchangeMarketSnapshot,
  book: OrderbookView,
  feeBps: number,
  mark?: ProtectionMark,
) {
  const { index, current, cross } = selectAccount(state.accounts, i)
  check(state.authority === i.authority, 'AUTHORITY_MISMATCH')
  const isolated = index !== 0,
    buy = i.side === 'long',
    limit = i.orderType === 'limit'
  check(
    market.symbol === i.symbol && book.symbol === i.symbol && market.marketStatus === 'active',
    'MARKET_UNAVAILABLE',
  )
  check(!market.isolatedOnly || isolated || i.reduceOnly, 'ISOLATED_ONLY')
  fresh(book.slot, state.head)
  check(
    (limit && i.limitPrice && i.slippageBps === undefined) ||
      (!limit && !i.limitPrice && i.slippageBps !== undefined),
    'PRICE_INPUT',
  )
  const decimals = market.baseLotsDecimals,
    tick = market.tickSize
  check(
    Number.isSafeInteger(tick) && tick > 0 && Number.isInteger(decimals) && Math.abs(decimals) <= 12,
    'MARKET_PRECISION',
  )
  const scale = 10 ** decimals
  const levels = buy ? book.asks : book.bids
  const top = levels[0]?.[0]
  check(top > 0 && Number.isFinite(top), 'NO_QUOTE')
  const reference = limit ? Number(i.limitPrice) : top
  const pricing = entry(i, market, top)
  const price = Number(pricing.priceUsd)
  const existing = current?.positions.find((p) => p.symbol === i.symbol)
  let lots: number,
    allocation = 0
  if (i.close) check(i.reduceOnly && !limit && !i.takeProfit && !i.stopLoss, 'INVALID_CLOSE')
  if (i.reduceOnly) {
    check(
      existing &&
        Number(existing.basePositionLots) * (buy ? 1 : -1) < 0 &&
        !i.marginUsdc &&
        !i.leverage &&
        !i.notionalUsd,
      'INVALID_CLOSE',
    )
    lots = Math.abs(Number(existing.basePositionLots))
    if (i.close) {
      check(
        Number.isSafeInteger(lots) &&
          i.close.positionLots === String(existing.basePositionLots) &&
          i.close.sequence === String(existing.positionSequenceNumber) &&
          i.close.lots <= lots,
        'POSITION_CHANGED',
        409,
      )
      lots = i.close.lots
    }
  } else {
    check(state.status === 'ready', 'RESTRICTED')
    const caps = state.capabilities.capabilities
    const access = limit ? caps.placeLimitOrder : caps.placeMarketOrder
    check(
      (access.immediate || access.viaColdActivation) &&
        (caps.riskIncreasingTrade.immediate || caps.riskIncreasingTrade.viaColdActivation),
      'RESTRICTED',
    )
    check(cross.exposureUsd !== null && cross.equityUsd !== null, 'MISSING_MARGIN')
    if (isolated) {
      check(i.marginUsdc && i.leverage && i.leverage >= 1 && !i.notionalUsd, 'ISOLATED_SIZE')
      allocation = Number(i.marginUsdc)
    } else check(i.notionalUsd && !i.leverage && !i.marginUsdc, 'CROSS_SIZE')
    lots = pricing.lots()
  }
  check(Number.isSafeInteger(lots) && lots > 0, 'BELOW_ONE_LOT')
  const quantity = lots / scale,
    notional = quantity * reference
  const crossing = buy ? price >= top : price <= top
  if (!limit)
    check(
      levels.filter(([p]) => (buy ? p <= price : p >= price)).reduce((a, [, q]) => a + q, 0) >= quantity,
      'INSUFFICIENT_DEPTH',
    )
  const protection =
    i.takeProfit || i.stopLoss
      ? pricing.protection(index, lots, current, !limit || crossing, state.head, mark)
      : ('none' as const)
  if (protection !== 'none') {
    check(
      Number.isSafeInteger(market.assetId) && market.assetId >= 0 && market.assetId <= 0xffffffff,
      'MARKET_UNAVAILABLE',
    )
    check(
      Number.isFinite(market.makerFee) &&
        Number.isFinite(market.takerFee) &&
        Number.isInteger(feeBps) &&
        feeBps <= 10000,
      'FEES_UNAVAILABLE',
    )
    check(
      levels.every(([p, q]) => Number.isFinite(q) && q > 0 && Number.isFinite(p) && p > 0),
      'NO_QUOTE',
    )
  }
  const maxNotional = quantity * Math.max(price, reference, top)
  const exchangeFeeUsd = notional * (crossing ? market.takerFee : market.makerFee)
  const builderFeeUsd = (notional * feeBps) / 10000
  const reserve = maxNotional * (Math.max(0, market.takerFee, market.makerFee) + feeBps / 10000)
  check(Number.isFinite(reserve) && feeBps >= 0, 'FEES_UNAVAILABLE')
  const sameSymbolOrders = current?.orders.filter((o) => o.symbol === i.symbol).flatMap((o) => o.orders) ?? []
  const prior =
    Math.abs(Number(existing?.basePositionLots ?? 0)) +
    sameSymbolOrders.reduce((n, o) => n + Math.abs(Number(o.sizeRemainingLots)), 0)
  check(Number.isSafeInteger(prior + lots), 'INVALID_EXPOSURE')
  const cap = leverageAt(market.leverageTiers, prior + lots)
  const required = cap > 0 ? maxNotional / cap : null
  if (!i.reduceOnly) {
    check(
      market.leverageTiers.length && required !== null && (!isolated || i.leverage! <= cap),
      'LEVERAGE_TIER',
    )
    check(
      cross.availableMarginUsd !== null &&
        cross.availableMarginUsd >= (isolated ? allocation : required + reserve),
      'INSUFFICIENT_MARGIN',
    )
    if (isolated)
      check(
        cross.withdrawableUsdc !== null &&
          allocation <= cross.withdrawableUsdc &&
          required + reserve <= allocation,
        'INSUFFICIENT_ALLOCATION',
      )
  }
  const projectedEquity = (isolated ? allocation : (cross.equityUsd ?? 0)) - reserve
  const projectedExposure = isolated
    ? notional
    : cross.exposureUsd === null
      ? null
      : cross.exposureUsd -
        (Math.abs(Number(existing?.basePositionLots ?? 0)) / scale) * reference +
        (Math.abs(Number(existing?.basePositionLots ?? 0) + (buy ? lots : -lots)) / scale) * reference
  const preview = {
    index,
    create: !current,
    quantity,
    ...(i.close ? { close: i.close, reduceOnly: true, closePriceTicks: pricing.priceTicks } : {}),
    price,
    allocation,
    notional,
    protection,
    currentLiquidationPrice: i.reduceOnly
      ? Number(current?.margin?.positions[i.symbol]?.liquidationPrice?.ui) > 0
        ? Number(current?.margin?.positions[i.symbol]?.liquidationPrice.ui)
        : null
      : null,
    projectedLiquidationPrice:
      isolated && !i.reduceOnly
        ? isolatedLiquidation(market, buy ? lots : -lots, reference, projectedEquity)
        : null,
    projectedGrossLeverage:
      !i.reduceOnly && projectedEquity > 0 && projectedExposure !== null
        ? projectedExposure / projectedEquity
        : null,
    projectedFreeMarginUsd:
      i.reduceOnly || required === null
        ? null
        : (isolated ? allocation : cross.availableMarginUsd!) - required - reserve,
    exchangeFeeUsd,
    builderFeeUsd,
    totalFeeUsd: exchangeFeeUsd + builderFeeUsd,
    settlement: limit ? (crossing ? 'direct_then_pending_if_resting' : 'pending') : 'direct',
  }
  return { preview, lots, priceTicks: pricing.priceTicks }
}

export async function order(up: PhoenixUpstream, state: State, i: Intent, loadBuilder = registeredBuilder) {
  const client = up.getSdkClient(),
    authority = sdkAuthority(i.authority),
    symbol = sdkSymbol(i.symbol)
  await client.exchange.ready()
  const [book, builder] = await Promise.all([client.api.orderbook().getOrderbook(symbol), loadBuilder(up)])
  const market = client.exchange.market(symbol)
  check(market, 'UNKNOWN_MARKET')
  const active =
    i.orderType === 'market' ||
    (i.side === 'long'
      ? Number(i.limitPrice) >= book.asks[0]?.[0]
      : Number(i.limitPrice) <= book.bids[0]?.[0])
  const mark = (i.takeProfit || i.stopLoss) && active ? await up.getProtectionMark(symbol) : undefined
  const { preview: p, lots, priceTicks } = priceOrder(state, i, market, book, builder.feeBps, mark)
  const account = { authority, traderPdaIndex: 0, traderSubaccountIndex: p.index }
  const trader = await client.pda.getTraderAddress({ authority, traderPdaIndex: 0, subaccountIndex: p.index })
  const plan = p.protection
  let evidence: Evidence | undefined
  let createCollection = false,
    collectionRentLamports = '0'
  let createIx: Awaited<ReturnType<typeof client.ixs.buildCreateConditionalOrdersAccount>> | undefined
  if (plan !== 'none') {
    const collection = await getPhoenixConditionalOrdersAddress({ traderAccount: trader })
    const rpc = createSolanaRpc(up.config.rpcUrl)
    const c = await collectionState(rpc, trader, collection, state.slot)
    const priorIds = checkCapacity(
      c,
      plan,
      state.accounts.find((a) => a.subaccountIndex === p.index),
    )
    evidence = { plan, trader, collection, priorIds }
    createCollection = !c
    if (createCollection) {
      const create = await client.ixs.buildCreateConditionalOrdersAccount(account)
      // Quote rent for the capacity actually selected by Rise.
      const capacity = getCreateConditionalOrdersAccountDecoder().decode(create.data)
      const [rent, payer] = await Promise.all([
        rpc.getMinimumBalanceForRentExemption(BigInt(collectionBytes(capacity))).send(),
        rpc.getBalance(authority, { commitment: 'confirmed', minContextSlot: BigInt(state.slot) }).send(),
      ])
      fresh(Number(payer.context.slot), state.head)
      check(rent > 0n && payer.value > rent, 'INSUFFICIENT_RENT')
      collectionRentLamports = String(rent)
      createIx = create
    }
  }

  // Pin the exact account and integer grid reviewed above. Do not let the
  // SDK auto-allocate an unrelated child or derive a new limit from mid.
  const params = {
    authority,
    pdaIndex: 0,
    subaccountIndex: p.index,
    symbol,
    side: i.side === 'long' ? Side.Bid : Side.Ask,
    marginType: p.index ? MarginType.Isolated : MarginType.Cross,
    numBaseLots: baseLots(BigInt(lots)),
    isReduceOnly: i.reduceOnly,
    registerIfMissing: p.create,
    syncParentToChild: !!p.allocation,
    transferAmount: p.allocation ? parseUsdcAmountAtomic(i.marginUsdc!)! : undefined,
    skipTransferToParent: !i.reduceOnly,
  }
  const priceInTicks = ticks(BigInt(priceTicks))
  const marketParams = {
    ...params,
    priceInTicksLimit: priceInTicks,
    // Rise's close-and-sweep helper otherwise defaults to zero minimums.
    // Keep the original IOC floor for the requested portion, including 25% closes.
    minBaseLotsToFill: params.numBaseLots,
    minQuoteLotsToFill: quoteLots(1n),
  }
  const flow =
    i.orderType === 'market'
      ? i.reduceOnly && p.index
        ? await client.ixs.buildCloseAndSweepIsolatedSubaccount({
            authority,
            subaccountIndex: p.index,
            close: marketParams,
          })
        : await client.ixs.buildPlaceMarketOrderFlow(marketParams)
      : plan === 'none'
        ? await client.ixs.buildPlaceLimitOrderFlow({ ...params, priceInTicks })
        : await client.ixs.buildPlaceLimitOrderWithConditionalsFlow({
            ...params,
            priceInTicks,
            ...triggerOrders(plan),
            // Collection creation is already quoted from its exact encoded capacity.
            createConditionalOrdersAccount: false,
          })
  check(
    flow.subaccountIndex === p.index &&
      Boolean('registerTrader' in flow.named && flow.named.registerTrader) === p.create,
    'POSITION_CHANGED',
    409,
  )
  const instructions = [...flow.instructions]
  // Rise wraps only the placement. Validate the instructions that actually
  // go on the wire, independent of the number of native setup/sweep steps.
  const orders = instructions.filter((ix) => ix.programAddress !== PHOENIX_PROGRAM_ADDRESS)
  check(orders.length === 1, 'FLIGHT_ATTRIBUTION_UNVERIFIED', 503)
  if (createIx) instructions.splice(instructions.indexOf(orders[0]), 0, createIx)
  if (plan !== 'none' && i.orderType === 'market') {
    // A market entry must fill the whole reviewed size before protection can be
    // placed. Keep the fixed-size conditional in the same transaction.
    const exit = await client.ixs.buildPlacePositionConditionalOrder({
      ...account,
      symbol,
      ...triggerOrders(plan),
      sizeBaseLots: params.numBaseLots,
    })
    orders.push(exit)
    instructions.push(exit)
  }
  // Flight owner proxy prefix (6 accounts) followed by Phoenix inner accounts.
  // Conditional orders append wallet, collection and system program after the spline.
  for (const ix of orders) {
    const row = serializeSdkInstruction(ix)
    const keys = row.keys.map((k) => k.pubkey)
    check(
      row.programId === flight.FLIGHT_PROGRAM_ADDRESS &&
        keys[1] === PHOENIX_PROGRAM_ADDRESS &&
        keys[2] === builder.authority &&
        keys[3] === builder.trader &&
        keys[5] === authority &&
        keys[10] === trader &&
        (!evidence ||
          (keys.at(ix === orders.at(-1) ? -5 : -2) === market.marketPubkey &&
            (ix !== orders.at(-1) || keys.at(-2) === evidence.collection))),
      'FLIGHT_ATTRIBUTION_UNVERIFIED',
      503,
    )
  }
  const details = evidence
    ? {
        ...p,
        protection: {
          ...evidence.plan,
          trader,
          collection: evidence.collection,
          feePayer: authority,
          createCollection,
          collectionRentLamports,
        },
      }
    : p
  return {
    account,
    preview: details,
    builder,
    evidence,
    ...sdkInstructionBuilderResponse('order', 'flight', instructions),
  }
}
