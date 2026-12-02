import { parseArgs } from 'node:util'
import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from '@x402/core/http'
import type { PaymentRequirements } from '@x402/core/types'
import {
  SOLANA_DEVNET_CAIP2,
  SOLANA_MAINNET_CAIP2,
  USDC_DEVNET_ADDRESS,
  USDC_MAINNET_ADDRESS,
} from '@x402/svm'
import { getBase58Encoder } from '@solana/kit'

/**
 * Helpers for the `x402:pay` script (#989). Everything here is pure: no network, no signing.
 * The CLI (`x402-pay.ts`) wires these to real fetch and to the x402 client.
 *
 * The key is never printed, logged, or taken from argv. Error messages below never echo an input value.
 */

export const SVM_KEY_ENV = 'SVM_PRIVATE_KEY'
export const DEFAULT_MAX_USD = '0.05'
export const EXIT_OK = 0
export const EXIT_ERROR = 1
export const EXIT_OVER_CAP = 2

export const USAGE = 'Usage: pnpm --filter @myboon/api x402:pay -- --base <API origin> --resource <name> '
  + '[--query "since=24h&limit=10"] [--max-usd 0.05] [--network devnet] [--allow-mainnet]'

export type Cluster = 'devnet' | 'mainnet'
export type CaipNetwork = `${string}:${string}`

const CLUSTER_NETWORK: Record<Cluster, CaipNetwork> = {
  devnet: SOLANA_DEVNET_CAIP2 as CaipNetwork,
  mainnet: SOLANA_MAINNET_CAIP2 as CaipNetwork,
}
const CLUSTER_USDC: Record<Cluster, string> = {
  devnet: USDC_DEVNET_ADDRESS,
  mainnet: USDC_MAINNET_ADDRESS,
}

const USD_RE = /^\d+(\.\d{1,6})?$/
const UNITS_PER_USD = 1_000_000n

export interface PayArgs {
  base: string
  resource: string
  query: string
  maxUsd: string
  cluster: Cluster
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string }

/** "0.05" -> 50000n (USDC base units, 6 decimals). undefined when the text is not a USD amount. */
export function parseUsdToBaseUnits(text: string): bigint | undefined {
  const match = USD_RE.exec(text)
  if (!match) return undefined
  const [whole, fraction = ''] = text.split('.')
  return BigInt(whole) * UNITS_PER_USD + BigInt(fraction.padEnd(6, '0'))
}

/** 10000n -> "0.01", 1000000n -> "1.00". At least two decimals. */
export function formatUsd(units: bigint): string {
  const whole = units / UNITS_PER_USD
  const fraction = (units % UNITS_PER_USD).toString().padStart(6, '0').replace(/0+$/, '').padEnd(2, '0')
  return `${whole}.${fraction}`
}

function clusterFromNetwork(value: string): Cluster | undefined {
  if (value === 'devnet' || value === CLUSTER_NETWORK.devnet) return 'devnet'
  if (value === 'mainnet' || value === CLUSTER_NETWORK.mainnet) return 'mainnet'
  return undefined
}

/** Validates argv. Refuses mainnet unless --allow-mainnet is passed. Never echoes an argument value. */
export function parsePayArgs(argv: readonly string[]): ParseResult<PayArgs> {
  let parsed: ReturnType<typeof parseArgs<{
    options: {
      base: { type: 'string' }
      resource: { type: 'string' }
      query: { type: 'string' }
      'max-usd': { type: 'string' }
      network: { type: 'string' }
      'allow-mainnet': { type: 'boolean' }
    }
    allowPositionals: true
  }>>
  try {
    parsed = parseArgs({
      // pnpm forwards the `--` from `pnpm x402:pay -- --base ...`; drop it so the flags still parse.
      args: argv[0] === '--' ? argv.slice(1) : [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        base: { type: 'string' },
        resource: { type: 'string' },
        query: { type: 'string' },
        'max-usd': { type: 'string' },
        network: { type: 'string' },
        'allow-mainnet': { type: 'boolean' },
      },
    })
  } catch {
    return { ok: false, error: 'Unknown or malformed option.' }
  }
  const { values, positionals } = parsed
  if (positionals.length > 0) {
    return { ok: false, error: 'Unexpected argument. Pass only flags. The key comes from SVM_PRIVATE_KEY, never from the command line.' }
  }
  if (!values.base) return { ok: false, error: '--base is required (the API origin).' }
  if (!values.resource) return { ok: false, error: '--resource is required.' }

  let base: string
  try {
    const url = new URL(values.base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('protocol')
    base = url.origin
  } catch {
    return { ok: false, error: '--base must be an http or https origin, for example http://localhost:3000.' }
  }

  const maxUsd = values['max-usd'] ?? DEFAULT_MAX_USD
  const maxUnits = parseUsdToBaseUnits(maxUsd)
  if (maxUnits === undefined || maxUnits <= 0n) {
    return { ok: false, error: '--max-usd must be a positive USD amount with up to 6 decimals.' }
  }

  const cluster = clusterFromNetwork(values.network ?? 'devnet')
  if (!cluster) return { ok: false, error: '--network must be devnet or mainnet.' }
  if (cluster === 'mainnet' && !values['allow-mainnet']) {
    return { ok: false, error: 'Mainnet is refused. Pass --allow-mainnet to run on mainnet.' }
  }

  return {
    ok: true,
    value: {
      base,
      resource: values.resource,
      query: (values.query ?? '').replace(/^\?/, ''),
      maxUsd,
      cluster,
    },
  }
}

/**
 * Reads SVM_PRIVATE_KEY. Accepts a base58 64-byte secret key (Phantom/Solflare export) or a
 * JSON array of 64 bytes (solana-keygen). Returns the 32-byte seed (the first half).
 */
export function parseSvmSecretKey(raw: string): ParseResult<Uint8Array> {
  const text = raw.trim()
  const badKey = 'SVM_PRIVATE_KEY must be a base58 64-byte secret key or a JSON array of 64 bytes.'
  let bytes: Uint8Array
  if (text.startsWith('[')) {
    let list: unknown
    try {
      list = JSON.parse(text)
    } catch {
      return { ok: false, error: badKey }
    }
    if (!Array.isArray(list) || !list.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
      return { ok: false, error: badKey }
    }
    bytes = Uint8Array.from(list as number[])
  } else {
    try {
      bytes = new Uint8Array(getBase58Encoder().encode(text))
    } catch {
      return { ok: false, error: badKey }
    }
  }
  if (bytes.length !== 64) return { ok: false, error: badKey }
  return { ok: true, value: bytes.slice(0, 32) }
}

export interface MenuResource {
  name: string
  filters: string[]
}

/** Reads the free index: `{ resources: [{ name, sort, columns, filters }] }`. */
export function parseMenu(body: unknown): ParseResult<MenuResource[]> {
  const list = (body as { resources?: unknown } | null)?.resources
  if (!Array.isArray(list)) return { ok: false, error: 'The free menu did not list any resources.' }
  const resources: MenuResource[] = []
  for (const entry of list) {
    const name = (entry as { name?: unknown } | null)?.name
    if (typeof name !== 'string' || name === '') {
      return { ok: false, error: 'The free menu has an entry without a name.' }
    }
    const filters = (entry as { filters?: unknown }).filters
    resources.push({
      name,
      filters: Array.isArray(filters) ? filters.filter((f): f is string => typeof f === 'string') : [],
    })
  }
  return { ok: true, value: resources }
}

export interface PriceQuote {
  network: string
  scheme: string
  asset: string
  /** Atomic units as a decimal string, from accepts[0]. */
  amount: string
  payTo: string
  requirements: PaymentRequirements
}

/** Decodes PAYMENT-REQUIRED (base64 JSON) and takes accepts[0]. */
export function quoteFromPaymentRequired(header: string): ParseResult<PriceQuote> {
  let decoded: ReturnType<typeof decodePaymentRequiredHeader>
  try {
    decoded = decodePaymentRequiredHeader(header)
  } catch {
    return { ok: false, error: 'PAYMENT-REQUIRED did not decode. No payment made.' }
  }
  const requirements = decoded.accepts?.[0]
  if (!requirements) return { ok: false, error: 'PAYMENT-REQUIRED lists no payment option. No payment made.' }
  if (typeof requirements.amount !== 'string' || !/^\d+$/.test(requirements.amount)) {
    return { ok: false, error: 'PAYMENT-REQUIRED has a price that is not a whole number. No payment made.' }
  }
  return {
    ok: true,
    value: {
      network: requirements.network,
      scheme: requirements.scheme,
      asset: requirements.asset,
      amount: requirements.amount,
      payTo: requirements.payTo,
      requirements,
    },
  }
}

export type QuoteVerdict = { ok: true } | { ok: false; exit: typeof EXIT_ERROR | typeof EXIT_OVER_CAP; error: string }

/**
 * Decides whether to pay. Exit 2 only for a price above --max-usd (a price equal to the cap pays).
 * Also refuses a network other than the one asked for, a scheme other than exact, and any asset
 * other than USDC on that cluster, because --max-usd is a USD cap.
 */
export function judgeQuote(quote: PriceQuote, args: Pick<PayArgs, 'cluster' | 'maxUsd'>): QuoteVerdict {
  const expectedNetwork = CLUSTER_NETWORK[args.cluster]
  if (quote.network !== expectedNetwork) {
    return { ok: false, exit: EXIT_ERROR, error: `The server asks for network ${quote.network}, but this run is for ${expectedNetwork}. No payment made.` }
  }
  if (quote.scheme !== 'exact') {
    return { ok: false, exit: EXIT_ERROR, error: `The server asks for scheme "${quote.scheme}". Only "exact" is supported. No payment made.` }
  }
  if (quote.asset !== CLUSTER_USDC[args.cluster]) {
    return { ok: false, exit: EXIT_ERROR, error: `The server asks for asset ${quote.asset}, which is not USDC on ${args.cluster}. No payment made.` }
  }
  const maxUnits = parseUsdToBaseUnits(args.maxUsd) ?? 0n
  if (BigInt(quote.amount) > maxUnits) {
    return { ok: false, exit: EXIT_OVER_CAP, error: `The price $${formatUsd(BigInt(quote.amount))} is over --max-usd $${args.maxUsd}. No payment made.` }
  }
  return { ok: true }
}

/** The settlement transaction from PAYMENT-RESPONSE. */
export function readReceipt(header: string | null): ParseResult<{ signature: string }> {
  if (!header) return { ok: false, error: 'The paid response had no PAYMENT-RESPONSE receipt.' }
  let settled: ReturnType<typeof decodePaymentResponseHeader>
  try {
    settled = decodePaymentResponseHeader(header)
  } catch {
    return { ok: false, error: 'PAYMENT-RESPONSE did not decode.' }
  }
  if (!settled.success || !settled.transaction) {
    return { ok: false, error: `Settlement did not succeed${settled.errorReason ? `: ${settled.errorReason}` : ''}.` }
  }
  return { ok: true, value: { signature: settled.transaction } }
}

export function explorerTxUrl(signature: string, cluster: Cluster): string {
  const base = `https://explorer.solana.com/tx/${signature}`
  return cluster === 'devnet' ? `${base}?cluster=devnet` : base
}

/** The first array-valued key of `{ <key>: rows[], nextCursor }`. */
export function pickRows(body: unknown): { key: string | undefined; rows: unknown[]; nextCursor: unknown } {
  if (!body || typeof body !== 'object') return { key: undefined, rows: [], nextCursor: null }
  const record = body as Record<string, unknown>
  const key = Object.keys(record).find((k) => Array.isArray(record[k]))
  return {
    key,
    rows: key ? (record[key] as unknown[]) : [],
    nextCursor: record.nextCursor ?? null,
  }
}

export interface PaidResultInput {
  status: number
  signature: string
  cluster: Cluster
  responseKey: string | undefined
  rows: readonly unknown[]
  nextCursor: unknown
}

/** Success output: status, tx, explorer link, first 3 rows, nextCursor. Never the key or the payment header. */
export function formatPaidResult(input: PaidResultInput): string[] {
  const lines = [
    `Paid. Status ${input.status}.`,
    `Settlement tx: ${input.signature}`,
    `Explorer: ${explorerTxUrl(input.signature, input.cluster)}`,
  ]
  if (input.responseKey === undefined) {
    lines.push('The response had no list of rows.')
  } else {
    const shown = input.rows.slice(0, 3)
    lines.push(`First ${shown.length} of ${input.rows.length} rows from "${input.responseKey}":`)
    for (const row of shown) lines.push(`  ${JSON.stringify(row)}`)
  }
  lines.push(`nextCursor: ${input.nextCursor === null || input.nextCursor === undefined ? 'null' : String(input.nextCursor)}`)
  return lines
}

export interface PayDeps {
  env: Readonly<Record<string, string | undefined>>
  /** Plain fetch for the free menu and the unpaid probe. */
  fetch: typeof fetch
  /** Builds the paying fetch for one run. The CLI wires @x402/fetch here; tests pass a fake. */
  buildPayingFetch: (input: {
    network: CaipNetwork
    seed: Uint8Array
    maxBaseUnits: bigint
    /** Called if the client is about to sign a price above the cap (a price that changed after the probe). */
    onOverCap: (amount: string) => void
  }) => Promise<typeof fetch>
  log: (line: string) => void
  error: (line: string) => void
}

const MAX_ERROR_BODY_CHARS = 1000

async function reportHttpFailure(res: Response, deps: PayDeps): Promise<void> {
  const text = await res.text().catch(() => '')
  deps.error(`HTTP ${res.status}${text ? `: ${text.slice(0, MAX_ERROR_BODY_CHARS)}` : ''}`)
}

/**
 * The whole run: menu, unpaid probe, price check, one paid call, receipt and rows.
 * Returns the exit code: 0 paid and printed, 1 error (no payment unless it failed after paying), 2 over --max-usd.
 */
export async function runX402Pay(argv: readonly string[], deps: PayDeps): Promise<number> {
  const parsed = parsePayArgs(argv)
  if (!parsed.ok) {
    deps.error(parsed.error)
    deps.error(USAGE)
    return EXIT_ERROR
  }
  const args = parsed.value
  const network = CLUSTER_NETWORK[args.cluster]
  const maxBaseUnits = parseUsdToBaseUnits(args.maxUsd) ?? 0n

  const rawKey = deps.env[SVM_KEY_ENV]
  if (!rawKey) {
    deps.error(`set ${SVM_KEY_ENV} (a ${args.cluster} wallet secret key, env only)`)
    return EXIT_ERROR
  }
  const seed = parseSvmSecretKey(rawKey)
  if (!seed.ok) {
    deps.error(seed.error)
    return EXIT_ERROR
  }

  try {
    // Step 1: the free menu. No payment.
    const menuRes = await deps.fetch(`${args.base}/x402/v1`)
    if (!menuRes.ok) {
      deps.error('Could not read the free menu.')
      await reportHttpFailure(menuRes, deps)
      return EXIT_ERROR
    }
    const menuJson: unknown = await menuRes.json().catch(() => undefined)
    const menu = parseMenu(menuJson)
    if (!menu.ok) {
      deps.error(menu.error)
      return EXIT_ERROR
    }
    deps.log(`Free menu at ${args.base}:`)
    for (const r of menu.value) deps.log(`  ${r.name}  filters: ${r.filters.join(', ')}`)

    const entry = menu.value.find((r) => r.name === args.resource)
    if (!entry) {
      deps.error('No resource with that name in the free menu. Pick one of the names above. No payment made.')
      return EXIT_ERROR
    }

    // Step 2: unpaid probe for the price. Only a 402 is expected here.
    const query = args.query ? `?${args.query}` : ''
    const url = `${args.base}/x402/v1/${entry.name}${query}`
    const probe = await deps.fetch(url)
    if (probe.status !== 402) {
      deps.error('Expected a 402 price quote, got a different answer. No payment made.')
      await reportHttpFailure(probe, deps)
      return EXIT_ERROR
    }
    const header = probe.headers.get('PAYMENT-REQUIRED')
    await probe.text().catch(() => '')
    if (!header) {
      deps.error('The 402 came without a PAYMENT-REQUIRED header. No payment made.')
      return EXIT_ERROR
    }
    const quote = quoteFromPaymentRequired(header)
    if (!quote.ok) {
      deps.error(quote.error)
      return EXIT_ERROR
    }
    deps.log(`Price: $${formatUsd(BigInt(quote.value.amount))} (${quote.value.amount} base units)`)
    deps.log(`Network: ${quote.value.network}`)
    deps.log(`Asset: ${quote.value.asset}`)
    deps.log(`Pay to: ${quote.value.payTo}`)
    const verdict = judgeQuote(quote.value, args)
    if (!verdict.ok) {
      deps.error(verdict.error)
      return verdict.exit
    }

    // Step 3: the paid call. The client re-checks the cap on the exact requirement it signs.
    let overCapAmount: string | undefined
    const payingFetch = await deps.buildPayingFetch({
      network,
      seed: seed.value,
      maxBaseUnits,
      onOverCap: (amount) => { overCapAmount = amount },
    })
    let paid: Response
    try {
      paid = await payingFetch(url)
    } catch (err) {
      if (overCapAmount !== undefined) {
        deps.error(`The price changed to $${formatUsd(BigInt(overCapAmount))}, over --max-usd $${args.maxUsd}. No payment made.`)
        return EXIT_OVER_CAP
      }
      deps.error(`Payment failed: ${err instanceof Error ? err.message : String(err)}`)
      return EXIT_ERROR
    }
    if (overCapAmount !== undefined) {
      deps.error(`The price changed to $${formatUsd(BigInt(overCapAmount))}, over --max-usd $${args.maxUsd}. No payment made.`)
      return EXIT_OVER_CAP
    }
    if (!paid.ok) {
      deps.error('The server did not accept the payment.')
      await reportHttpFailure(paid, deps)
      return EXIT_ERROR
    }
    const receipt = readReceipt(paid.headers.get('PAYMENT-RESPONSE'))
    if (!receipt.ok) {
      deps.error(receipt.error)
      return EXIT_ERROR
    }
    const body: unknown = await paid.json().catch(() => undefined)
    const { key, rows, nextCursor } = pickRows(body)
    for (const line of formatPaidResult({
      status: paid.status,
      signature: receipt.value.signature,
      cluster: args.cluster,
      responseKey: key,
      rows,
      nextCursor,
    })) {
      deps.log(line)
    }
    return EXIT_OK
  } catch (err) {
    deps.error(`Request failed: ${err instanceof Error ? err.message : String(err)}`)
    return EXIT_ERROR
  }
}
