import { z } from 'zod'
import { address, createSolanaRpc, isSolanaError } from '@solana/kit'
import {
  buildCancelConditionalOrderIx,
  Direction,
  getCreateConditionalOrdersAccountDecoder,
  executionPriceFromSlippageBps,
  getPhoenixConditionalOrdersAddress,
  Side,
  StopLossOrderKind,
  ticks,
  type MarketAddress,
  type TriggerOrderParamsInput,
} from '@ellipsis-labs/rise'
import { check, IntentError, type snapshot } from './accounts.js'
import { collectionState, collectionBytes } from './conditional-state.js'
import { decimal } from './profile-data.js'
import { verifiedMark } from './protection.js'
import { exitSlippageBps, sdkAuthority, sdkSymbol, sdkInstructionBuilderResponse } from './sdk.js'
import type { PhoenixUpstream } from './upstream.js'

const price = z
  .string()
  .max(40)
  .regex(/^\d+(?:\.\d{1,18})?$/)
  .nullable()
const levels = z.object({ tp: price, sl: price }).strict()
export const exitRequest = z
  .object({
    authority: z.string().min(32).max(44),
    symbol: z.string().regex(/^[A-Z0-9._-]{1,32}$/),
    subaccountIndex: z.number().int().min(0).max(255),
    sequence: z.string().regex(/^\d{1,20}$/),
    positionLots: z.string().regex(/^-?[1-9]\d{0,19}$/),
    rentLamports: z.string().regex(/^(0|[1-9]\d{0,19})$/),
    before: levels,
    after: levels,
  })
  .strict()

async function setup(up: PhoenixUpstream, owner: string, subaccountIndex: number, slot: number | null) {
  const start = Date.now()
  let stage = 'address'
  try {
    const client = up.getSdkClient()
    const authority = sdkAuthority(owner)
    const account = { authority, traderPdaIndex: 0, traderSubaccountIndex: subaccountIndex }
    const trader = await client.pda.getTraderAddress({ authority, traderPdaIndex: 0, subaccountIndex })
    const collection = await getPhoenixConditionalOrdersAddress({ traderAccount: trader })
    const rpc = createSolanaRpc(up.config.rpcUrl)
    stage = 'collection'
    const current = await collectionState(rpc, trader, collection, slot)
    stage = 'create'
    const create = current ? undefined : await client.ixs.buildCreateConditionalOrdersAccount(account)
    let rentLamports = '0'
    if (create) {
      const capacity = getCreateConditionalOrdersAccountDecoder().decode(create.data)
      stage = 'rent'
      const rent = await rpc.getMinimumBalanceForRentExemption(BigInt(collectionBytes(capacity))).send()
      check(rent > 0n, 'RENT_UNAVAILABLE', 503)
      rentLamports = String(rent)
    }
    return { account, trader, collection, current, create, rentLamports }
  } catch (error) {
    // Never log the wallet, RPC URL, payload, or provider error text.
    console.warn('[phoenix] exit setup failed', {
      stage, subaccountIndex, slot, elapsedMs: Date.now() - start,
      cause: error instanceof IntentError ? error.code : isSolanaError(error) ? error.context.__code : 'UPSTREAM',
    })
    if (error instanceof IntentError) throw error
    throw new IntentError('EXIT_SETUP_' + stage.toUpperCase() + '_UNAVAILABLE', 503)
  }
}

export async function exitSetup(up: PhoenixUpstream, authority: string, index: number) {
  const { rentLamports, account } = await setup(up, authority, index, null)
  return { rentLamports, account }
}

export async function positionExits(
  up: PhoenixUpstream,
  state: ReturnType<typeof snapshot>,
  input: z.infer<typeof exitRequest>,
) {
  const { subaccountIndex, sequence, positionLots, before, after } = input
  const authority = sdkAuthority(input.authority),
    symbol = sdkSymbol(input.symbol)
  const child = state.accounts.find((a) => a.subaccountIndex === subaccountIndex)
  const positions = child?.positions.filter((p) => p.symbol === symbol)
  check(
    state.authority === authority &&
      state.traderPdaIndex === 0 &&
      state.status === 'ready' &&
      child &&
      positions?.length === 1 &&
      String(positions[0].positionSequenceNumber) === sequence &&
      String(positions[0].basePositionLots) === positionLots,
    'POSITION_CHANGED',
    409,
  )
  // Legacy stop-loss accounts and attached limit exits have separate identities.
  for (const p of [...positions, ...(child.triggers ?? []).filter((t) => t.symbol === symbol)]) {
    check(!p.takeProfitTriggers?.length && !p.stopLossTriggers?.length, 'EXIT_CONFLICT', 409)
  }
  const client = up.getSdkClient()
  await client.exchange.ready()
  const market = client.exchange.market(symbol)
  check(market, 'UNKNOWN_MARKET')
  const { account, trader, collection, current, create, rentLamports } = await setup(
    up,
    authority,
    subaccountIndex,
    state.slot,
  )
  const active = current?.activeOrderIndices.filter((i) => current.orders[i].assetId === market.assetId) ?? []
  check(active.length <= 1, 'EXIT_CONFLICT', 409)
  const index = active[0],
    prior = current?.orders[index]
  const long = BigInt(positionLots) > 0n
  const side = long ? Side.Ask : Side.Bid
  const size = long ? BigInt(positionLots) : -BigInt(positionLots)
  if (prior) {
    check(
      !prior.orderId &&
        (prior.usePercent
          ? prior.percent === 100
          : prior.maxSize === size && prior.fillableSize === size && prior.filledSize === 0n),
      'EXIT_CONFLICT',
      409,
    )
  }
  check(
    Number.isSafeInteger(market.tickSize) &&
      market.tickSize > 0 &&
      Number.isInteger(market.baseLotsDecimals) &&
      Math.abs(market.baseLotsDecimals) <= 12,
    'MARKET_PRECISION',
  )
  const unit = BigInt(market.tickSize) * 10n ** BigInt(12 + market.baseLotsDecimals)
  const mark =
    after.tp || after.sl
      ? decimal(verifiedMark(await up.getProtectionMark(symbol), symbol, state.head))
      : null
  let changed = false
  function leg(greater: boolean): TriggerOrderParamsInput | null {
    const kind = greater === long ? 'tp' : 'sl'
    const old = greater ? prior?.greaterTriggerOrder : prior?.lessTriggerOrder
    const was = before[kind],
      next = after[kind]
    const direction = greater ? Direction.GreaterThan : Direction.LessThan
    if (old?.isActive) {
      check(
        old.tradeSide === side &&
          old.executionDirection === direction &&
          String(old.positionSequenceNumber) === sequence &&
          old.orderKind === StopLossOrderKind.IOC &&
          was !== null &&
          decimal(was) === old.triggerPrice * unit,
        'EXITS_CHANGED',
        409,
      )
    } else check(was === null, 'EXITS_CHANGED', 409)
    if (next === null) {
      if (was !== null) changed = true
      return null
    }
    const value = decimal(next)
    check(value > 0n && value % unit === 0n && value / unit <= BigInt(Number.MAX_SAFE_INTEGER), 'OFF_TICK')
    check(mark !== null && (greater ? value > mark : value < mark), 'EXIT_MARK')
    const triggerPrice = ticks(value / unit)
    const keep = old?.isActive && old.triggerPrice === triggerPrice
    if (!keep) changed = true
    const executionPrice = keep
      ? old.executionPrice
      : executionPriceFromSlippageBps(triggerPrice, side, exitSlippageBps[kind])
    check(executionPrice > 0n, 'PRICE_RANGE')
    return {
      triggerDirection: direction,
      tradeSide: side,
      orderKind: StopLossOrderKind.IOC,
      triggerPrice,
      executionPrice,
    }
  }
  const greaterTriggerOrder = leg(true),
    lessTriggerOrder = leg(false)
  check(changed, 'EXITS_UNCHANGED')
  check(input.rentLamports === rentLamports, 'RENT_CHANGED', 409)
  const instructions = []
  // Replace the verified bracket atomically. No intermediate unprotected transaction.
  if (prior)
    instructions.push(
      buildCancelConditionalOrderIx({
        traderAccount: trader,
        traderWallet: authority,
        orderbook: address(market.marketPubkey) as MarketAddress,
        traderConditionalOrders: collection,
        conditionalOrderIndex: index,
        disableFirst: true,
        disableSecond: true,
      }),
    )
  if (greaterTriggerOrder || lessTriggerOrder) {
    if (create) instructions.push(create)
    instructions.push(
      await client.ixs.buildPlacePositionConditionalOrder({
        ...account,
        symbol,
        sizePercent: 100,
        greaterTriggerOrder,
        lessTriggerOrder,
      }),
    )
  }
  return {
    account,
    exits: input,
    evidence: undefined,
    ...sdkInstructionBuilderResponse('exits', 'rise', instructions),
  }
}
