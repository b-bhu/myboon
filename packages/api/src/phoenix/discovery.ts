import { catalog, seriesStepMs, stats, type Listing } from './discovery-data.js'
import { discoveryDefaults } from './config.js'
import { PhoenixUpstreamError, type PhoenixUpstream } from './upstream.js'

const missing = { statsAsOfMs: null, latestMark: null, openInterestUsd: null, funding8hPct: null }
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
  private catalogJob = job()
  private statsJob = job()
  private resumeAt = 0
  private throttleFailures = 0
  private timer?: ReturnType<typeof setInterval>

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
    })
    this.run(this.statsJob, Math.min(15000, policy.statsFreshMs), async () => {
      this.live = stats(await this.fetch('/v1/markets/stats/latest'), Date.now())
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
    let comparisonAsOfMs: number | null = null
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
      if (valid) comparisonAsOfMs = Math.max(comparisonAsOfMs ?? 0, valid.statsAsOfMs)
      return {
        ...row.details,
        ...(valid ?? missing),
        statsFreshness,
        windows: valid?.windows ?? { '24h': { changePct: null, volumeUsd: null, coverage: 'missing' } },
      }
    })
    return {
      catalogAsOfMs: this.observed,
      catalogFreshness: now - this.observed <= policy.catalogFreshMs ? 'fresh' : 'stale',
      comparisonAsOfMs,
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
