import { address, getAddressEncoder, getProgramDerivedAddress } from '@solana/kit'
import type { RaydiumPool } from '@myboon/shared/earn'
import { z } from 'zod'
import { extent, ticksPerArray, type DepthReader } from './depth.js'
import { CLMM_PROGRAM } from './pools.js'

// raydium-io/raydium-clmm 7eb1844e23285189be168f7735ef558fba802c36
// programs/amm/src/states/{pool,tick_array}.rs, packed little-endian.
const programAddress = address(CLMM_PROGRAM)
const encode = getAddressEncoder()
const publicKey = (key: string) => Buffer.from(encode.encode(address(key)))
const envelope = z.object({
  jsonrpc: z.literal('2.0'), id: z.number(), error: z.never().optional(),
  result: z.object({ context: z.object({ slot: z.int().nonnegative() }), value: z.unknown() }),
})
const account = z.object({
  owner: z.literal(CLMM_PROGRAM), executable: z.literal(false).optional(),
  data: z.tuple([z.string(), z.literal('base64')]),
})

function unpack(value: unknown, length: number, discriminator: string) {
  const { data: [encoded] } = account.parse(value)
  if (encoded.length !== Math.ceil(length / 3) * 4) throw Error('Invalid account size')
  const data = Buffer.from(encoded, 'base64')
  if (data.length !== length || data.toString('base64') !== encoded ||
      data.toString('hex', 0, 8) !== discriminator) throw Error('Wrong account layout')
  return data
}

function u128(data: Buffer, offset: number) {
  return data.readBigUInt64LE(offset) + (data.readBigUInt64LE(offset + 8) << 64n)
}

async function decodePool(pool: RaydiumPool, raw: unknown) {
  const data = unpack(raw, 1544, 'f7ede3f5d7c3de46')
  const config = data.subarray(9, 41)
  const asset = data.subarray(73, 105)
  const quote = data.subarray(105, 137)
  if (!config.equals(publicKey(pool.config)) || !asset.equals(publicKey(pool.asset.address)) ||
      !quote.equals(publicKey(pool.quote.address)) || asset.compare(quote) >= 0 ||
      data[233] !== pool.asset.decimals || data[234] !== pool.quote.decimals ||
      data.readUInt16LE(235) !== pool.tickSpacing) throw Error('Wrong pool identity')

  const seeds = [Buffer.from('pool'), config, asset, quote]
  // Customizable pools append the raw little-endian seed index. Legacy pools omit it.
  if (data.readUInt16LE(391)) seeds.push(data.subarray(391, 393))
  const [key, bump] = await getProgramDerivedAddress({ programAddress, seeds })
  if (key !== pool.address || bump !== data[8]) throw Error('Wrong pool PDA')
  const currentTick = data.readInt32LE(269)
  return { currentTick, liquidityRaw: u128(data, 237).toString(), ...extent(currentTick, pool.tickSpacing) }
}

function decodeArray(pool: RaydiumPool, raw: unknown, startTick: number) {
  if (raw === null) return null
  const data = unpack(raw, 10240, 'c09b55cd31f9812a')
  if (!data.subarray(8, 40).equals(publicKey(pool.address)) || data.readInt32LE(40) !== startTick) {
    throw Error('Wrong tick array')
  }
  const ticks = []
  for (let i = 0; i < ticksPerArray; i++) {
    const offset = 44 + i * 168
    const net = BigInt.asIntN(128, u128(data, offset + 4))
    const gross = u128(data, offset + 20)
    // Gross is the sum of both sides, net their difference. Each side must be integral.
    if (net > gross || net < -gross || (gross - net) % 2n) throw Error('Invalid gross liquidity')
    // is_initialized includes ticks with limit orders but no LP liquidity.
    if (!gross && !data.readBigUInt64LE(offset + 124) && !data.readBigUInt64LE(offset + 132)) continue
    const tick = data.readInt32LE(offset)
    if (tick !== startTick + i * pool.tickSpacing) throw Error('Misaligned tick')
    ticks.push({ tick, liquidityNet: net.toString() })
  }
  if (ticks.length !== data[44 + ticksPerArray * 168]) throw Error('Invalid initialized count')
  return { startTick, ticks }
}

export function createDepthReader(url?: string, request = fetch, clock = Date.now): DepthReader {
  return async (pool, signal) => {
    async function rpc(id: number, method: string, params: unknown[]) {
      if (!url) throw Error('No RPC URL')
      signal.throwIfAborted()
      const response = await request(url, {
        method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error', signal,
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      })
      signal.throwIfAborted()
      if (!response.ok) throw Error('RPC failed')
      const body = envelope.parse(await response.json())
      signal.throwIfAborted()
      if (body.id !== id) throw Error('Wrong RPC response')
      return body.result
    }

    const options = { encoding: 'base64', commitment: 'confirmed' }
    const first = await rpc(1, 'getAccountInfo', [pool.address, options])
    const { starts, center } = await decodePool(pool, first.value)
    const keys = await Promise.all(starts.map(async start => {
      const seed = Buffer.alloc(4)
      seed.writeInt32BE(start)
      const [key] = await getProgramDerivedAddress({
        programAddress, seeds: [Buffer.from('tick_array'), publicKey(pool.address), seed],
      })
      return key
    }))
    const minContextSlot = first.context.slot
    const batch = await rpc(2, 'getMultipleAccounts', [[pool.address, ...keys], { ...options, minContextSlot }])
    const asOf = clock()
    if (batch.context.slot < minContextSlot || !Array.isArray(batch.value) || batch.value.length !== keys.length + 1) {
      throw Error('Invalid snapshot')
    }
    const [state, ...accounts] = batch.value
    const current = await decodePool(pool, state)
    signal.throwIfAborted()
    if (current.starts[current.center] !== starts[center]) throw Error('Center moved')
    return {
      asOf, currentTick: current.currentTick, liquidityRaw: current.liquidityRaw,
      arrays: accounts.map((raw, i) => decodeArray(pool, raw, starts[i])),
    }
  }
}
