import type { ActivityEvent, ActivityKind, ActivityPage } from '@myboon/shared/activity-engine'
import type { CoingeckoClient } from '../coingecko/client.js'

export type Collector = (client: CoingeckoClient, now: number) => Promise<ActivityEvent[] & { partial?: boolean }>
export type Source = Collector | { collect: Collector; kind?: ActivityKind; cadenceMs?: number; suppressMs?: number }

const HOUR = 3_600_000
const REFRESH = 300_000
const LIMIT = 500
const PAGE = 12
const DAY = 24 * HOUR
const idPattern = /^[a-zA-Z0-9_-]{1,180}$/

async function timed<T>(work: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Activity collector timeout')), ms)
    })])
  } finally {
    clearTimeout(timer)
  }
}

type Entry = { event: ActivityEvent; time: number; sequence: number }
export function createActivityEngine(client: CoingeckoClient, collectors: Source[], clock = Date.now, timeout = 11_000) {
  const sources = collectors.map(source => ({
    ...(typeof source === 'function' ? { collect: source, kind: undefined, cadenceMs: REFRESH, suppressMs: HOUR } : source),
    next: 0, failed: false, partial: false,
  }))
  const counters = { attempts: 0, failed: 0, partial: 0, accepted: 0, suppressed: 0, rejected: 0 }
  let history: Entry[] = []
  let asOf = 0
  let sequence = 0
  let pending: Promise<void> | undefined
  const signals = new Map<string, number>()

  function expire(now: number) {
    history = history.filter(e => e.time > now - DAY)
    // Compare suppression deadlines against observation time, including late arrivals.
    for (const [key, until] of signals) if (until <= now - DAY) signals.delete(key)
  }

  async function refresh(now: number) {
    const due = sources.filter(source => now >= source.next)
    if (!due.length) return
    const batches = await Promise.all(due.map(async source => {
      source.next = now + Math.max(REFRESH, source.cadenceMs ?? REFRESH)
      counters.attempts++
      try {
        const events = await timed(source.collect(client, now), timeout)
        source.failed = false
        source.partial = !!events.partial
        if (source.partial) counters.partial++
        return events.slice(0, LIMIT).map(event => ({ event, suppressMs: source.suppressMs ?? HOUR }))
      } catch {
        counters.failed++
        source.failed = true
        // Retry a failed long-cadence source at the next shared refresh, never per viewer.
        source.next = now + REFRESH
        return []
      }
    }))
    const end = clock()
    expire(end)
    if (due.some(source => !source.failed)) asOf = end
    const ids = new Set(history.map(e => e.event.id))
    const candidates = batches.flat().map(item => ({ ...item, time: Date.parse(item.event?.observedAt) }))
      .sort((a, b) => b.time - a.time)
    for (const { event, time, suppressMs } of candidates) {
      if (!event?.signal || !event.id || !idPattern.test(event.id) ||
          !Number.isFinite(time) || time <= end - DAY || time > end) {
        counters.rejected++
        continue
      }
      const duplicate = ids.has(event.id)
      ids.add(event.id)
      if (duplicate || (signals.get(event.signal) ?? 0) > time) {
        counters.suppressed++
        continue
      }
      signals.delete(event.signal)
      signals.set(event.signal, time + suppressMs)
      if (signals.size > LIMIT * 2) signals.delete(signals.keys().next().value!)
      counters.accepted++
      history.push({ event, time, sequence: ++sequence })
    }
    history.sort((a, b) => b.time - a.time || a.event.id.localeCompare(b.event.id))
    history.length = Math.min(history.length, LIMIT)
  }

  return {
    diagnostics: () => ({ ...counters, retained: history.length }),
    latestByMint(mint: string) {
      // History is newest first and bounded. Destination reads never trigger collection.
      const cutoff = clock() - DAY
      return history.find(e => e.time > cutoff && e.event.mint === mint)?.event.id
    },
    detail(id: string) {
      expire(clock())
      return history.find(e => e.event.id === id)?.event
    },
    async timeline(kind?: ActivityKind, cursor?: string): Promise<ActivityPage | 'invalid' | 'expired' | 'unavailable'> {
      let ceiling = sequence
      let after = ''
      let expectedRows = 0
      let snapshot = asOf
      if (cursor === undefined) {
        pending ??= refresh(clock()).finally(() => { pending = undefined })
        await pending
        ceiling = sequence
        snapshot = asOf
      } else {
        // Bound the page by insertion sequence too, so late observations never enter a snapshot.
        const match = /^([a-z]+)\.(\d{1,15})\.(\d{1,15})\.(\d{1,3})\.([a-zA-Z0-9_-]{1,180})$/.exec(cursor)
        if (!match || match[1] !== (kind ?? 'all')) return 'invalid'
        ceiling = Number(match[2])
        snapshot = Number(match[3])
        expectedRows = Number(match[4])
        after = match[5]
        if (ceiling > sequence || snapshot > asOf) return 'expired'
      }
      expire(clock())
      const rows = history.filter(e => e.sequence <= ceiling && (!kind || e.event.kind === kind))
      const start = after ? rows.findIndex(e => e.event.id === after) + 1 : 0
      if (after && (!start || rows.length !== expectedRows)) return 'expired'
      // A wallet failure must not mark an otherwise healthy pool feed as incomplete.
      const coverage = sources.filter(s => !kind || !s.kind || s.kind === kind)
      if (!rows.length && coverage.length && coverage.every(s => s.failed)) return 'unavailable'
      const items = rows.slice(start, start + PAGE).map(e => e.event)
      const nextCursor = rows.length > start + PAGE
        ? [kind ?? 'all', ceiling, snapshot, rows.length, items.at(-1)!.id].join('.') : null
      return { items, nextCursor, asOf: new Date(snapshot).toISOString(), partial: coverage.some(s => s.failed || s.partial) }
    },
  }
}
