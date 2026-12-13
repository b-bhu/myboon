// #1183: the one CoinGecko on-chain client every later Meteora route uses.
// GET only, server-held key, TTL cache with stale fallback, a sliding 60s
// upstream budget and a 429-driven cooldown. Nothing here ever throws for an
// upstream problem; callers read `ok: false` and a `reason` instead.

export type CoingeckoPolicy = { freshMs: number; staleMs: number; notFoundMs?: number }

export type CoingeckoFailure =
  | 'not_configured'
  | 'rate_limited'
  | 'not_found'
  | 'plan_required'
  | 'upstream_error'
  | 'timeout'
  /** Rejected before any upstream call: the caller's input broke a documented limit. */
  | 'invalid_input'

export type CoingeckoResult<T> =
  | { ok: true; data: T; fetchedAt: number; stale: boolean }
  | {
      ok: false
      reason: CoingeckoFailure
      status?: number
      /** CoinGecko's own error text (status.error_message or the body), trimmed to 200 chars, key redacted. */
      errorMessage?: string
    }

export interface CoingeckoClient {
  get<T>(
    path: string,
    query: Record<string, string | number | boolean | undefined>,
    policy: CoingeckoPolicy,
  ): Promise<CoingeckoResult<T>>
}

const MAX_CACHE_ENTRIES = 500
const DEFAULT_NOT_FOUND_MS = 600_000 // 10 minutes
const REQUEST_TIMEOUT_MS = 5_000
const BUDGET_WINDOW_MS = 60_000
const PLAN_LOG_INTERVAL_MS = 60_000
const PRO_API_HOST = 'pro-api.coingecko.com'
const PRO_API_KEY_HEADER='x-cg-pro-api-key'
const DEMO_API_KEY_HEADER='x-cg-demo-api-key'
const DEFAULT_RETRY_AFTER_SECONDS = 60
const MAX_RETRY_AFTER_SECONDS = 300
const MAX_ERROR_MESSAGE_CHARS = 200

/** A settled upstream outcome, shared with callers that joined it in flight. */
type DataOutcome = { kind: 'data'; data: unknown; fetchedAt: number }
type NotFoundOutcome = { kind: 'not_found'; fetchedAt: number }
type FailureOutcome = { kind: 'failure'; reason: CoingeckoFailure; status?: number; errorMessage?: string }
type Outcome = DataOutcome | NotFoundOutcome | FailureOutcome
type CacheEntry = DataOutcome | NotFoundOutcome

export function createCoingeckoClient(options: {
  apiKey?: string
  apiBase: string
  rpm: number
  fetchImpl?: typeof fetch // tests inject
  now?: () => number // tests inject
}): CoingeckoClient {
  const apiKey = options.apiKey || undefined
  const base = options.apiBase.replace(/\/+$/, '')
  const rpm = options.rpm
  const now = options.now ?? Date.now
  const fetchImpl: typeof fetch = options.fetchImpl ?? ((input, init) => fetch(input, init))
  const apiKeyHeader = isProHost(options.apiBase) ? PRO_API_KEY_HEADER : DEMO_API_KEY_HEADER

  const cache = new Map<string, CacheEntry>()
  const inFlight = new Map<string, Promise<Outcome>>()
  /** Timestamps of upstream calls inside the sliding 60s budget window. */
  const upstreamCalls: number[] = []
  let cooldownUntil = 0
  let lastPlanLogAt = Number.NEGATIVE_INFINITY

  async function get<T>(
    path: string,
    query: Record<string, string | number | boolean | undefined>,
    policy: CoingeckoPolicy,
  ): Promise<CoingeckoResult<T>> {
    if (!apiKey) return { ok: false, reason: 'not_configured' }

    const key = `${path}${queryString(query)}`
    const cached = cache.get(key)
    const checkedAt = now()
    if (cached?.kind === 'data' && checkedAt - cached.fetchedAt < policy.freshMs) {
      return { ok: true, data: cached.data as T, fetchedAt: cached.fetchedAt, stale: false }
    }
    if (
      cached?.kind === 'not_found'
      && checkedAt - cached.fetchedAt < (policy.notFoundMs ?? DEFAULT_NOT_FOUND_MS)
    ) {
      return { ok: false, reason: 'not_found' }
    }

    const pending = inFlight.get(key)
    if (pending) return asResult<T>(await pending, key, policy)

    const atCall = now()
    if (atCall < cooldownUntil || upstreamCallsInWindow(atCall) >= rpm) {
      // Budget- or cooldown-skipped: no upstream call, so the window keeps the
      // other callers' room; a usable cache still answers with stale: true.
      return staleFallback<T>(key, { kind: 'failure', reason: 'rate_limited' }, policy)
    }

    const run = requestUpstream(path, query, key)
    inFlight.set(key, run)
    try {
      return asResult<T>(await run, key, policy)
    } finally {
      if (inFlight.get(key) === run) inFlight.delete(key)
    }
  }

  async function requestUpstream(
    path: string,
    query: Record<string, string | number | boolean | undefined>,
    key: string,
  ): Promise<Outcome> {
    const url = `${base}${path}${queryString(query)}`
    const controller = new AbortController()
    // Timer-based abort instead of AbortSignal.timeout: tests fake global
    // setTimeout, so the 5s ceiling follows the clock the test controls.
    const abortTimer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    upstreamCalls.push(now()) // reached fetchImpl: the only call the budget counts
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: { [apiKeyHeader]: apiKey! },
        signal: controller.signal,
      })
      if (response.status === 404) {
        const outcome: NotFoundOutcome = { kind: 'not_found', fetchedAt: now() }
        store(key, outcome)
        return outcome
      }
      if (response.status === 401 || response.status === 403) {
        logPlanOnce(path, response.status)
        return failureWithBody('plan_required', response)
      }
      if (response.status === 429) {
        cooldownUntil = now() + retryAfterSeconds(response.headers) * 1000
        return failureWithBody('rate_limited', response)
      }
      if (!response.ok) return failureWithBody('upstream_error', response)
      const outcome: DataOutcome = { kind: 'data', data: await response.json(), fetchedAt: now() }
      store(key, outcome)
      return outcome
    } catch {
      // Never surface the underlying error message: it could carry the key.
      return controller.signal.aborted
        ? { kind: 'failure', reason: 'timeout' }
        : { kind: 'failure', reason: 'upstream_error' }
    } finally {
      clearTimeout(abortTimer)
    }
  }

  async function failureWithBody(reason: CoingeckoFailure, response: Response): Promise<FailureOutcome> {
    const errorMessage = await readErrorMessage(response, apiKey)
    return errorMessage === undefined
      ? { kind: 'failure', reason, status: response.status }
      : { kind: 'failure', reason, status: response.status, errorMessage }
  }

  function asResult<T>(outcome: Outcome, key: string, policy: CoingeckoPolicy): CoingeckoResult<T> {
    if (outcome.kind === 'data') {
      return { ok: true, data: outcome.data as T, fetchedAt: outcome.fetchedAt, stale: false }
    }
    if (outcome.kind === 'not_found') return { ok: false, reason: 'not_found' }
    return staleFallback<T>(key, outcome, policy)
  }

  function staleFallback<T>(
    key: string,
    failure: FailureOutcome,
    policy: CoingeckoPolicy,
  ): CoingeckoResult<T> {
    const cached = cache.get(key)
    if (cached?.kind === 'data' && now() - cached.fetchedAt < policy.staleMs) {
      return { ok: true, data: cached.data as T, fetchedAt: cached.fetchedAt, stale: true }
    }
    return {
      ok: false,
      reason: failure.reason,
      ...(failure.status === undefined ? {} : { status: failure.status }),
      ...(failure.errorMessage === undefined ? {} : { errorMessage: failure.errorMessage }),
    }
  }

  function store(key: string, entry: CacheEntry): void {
    cache.delete(key) // an existing entry is replaced in place, never evicted twice
    if (cache.size >= MAX_CACHE_ENTRIES) evictEarliest()
    cache.set(key, entry)
  }

  function evictEarliest(): void {
    let oldestKey: string | undefined
    let oldestFetchedAt = Number.POSITIVE_INFINITY
    for (const [key, entry] of cache) {
      if (entry.fetchedAt < oldestFetchedAt) {
        oldestFetchedAt = entry.fetchedAt
        oldestKey = key
      }
    }
    if (oldestKey !== undefined) cache.delete(oldestKey)
  }

  function upstreamCallsInWindow(at: number): number {
    while (upstreamCalls.length > 0 && at - upstreamCalls[0]! >= BUDGET_WINDOW_MS) {
      upstreamCalls.shift()
    }
    return upstreamCalls.length
  }

  /** 401/403 repeats the same news loudly otherwise: at most one line per minute. */
  function logPlanOnce(path: string, status: number): void {
    const at = now()
    if (at - lastPlanLogAt < PLAN_LOG_INTERVAL_MS) return
    lastPlanLogAt = at
    // Path and status only; the key must never reach a log line.
    console.warn(`[coingecko] GET ${path} status ${status}`)
  }

  return { get }
}

function isProHost(apiBase: string): boolean {
  try {
    return new URL(apiBase).host === PRO_API_HOST
  } catch {
    return false
  }
}

/** Sorted-by-name query with the undefined values dropped; it doubles as the cache key suffix. */
function queryString(query: Record<string, string | number | boolean | undefined>): string {
  const params = new URLSearchParams()
  for (const name of Object.keys(query).sort()) {
    const value = query[name]
    if (value !== undefined) params.set(name, String(value))
  }
  const serialized = params.toString()
  return serialized === '' ? '' : `?${serialized}`
}

/**
 * CoinGecko's error text from a failed response: status.error_message, else an
 * error/errors string, else the raw body. The key is replaced with [redacted]
 * before whitespace is collapsed and the text cut to 200 chars. A body that
 * cannot be read yields undefined; this never throws.
 */
async function readErrorMessage(response: Response, apiKey: string | undefined): Promise<string | undefined> {
  let body: string
  try {
    body = await response.text()
  } catch {
    return undefined
  }
  let message = body
  try {
    message = jsonErrorMessage(JSON.parse(body)) ?? body
  } catch {
    // not JSON: keep the plain text
  }
  const redacted = apiKey ? message.split(apiKey).join('[redacted]') : message
  const cleaned = redacted.replace(/\s+/g, ' ').trim().slice(0, MAX_ERROR_MESSAGE_CHARS)
  return cleaned === '' ? undefined : cleaned
}

function jsonErrorMessage(json: unknown): string | undefined {
  if (typeof json === 'string') return json
  if (!isRecord(json)) return undefined
  const status = json['status']
  if (isRecord(status) && typeof status['error_message'] === 'string') return status['error_message']
  for (const field of ['error', 'errors']) {
    const value = json[field]
    if (typeof value === 'string') return value
    if (Array.isArray(value) && value.every((item): item is string => typeof item === 'string')) {
      return value.join('; ')
    }
  }
  return undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Retry-After in whole seconds: default 60, capped at 300, anything unreadable is the default. */
function retryAfterSeconds(headers: Headers): number {
  const raw = Number(headers.get('retry-after'))
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_RETRY_AFTER_SECONDS
  return Math.min(Math.floor(raw), MAX_RETRY_AFTER_SECONDS)
}
