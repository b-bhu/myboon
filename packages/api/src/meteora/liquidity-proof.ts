import type { MeteoraLiquidityEvent as Event } from '@myboon/shared/meteora/discovery'

// Required index contract. Each snapshot includes all positive position shares
// (excluding fees and rent) for this owner and pool, at the exact event boundary.
// The index must include every ordered leg and certify continuity and ownership.
export interface PoolEvidence {
  owner: string
  poolAddress: string
  signature: string
  slot: number
  complete: boolean
  ownershipUnchanged: boolean
  before: Record<string, bigint>
  steps: { eventId: string; after: Record<string, bigint> }[]
}

function valid(snapshot: Record<string, bigint>) {
  return Object.values(snapshot).every(shares => typeof shares === 'bigint' && shares > 0n)
}

export function classifyPoolFlow(poolAddress: string, events: Event[], proof: PoolEvidence | null): Event['classification'] {
  if (!proof?.complete || !proof.ownershipUnchanged || !proof.owner || proof.poolAddress !== poolAddress
    || !events.length || events.length !== proof.steps.length || !valid(proof.before)) return null
  const kind = events[0].kind
  const seen = new Set<string>()
  let previous = proof.before
  for (const [i, event] of events.entries()) {
    const { eventId, after } = proof.steps[i]
    if (event.owner !== proof.owner || event.signature !== proof.signature || event.slot !== proof.slot
      || event.kind !== kind || eventId !== event.id || seen.has(eventId) || !valid(after)) return null
    seen.add(eventId)
    const position = event.positionAddress
    const delta = (after[position] ?? 0n) - (previous[position] ?? 0n)
    if (kind === 'deposit' ? delta <= 0n : delta >= 0n) return null
    for (const key of new Set([...Object.keys(previous), ...Object.keys(after)])) {
      if (key !== position && previous[key] !== after[key]) return null
    }
    previous = after
  }
  if (!Object.keys(proof.before).length) return 'entered'
  if (!Object.keys(previous).length) return 'exited'
  return kind === 'deposit' ? 'added' : 'reduced'
}

/** One pool and transaction in execution order. Annotate only the last leg per proven owner. */
export function classifyTransaction(poolAddress: string, events: Event[], proofs: PoolEvidence[]): Event[] {
  const result: Event[] = events.map(event => ({ ...event, classification: null }))
  for (const owner of new Set(events.map(event => event.owner))) {
    if (!owner) continue
    const group = result.filter(event => event.owner === owner)
    const matches = proofs.filter(proof => proof.owner === owner && proof.poolAddress === poolAddress
      && proof.signature === group[0].signature)
    if (matches.length === 1) group[group.length - 1].classification = classifyPoolFlow(poolAddress, group, matches[0])
  }
  return result
}
