import { catalog, emptyRanking, minute, ranking, seriesStepMs, stats, type Listing } from './discovery-data.js'
import { discoveryDefaults } from './config.js'
import { PhoenixUpstreamError, type PhoenixUpstream } from './upstream.js'

const missing = { statsAsOfMs: null, latestMark: null, openInterestUsd: null, funding8hPct: null }
const parallelism = 4
const spacing = 400
type Ranking = ReturnType<typeof ranking>
type Snapshot = { T: number; values: Map<string, Ranking> }
type Job = { due: number; failures: number; pending?: Promise<void> }
const job = (): Job => ({ due: 0, failures: 0 })
function retryMs(header: string | undefined | null, now: number) {
  if (!header) return 0
  const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now
  return Number.isFinite(delay) ? Math.max(0, delay) : 0
}

// One scheduler per Phoenix upstream. Start on the first public request.
// Production uses one active owner (see discovery operations guide).
export class Discovery {
  private policy = { ...discoveryDefaults }
  private rows: Listing[] = []
  private observed = 0
  private live: ReturnType<typeof stats> = new Map()
  private snapshot?: Snapshot
  private catalogJob = job()
  private statsJob = job()
  private sweepJob = job()
  private resumeAt = 0
  private throttleFailures = 0
  private timer?: ReturnType<typeof setInterval>
  private nextStart = 0

  constructor(private readonly up: PhoenixUpstream) {
    for (const k of Object.keys(this.policy) as (keyof typeof discoveryDefaults)[]) {
      const n = up.config.discovery?.[k]
      if (n && Number.isSafeInteger(n) && n > 0) this.policy[k] = n
    }
  }
  private get available() {
    return this.rows.length > 0 && Date.now() - this.observed <= this.policy.catalogMaxMs
  }

  private backoff(attempt: number) {
    return Math.round(Math.min(60_000, 1000 * 2 ** Math.min(attempt, 6)) * (1 + Math.random() / 4))
  }
  private async fetch(path: string) {
    try {
      return await this.up.fetchJson<unknown>(path)
    } catch (e) {
      if (e instanceof PhoenixUpstreamError && (e.status === 429 || e.retryAfter)) {
        const now = Date.now()
        this.resumeAt = Math.max(
          this.resumeAt,
          now + Math.max(retryMs(e.retryAfter, now), this.backoff(this.throttleFailures++)),
        )
      }
      throw e
    }
  }
  private run(task: Job, interval: number, work: () => Promise<void>) {
    if (task.pending || Date.now() < Math.max(task.due, this.resumeAt)) return
    task.due = Date.now() + interval
    task.pending = work()
      .then(
        () => {
          task.failures = 0
        },
        () => {
          task.due = Math.max(this.resumeAt, Date.now() + this.backoff(task.failures++))
        },
      )
      .finally(() => {
        task.pending = undefined
      })
  }

  private tick() {
    const policy = this.policy
    this.run(this.catalogJob, policy.catalogFreshMs, async () => {
      const response = await this.fetch('/v1/view/exchange/markets')
      const now = Date.now()
      this.rows = catalog(response, now, this.rows)
      this.observed = now
      this.sweep()
    })
    this.run(this.statsJob, Math.min(15000, policy.statsFreshMs), async () => {
      this.live = stats(await this.fetch('/v1/markets/stats/latest'), Date.now())
    })
    this.sweep()
  }

  private sweep() {
    if (!this.available) return
    this.run(this.sweepJob, this.policy.refreshMs, async () => {
      const T = Math.floor(Date.now() / minute) * minute
      const rows = this.rows.filter((r) => !r.ambiguous && r.since < T)
      if (!rows.length) return
      const values = new Map<string, Ranking>()
      // A throttle invalidates this entire generation, even if its brief
      // pause ends while other workers are still waiting for their slots.
      const initialResumeAt = this.resumeAt
      const interrupted = () =>
        this.resumeAt !== initialResumeAt || !this.available || Date.now() - T > this.policy.comparisonMaxMs
      const queue = rows.map((row) => ({ row, retryAt: 0 }))
      let cursor = 0
      const worker = async () => {
        while (cursor < queue.length && !interrupted()) {
          const { row, retryAt } = queue[cursor++]
          const now = Date.now()
          const wait = Math.max(now, this.nextStart, retryAt) - now
          this.nextStart = now + wait + spacing
          if (wait) await new Promise<void>((resolve) => setTimeout(resolve, wait))
          if (interrupted()) return
          const params = new URLSearchParams({
            timeframe: '1m',
            startTime: String(T - 1441 * minute),
            endTime: String(T),
            limit: '1442',
            enableExternalSource: 'false',
          })
          const path = '/v1/candles/' + encodeURIComponent(row.details.venueSymbol) + '?' + params
          try {
            const result = ranking(await this.fetch(path), T, row.since)
            if (result.markSeries.some((x) => x !== null) || result.windows['6h'].volumeUsd !== null)
              values.set(row.id, result)
          } catch (error) {
            if (interrupted()) return
            // Retry transient failures once at the same T, behind first attempts.
            const transient =
              !(error instanceof PhoenixUpstreamError) || error.status >= 500 || error.status === 408
            if (!retryAt && transient) queue.push({ row, retryAt: Date.now() + this.backoff(0) })
          }
        }
      }
      await Promise.all(Array.from({ length: parallelism }, worker))
      if (interrupted() || !values.size) throw Error('No usable comparison')
      this.throttleFailures = 0
      this.snapshot = { T, values }
    })
  }

  async read() {
    // Unref allows CLI and test processes to terminate after active work finishes.
    this.timer ??= setInterval(() => this.tick(), 1000).unref()
    this.tick()
    if (!this.available) await Promise.all([this.catalogJob.pending, this.statsJob.pending])
    if (!this.available) return null
    const now = Date.now(),
      policy = this.policy
    const published = this.snapshot
    const snapshot =
      published &&
      now - published.T <= policy.comparisonMaxMs &&
      this.rows.some((r) => !r.ambiguous && r.since <= published.T && published.values.has(r.id))
        ? published
        : undefined
    const markets = this.rows.map((row) => {
      const current = row.ambiguous ? undefined : this.live.get(row.ticker)
      const valid =
        current && current.statsAsOfMs >= row.since && now - current.statsAsOfMs <= policy.statsMaxMs
          ? current
          : null
      const statsFreshness = !valid
        ? 'missing'
        : now - valid.statsAsOfMs <= policy.statsFreshMs
          ? 'fresh'
          : 'stale'
      const ranked =
        !row.ambiguous && snapshot && row.since <= snapshot.T ? snapshot.values.get(row.id) : undefined
      return { ...row.details, ...(valid ?? missing), statsFreshness, ...(ranked ?? emptyRanking) }
    })
    return {
      catalogAsOfMs: this.observed,
      catalogFreshness: now - this.observed <= policy.catalogFreshMs ? 'fresh' : 'stale',
      comparisonAsOfMs: snapshot?.T ?? null,
      seriesStepMs,
      markets,
    }
  }
  logo(id: string) {
    return this.available ? this.rows.find((x) => x.id === id)?.logoUri : null
  }
}
const services = new WeakMap<PhoenixUpstream, Discovery>()
export function discovery(up: PhoenixUpstream) {
  let service = services.get(up)
  if (!service) {
    service = new Discovery(up)
    services.set(up, service)
  }
  return service
}
