import { createHash } from 'node:crypto'
import { getBase58Decoder, getBase58Encoder } from '@solana/kit'
import type { EarnToken, RaydiumPool } from '@myboon/shared/earn'
import type { RaydiumActivity } from '@myboon/shared/raydium/activity'
import { trace, verify, type Call } from './activity-trace.js'

type Item = RaydiumActivity['items'][number]
type Movement = Pick<Item, 'action' | 'amounts'>
const spl = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const token22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const memo = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
const rent = 'SysvarRent111111111111111111111111111111111'
const system = '11111111111111111111111111111111'
const ata = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const metadata = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'
const encoder = getBase58Encoder()
const decoder = getBase58Decoder()
const bytes = (s: string) => Buffer.from(encoder.encode(s))
const pubkey = (data: Buffer, offset: number) => decoder.decode(data.subarray(offset, offset + 32))
const tag = (name: string) => createHash('sha256').update(name).digest().subarray(0, 8)
const matches = (b: Buffer, name: string) => b.subarray(0, 8).equals(tag('event:' + name))
const u128 = (b: Buffer, i: number) => b.readBigUInt64LE(i) + (b.readBigUInt64LE(i + 8) << 64n)

// raydium-clmm 7eb1844, compared to SDK V2 50aba7c. The SDK pads None
// with a zero byte. The program also accepts canonical Borsh Option<bool>.
const instructions = [
  'swap', 'swap_v2', 'swap_router_base_in', 'increase_liquidity', 'increase_liquidity_v2',
  'decrease_liquidity', 'decrease_liquidity_v2', 'open_position', 'open_position_v2',
  'open_position_with_token22_nft', 'close_position',
]
const variants = new Map(instructions.map(name => [tag('global:' + name).toString('hex'), name]))
function baseFlag(data: Buffer, offset: number) {
  if (data[offset] === 0) {
    verify(data.length === offset + 1 || (data.length === offset + 2 && data[offset + 1] === 0))
    return false
  }
  verify(data.length === offset + 2 && data[offset] === 1 && data[offset + 1] <= 1)
  return true
}

function at(accounts: string[], offset: number, ...expected: string[]) {
  verify(expected.every((key, i) => key && accounts[offset + i] === key))
}

function movement(token: EarnToken, raw: bigint, direction: 'paid' | 'received') {
  return { mint: token.address, decimals: token.decimals, amountRaw: raw.toString(), direction }
}

// Only direct successful ordinary SPL transfers corroborate a principal leg.
// Match each once, in execution order. No transaction-wide balance deltas.
function transfers(call: Call, after: number, before: number, vaults?: string[]) {
  const children = call.children.filter(c =>
    c.success && (c.program === spl || c.program === token22) && c.order > after && c.order < before &&
    (!vaults || c.accounts.some(a => vaults.includes(a))))
  let next = 0
  function match(from: string, to: string, authority: string, token: EarnToken, amount: bigint, checked: boolean) {
    verify(from && to && from !== to && authority && amount > 0n)
    const child = children[next++]
    verify(child?.program === spl)
    const data = bytes(child.data)
    if (data[0] === 12) {
      verify(data.length === 10 && data[9] === token.decimals && child.accounts.length === 4)
      at(child.accounts, 0, from, token.address, to, authority)
    } else {
      verify(!checked && data[0] === 3 && data.length === 9 && child.accounts.length === 3)
      at(child.accounts, 0, from, to, authority)
    }
    verify(data.readBigUInt64LE(1) === amount)
  }
  return { match, finish: () => verify(next === children.length) }
}

function verifyAccounts(call: Call, target: string, accounts: string[]) {
  verify(call.writable.has(target) && accounts.every(a => call.writable.has(a)))
  verify(new Set([target, ...accounts]).size === accounts.length + 1)
}

function swapReader(call: Call, pool: RaydiumPool, name: string, ix: Buffer) {
  const a = call.accounts
  const routed = name === 'swap_router_base_in'
  const checked = name !== 'swap'
  if (routed) {
    verify(ix.length === 24)
    at(a, 3, spl, token22, memo)
  } else {
    verify(ix.length === 41 && ix[40] <= 1 && a.length >= (checked ? 14 : 10))
    at(a, 8, spl)
    if (checked) at(a, 9, token22, memo)
  }
  let input = a[1]
  let inputMint = a[2]
  let offset = 6
  return (event: Buffer, eventIndex: number): Movement | undefined => {
    verify(matches(event, 'SwapEvent') && event.length === 221 && event[168] <= 1)
    const target = pubkey(event, 8)
    const forward = event[168] === 1
    const source = pubkey(event, forward ? 72 : 104)
    const destination = pubkey(event, forward ? 104 : 72)
    verify(pubkey(event, 40) === a[0])
    let config: string, inVault: string, outVault: string, mintIn: string, mintOut: string
    if (routed) {
      // swap_router_base_in skips a variable number of tick/bitmap accounts
      // between successive config, pool, output, vaults, mint, observation groups.
      if (offset !== 6) {
        while (offset < a.length && a[offset + 1] !== target) offset++
      }
      verify(input === source && offset + 6 < a.length)
      at(a, offset + 1, target, destination)
      config = a[offset]
      inVault = a[offset + 3]
      outVault = a[offset + 4]
      mintIn = inputMint
      mintOut = a[offset + 5]
      input = destination
      inputMint = mintOut
      offset += 7
    } else {
      at(a, 2, target, source, destination)
      config = a[1]
      inVault = a[5]
      outVault = a[6]
      mintIn = a[11]
      mintOut = a[12]
    }
    if (target !== pool.address) return
    const [paid, received] = forward ? [pool.asset, pool.quote] : [pool.quote, pool.asset]
    verify(config === pool.config)
    verifyAccounts(call, target, [source, destination, inVault, outVault])
    if (checked) verify(mintIn === paid.address && mintOut === received.address)
    verify(event.readBigUInt64LE(144) === 0n && event.readBigUInt64LE(160) === 0n)
    const sent = event.readBigUInt64LE(forward ? 136 : 152)
    const got = event.readBigUInt64LE(forward ? 152 : 136)
    // Swaps emit before transferring. Adjacent hops may reuse the same accounts.
    const legs = transfers(call, call.events[eventIndex].order, call.events[eventIndex + 1]?.order ?? Infinity)
    legs.match(source, inVault, a[0], paid, sent, checked)
    legs.match(outVault, destination, target, received, got, checked)
    legs.finish()
    return { action: 'swap', amounts: [movement(paid, sent, 'paid'), movement(received, got, 'received')] }
  }
}

function liquidityReader(call: Call, pool: RaydiumPool, name: string, ix: Buffer) {
  const a = call.accounts
  const open = name.startsWith('open_')
  const remove = name.startsWith('decrease_')
  const nft22 = name === 'open_position_with_token22_nft'
  const checked = nft22 || name.endsWith('_v2')
  const target = a[open ? (nft22 ? 4 : 5) : remove ? 3 : 2]
  verify(target)
  if (target !== pool.address) return
  const user = open ? (nft22 ? 9 : 10) : remove ? 9 : 7
  const vault = remove ? 5 : user + 2
  let variable = false
  if (open) {
    at(a, vault + 2, rent, system, spl, ata)
    if (!nft22) at(a, 18, metadata)
    if (checked) {
      verify(ix[56] <= 1)
      variable = baseFlag(ix, 57)
      at(a, nft22 ? 17 : 19, token22, pool.asset.address, pool.quote.address)
    } else verify(ix.length === 56)
  } else {
    at(a, 11, spl)
    if (checked) at(a, 12, token22, ...remove ? [memo] : [], pool.asset.address, pool.quote.address)
    if (checked && !remove) variable = baseFlag(ix, 40)
    else verify(ix.length === 40)
  }
  const vaults = [a[vault], a[vault + 1]]
  verifyAccounts(call, target, [a[user], a[user + 1], ...vaults])
  const requested = u128(ix, open ? 24 : 8)
  let previous = call.order
  return (event: Buffer, eventIndex: number, calculation?: Buffer): Movement | undefined => {
    if (open) {
      verify(matches(event, 'CreatePersonalPositionEvent') && event.length === 160)
      verify(pubkey(event, 8) === target && pubkey(event, 40) === a[0] && pubkey(event, 72) === a[1])
      verify(event.subarray(104, 112).equals(ix.subarray(8, 16)))
    } else {
      verify(matches(event, remove ? 'DecreaseLiquidityEvent' : 'IncreaseLiquidityEvent'))
      verify(event.length === (remove ? 128 : 88))
    }
    // Position events follow the principal transfers. Restrict this window
    // to the two pool vaults, excluding reward vaults and NFT instructions.
    const order = call.events[eventIndex].order
    const legs = transfers(call, previous, order, vaults)
    if (eventIndex === call.events.length - 1) transfers(call, order, Infinity, vaults).finish()
    previous = order
    const liquidity = u128(event, open ? 112 : 40)
    verify(liquidity === requested || (requested === 0n && variable))
    const amounts: Item['amounts'] = []
    for (const [i, token] of [pool.asset, pool.quote].entries()) {
      verify(event.readBigUInt64LE(event.length - 16 + i * 8) === 0n)
      const principal = event.readBigUInt64LE((open ? 128 : 56) + i * 8)
      const fees = remove ? event.readBigUInt64LE(72 + i * 8) : 0n
      if (calculation) {
        // A combined payout proves the sum, never the principal/fee split.
        verify(calculation.readBigUInt64LE(44 + i * 8) === principal)
        verify(calculation.readBigUInt64LE(60 + i * 8) === fees)
        verify(calculation.readBigUInt64LE(76 + i * 8) === 0n)
      }
      const total = principal + fees
      if (total > 0n) {
        if (remove) legs.match(a[vault + i], a[user + i], target, token, total, checked)
        else legs.match(a[user + i], a[vault + i], a[0], token, total, checked)
      }
      if (principal > 0n) amounts.push(movement(token, principal, remove ? 'received' : 'paid'))
    }
    legs.finish()
    if (amounts.length) {
      verify(liquidity > 0n)
      return { action: remove ? 'withdrawal' : 'deposit', amounts }
    }
  }
}

function succeeded(call: Call): boolean {
  return !!call.success && (!call.parent || succeeded(call.parent))
}

export function decodeActivity(
  input: unknown, pool: RaydiumPool, kind: 'swaps' | 'liquidity', signature: string, slot: number,
) {
  const ordered: { order: number; item: Item }[] = []
  let partial = false
  try {
    const result = trace(input, signature, slot)
    partial = result.partial
    for (const call of result.calls) {
      if (!succeeded(call)) continue
      try {
        const ix = bytes(call.data)
        const name = variants.get(ix.subarray(0, 8).toString('hex'))
        verify(name)
        if (name === 'close_position') {
          verify(ix.length === 8 && call.events.length === 0)
          continue
        }
        const swap = name.startsWith('swap')
        if (swap !== (kind === 'swaps')) continue
        const read = swap ? swapReader(call, pool, name, ix) : liquidityReader(call, pool, name, ix)
        if (!read) continue
        let records = 0
        let calculation: Buffer | undefined
        for (const [eventIndex, { order, data }] of call.events.entries()) {
          const event = Buffer.from(data, 'base64')
          verify(event.toString('base64') === data)
          if (matches(event, 'LiquidityCalculateEvent')) {
            verify(!swap && !calculation && event.length === 92)
            calculation = event
            continue
          }
          if (matches(event, 'LiquidityChangeEvent')) {
            verify(!swap && event.length === 84 && pubkey(event, 8) === pool.address)
            continue
          }
          records++
          const movement = read(event, eventIndex, calculation)
          calculation = undefined
          // The instruction authority need not own the position. This public
          // scan cannot establish continuous ownership across all positions.
          if (movement) ordered.push({ order, item: {
            signature, path: call.path, eventIndex, slot, time: result.time, ...movement, actor: call.accounts[0],
          } })
        }
        verify(records > 0 && !calculation)
        if (name === 'swap_router_base_in') {
          const targets = call.accounts.filter((key, i) => i >= 7 && key === pool.address)
          const observed = call.events.filter(e => pubkey(Buffer.from(e.data, 'base64'), 8) === pool.address)
          verify(observed.length === targets.length)
        }
      } catch {
        partial = true
      }
    }
  } catch {
    partial = true
  }
  return { partial, items: ordered.sort((a, b) => b.order - a.order).map(row => row.item) }
}
