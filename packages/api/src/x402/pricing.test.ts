import assert from 'node:assert/strict'
import test from 'node:test'
import { PRICING, priceFor, priceResources, type PriceTable } from './pricing.js'
import { PUBLIC_ATLAS_RESOURCES } from './public-resources.js'

test('the price table covers the four public resources, sets no price (X402_PRICE_USD applies) and has the exact #990 descriptions', () => {
  assert.deepEqual(Object.keys(PRICING), ['entities', 'entity-items', 'latest-updates', 'analyst'])
  for (const entry of Object.values(PRICING)) assert.equal(entry.priceUsd, undefined)
  assert.equal(PRICING.entities.description, 'MyBoon entities: the organizations, assets, protocols, people and topics we track, with a one-paragraph summary each.')
  assert.equal(PRICING['entity-items'].description, 'Dated events attached to an entity, each with a title, summary and angle.')
  assert.equal(PRICING['latest-updates'].description, "MyBoon's written briefings per entity: what happened, how we got here, what to watch.")
  assert.equal(PRICING.analyst.description, "The analyst's kept decisions: why a signal matters, which entities it touches, and how confident it is.")
})

test('priceFor returns the table price and description for a listed resource', () => {
  const table: PriceTable = { entities: { priceUsd: '0.05', description: 'Custom copy' } }
  assert.deepEqual(priceFor('entities', '0.01', table), { priceUsd: '0.05', description: 'Custom copy' })
})

test('a resource missing from the table uses the fallback price and the default description', () => {
  assert.deepEqual(priceFor('analyst', '0.02', { entities: { priceUsd: '0.05', description: 'x' } }), {
    priceUsd: '0.02',
    description: 'Atlas analyst',
  })
})

test('a zero, negative, non-numeric or over-precise table price is invalid and names the resource', () => {
  for (const bad of ['0', '-0.01', 'abc', '', '0.0000001']) {
    const result = priceFor('entities', '0.01', { entities: { priceUsd: bad, description: 'x' } })
    assert.ok('invalid' in result, `"${bad}" should be invalid`)
    assert.match(result.invalid, /entities/)
    assert.match(result.invalid, /not paid-routed/)
  }
})

test('priceResources keeps the valid resources and drops only the invalid one, with one message', () => {
  const table: PriceTable = {
    ...PRICING,
    entities: { priceUsd: '0', description: 'x' },
  }
  const { paid, invalid } = priceResources(PUBLIC_ATLAS_RESOURCES, '0.01', table)
  assert.deepEqual(paid.map((p) => p.spec.name), ['entity-items', 'latest-updates', 'analyst'])
  assert.equal(invalid.length, 1)
  assert.match(invalid[0], /entities/)
})

test('priceResources with the default table keeps all four resources and no warnings', () => {
  const { paid, invalid } = priceResources(PUBLIC_ATLAS_RESOURCES, '0.01')
  assert.deepEqual(paid.map((p) => p.priceUsd), ['0.01', '0.01', '0.01', '0.01'])
  assert.deepEqual(invalid, [])
})
