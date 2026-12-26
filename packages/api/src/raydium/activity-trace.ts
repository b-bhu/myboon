import { isAddress, isSignature } from '@solana/kit'
import { z } from 'zod'

export const clmm = 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK'
export const transactionError = z.union([
  z.null(), z.string().min(1), z.record(z.string(), z.unknown()).refine(v => Object.keys(v).length > 0),
])

const index = z.number().int().min(0).max(255)
const key = z.string().min(32).max(44).refine(isAddress)
const instruction = z.object({
  programIdIndex: index, accounts: z.array(index), data: z.string(), stackHeight: index.nullish(),
})
const lookup = z.object({ accountKey: key, writableIndexes: z.array(index), readonlyIndexes: z.array(index) })
const message = z.object({
  header: z.object({
    numRequiredSignatures: index, numReadonlySignedAccounts: index, numReadonlyUnsignedAccounts: index,
  }),
  accountKeys: z.array(key).max(256),
  addressTableLookups: z.array(lookup).optional(),
  instructions: z.array(instruction),
})
const metadata = z.object({
  innerInstructions: z.array(z.object({ index, instructions: z.array(instruction) })),
  loadedAddresses: z.object({ writable: z.array(key), readonly: z.array(key) }).optional(),
  logMessages: z.array(z.string()),
})
const transaction = z.object({
  version: z.union([z.literal('legacy'), z.literal(0)]),
  slot: z.number().int().safe().nonnegative(),
  blockTime: z.number().int().safe().nullable(),
  transaction: z.object({ signatures: z.array(z.string().min(64).max(88).refine(isSignature)), message }),
  meta: z.object({ err: transactionError }).passthrough(),
})

export function verify(condition: unknown): asserts condition {
  if (!condition) throw Error('Unverified activity')
}

export type Call = {
  path: string
  order: number
  program: string
  accounts: string[]
  writable: ReadonlySet<string>
  data: string
  success?: boolean
  parent?: Call
  children: Call[]
  events: { data: string; order: number }[]
}

export function trace(input: unknown, signature: string, slot: number) {
  const tx = transaction.parse(input)
  const { signatures, message: msg } = tx.transaction
  const time = tx.blockTime === null ? null : tx.blockTime * 1000
  verify(tx.slot === slot && signatures[0] === signature && (time === null || Number.isSafeInteger(time)))
  const calls: Call[] = []
  if (tx.meta.err !== null) return { time, calls, partial: false }

  const { loadedAddresses, innerInstructions, logMessages } = metadata.parse(tx.meta)
  const tables = msg.addressTableLookups ?? []
  const writable = loadedAddresses?.writable ?? []
  const readonly = loadedAddresses?.readonly ?? []
  verify(tx.version === 0 || !tables.length)
  const lookups = tables.flatMap(t => [...t.writableIndexes, ...t.readonlyIndexes].map(i => t.accountKey + ':' + i))
  verify(new Set(lookups).size === lookups.length)
  verify(writable.length === tables.flatMap(t => t.writableIndexes).length &&
    readonly.length === tables.flatMap(t => t.readonlyIndexes).length)
  const keys = [...msg.accountKeys, ...writable, ...readonly]
  const header = msg.header
  verify(keys.length <= 256 && new Set(keys).size === keys.length &&
    signatures.length === header.numRequiredSignatures && header.numReadonlySignedAccounts < signatures.length &&
    msg.accountKeys.length >= signatures.length + header.numReadonlyUnsignedAccounts)
  // Signed and unsigned static keys each end with their own readonly
  // suffix. Loaded keys are appended in separate writable/readonly groups.
  const writableKeys = new Set([
    ...msg.accountKeys.slice(0, signatures.length - header.numReadonlySignedAccounts),
    ...msg.accountKeys.slice(signatures.length, msg.accountKeys.length - header.numReadonlyUnsignedAccounts),
    ...writable,
  ])
  const groups = new Map(innerInstructions.map(group => [group.index, group.instructions]))
  verify(groups.size === innerInstructions.length && innerInstructions.every(g => g.index < msg.instructions.length))
  const compiled = msg.instructions.flatMap((outer, i) => [
    { ix: outer, path: String(i), depth: outer.stackHeight ?? 1 },
    ...(groups.get(i) ?? []).map((ix, j) => ({ ix, path: i + '.' + j, depth: ix.stackHeight })),
  ])

  // Pair every invocation with the next compiled instruction in execution order.
  // A missing frame loses synchronization. Only already closed trees can survive.
  let next = 0
  const stack: Call[] = []
  function resolve(i: number) {
    verify(keys[i])
    return keys[i]
  }
  try {
    for (const [order, line] of logMessages.entries()) {
      const start = /^Program (\w+) invoke \[(\d+)\]$/.exec(line)
      const end = /^Program (\w+) (success|failed: .*)$/.exec(line)
      const current = stack.at(-1)
      if (start) {
        const { ix, path, depth } = compiled[next++]
        verify(depth === stack.length + 1 && Number(start[2]) === depth && start[1] === resolve(ix.programIdIndex))
        verify(current ? path.startsWith(current.path.split('.')[0] + '.') : !path.includes('.'))
        const call: Call = {
          path, order, program: start[1], accounts: ix.accounts.map(resolve), data: ix.data,
          writable: writableKeys, parent: current, children: [], events: [],
        }
        if (call.program === clmm) {
          if (current) verify(current.accounts.includes(clmm) && call.accounts.every(a => current.accounts.includes(a)))
          else verify(ix.accounts[0] < signatures.length)
          calls.push(call)
        }
        current?.children.push(call)
        stack.push(call)
      } else if (end) {
        verify(current && current.program === end[1])
        current.success = end[2] === 'success'
        stack.pop()
      } else if (line.startsWith('Program data: ') && current?.program === clmm) {
        current.events.push({ order, data: line.slice(14) })
      } else if (line.startsWith('Log truncated')) {
        return { time, calls, partial: true }
      }
    }
    return { time, calls, partial: stack.length > 0 || next !== compiled.length }
  } catch {
    return { time, calls, partial: true }
  }
}
