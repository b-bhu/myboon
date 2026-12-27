import assert from 'node:assert/strict'
import test from 'node:test'
import { Hono } from 'hono'
import { SpotDataApiClient } from '@myboon/shared/spot'

import { createSpotRoutes } from './routes.js'

// createSpotRoutes takes the Helius URL as an option (#831) — pass a dummy
// value so requests reach the (mocked) fetch call instead of short-circuiting
// on "not configured".
const spotRoutes = createSpotRoutes({ heliusRpcUrl: 'https://example.test/helius' })

const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

// Each test uses its own wallet address so the module-level balances cache
// (keyed by wallet) can't leak state between tests in this process.
const WALLET_ALL = '7iNJ7CLNT8UBPANxkkrsURjzaktbomCVa93N1sKcVo9C'
const WALLET_SINGLE = '5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6'
const WALLET_MISSING = 'CoaxzEh8p5YyGLcj36Eo3cUThVJxeKCs7qvLAGDYwBcz'
const WALLET_UPSTREAM_DOWN = 'EYj9xKw6ZszwpyNibHY7JD5o3QgTVrSdcBp1fMJhrR9o'
const WALLET_EMPTY = 'DjVE6JNiYqPL2QXyCUUh8rNjHrbz9hXHNYt99MQ59qw1'
const WALLET_UNPRICED = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'

function heliusResponse() {
  return {
    jsonrpc: '2.0',
    id: 'myboon-spot',
    result: {
      nativeBalance: {
        lamports: 500_000_000,
        price_per_sol: 100,
        total_price: 50,
      },
      items: [
        {
          id: MINT,
          interface: 'FungibleToken',
          content: { metadata: { name: 'USD Coin', symbol: 'USDC' }, links: { image: 'https://example.com/usdc.png' } },
          token_info: {
            symbol: 'USDC',
            balance: 100_500_000,
            decimals: 6,
            price_info: { price_per_token: 1, total_price: 100.5, currency: 'USDC' },
          },
        },
        {
          id: 'NonFungibleMintAddress1111111111111111111',
          interface: 'V1_NFT',
          content: { metadata: { name: 'Some NFT' } },
        },
      ],
    },
  }
}

test('GET /:wallet/balances returns all token balances priced in USD, largest first', async () => {
  const app = new Hono()
  app.route('/spot', spotRoutes)

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json(heliusResponse())

  try {
    const response = await app.request(`/spot/${WALLET_ALL}/balances`)
    assert.equal(response.status, 200)
    const body = await response.json() as { wallet: string; totalValueUsd: number; tokens: Array<{ mint: string; valueUsd: number }> }
    assert.equal(body.wallet, WALLET_ALL)
    assert.equal(body.totalValueUsd, 150.5)
    assert.equal(body.tokens.length, 2)
    // USDC (100.5) sorts before SOL (50) — largest value first, NFT excluded.
    assert.equal(body.tokens[0].mint, MINT)
    assert.equal(body.tokens[0].valueUsd, 100.5)
    assert.equal(body.tokens[1].valueUsd, 50)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('GET /:wallet/balances/:mint returns a single token balance', async () => {
  const app = new Hono()
  app.route('/spot', spotRoutes)

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json(heliusResponse())

  try {
    const response = await app.request(`/spot/${WALLET_SINGLE}/balances/${MINT}`)
    assert.equal(response.status, 200)
    const body = await response.json() as { mint: string; valueUsd: number }
    assert.equal(body.mint, MINT)
    assert.equal(body.valueUsd, 100.5)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('GET /:wallet/balances/:mint returns 404 when the wallet does not hold that mint', async () => {
  const app = new Hono()
  app.route('/spot', spotRoutes)

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json(heliusResponse())
  const unheldMint = 'So11111111111111111111111111111111111111113'

  try {
    const response = await app.request(`/spot/${WALLET_MISSING}/balances/${unheldMint}`)
    assert.equal(response.status, 404)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('rejects invalid wallet and mint addresses with 400', async () => {
  const app = new Hono()
  app.route('/spot', spotRoutes)

  assert.equal((await app.request('/spot/not-an-address/balances')).status, 400)
  assert.equal((await app.request(`/spot/${WALLET_ALL}/balances/not-an-address`)).status, 400)
})

test('GET /:wallet/balances returns totalValueUsd: 0 (not null) for a wallet holding nothing', async () => {
  const app = new Hono()
  app.route('/spot', spotRoutes)

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json({
    jsonrpc: '2.0',
    id: 'myboon-spot',
    result: { nativeBalance: { lamports: 0 }, items: [] },
  })

  try {
    const response = await app.request(`/spot/${WALLET_EMPTY}/balances`)
    assert.equal(response.status, 200)
    const body = await response.json() as { totalValueUsd: number | null; tokens: unknown[] }
    // A genuinely empty wallet must report a real $0, never null — null is
    // reserved for an actual upstream/parse failure (see the 502 test below),
    // so a client can't tell "nothing here" apart from "something broke."
    assert.equal(body.totalValueUsd, 0)
    assert.equal(body.tokens.length, 0)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('GET /:wallet/balances returns totalValueUsd: 0 for a wallet holding only unpriced tokens', async () => {
  const app = new Hono()
  app.route('/spot', spotRoutes)

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json({
    jsonrpc: '2.0',
    id: 'myboon-spot',
    result: {
      nativeBalance: { lamports: 0 },
      items: [
        {
          id: 'UnpricedMintAddress111111111111111111111',
          interface: 'FungibleToken',
          content: { metadata: { name: 'No Price Token', symbol: 'NPT' } },
          // No price_info at all — Helius has no known price for this token.
          token_info: { symbol: 'NPT', balance: 1_000_000, decimals: 6 },
        },
      ],
    },
  })

  try {
    const response = await app.request(`/spot/${WALLET_UNPRICED}/balances`)
    assert.equal(response.status, 200)
    const body = await response.json() as { totalValueUsd: number | null; tokens: Array<{ valueUsd: number | null }> }
    // Holding a real token that just has no known price is also a real $0
    // total, not an "unavailable" state — the token itself still shows up
    // in `tokens` with valueUsd: null, but the aggregate total is honest 0.
    assert.equal(body.totalValueUsd, 0)
    assert.equal(body.tokens.length, 1)
    assert.equal(body.tokens[0].valueUsd, null)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('returns 502 when the upstream Helius call fails', async () => {
  const app = new Hono()
  app.route('/spot', spotRoutes)

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response('boom', { status: 500 })

  try {
    const response = await app.request(`/spot/${WALLET_UPSTREAM_DOWN}/balances`)
    assert.equal(response.status, 502)
  } finally {
    globalThis.fetch = originalFetch
  }
})

const SOL = 'So11111111111111111111111111111111111111112'
const UNPRICED = '11111111111111111111111111111111'

function swapApp() {
  return new Hono().route('/spot', createSpotRoutes({ heliusRpcUrl: 'https://example.test/helius' }))
}

test('Swap and legacy reads share one DAS page without changing the legacy wire', async (t) => {
  const app = swapApp()
  const calls = t.mock.method(globalThis, 'fetch', async () => new Response(
    '{"result":{"nativeBalance":{"lamports":1000000000,"price_per_sol":100},"items":[' +
    '{"interface":"FungibleToken","id":"' + SOL + '","token_info":{"balance":200000000,"decimals":9,"price_info":{"price_per_token":100}}},' +
    '{"interface":"FungibleToken","id":"' + UNPRICED + '","token_info":{"balance":9007199254740993,"decimals":6}}]}}',
  ))
  const client = new SpotDataApiClient({ apiBaseUrl: 'https://example.test', fetch: async (input) => app.request(String(input)) })
  const [legacy, { data }] = await Promise.all([
    app.request('/spot/' + WALLET_ALL + '/balances'),
    client.getSwapBalances(WALLET_ALL),
  ])
  const old = await legacy.json() as { tokens: { mint: string; amount: string }[] }
  assert.equal(old.tokens.length, 3)
  assert.equal(old.tokens.every((row) => !('kind' in row)), true)
  assert.equal(old.tokens.find((row) => row.mint === UNPRICED)?.amount, '9007199254740992')
  assert.deepEqual(data.tokens.map(({ kind, amount, mint }) => [mint, kind, amount]), [
    [SOL, 'native', '1000000000'], [UNPRICED, 'spl', '9007199254740993'],
  ])
  assert.equal(data.tokens[1].valueUsd, null)
  await app.request('/spot/' + WALLET_ALL + '/swap-balances')
  assert.equal(calls.mock.callCount(), 1)
})

test('Swap excludes only the wrapped account, duplicates and invalid rows regardless of sorting', async (t) => {
  const app = swapApp()
  const token = (id: string, balance: number, decimals = 6) => ({
    interface: 'FungibleToken', id, token_info: { symbol: 'SOL', balance, decimals, price_info: { price_per_token: 0 } },
  })
  const items = [
    null, token(UNPRICED, 100), token('bad', 1), token(WALLET_EMPTY, 1, 19),
    token(MINT, 2), token(MINT, -1), token(WALLET_SINGLE, 1), token(WALLET_SINGLE, 2),
    token(WALLET_MISSING, 1.5), token(WALLET_UPSTREAM_DOWN, 0),
    { ...token(SOL, 123, 9), token_info: { balance: 123, decimals: 9, price_info: { total_price: 9999 } } },
  ]
  let nativeBalance: { lamports: number } | undefined
  t.mock.method(globalThis, 'fetch', async () => Response.json({ result: { nativeBalance, items } }))
  for (const wallet of [WALLET_ALL, WALLET_EMPTY]) {
    const r = await app.request('/spot/' + wallet + '/swap-balances')
    assert.equal(r.headers.get('Cache-Control'), 'private, no-store')
    const data = await r.json() as { tokens: { mint: string; valueUsd: number | null }[] }
    assert.deepEqual(Object.keys(data).sort(), ['tokens', 'wallet'])
    assert.deepEqual(data.tokens.map((t) => t.mint), nativeBalance ? [SOL, UNPRICED] : [UNPRICED])
    assert.equal(data.tokens.at(-1)?.valueUsd, 0)
    nativeBalance = { lamports: 123 }
    items.reverse()
  }
})

test('Swap accepts empty, excludes wrapped-only, honors native u64 exactly and rejects overflows', async (t) => {
  let result = ''
  t.mock.method(globalThis, 'fetch', async () => new Response('{"result":' + result + '}'))
  const app = swapApp()
  const cases = [
    [WALLET_EMPTY, '{"items":[]}', []],
    [WALLET_MISSING, '{"items":[{"interface":"FungibleAsset","id":"' + SOL + '","token_info":{"balance":2000000000,"decimals":9}}]}', []],
    [WALLET_ALL, '{"items":[],"nativeBalance":{"lamports":18446744073709551615}}', ['18446744073709551615']],
    [WALLET_SINGLE, '{"items":[],"nativeBalance":{"lamports":18446744073709551616}}', []],
    [WALLET_UPSTREAM_DOWN, '{"items":[],"nativeBalance":{"lamports":9007199254740991.1}}', []],
  ] as const
  for (const [wallet, json, expected] of cases) {
    result = json
    const r = await app.request('/spot/' + wallet + '/swap-balances')
    const data = await r.json() as { tokens: { amount: string }[] }
    assert.deepEqual(data.tokens.map((token) => token.amount), expected)
  }
})

test('Swap rejects invalid wallets, upstream failures and incomplete pages before any item filtering', async (t) => {
  let result: unknown
  const calls = t.mock.method(globalThis, 'fetch', async () => result === null
    ? new Response(null, { status: 503 })
    : Response.json({ result }))
  const bad = await swapApp().request('/spot/' + '1'.repeat(33) + '/swap-balances')
  assert.equal(bad.status, 400)
  assert.deepEqual(await bad.json(), { error: 'Invalid wallet address', code: 'INVALID_ADDRESS' })
  assert.equal(calls.mock.callCount(), 0)
  for (result of [
    null, {}, { items: 'bad' }, { items: [], errors: [{}] }, { items: [], total: 1 },
    { items: [], page: 2 }, { items: [{}], limit: 1 }, { items: Array(1000).fill({}) },
  ]) {
    const r = await swapApp().request('/spot/' + WALLET_ALL + '/swap-balances')
    assert.equal(r.status, 502)
    assert.deepEqual(await r.json(), { error: 'Spot balances unavailable' })
  }
  const app = swapApp()
  result = {}
  assert.equal((await app.request('/spot/' + WALLET_ALL + '/swap-balances')).status, 502)
  result = { items: [] }
  assert.equal((await app.request('/spot/' + WALLET_ALL + '/swap-balances')).status, 200)
})

test('a full DAS page keeps the legacy TTL while Swap stays unavailable', async (t) => {
  const app = swapApp()
  const result = { page: 1, total: 1000, limit: 1000, items: Array(1000).fill({ interface: 'V1_NFT' }) }
  const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({ result }))
  const path = '/spot/' + WALLET_ALL
  assert.equal((await app.request(path + '/balances')).status, 200)
  assert.equal((await app.request(path + '/balances')).status, 200)
  assert.equal((await app.request(path + '/swap-balances')).status, 502)
  assert.equal(calls.mock.callCount(), 1)
})

test('Swap isolates an explicit conflicting asset owner while legacy still returns both tokens', async (t) => {
  const app = swapApp()
  const token = (id: string, owner: string) => ({
    id, interface: 'FungibleToken', ownership: { owner }, token_info: { balance: 42, decimals: 6 },
  })
  const items = [token(MINT, WALLET_MISSING), token(UNPRICED, WALLET_ALL)]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ result: { items } }))
  const path = '/spot/' + WALLET_ALL
  const legacy = await (await app.request(path + '/balances')).json() as { tokens: unknown[] }
  assert.equal(legacy.tokens.length, 2)
  const swap = await (await app.request(path + '/swap-balances')).json() as { tokens: { mint: string }[] }
  assert.deepEqual(swap.tokens.map((row) => row.mint), [UNPRICED])
})
