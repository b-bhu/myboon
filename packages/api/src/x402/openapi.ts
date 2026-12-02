import { allowedFields, type FilterSpec, type ResourceSpec } from '../internal/atlas-routes.js'
import type { PaidResource } from './pricing.js'

type Schema = Record<string, unknown>

/** The origin baked into the committed snapshot (docs/modules/x402/pay-skills/openapi.json) and PAY.md's service_url. */
export const SNAPSHOT_ORIGIN = 'https://api.myboon.tech'

/**
 * The query parameters one resource accepts, as JSON Schema properties: the common ones the
 * engine reads plus the resource's filters. The menu, OpenAPI and the Bazaar input all use it.
 */
export function queryProperties(spec: ResourceSpec): Record<string, Schema> {
  const properties: Record<string, Schema> = {
    since: { type: 'string', description: 'Start of the window: a duration such as 24h or 7d, or an ISO date.' },
    until: { type: 'string', description: 'End of the window, same formats as since.' },
    limit: { type: 'integer', minimum: 1, maximum: 200, default: 50, description: 'Rows per page, 1 to 200.' },
    cursor: { type: 'string', description: 'nextCursor from the previous page.' },
    order: { type: 'string', enum: ['asc', 'desc'], default: 'desc' },
    fields: { type: 'string', description: `Comma-separated subset of: ${allowedFields(spec).join(', ')}.` },
  }
  for (const filter of spec.filters) properties[filter.name] = filterSchema(filter)
  return properties
}

function filterSchema(filter: FilterSpec): Schema {
  switch (filter.kind) {
    case 'enum':
      return { type: 'string', enum: [...filter.values!] }
    case 'bool':
    case 'present':
      return { type: 'string', enum: ['true', 'false'] }
    case 'q':
      return { type: 'string', minLength: 2, maxLength: 100, description: 'Contains search, case-insensitive.' }
    case 'entity':
    case 'targets':
      return { type: 'string', description: 'Entity slug, for example aave.' }
    default:
      return { type: 'string' }
  }
}

/**
 * The OpenAPI 3.1 document for the paid API (#990), built from the priced resources at request
 * time (and for the committed snapshot). One GET operation per resource, with its price in the
 * description, its query parameters, a 200 listing the public columns and a 402.
 */
export function buildOpenApi(resources: readonly PaidResource[], origin: string): Schema {
  const paths: Record<string, Schema> = {}
  for (const { spec, priceUsd, description } of resources) {
    const columns = Object.fromEntries(allowedFields(spec).map((field) => [field, {}]))
    const properties = queryProperties(spec)
    paths[`/x402/v1/${spec.name}`] = {
      get: {
        operationId: `get_${spec.name.replace(/-/g, '_')}`,
        summary: description,
        description: `${description} Costs $${priceUsd} USDC per call on Solana.`,
        parameters: Object.entries(properties).map(([name, schema]) => ({ name, in: 'query', required: false, schema })),
        responses: {
          '200': {
            description: 'The public rows, one page at a time.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    [spec.responseKey]: { type: 'array', items: { type: 'object', properties: columns } },
                    nextCursor: { type: ['string', 'null'] },
                  },
                },
              },
            },
          },
          '402': { description: 'Payment required. The PAYMENT-REQUIRED header carries the price and the payment details.' },
        },
      },
    }
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'MyBoon paid Atlas API',
      version: '1.0.0',
      description: 'Pay per call in USDC on Solana (x402). The free menu is GET /x402/v1 and the agent guide is GET /x402/v1/guide.md.',
    },
    servers: [{ url: origin }],
    paths,
  }
}
