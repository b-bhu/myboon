import { IDL, bs58, coder, programId } from '@myboon/shared/meteora/dlmm-codec'
import type { MeteoraLiquidityEvent } from '@myboon/shared/meteora/discovery'
import { classifyTransaction } from './liquidity-proof.js'

export function decodePool(account: { owner: string; data: string[] } | null) {
  if (!account || account.owner !== programId) return null
  const bytes = Buffer.from(account.data[0], 'base64')
  const pair = IDL.accounts.find(a => a.name === 'LbPair')!
  if (!bytes.subarray(0, 8).equals(Buffer.from(pair.discriminator))) return null
  const decoded = coder.accounts.decode('lbPair', bytes)
  return { mintX: decoded.tokenXMint.toBase58() as string, mintY: decoded.tokenYMint.toBase58() as string }
}

interface Pool {
  poolAddress: string
  mintX: string
  mintY: string
  decimalsX: number
  decimalsY: number
}

interface Instruction {
  programIdIndex: number
  accounts: number[]
  data: string
  stackHeight?: number
}

interface Transaction {
  slot: number
  blockTime: number | null
  transaction: { signatures: string[]; message: { accountKeys: string[]; instructions: Instruction[] } }
  meta: {
    err: unknown
    loadedAddresses?: { writable: string[]; readonly: string[] }
    innerInstructions: { index: number; instructions: Instruction[] }[] | null
    logMessages: string[] | null
  }
}

function human(raw: bigint, decimals: number) {
  const digits = raw.toString().padStart(decimals + 1, '0')
  if (!decimals) return digits
  return (digits.slice(0, -decimals) + '.' + digits.slice(-decimals)).replace(/\.?0+$/, '')
}

// Anchor emit_cpi! prefixes event data with EVENT_IX_TAG_LE.
const eventTag = Buffer.from('e445a52e51cb9a1d', 'hex')
const instructions = new Map(IDL.instructions.map(ix => [Buffer.from(ix.discriminator).toString('hex'), ix.name]))
interface Frame {
  program: string
  path: string
  instruction: Instruction
  name?: string
  ordinal: number
}

function decode(pool: Pool, signature: string, tx: Transaction) {
  const { meta, slot, blockTime } = tx
  const { message } = tx.transaction
  const loaded = meta.loadedAddresses
  const keys = [...message.accountKeys, ...loaded?.writable ?? [], ...loaded?.readonly ?? []]
  const events: { order: number; event: MeteoraLiquidityEvent }[] = []
  const logs = meta.logMessages ?? []
  let partial = !logs.length || !meta.innerInstructions || logs.some(line => line.includes('Log truncated'))
  const calls: Frame[] = []
  const stack: Frame[] = []

  function emit(frame: Frame | undefined, data: Buffer, order: number) {
    if (!frame || frame.program !== programId) return
    const ordinal = frame.ordinal++
    const decoded = coder.events.decode(data.toString('base64'))
    if (!decoded) { partial = true; return }
    if (decoded.name !== 'addLiquidity' && decoded.name !== 'removeLiquidity') return
    const deposit = decoded.name === 'addLiquidity'
    if (frame.name !== 'rebalance_liquidity' && !frame.name?.startsWith(deposit ? 'add_liquidity' : 'remove_')) return
    const { lbPair, position, from, amounts } = decoded.data
    const positionAddress = position.toBase58()
    if (lbPair.toBase58() !== pool.poolAddress || keys[frame.instruction.accounts[1]] !== pool.poolAddress
      || keys[frame.instruction.accounts[0]] !== positionAddress) return
    events.push({ order, event: {
      id: [signature, frame.path, ordinal].join(':'), signature, slot,
      at: blockTime == null ? null : new Date(blockTime * 1000).toISOString(),
      positionAddress, actor: from.toBase58(), owner: null,
      kind: deposit ? 'deposit' : 'withdrawal', mintX: pool.mintX, mintY: pool.mintY,
      amountX: human(BigInt(amounts[0].toString()), pool.decimalsX),
      amountY: human(BigInt(amounts[1].toString()), pool.decimalsY), valueUsd: null,
    } })
  }

  // Flatten in execution order. stackHeight binds event CPIs to the immediate caller,
  // even when the transaction's log stream has been truncated.
  for (const [outer, ix] of message.instructions.entries()) {
    const inner = meta.innerInstructions?.find(group => group.index === outer)?.instructions ?? []
    for (const [i, instruction] of [ix, ...inner].entries()) {
      const program = keys[instruction.programIdIndex]
      const frame: Frame = { program, instruction, path: i ? outer + '.' + (i - 1) : String(outer), ordinal: 0 }
      calls.push(frame)
      const depth = i ? instruction.stackHeight : 1
      if (depth) {
        stack.length = depth - 1
        stack.push(frame)
      }
      if (!program) partial = true
      if (program !== programId) continue
      try {
        const data = Buffer.from(bs58.decode(instruction.data))
        const tag = data.subarray(0, 8)
        if (tag.equals(eventTag)) {
          if (depth && depth > 1) emit(stack[depth - 2], data.subarray(8), calls.length)
          else partial = true
        } else {
          frame.name = instructions.get(tag.toString('hex'))
          if (!frame.name) partial = true
        }
      } catch { partial = true }
    }
  }

  // Ordinary Anchor emit! records are scoped to the current invocation only.
  stack.length = 0
  let next = 0
  for (const line of logs) {
    const start = /^Program (\w+) invoke \[(\d+)\]$/.exec(line)
    if (start) {
      const frame = calls[next++]
      if (frame?.program !== start[1] || stack.length + 1 !== Number(start[2])) { partial = true; break }
      stack.push(frame)
    } else if (/^Program \w+ (success|failed:)/.test(line)) {
      const frame = stack.pop()
      if (!frame || !line.startsWith('Program ' + frame.program + ' ')) { partial = true; break }
    } else if (line.startsWith('Program data: ')) {
      try { emit(stack.at(-1), Buffer.from(line.slice(14), 'base64'), next) } catch { partial = true }
    }
  }
  if (stack.length || next !== calls.length) partial = true
  const ordered = events.sort((a, b) => a.order - b.order).map(row => row.event)
  // Neither RPC nor position history proves all wallet positions. Never use the signer as owner.
  return { events: classifyTransaction(pool.poolAddress, ordered, []).reverse(), partial }
}

export function decodeTransactions(pool: Pool, signatures: string[], rows: Transaction[]) {
  const events: MeteoraLiquidityEvent[] = []
  let partial = false
  let read = 0
  for (const [i, signature] of signatures.entries()) {
    const tx = rows[i]
    if (!tx?.meta || !Number.isSafeInteger(tx.slot) || tx.transaction?.signatures?.[0] !== signature
      || tx.meta.err === undefined) { partial = true; continue }
    read++
    if (tx.meta.err !== null) continue
    try {
      const result = decode(pool, signature, tx)
      partial ||= result.partial
      events.push(...result.events)
    } catch { partial = true }
  }
  if (!read) throw new Error('No transactions available')
  // Stable sort preserves getSignaturesForAddress order for same-slot transactions.
  return { partial, events: events.sort((a, b) => b.slot - a.slot) }
}
