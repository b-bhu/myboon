import { createHash } from 'node:crypto'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { paymentMiddleware, x402ResourceServer } from '@x402/hono'
import { HTTPFacilitatorClient, type FacilitatorClient, type RoutesConfig } from '@x402/core/server'
import { decodePaymentSignatureHeader } from '@x402/core/http'
import { ExactSvmScheme } from '@x402/svm/exact/server'
import { SettlementCache } from '@x402/svm'
import { createAtlasReadRoutes } from '../internal/atlas-routes.js'
import { PUBLIC_ATLAS_RESOURCES } from './public-resources.js'
import type { X402Settings } from './config.js'

export interface X402RoutesConfig extends X402Settings {
  supabaseUrl: string
  serviceRoleKey: string
  /** Tests pass a fake facilitator; production leaves it out and gets the HTTP facilitator at facilitatorUrl. */
  facilitator?: FacilitatorClient
  /** Upstream PostgREST fetch for the Atlas read engine; tests pass a stub. */
  fetchImpl?: typeof fetch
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
  server.onVerifiedPaymentCanceled(async (context) => {
    release(context)
  })

  const app = new Hono()
  app.use('*', cors({ exposeHeaders: ['PAYMENT-REQUIRED', 'PAYMENT-RESPONSE'] }))
  app.use('*', async (c, next) => {
    await next()
    c.header('Cache-Control', 'no-store')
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
  app.route('/', createAtlasReadRoutes({
    resources: PUBLIC_ATLAS_RESOURCES,
    supabaseUrl: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    logLabel: 'x402/v1',
    fetchImpl: config.fetchImpl,
  }))
  return app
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
