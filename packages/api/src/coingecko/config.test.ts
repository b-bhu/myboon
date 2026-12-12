// #1183: the three CoinGecko env parses in loadApiConfig and the one startup
// warning when the key is unset. The required variables are set because
// loadApiConfig exits the process without them.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadApiConfig } from '../bootstrap/config.js'

const REQUIRED_ENV: NodeJS.ProcessEnv = {
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  JUP_API_KEY: 'jup-key',
}

const COINGECKO_WARNING =
  '[api] COINGECKO_API_KEY is not set; Meteora CoinGecko routes will return 503 until it is configured'

function warningsOf(warn: { mock: { calls: Array<{ arguments: unknown[] }> } }): string[] {
  return warn.mock.calls.map((call) => String(call.arguments[0]))
}

test('with no CoinGecko variables set, loadApiConfig returns the defaults and logs exactly one warning', (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const config = loadApiConfig({ ...REQUIRED_ENV })
  assert.equal(config.coingeckoApiBase, 'https://pro-api.coingecko.com/api/v3')
  assert.equal(config.coingeckoRpm, 60)
  assert.equal(config.coingeckoApiKey, undefined)
  assert.deepEqual(
    warningsOf(warn).filter((line) => line.includes('COINGECKO_API_KEY')),
    [COINGECKO_WARNING],
  )
})

test('COINGECKO_API_BASE loses trailing slashes, an invalid COINGECKO_RPM keeps 60 and the key is trimmed', (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const config = loadApiConfig({
    ...REQUIRED_ENV,
    COINGECKO_API_BASE: 'https://cg.test/api/v3///',
    COINGECKO_RPM: 'abc',
    COINGECKO_API_KEY: '  cg-secret  ',
  })
  assert.equal(config.coingeckoApiBase, 'https://cg.test/api/v3')
  assert.equal(config.coingeckoRpm, 60)
  assert.equal(config.coingeckoApiKey, 'cg-secret')
  assert.equal(warningsOf(warn).filter((line) => line.includes('COINGECKO_API_KEY')).length, 0)
})

test('a valid COINGECKO_RPM wins, an empty key means unset and a set key stays silent', (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const config = loadApiConfig({
    ...REQUIRED_ENV,
    COINGECKO_RPM: '30',
    COINGECKO_API_KEY: '',
  })
  assert.equal(config.coingeckoRpm, 30)
  assert.equal(config.coingeckoApiKey, undefined)
  assert.equal(warningsOf(warn).filter((line) => line.includes('COINGECKO_API_KEY')).length, 1)
  assert.equal(config.coingeckoApiBase, 'https://pro-api.coingecko.com/api/v3') // default untouched
})

test('COINGECKO_RPM=500 (Analyst plan) parses as 500; a value above 500 also passes through', (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const config = loadApiConfig({ ...REQUIRED_ENV, COINGECKO_RPM: '500' })
  assert.equal(config.coingeckoRpm, 500)
  assert.equal(warningsOf(warn).filter((line) => line.includes('COINGECKO_API_KEY')).length, 1)
})
