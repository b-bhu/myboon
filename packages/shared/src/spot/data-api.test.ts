import assert from 'node:assert/strict'
import { SpotDataApiClient } from './data-api.js'
import { SpotClientError } from './errors.js'

const WALLET = '7iNJ7CLNT8UBPANxkkrsURjzaktbomCVa93N1sKcVo9C'
const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

const rawBalances = {
  wallet: WALLET,
  totalValueUsd: 150.5,
  tokens: [
    {
      mint: MINT,
      symbol: 'USDC',
      name: 'USD Coin',
      icon: 'https://example.com/usdc.png',
      decimals: 6,
      amount: '100500000',
      uiAmount: 100.5,
      priceUsd: 1,
      valueUsd: 100.5,
    },
    {
      mint: 'So11111111111111111111111111111111111111112',
      symbol: 'SOL',
      name: 'Wrapped SOL',
      icon: null,
      decimals: 9,
      amount: '500000000',
      uiAmount: 0.5,
      priceUsd: 100,
      valueUsd: 50,
    },
  ],
}

async function testGetWalletBalancesNormalizesAndCaches(): Promise<void> {
  let calls = 0
  const fetcher: typeof fetch = async () => {
    calls += 1
    return new Response(JSON.stringify(rawBalances), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const client = new SpotDataApiClient({ fetch: fetcher })
  const first = await client.getWalletBalances(WALLET)
  assert.equal(first.data.wallet, WALLET)
  assert.equal(first.data.totalValueUsd, 150.5)
  assert.equal(first.data.tokens.length, 2)
  assert.equal(first.data.tokens[0].symbol, 'USDC')
  assert.equal(first.data.tokens[0].valueUsd, 100.5)
  assert.equal(first.freshness.state, 'live')

  const second = await client.getWalletBalances(WALLET)
  assert.equal(second.freshness.state, 'fresh')
  assert.equal(calls, 1, 'second call should be served from cache, not refetched')
}

async function testGetMintBalanceReturnsSingleToken(): Promise<void> {
  const fetcher: typeof fetch = async (input) => {
    const url = String(input)
    assert.ok(url.includes(`/balances/${MINT}`))
    return new Response(JSON.stringify(rawBalances.tokens[0]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const client = new SpotDataApiClient({ fetch: fetcher })
  const result = await client.getMintBalance(WALLET, MINT)
  assert.ok(result.data)
  assert.equal(result.data?.mint, MINT)
  assert.equal(result.data?.valueUsd, 100.5)
}

async function testGetMintBalanceReturnsNullWhenNotHeld(): Promise<void> {
  const fetcher: typeof fetch = async () =>
    new Response(null, { status: 404 })

  const client = new SpotDataApiClient({ fetch: fetcher })
  const result = await client.getMintBalance(WALLET, MINT)
  assert.equal(result.data, null)
}

async function testInvalidWalletAddressRejected(): Promise<void> {
  const client = new SpotDataApiClient({ fetch: async () => new Response('{}') })
  await assert.rejects(
    () => client.getWalletBalances('not-a-wallet'),
    (error) => error instanceof SpotClientError && error.code === 'INVALID_ADDRESS',
  )
}

async function testRetriesOnRateLimitThenSucceeds(): Promise<void> {
  let calls = 0
  const fetcher: typeof fetch = async () => {
    calls += 1
    if (calls === 1) return new Response('rate limited', { status: 429 })
    return new Response(JSON.stringify(rawBalances), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const client = new SpotDataApiClient({ fetch: fetcher })
  const result = await client.getWalletBalances(WALLET)
  assert.equal(calls, 2, 'client should retry once after a 429 before succeeding')
  assert.equal(result.data.wallet, WALLET)
  assert.equal(result.freshness.state, 'live')
}

async function testThrowsTypedErrorWithNoCacheToFallBackOn(): Promise<void> {
  const fetcher: typeof fetch = async () => new Response('boom', { status: 500 })
  const client = new SpotDataApiClient({ fetch: fetcher, maxRetries: 0 })

  await assert.rejects(
    () => client.getWalletBalances(WALLET),
    (error) => error instanceof SpotClientError && error.code === 'UPSTREAM_UNAVAILABLE',
  )
}

const swapRow = { ...rawBalances.tokens[0], kind: 'spl' }
const swap = { wallet: WALLET, tokens: [swapRow] }

async function testSwapValidation(): Promise<void> {
  const invalid = [
    { kind: 'native' }, { kind: undefined }, { mint: 'fake' }, { mint: rawBalances.tokens[1].mint },
    { amount: '0' }, { amount: '1.5' }, { amount: -1 }, { amount: '18446744073709551616' },
    { decimals: 19 }, { decimals: 1.5 }, { uiAmount: 1 }, { icon: undefined },
    { priceUsd: -1 }, { valueUsd: undefined }, { symbol: 0 }, { name: false },
    { ...rawBalances.tokens[1], decimals: 8, kind: 'native' },
  ].map((bad) => ({ ...swap, tokens: [{ ...swapRow, ...bad }] }))
  for (const response of [
    ...invalid, null, {}, { wallet: MINT, tokens: [] }, { ...swap, tokens: [swapRow, swapRow] },
    { ...swap, tokens: [swapRow, null] }, { ...swap, tokens: 'tokens' },
  ]) {
    const client = new SpotDataApiClient({ fetch: async () => response === null
      ? new Response(null, { status: 404 }) : Response.json(response) })
    await assert.rejects(client.getSwapBalances(WALLET), (e) =>
      e instanceof SpotClientError && e.code === 'UPSTREAM_RESPONSE_INVALID')
  }
}

async function testSwapCacheAndRefresh(): Promise<void> {
  const urls: string[] = []
  let respond = () => Promise.resolve(Response.json(swap))
  const client = new SpotDataApiClient({ maxRetries: 0, fetch: async (input) => {
    urls.push(String(input))
    if (String(input).endsWith('/balances')) return Response.json(rawBalances)
    return respond()
  } })
  await assert.rejects(client.getSwapBalances('bad'))
  await client.getWalletBalances(WALLET)
  respond = async () => Response.json({ wallet: 'wrong', tokens: [] })
  await assert.rejects(client.getSwapBalances(WALLET))
  respond = async () => Response.json(swap)
  const result = await client.getSwapBalances(WALLET)
  assert.equal(result.data.tokens[0].iconUrl, 'https://example.com/usdc.png')
  assert.equal(result.freshness.state, 'live')
  assert.equal((await client.getSwapBalances(WALLET)).freshness.state, 'fresh')
  assert.equal(urls.length, 3)
  assert.ok(urls[2].endsWith('/spot/' + WALLET + '/swap-balances'))

  const now = Date.now
  try {
    Date.now = () => now() + 20_000
    respond = async () => new Response(null, { status: 502 })
    assert.equal((await client.getSwapBalances(WALLET)).freshness.state, 'stale')
  } finally {
    Date.now = now
  }
  client.clearCache()
  let resolve!: (value: Response) => void
  respond = () => new Promise((done) => { resolve = done })
  const old = client.getSwapBalances(WALLET)
  client.clearCache()
  respond = async () => Response.json({ ...swap, tokens: [] })
  assert.deepEqual((await client.getSwapBalances(WALLET)).data.tokens, [])
  resolve(Response.json(swap))
  await old
  assert.deepEqual((await client.getSwapBalances(WALLET)).data.tokens, [])
}

await testSwapValidation()
await testSwapCacheAndRefresh()
await testGetWalletBalancesNormalizesAndCaches()
await testGetMintBalanceReturnsSingleToken()
await testGetMintBalanceReturnsNullWhenNotHeld()
await testInvalidWalletAddressRejected()
await testRetriesOnRateLimitThenSucceeds()
await testThrowsTypedErrorWithNoCacheToFallBackOn()

console.log('Spot data client tests passed')
