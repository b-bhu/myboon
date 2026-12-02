import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { AsyncLocalStorage } from 'node:async_hooks'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { paymentMiddleware, x402ResourceServer } from '@x402/hono'
import { HTTPFacilitatorClient, type FacilitatorClient, type RoutesConfig } from '@x402/core/server'
import { decodePaymentSignatureHeader } from '@x402/core/http'
import { bazaarResourceServerExtension, declareDiscoveryExtension } from '@x402/extensions/bazaar'
import { ExactSvmScheme } from '@x402/svm/exact/server'
import { getUsdcAddress, SettlementCache } from '@x402/svm'
import { allowedFields, createAtlasReadRoutes, type ResourceSpec } from '../internal/atlas-routes.js'
import { PUBLIC_ATLAS_RESOURCES } from './public-resources.js'
import { PRICING, priceResources, type PaidResource, type PriceTable } from './pricing.js'
import { buildOpenApi, queryProperties } from './openapi.js'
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
  /** Per-resource prices and descriptions (#990). Tests pass their own table; production uses PRICING. */
  pricing?: PriceTable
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
 * The paid Atlas API (#988, #990). Mount it at `/x402/v1`: the payment middleware keys its routes
 * by the full path (`GET /x402/v1/entities`). These are free: the menu (`/`), the agent guide
 * (`/guide.md`) and the OpenAPI file (`/openapi.json`). Each public resource is paid, at its own
 * price from pricing.ts. Settlement happens only when the engine answers below 400.
 */
export function createX402Routes(config: X402RoutesConfig): Hono {
  const network = config.network
  const facilitator = config.facilitator ?? new HTTPFacilitatorClient({ url: config.facilitatorUrl })
  const server = new x402ResourceServer(facilitator).register(network, new ExactSvmScheme())
  const log = config.log ?? ((line: string) => console.log(line))
  const attempts = new AsyncLocalStorage<PaidAttempt>()

  // A resource with an invalid price is dropped here: it is not routed, listed or served (its path is 404).
  const { paid, invalid } = priceResources(PUBLIC_ATLAS_RESOURCES, config.priceUsd, config.pricing ?? PRICING)
  for (const message of invalid) console.warn(`[x402] ${message}`)
  const guideTemplate = readFileSync(new URL('./guide.md', import.meta.url), 'utf8')
  if (config.bazaarEnabled) server.registerExtension(bazaarResourceServerExtension)

  const routes: RoutesConfig = Object.fromEntries(paid.map(({ spec, priceUsd, description }) => [
    `GET /x402/v1/${spec.name}`,
    {
      accepts: { scheme: 'exact', price: `$${priceUsd}`, network, payTo: config.payTo, maxTimeoutSeconds: 60 },
      description,
      mimeType: 'application/json',
      ...(config.bazaarEnabled ? { extensions: bazaarFor(spec) } : {}),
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
    // The library copies the request URL into the 402's resource.url. Behind the TLS proxy that
    // URL is http://127.0.0.1:3000/..., so rebuild it from the forwarded scheme and host first.
    const origin = publicOrigin(c.req.raw)
    const url = new URL(c.req.url)
    if (origin !== url.origin) c.req.raw = new Request(origin + url.pathname + url.search, c.req.raw)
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
  // Free routes (#990). They are not keys in `routes`, so the payment middleware does not gate
  // them, and their paths do not name a resource, so the log wrapper writes nothing for them.
  // They are registered before the engine mount, so they win over the engine's `/` and `/:resource`.
  app.get('/', (c) => {
    const origin = publicOrigin(c.req.raw)
    return c.json({
      name: 'MyBoon',
      guide: `${origin}/x402/v1/guide.md`,
      payment: { x402Version: 2, scheme: 'exact', network, asset: getUsdcAddress(network), payTo: config.payTo },
      resources: paid.map(({ spec, priceUsd, description }) => ({
        name: spec.name,
        description,
        priceUsd: Number(priceUsd),
        sort: spec.sortColumn,
        columns: allowedFields(spec),
        filters: Object.keys(queryProperties(spec)),
        example: `${origin}/x402/v1/${spec.name}?since=24h&limit=10`,
      })),
    })
  })
  app.get('/guide.md', (c) => c.text(
    fillGuide(guideTemplate, { origin: publicOrigin(c.req.raw), network, paid }),
    200,
    { 'Content-Type': 'text/markdown; charset=utf-8' },
  ))
  app.get('/openapi.json', (c) => c.json(buildOpenApi(paid, publicOrigin(c.req.raw))))
  app.route('/', createAtlasReadRoutes({
    resources: paid.map(({ spec }) => spec),
    supabaseUrl: config.supabaseUrl,
    serviceRoleKey: config.serviceRoleKey,
    logLabel: 'x402/v1',
    fetchImpl: config.fetchImpl,
  }))
  return app
}

/** The Bazaar discovery extension for one GET resource (#990). Declared only when X402_BAZAAR_ENABLED=true. */
function bazaarFor(spec: ResourceSpec) {
  return declareDiscoveryExtension({
    input: { since: '24h', limit: 10 },
    inputSchema: { properties: queryProperties(spec) },
  })
}

/** The agent guide with its placeholders filled in (#990). Function replacements keep `$` in prices literal. */
/**
 * The origin buyers should use in links. Behind the TLS-ending proxy the API sees http://,
 * so the forwarded scheme and host win when present. A spoofed header only changes the links
 * shown to the same caller.
 */
function publicOrigin(req: Request): string {
  const url = new URL(req.url)
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const host = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  return `${proto === 'https' || proto === 'http' ? proto : url.protocol.replace(':', '')}://${host || url.host}`
}

function fillGuide(template: string, values: { origin: string; network: string; paid: PaidResource[] }): string {
  const resources = values.paid
    .map(({ spec, priceUsd, description }) => `- \`${spec.name}\` ($${priceUsd} per call): ${description}`)
    .join('\n')
  const filters = values.paid
    .map(({ spec }) => `- \`${spec.name}\`: ${spec.filters.map((f) => `\`${f.name}\``).join(', ') || 'none'}`)
    .join('\n')
  return template
    .replaceAll('{{origin}}', () => values.origin)
    .replaceAll('{{network}}', () => values.network)
    .replaceAll('{{resources}}', () => resources)
    .replaceAll('{{filters}}', () => filters)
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
