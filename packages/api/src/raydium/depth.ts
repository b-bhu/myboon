import type { RaydiumPool } from '@myboon/shared/earn'
import type { RaydiumChart, RaydiumDepth } from '@myboon/shared/raydium/chart'

type Tick = { tick: number; liquidityNet: string }
export type DepthSnapshot = {
  asOf: number
  currentTick: number
  liquidityRaw: string
  arrays: ({ startTick: number; ticks: Tick[] } | null)[]
}
export type DepthReader = (pool: RaydiumPool, signal: AbortSignal) => Promise<DepthSnapshot>

const minTick = -443636
const maxTick = 443636
export const ticksPerArray = 60

export function extent(currentTick: number, spacing: number) {
  if (!Number.isInteger(currentTick) || currentTick < minTick || currentTick > maxTick ||
      !Number.isInteger(spacing) || spacing < 1 || spacing > 65535) throw Error('Invalid tick domain')
  const width = ticksPerArray * spacing
  const start = Math.floor(currentTick / width) * width
  const starts = [-2, -1, 0, 1, 2].map(i => start + i * width)
    .filter(t => t + width > minTick && t <= maxTick)
  return { starts, center: starts.indexOf(start), width }
}

function unsigned(value: bigint) {
  if (value < 0n || value >= 1n << 128n) throw Error('Invalid liquidity')
  return value
}

function integer(value: string) {
  if (typeof value !== 'string' || !/^(?:0|-?[1-9]\d{0,38})$/.test(value)) throw Error('Invalid integer')
  return BigInt(value)
}

export function depthChart(pool: RaydiumPool, snapshot: DepthSnapshot): RaydiumChart {
  const { currentTick, arrays, asOf } = snapshot
  const { starts, center, width } = extent(currentTick, pool.tickSpacing)
  let active = unsigned(integer(snapshot.liquidityRaw))
  if (!Array.isArray(arrays) || arrays.length !== starts.length) throw Error('Incomplete batch')

  // Validate all supplied arrays, even if a hole cuts off one side of the walk.
  const changes = starts.map((start, i) => {
    const array = arrays[i]
    if (array === null) return null
    if (array.startTick !== start || !Array.isArray(array.ticks) || array.ticks.length > ticksPerArray) {
      throw Error('Invalid tick array')
    }
    let previous = start - 1
    return array.ticks.map(({ tick, liquidityNet }) => {
      const net = integer(liquidityNet)
      if (!Number.isInteger(tick) || tick <= previous || tick >= start + width || tick % pool.tickSpacing ||
          tick < minTick || tick > maxTick || BigInt.asIntN(128, net) !== net) throw Error('Invalid tick')
      previous = tick
      return { tick, net }
    })
  })

  const base = { pool: pool.address, asOf, interval: 'snapshot', unit: 'liquidity_raw' } as const
  if (changes[center] === null) return { ...base, points: [], coverage: 'unavailable', depth: [], bounds: null }

  let left = center, right = center
  while (changes[left - 1]) left--
  while (changes[right + 1]) right++
  const lowerTick = Math.max(minTick, starts[left])
  const upperTick = Math.min(maxTick, starts[right] + width)
  const ticks = changes.slice(left, right + 1).flatMap(array => array!)
  // Unwind the lower side to seed an ascending sweep. A tick exactly at current
  // has already contributed to active liquidity and must be unwound as well.
  for (let i = ticks.length - 1; i >= 0; i--) {
    const { tick, net } = ticks[i]
    if (tick <= currentTick) active = unsigned(active - net)
  }

  const depth: RaydiumDepth[] = []
  let lower = lowerTick
  function emit(upper: number) {
    if (upper > lower) depth.push({ lowerTick: lower, upperTick: upper, liquidityRaw: active.toString() })
    lower = upper
  }
  for (const { tick, net } of ticks) {
    if (net === 0n) continue
    emit(tick)
    active = unsigned(active + net)
  }
  emit(upperTick)
  return {
    ...base, points: [], coverage: changes.includes(null) ? 'partial' : 'complete',
    bounds: { lowerTick, upperTick }, depth,
  }
}
