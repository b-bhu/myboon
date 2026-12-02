import { createHash } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { paymentMiddleware, x402ResourceServer } from '@x402/hono'
import { HTTPFacilitatorClient, type FacilitatorClient, type RoutesConfig } from '@x402/core/server'
import { decodePaymentSignatureHeader } from '@x402/core/http'
import { ExactSvmScheme } from '@x402/svm/exact/server'
import { SettlementCache } from '@x402/svm'
import { createAtlasReadRoutes } from '../internal/atlas-routes.js'
import { PUBLIC_ATLAS_RESOURCES } from './public-resources.js'
import { formatFailed, formatPaid, formatUnpaid, formatUsd } from './usage-log.js'
import type { X402Settings } from './config.js'

export interface X402RoutesConfig extends X402Settings {
  supabaseUrl: string
  serviceRoleKey: string
  /** Tests pass a fake facilitator; production leaves it out and gets the HTTP facilitator at facilitatorUrl. */
  facilitator?: FacilitatorClient
  /** Upstream PostgREST fetch for the Atlas read engine; tests pass a stub. */
  fetchImpl?: typeof fetch
  /** One `[x402] ...` line per paid, unpaid or failed call (#991). Defaults to console.log. */
  log?: (line: string) => void
}

const RESOURCE_PATH_PREFIX = '/x402/v1/'
const PUBLIC_RESOURCE_NAMES = new Set(PUBLIC_ATLAS_RESOURCES.map((spec) => spec.name))

/** The public resource a request path names (`/x402/v1/<name>`), or undefined. Never reads the query. */
function publicResourceName(path: string): string | undefined {
  if (!path.startsWith(RESOURCE_PATH_PREFIX)) return undefined
  const name = path.slice(RESOURCE_PATH_PREFIX.length)
  return PUBLIC_RESOURCE_NAMES.has(name) ? name : undefined
}

/**
 * What one paid-resource request has logged so far. It rides an AsyncLocalStorage so the
 * settle and cancel hooks, which get no Hono context, can reach the request's handler time
 * and row count. `logged` keeps the request to exactly one line.
 */
interface PaidAttempt {
  resource: string
  /** A PAYMENT-SIGNATURE (or X-PAYMENT, which the library also reads) was sent. */
  hadPayment: boolean
  handlerMs: number
  rows: number
  logged: boolean
}

/**
 * The paid Atlas API (#988). Mount it at `/x402/v1`: the payment middleware keys its routes
 * by the full path (`GET /x402/v1/entities`). `GET /x402/v1` (the index) is free; each public
 * resource is paid. Settlement happens only when the engine answers below 400.
 */
export function createX402Routes(config: X402RoutesConfig): Hono {
  const network = config.network
  const facilitator = config.facilitator ?? new HTTPFacilitatorClient({ url: config.facilitatorUrl })
  const server = new x402ResourceServer(facilitator).register(network, new ExactSvmScheme())
  const log = config.log ?? ((line: string) => console.log(line))
  const attempts = new AsyncLocalStorage<PaidAttempt>()

  const routes: RoutesConfig = Object.fromEntries(PUBLIC_ATLAS_RESOURCES.map((spec) => [
    `GET /x402/v1/${spec.name}`,
    {
      accepts: { scheme: 'exact', price: `$${config.priceUsd}`, network, payTo: config.payTo, maxTimeoutSeconds: 60 },
      description: `Atlas ${spec.name}`,
    },
  ]))

  // Replay guard (#987 verdict, SettlementCache). A payment is reserved before the handler
  // runs, so a second copy is refused with a 402 and no data. Any failure releases the
  // reservation so the same payment can be retried; a settled payment stays reserved.
  const ledger = new SettlementCache()
  const reservedKeys = new WeakMap<object, string>()
  const release = (context: { paymentPayload: object }) => {
    const key = reservedKeys.get(context.paymentPayload)
    if (key === undefined) return
    reservedKeys.delete(context.paymentPayload)
    ledger.delete(key)
  }
  server.onBeforeVerify(async (context) => {
    const key = settlementKey(context.paymentPayload)
    if (key === undefined) return undefined
    if (ledger.isDuplicate(key)) {
      return { abort: true, reason: 'payment_already_used', message: 'This payment was already used. Send a new payment.' }
    }
    reservedKeys.set(context.paymentPayload, key)
    return undefined
  })
  server.onAfterVerify(async (context) => {
    if (!context.result.isValid) release(context)
    return undefined
  })
  server.onVerifyFailure(async (context) => {
    release(context)
    return undefined
  })
  server.onSettleFailure(async (context) => {
    release(context)
    return undefined
  })
  // Log hooks (#991). Each paid call writes exactly one line: `paid` when the settle succeeds,
  // `failed` when the handler answers 4xx/5xx or throws (the payment is then cancelled, not
  // settled), and `unpaid` from the 402 path below for everything that is refused.
  server.onAfterSettle(async (context) => {
    const attempt = attempts.getStore()
    if (!attempt || attempt.logged) return
    attempt.logged = true
    log(formatPaid({
      resource: attempt.resource,
      amountUsd: formatUsd(context.requirements.amount),
      network: context.result.network,
      payer: context.result.payer ?? 'unknown',
      tx: context.result.transaction,
      rows: attempt.rows,
      ms: attempt.handlerMs,
    }))
  })
  server.onVerifiedPaymentCanceled(async (context) => {
    release(context)
    const attempt = attempts.getStore()
    if (!attempt || attempt.logged) return
    if (context.reason !== 'handler_failed' && context.reason !== 'handler_threw') return
    attempt.logged = true
    log(formatFailed({ resource: attempt.resource, status: context.responseStatus ?? 500 }))
  })

  const app = new Hono()
  app.use('*', cors({ exposeHeaders: ['PAYMENT-REQUIRED', 'PAYMENT-RESPONSE'] }))
  app.use('*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
  })
  // Logging wrapper for each public resource (#991). It runs before the decode step below, so
  // it still sees a malformed PAYMENT-SIGNATURE and can log that the request carried a payment.
  app.use('*', async (c, next) => {
    const resource = publicResourceName(c.req.path)
    if (resource === undefined || c.req.method !== 'GET') return next()
    const attempt: PaidAttempt = {
      resource,
      hadPayment: Boolean(c.req.header('PAYMENT-SIGNATURE') || c.req.header('X-PAYMENT')),
      handlerMs: 0,
      rows: 0,
      logged: false,
    }
    await attempts.run(attempt, () => next())
    if (attempt.logged) return
    const status = c.res.status
    if (status === 402) {
      log(formatUnpaid({ resource, reason: attempt.hadPayment ? 'invalid' : 'missing' }))
    } else if (attempt.hadPayment && status >= 400) {
      // A payment that was not settled and ended in an error the handler hooks did not see.
      log(formatFailed({ resource, status }))
    }
  })
  // The library logs the decoded text of a malformed PAYMENT-SIGNATURE (JSON.parse's message).
  // Drop a header that does not decode before the library sees it: it then answers the same
  // 402 with a fresh PAYMENT-REQUIRED, and no part of the header reaches the log.
  app.use('*', async (c, next) => {
    const header = c.req.header('PAYMENT-SIGNATURE')
    if (header !== undefined) {
      try {
        decodePaymentSignatureHeader(header)
      } catch {
        c.req.raw.headers.delete('PAYMENT-SIGNATURE')
      }
    }
    return next()
  })
  app.use('*', paymentMiddleware(routes, server))
  // Times the handler only: this runs after the payment check and before settlement.
  app.use('*', async (c, next) => {
    const attempt = attempts.getStore()
    if (!attempt) return next()
    const started = performance.now()
    await next()
    attempt.handlerMs = Math.round(performance.now() - started)
    attempt.rows = c.res.status < 400 ? await countRows(c.res) : 0
  })
  app.route('/', createAtlasReadRoutes({
    resources: PUBLIC_ATLAS_RESOURCES,
    supabaseUrl: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    logLabel: 'x402/v1',
    fetchImpl: config.fetchImpl,
  }))
  return app
}

/** Rows in a list response: the length of its one array field (`{ entities: [...], nextCursor }`). */
async function countRows(res: Response): Promise<number> {
  try {
    const body = await res.clone().json() as Record<string, unknown>
    const list = Object.values(body).find(Array.isArray)
    return Array.isArray(list) ? list.length : 0
  } catch {
    return 0
  }
}

/**
 * Replay key for an SVM exact payment: a hash of the transaction's message bytes (what the
 * svm facilitator keys its own cache on). The fee payer signs at settle, so the first
 * signature slot is empty here and cannot identify the payment. Falls back to the whole
 * transaction if the bytes do not look like a standard message, so the guard always applies.
 */
function settlementKey(paymentPayload: unknown): string | undefined {
  const transaction = (paymentPayload as { payload?: { transaction?: unknown } } | undefined)?.payload?.transaction
  if (typeof transaction !== 'string') return undefined
  const wire = Buffer.from(transaction, 'base64')
  const signatureCount = wire[0] ?? 0
  const messageStart = 1 + 64 * signatureCount
  const message = signatureCount > 0 && signatureCount < 0x80 && messageStart < wire.length
    ? wire.subarray(messageStart)
    : wire
  return createHash('sha256').update(message).digest('base64')
}
