import type { ResourceSpec } from '../internal/atlas-routes.js'
import { PRICE_USD_RE } from './config.js'

/**
 * Price and description per paid resource (#990). A resource with no
 * priceUsd (all of them today, D3: one $0.01 price) or no entry uses X402_PRICE_USD. Prices are strings, like X402_PRICE_USD.
 */
export interface PriceEntry {
  /** Omitted: the resource uses X402_PRICE_USD. */
  priceUsd?: string
  description: string
}

export type PriceTable = Readonly<Record<string, PriceEntry>>

export const PRICING: PriceTable = {
  entities: {
    description: 'MyBoon entities: the organizations, assets, protocols, people and topics we track, with a one-paragraph summary each.',
  },
  'entity-items': {
    description: 'Dated events attached to an entity, each with a title, summary and angle.',
  },
  'latest-updates': {
    description: "MyBoon's written briefings per entity: what happened, how we got here, what to watch.",
  },
  analyst: {
    description: "The analyst's kept decisions: why a signal matters, which entities it touches, and how confident it is.",
  },
}

/** A public resource that has a valid price: it gets a 402 route, a menu entry and an OpenAPI operation. */
export interface PaidResource {
  spec: ResourceSpec
  priceUsd: string
  description: string
}

/**
 * The price and description for one resource, or `{ invalid }` when its table price is not a
 * positive USD amount. A resource with no table entry uses the fallback price and `Atlas <name>`.
 */
export function priceFor(name: string, fallbackUsd: string, table: PriceTable = PRICING): Required<PriceEntry> | { invalid: string } {
  if (!Object.hasOwn(table, name)) return { priceUsd: fallbackUsd, description: `Atlas ${name}` }
  const entry = table[name]
  const priceUsd = entry.priceUsd ?? fallbackUsd
  if (!PRICE_USD_RE.test(priceUsd) || Number(priceUsd) <= 0) {
    return { invalid: `price for ${name} ("${priceUsd}") is not a positive USD amount; ${name} is not paid-routed` }
  }
  return { priceUsd, description: entry.description }
}

/**
 * Splits the public resources into the ones that can be paid for and the warnings for the
 * ones that cannot. An invalid resource is dropped, so it is never routed, listed or served.
 */
export function priceResources(
  resources: readonly ResourceSpec[],
  fallbackUsd: string,
  table: PriceTable = PRICING,
): { paid: PaidResource[]; invalid: string[] } {
  const paid: PaidResource[] = []
  const invalid: string[] = []
  for (const spec of resources) {
    const price = priceFor(spec.name, fallbackUsd, table)
    if ('invalid' in price) invalid.push(price.invalid)
    else paid.push({ spec, priceUsd: price.priceUsd, description: price.description })
  }
  return { paid, invalid }
}
