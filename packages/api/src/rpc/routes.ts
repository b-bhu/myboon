import { Hono } from 'hono'
import type { Context } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'
import {
  parseRpcPayload,
  rpcEndpointSecrets,
  rpcError,
  sanitizeRpcSecrets,
  type JsonRpcRequest,
  type RpcNetwork,
} from './policy.js'

export type RpcProxyEndpoints = {
  solanaRpcUrl: string
  solanaDevnetRpcUrl: string
  polygonRpcUrl: string
}

export type RpcRateLimiter = {
  consume: (identity: string, cost: number) => { ok: boolean; retryAfterSeconds: number }
}

export type RpcFetch = (input: string | URL, init?: RequestInit) => Promise<Response>

export type RpcRoutesOptions = RpcProxyEndpoints & {
  observe?: (event: RpcObservation) => void
  fetchImpl?: RpcFetch
  rateLimiter?: RpcRateLimiter
  trustForwardedHeaders?: boolean
  maxBodyBytes?: number
  maxResponseBytes?: number
  timeoutMs?: number
}

const DEFAULT_BODY_BYTES = 2 * 1024 * 1024
const DEFAULT_TIMEOUT_MS = 12_000
const DEFAULT_RESPONSE_BYTES = 8 * 1024 * 1024

// One burst budget per source, shared by HTTP and WS. Refill continuously
// so a busy NAT can make progress without waiting for a minute boundary.
export function createRpcRateLimiter(limit = 240, windowMs = 60_000, nowMs = Date.now): RpcRateLimiter {
  const buckets = new Map<string, { updated: number; tokens: number }>()
  let sweep = buckets.entries()
  return {
    consume(identity, cost) {
      const now = nowMs()
      // Amortize expiry. Do not evict active quotas to admit new identities.
      for (let n = 0; n < 4; n++) {
        const entry = sweep.next()
        if (entry.done) {
          sweep = buckets.entries()
          break
        }
        const [key, bucket] = entry.value
        if (now - bucket.updated >= windowMs) buckets.delete(key)
      }
      const current = buckets.get(identity)
      if (!current && buckets.size >= 50_000) return { ok: false, retryAfterSeconds: 1 }
      const available = current
        ? Math.min(limit, current.tokens + Math.max(0, now - current.updated) * limit / windowMs)
        : limit
      if (available < cost) {
        const waitMs = (cost - available) * windowMs / limit
        return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)) }
      }
      buckets.set(identity, { updated: now, tokens: available - cost })
      return { ok: true, retryAfterSeconds: 0 }
    },
  }
}

function identityFromHeaders(request: Request, trustForwardedHeaders: boolean): string {
  if (!trustForwardedHeaders) return 'unknown'
  // The address is the quota identity. A caller-controlled session header is
  // deliberately not part of the key: otherwise a client could mint session
  // values to obtain unlimited per-IP quota. These forwarding headers are
  // only trusted when the deployment's proxy strips/replaces them.
  return request.headers.get('cf-connecting-ip')
    ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    ?? 'unknown'
}

function identityFromContext(context: Context, trustForwardedHeaders: boolean): string {
  if (trustForwardedHeaders) return identityFromHeaders(context.req.raw, true)
  try {
    return getConnInfo(context).remote.address ?? 'unknown'
  } catch {
    // Hono's in-memory Request adapter has no socket context. Production
    // Node requests use getConnInfo; tests and other adapters share unknown.
    return 'unknown'
  }
}

function endpointFor(network: RpcNetwork, options: RpcRoutesOptions): string {
  return network === 'polygon'
    ? options.polygonRpcUrl
    : network === 'solana-devnet' ? options.solanaDevnetRpcUrl : options.solanaRpcUrl
}

function abortAfter(timeoutMs: number): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return { signal: controller.signal, cancel: () => clearTimeout(timer) }
}

async function readBody(request: Request, maxBodyBytes: number): Promise<unknown> {
  const declared = request.headers.get('content-length')
  if (declared && Number(declared) > maxBodyBytes) throw new Error('RPC request body is too large')
  const reader = request.body?.getReader()
  if (!reader) throw new Error('RPC request body is empty')
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      total += next.value.byteLength
      if (total > maxBodyBytes) {
        await reader.cancel()
        throw new Error('RPC request body is too large')
      }
      chunks.push(next.value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  try { return JSON.parse(new TextDecoder().decode(bytes)) as unknown } catch { throw new Error('RPC request body is not valid JSON') }
}

async function readResponseText(response: Response, maxResponseBytes: number): Promise<string> {
  const declared = response.headers.get('content-length')
  if (declared && Number(declared) > maxResponseBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new OversizedResponse()
  }
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      total += next.value.byteLength
      if (total > maxResponseBytes) {
        await reader.cancel()
        throw new OversizedResponse()
      }
      chunks.push(next.value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

class OversizedResponse extends Error {}

type RpcObservation = {
  network: RpcNetwork
  method: string
  count: number
  elapsedMs: number
  upstreamStatus?: number
  outcome: 'success' | 'quota' | 'provider' | 'rpc_error' | 'invalid_json' | 'oversized' | 'timeout' | 'transport'
}

function observeRpc(event: RpcObservation) {
  if (event.outcome !== 'success' || event.elapsedMs >= 2000 || Math.random() < 0.01) {
    console.info('[rpc:event]', JSON.stringify(event))
  }
}

// Only small public metadata. Account, signature, simulation, submission
// and batch requests always go straight through, including after mutations.
const publicReads = new Set(['getSlot', 'getBlockHeight', 'getLatestBlockhash', 'getMinimumBalanceForRentExemption'])
type ProxyResult = { body: unknown; status: number; headers?: Record<string, string> }
type PublicReads = Map<string, Promise<ProxyResult>>

function retryHeaders(response: Response): Record<string, string> {
  const value = response.headers.get('retry-after')?.trim()
  if (!value) return {}
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000)
  return Number.isSafeInteger(seconds) && seconds >= 0 ? { 'Retry-After': String(seconds) } : {}
}

async function proxyRequest(
  request: Request,
  network: RpcNetwork,
  identity: string,
  options: RpcRoutesOptions,
  reads: PublicReads,
): Promise<Response> {
  const id = null
  let payload: unknown
  try {
    payload = await readBody(request, options.maxBodyBytes ?? DEFAULT_BODY_BYTES)
  } catch (error) {
    return Response.json(rpcError(id, -32600, error instanceof Error ? error.message : 'Invalid Request'), { status: 400 })
  }
  const parsed = parseRpcPayload(payload, network)
  if (!Array.isArray(parsed)) return Response.json(parsed, { status: 400 })
  const started = Date.now()
  const method = Array.isArray(payload) ? 'batch' : parsed[0].method
  const report = (outcome: RpcObservation['outcome'], upstreamStatus?: number) => {
    const observe = options.observe ?? observeRpc
    try {
      observe({ network, method, count: parsed.length, elapsedMs: Date.now() - started, outcome, upstreamStatus })
    } catch { /* Telemetry must never change a broadcast outcome. */ }
  }
  const limiter = options.rateLimiter ?? createRpcRateLimiter()
  const quota = limiter.consume(identity, parsed.length)
  if (!quota.ok) {
    report('quota')
    return Response.json(rpcError(null, -32005, 'RPC rate limit exceeded'), {
      status: 429,
      headers: { 'Retry-After': String(quota.retryAfterSeconds) },
    })
  }
  const encoded = JSON.stringify(payload)
  const joinable = publicReads.has(method) && encoded.length <= 2048
    && Object.keys(parsed[0]).every(key => ['jsonrpc', 'method', 'params', 'id'].includes(key))
  const key = joinable ? JSON.stringify([network, method, parsed[0].params ?? null, 'params' in parsed[0]]) : ''
  const pending = key && reads.get(key)
  const flight = pending || forwardRpc(encoded, network, options, report,
    network !== 'polygon' && parsed.every(call => /^get[A-Z]/.test(call.method) || call.method === 'simulateTransaction'))
  if (key && !pending && reads.size < 1024) reads.set(key, flight)
  try {
    const result = await flight
    const body = result.body
    const response = pending && body && typeof body === 'object' && 'id' in body
      ? { ...body, id: parsed[0].id } : body
    return Response.json(response, { status: result.status, headers: result.headers })
  } finally {
    if (key && !pending) reads.delete(key)
  }
}

async function forwardRpc(
  encoded: string, network: RpcNetwork, options: RpcRoutesOptions,
  report: (outcome: RpcObservation['outcome'], upstreamStatus?: number) => void,
  retryableRead: boolean,
): Promise<ProxyResult> {
  const endpoint = endpointFor(network, options)
  let status: number | undefined
  const timeout = abortAfter(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  try {
    const upstream = await (options.fetchImpl ?? fetch)(endpoint, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: encoded,
      signal: timeout.signal,
    })
    status = upstream.status
    const text = await readResponseText(upstream, options.maxResponseBytes ?? DEFAULT_RESPONSE_BYTES)
    let body: unknown
    try { body = JSON.parse(text) as unknown } catch { body = null }
    if (body === null) {
      report('invalid_json', status)
      return { body: rpcError(null, -32002, 'RPC upstream returned invalid JSON'), status: 502, headers: retryHeaders(upstream) }
    }
    const sanitized = sanitizeRpcSecrets(body, rpcEndpointSecrets(endpoint))
    const isJsonRpcEnvelope = Array.isArray(body)
      ? body.length > 0 && body.every((entry) => !!entry && typeof entry === 'object' && (entry as Record<string, unknown>).jsonrpc === '2.0')
      : !!body && typeof body === 'object' && (body as Record<string, unknown>).jsonrpc === '2.0'
    const rpcFailure = (Array.isArray(body) ? body : [body]).some(entry => entry?.error)
    report(!upstream.ok ? 'provider' : rpcFailure ? 'rpc_error' : 'success', status)
    // Preserve provider backoff for transient reads even with a JSON-RPC envelope.
    // Broadcasts and mixed batches keep the existing response contract.
    const transient = retryableRead && rpcFailure && [429, 502, 503, 504].includes(upstream.status)
    const responseStatus = transient ? upstream.status : (upstream.ok || isJsonRpcEnvelope ? 200 : 502)
    return { body: sanitized, status: responseStatus, headers: retryHeaders(upstream) }
  } catch (error) {
    const timedOut = timeout.signal.aborted || (error instanceof Error && error.name === 'AbortError')
    report(timedOut ? 'timeout' : error instanceof OversizedResponse ? 'oversized' : 'transport', status)
    const message = timedOut ? 'RPC upstream timed out' : 'RPC upstream is unavailable'
    return { body: rpcError(null, -32001, message), status: 502 }
  } finally {
    timeout.cancel()
  }
}

export function createRpcRoutes(options: RpcRoutesOptions): Hono {
  const routes = new Hono()
  const reads: PublicReads = new Map()
  const routeOptions = { ...options, rateLimiter: options.rateLimiter ?? createRpcRateLimiter() }
  const identityFor = (c: Context) => identityFromContext(c, options.trustForwardedHeaders === true)
  routes.post('/solana', (c) => proxyRequest(c.req.raw, 'solana', identityFor(c), routeOptions, reads))
  routes.post('/solana-devnet', (c) => proxyRequest(c.req.raw, 'solana-devnet', identityFor(c), routeOptions, reads))
  routes.post('/polygon', (c) => proxyRequest(c.req.raw, 'polygon', identityFor(c), routeOptions, reads))
  routes.all('*', (c) => c.json(rpcError(null, -32601, 'RPC route is not available'), 404))
  return routes
}

export type { JsonRpcRequest }
