import {
  DISCRIMINANTS,
  flight,
  getTransferCollateralDecoder,
  PHOENIX_PROGRAM_ADDRESS,
} from '@ellipsis-labs/rise'
import { createSolanaRpc, getBase58Encoder, signature } from '@solana/kit'
import { fillId, flowId, type Fill, type Flow } from './profile-data.js'
import { sdkAuthority } from './sdk.js'
import type { PhoenixUpstream } from './upstream.js'

type Instruction = { programId: string; accounts: readonly string[]; data: string }
const bytes = (ix: Instruction) => Buffer.from(getBase58Encoder().encode(ix.data))
function starts(data: Buffer, prefix: Uint8Array) {
  return data.subarray(0, prefix.length).equals(prefix)
}
const placements = new Map([
  ['PlaceMarketOrder', DISCRIMINANTS.PLACE_MARKET_ORDER],
  ['PlaceLimitOrder', DISCRIMINANTS.PLACE_LIMIT_ORDER],
  ['PlaceLimitOrderWithConditionals', DISCRIMINANTS.PLACE_LIMIT_ORDER_WITH_CONDITIONALS],
  ['PlaceMultiLimitOrder', DISCRIMINANTS.PLACE_MULTI_LIMIT_ORDER],
])

async function transaction(up: PhoenixUpstream, sig: string) {
  const tx = await createSolanaRpc(up.config.rpcUrl)
    .getTransaction(signature(sig), {
      encoding: 'jsonParsed',
      commitment: 'finalized',
      maxSupportedTransactionVersion: 0,
    })
    .send({ abortSignal: AbortSignal.timeout(up.config.requestTimeoutMs) })
  if (!tx || tx.meta?.err !== null || tx.transaction.signatures[0] !== sig || !tx.meta.innerInstructions)
    throw new Error('Transaction unavailable')
  return {
    slot: Number(tx.slot),
    instructions: tx.transaction.message.instructions,
    inner: tx.meta.innerInstructions,
  }
}

export type Debit = {
  id: string
  timestamp: number
  signature: string
  subaccountIndex: number
  symbols: string[]
  fillIds: string[]
  micro: bigint
}

// Bound reads across all time groups in one request. Never look up an order
// intent or use the current builder rate to price a historical execution.
export function flightCosts(up: PhoenixUpstream, authority: string, reasons: Set<string>) {
  const requests = new Map<string, ReturnType<typeof transaction>>()
  const { builderAuthority, builderPdaIndex, builderSubaccountIndex } = up.config
  const trader = (owner: string, traderPdaIndex: number, subaccountIndex: number) =>
    up
      .getRawSdkClient()
      .pda.getTraderAddress({ authority: sdkAuthority(owner), traderPdaIndex, subaccountIndex })
  const attributed = new Set<string>()
  return async (fills: Fill[], flows: Flow[], frontier = -Infinity) => {
    const deferred: Fill[] = []
    // A cumulative scrub is uncertain only from its first unresolved event.
    // Incomplete newest-first evidence can hide any event at or before its frontier.
    let unknownFrom = frontier === -Infinity ? Infinity : -Infinity
    function unresolved(reason: string, time: number) {
      reasons.add(reason)
      unknownFrom = Math.min(unknownFrom, time)
    }
    const debits = new Map<string, Debit>()
    const groups = new Map<string, Fill[]>()
    for (const fill of fills) {
      if (fill.traderPdaIndex !== 0) continue
      // A tie split across pages cannot establish a unique debit or a complete fill group.
      if (fill.timestamp <= frontier) continue
      if (!fill.signature || fill.liquidity !== 'taker' || !placements.has(fill.instructionType)) {
        unresolved('pending_or_unverified', fill.timestamp)
        continue
      }
      const key = [fill.signature, fill.subaccountIndex, fill.instructionIndex].join(':')
      const group = groups.get(key) ?? []
      group.push(fill)
      groups.set(key, group)
    }
    await Promise.all(
      [...groups.values()].map(async (group) => {
        const first = group[0],
          sig = first.signature!
        if (!requests.has(sig)) {
          if (requests.size >= 8) {
            unresolved('rpc_limit', first.timestamp)
            deferred.push(...group)
            return
          }
          requests.set(sig, transaction(up, sig))
        }
        try {
          const [tx, payer, recipient] = await Promise.all([
            requests.get(sig)!,
            trader(authority, 0, first.subaccountIndex),
            trader(builderAuthority, builderPdaIndex, builderSubaccountIndex),
          ])
          const ix = tx.instructions[first.instructionIndex]
          const order = placements.get(first.instructionType)!
          if (
            !ix ||
            !('accounts' in ix) ||
            group.some(
              (f) =>
                f.slot !== tx.slot ||
                f.slotIndex !== first.slotIndex ||
                f.timestamp !== first.timestamp ||
                f.instructionType !== first.instructionType,
            )
          )
            throw new Error('Execution mismatch')
          // An owner-signed placement directly into Phoenix (no proxy) has
          // no direct Flight payment for this taker execution.
          if (
            ix.programId === PHOENIX_PROGRAM_ADDRESS &&
            ix.accounts[4] === payer &&
            ix.accounts[3] === authority &&
            starts(bytes(ix), order)
          )
            return
          const proxy = flight.FLIGHT_DISCRIMINANTS
          if (
            ix.programId !== flight.FLIGHT_PROGRAM_ADDRESS ||
            ix.accounts[1] !== PHOENIX_PROGRAM_ADDRESS ||
            ix.accounts[2] !== builderAuthority ||
            ix.accounts[3] !== recipient ||
            ix.accounts[5] !== authority ||
            recipient === payer ||
            !(
              starts(bytes(ix), proxy.PROXY_INSTRUCTION) ||
              starts(bytes(ix), proxy.PROXY_INSTRUCTION_WITH_FEE_OVERRIDE)
            )
          )
            throw new Error('Proxy mismatch')
          const inner = tx.inner.find((item) => item.index === first.instructionIndex)?.instructions
          const phoenix = (inner ?? []).filter(
            (item): item is typeof item & Instruction =>
              item.programId === PHOENIX_PROGRAM_ADDRESS && 'accounts' in item && item.stackHeight === 2,
          )
          const executed = phoenix.findIndex(
            (item) => item.accounts[4] === payer && starts(bytes(item), order),
          )
          if (executed < 0) throw new Error('Missing placement')
          const transfers = phoenix
            .slice(executed + 1)
            .filter(
              (item) =>
                item.accounts[4] === payer &&
                item.accounts[5] === recipient &&
                starts(bytes(item), DISCRIMINANTS.TRANSFER_COLLATERAL),
            )
          if (transfers.length !== 1) throw new Error('Ambiguous transfer')
          const micro = getTransferCollateralDecoder().decode(bytes(transfers[0]))
          const matches = flows.filter(
            (flow) =>
              flow.category === 'transfer' &&
              flow.symbol === 'USDC' &&
              flow.signature === sig &&
              flow.timestamp === first.timestamp &&
              flow.slot === first.slot &&
              flow.slotIndex === first.slotIndex &&
              flow.traderPdaIndex === 0 &&
              flow.traderSubaccountIndex === first.subaccountIndex &&
              BigInt(flow.amount) === -micro &&
              micro > 0n,
          )
          if (matches.length !== 1) throw new Error('Missing unique debit')
          const id = 'flight:' + flowId(matches[0])
          if (attributed.has(id)) {
            debits.delete(id)
            unresolved('ambiguous_debit', first.timestamp)
            return
          }
          attributed.add(id)
          debits.set(id, {
            id,
            timestamp: first.timestamp,
            signature: sig,
            subaccountIndex: first.subaccountIndex,
            symbols: [...new Set(group.map((f) => f.marketSymbol))].sort(),
            fillIds: group.map(fillId).sort(),
            micro,
          })
        } catch {
          unresolved('unverified_execution', first.timestamp)
        }
      }),
    )
    return { debits: [...debits.values()], deferred, unknownFrom }
  }
}
