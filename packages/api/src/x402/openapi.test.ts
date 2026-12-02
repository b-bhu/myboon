import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { buildOpenApi, queryProperties, SNAPSHOT_ORIGIN } from './openapi.js'
import { priceResources } from './pricing.js'
import { PUBLIC_ATLAS_RESOURCES } from './public-resources.js'

const ORIGIN = 'https://example.test'
const PAID = priceResources(PUBLIC_ATLAS_RESOURCES, '0.01').paid
const PAY_SKILLS = new URL('../../../../docs/modules/x402/pay-skills/', import.meta.url)

test('the document is OpenAPI 3.1 with the request origin as its only server', () => {
  const doc = buildOpenApi(PAID, ORIGIN)
  assert.equal(doc.openapi, '3.1.0')
  assert.deepEqual(doc.servers, [{ url: ORIGIN }])
})

test('one GET operation per paid resource, each with its price, query parameters, a 200 and a 402', () => {
  const doc = buildOpenApi(PAID, ORIGIN) as { paths: Record<string, Record<string, any>> }
  assert.deepEqual(Object.keys(doc.paths), PAID.map((p) => `/x402/v1/${p.spec.name}`))
  for (const { spec } of PAID) {
    const op = doc.paths[`/x402/v1/${spec.name}`].get
    assert.ok(op, spec.name)
    assert.match(op.description, /Costs \$0\.01 USDC per call/, spec.name)
    assert.ok(op.responses['402'], `${spec.name} has a 402`)
    assert.ok(op.responses['200'].content['application/json'].schema.properties[spec.responseKey], spec.name)
    const names = op.parameters.map((p: { name: string }) => p.name)
    for (const common of ['since', 'until', 'limit', 'cursor', 'order', 'fields']) assert.ok(names.includes(common), `${spec.name} has ${common}`)
    for (const filter of spec.filters) assert.ok(names.includes(filter.name), `${spec.name} has ${filter.name}`)
  }
})

test('the 200 schema lists the public columns and entity fields for each resource', () => {
  const doc = buildOpenApi(PAID, ORIGIN) as { paths: Record<string, any> }
  const items = doc.paths['/x402/v1/entity-items'].get.responses['200'].content['application/json'].schema.properties.items.items
  assert.deepEqual(Object.keys(items.properties), ['id', 'title', 'summary', 'angle', 'occurred_at', 'created_at', 'image_url', 'entity_slug', 'entity_name'])
})

test('a filter with a fixed value set documents its allowed values', () => {
  const entities = queryProperties(PUBLIC_ATLAS_RESOURCES[0])
  assert.deepEqual((entities.type as { enum: string[] }).enum, ['organization', 'asset', 'protocol', 'person', 'topic', 'place', 'event', 'product', 'regulation'])
  assert.equal((entities.q as { minLength: number }).minLength, 2)
})

test('the committed pay-skills openapi.json is the script output for the snapshot origin', () => {
  const committed = JSON.parse(readFileSync(new URL('openapi.json', PAY_SKILLS), 'utf8'))
  assert.deepEqual(committed, buildOpenApi(PAID, SNAPSHOT_ORIGIN))
})

test('PAY.md has the #990 frontmatter exactly, with description and use_case inside their length limits', () => {
  const text = readFileSync(new URL('PAY.md', PAY_SKILLS), 'utf8')
  const frontmatter = text.split('---')[1]
  const lines = frontmatter.trim().split('\n')
  assert.deepEqual(lines, [
    'name: myboon',
    'title: MyBoon',
    `description: "Crypto entities, dated events and written briefings from MyBoon's news pipeline: who matters, what happened, what to watch. Paid per call in USDC on Solana."`,
    'use_case: "Get a briefing on a crypto token, protocol, person or topic, or the latest events attached to it."',
    'category: data',
    'service_url: https://api.myboon.tech/x402/v1',
    'openapi:',
    '  path: openapi.json',
  ])
  const description = lines[2].slice('description: "'.length, -1)
  const useCase = lines[3].slice('use_case: "'.length, -1)
  assert.ok(description.length >= 64 && description.length <= 255, `description is ${description.length}`)
  assert.ok(useCase.length >= 32 && useCase.length <= 255, `use_case is ${useCase.length}`)
})
